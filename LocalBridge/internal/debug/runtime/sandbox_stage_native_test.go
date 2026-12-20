package runtime

import (
	"encoding/json"
	"image"
	"image/color"
	"os"
	"path/filepath"
	"testing"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
)

type recordingClickController struct {
	maa.BlankController
	img    image.Image
	clicks [][2]int32
}

func (c *recordingClickController) Screencap() (image.Image, bool) {
	return c.img, true
}

func (c *recordingClickController) Click(x, y int32) bool {
	c.clicks = append(c.clicks, [2]int32{x, y})
	return true
}

type noopCustomAction struct{}

func (noopCustomAction) Run(*maa.Context, *maa.CustomActionArg) bool { return true }

// 验证真实 MaaFramework 下，sandbox 模式修改/重建同名节点时不会继承磁盘旧节点残留的
// target_offset 等参数，且 default_pipeline.json 与自定义 Agent handler 均保持正确语义。
func TestNativeSandboxStageIsolatesStaleDiskNodeParams(t *testing.T) {
	lib := os.Getenv("MPE_MFW_TEST_LIB_DIR")
	if lib == "" {
		t.Skip("requires MPE_MFW_TEST_LIB_DIR")
	}
	if err := logger.Init("ERROR", "", false); err != nil {
		t.Fatal(err)
	}
	if err := maa.Init(maa.WithLibDir(lib), maa.WithLogDir(t.TempDir()), maa.WithStdoutLevel(maa.LoggingLevelOff)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := maa.Release(); err != nil {
			t.Errorf("release: %v", err)
		}
	})

	bundleRoot := t.TempDir()
	pipelineDir := filepath.Join(bundleRoot, "pipeline")
	if err := os.MkdirAll(pipelineDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(
		filepath.Join(bundleRoot, "default_pipeline.json"),
		[]byte(`{"Default":{"pre_delay":300,"post_delay":0}}`),
		0o644,
	); err != nil {
		t.Fatal(err)
	}
	// 模拟磁盘上的旧版 vf_启动.json：VF_启动_进入游戏 带有 target_offset: [0, 0, 0, -100] 与已废弃节点 LegacyOnly
	diskFile := filepath.Join(pipelineDir, "vf_启动.json")
	diskContent := `{
		"VF_启动_进入游戏": {
			"recognition": {"type": "DirectHit", "param": {"roi": [582, 410, 114, 34]}},
			"action": {"type": "Click", "param": {"target_offset": [0, 0, 0, -100]}},
			"post_delay": 50
		},
		"LegacyOnly": {
			"action": {"type": "DoNothing"}
		}
	}`
	if err := os.WriteFile(diskFile, []byte(diskContent), 0o644); err != nil {
		t.Fatal(err)
	}

	// 画布未保存快照：旧节点已改名为 VF_启动_登录游戏，新建同名 VF_启动_进入游戏 不再带 target_offset，并移除 LegacyOnly
	req := protocol.RunRequest{
		Profile: protocol.RunProfile{
			SavePolicy:    "sandbox",
			ResourcePaths: []string{bundleRoot},
			Entry: protocol.NodeTarget{
				FileID:      "vf_启动",
				RuntimeName: "VF_启动_进入游戏",
				SourcePath:  diskFile,
			},
		},
		Mode: protocol.RunModeRunFromNode,
		GraphSnapshot: protocol.GraphSnapshot{
			RootFileID: "vf_启动",
			Files: []protocol.GraphFileSnapshot{
				{
					FileID: "vf_启动",
					Path:   diskFile,
					Pipeline: map[string]interface{}{
						"VF_启动_登录游戏": map[string]interface{}{
							"recognition": map[string]interface{}{
								"type":  "DirectHit",
								"param": map[string]interface{}{"roi": []interface{}{483, 568, 325, 71}},
							},
							"action": map[string]interface{}{
								"type":  "Click",
								"param": map[string]interface{}{"target_offset": []interface{}{0, 0, 0, -100}},
							},
						},
						"VF_启动_进入游戏": map[string]interface{}{
							"recognition": map[string]interface{}{
								"type":  "DirectHit",
								"param": map[string]interface{}{"roi": []interface{}{582, 410, 114, 34}},
							},
							"action": map[string]interface{}{
								"type": "Click",
							},
						},
					},
				},
			},
		},
		Target: &protocol.NodeTarget{
			FileID:      "vf_启动",
			RuntimeName: "VF_启动_进入游戏",
			SourcePath:  diskFile,
		},
	}

	baseResolutions, err := mfw.ResolveResourceBundlePaths([]string{bundleRoot})
	if err != nil {
		t.Fatal(err)
	}
	stagePlan, err := planSandboxBundleStage(bundleRoot, req, baseResolutions)
	if err != nil {
		t.Fatalf("planSandboxBundleStage failed: %v", err)
	}
	if !stagePlan.Staged {
		t.Fatal("expected sandbox bundle to be staged")
	}
	stagedResolutions, stageCleanup, err := stagePlan.Materialize()
	if err != nil {
		t.Fatalf("Materialize failed: %v", err)
	}
	t.Cleanup(stageCleanup)

	img := image.NewRGBA(image.Rect(0, 0, 1280, 720))
	for y := 0; y < 720; y++ {
		for x := 0; x < 1280; x++ {
			img.SetRGBA(x, y, color.RGBA{R: 12, G: 34, B: 56, A: 255})
		}
	}
	ctrlImpl := &recordingClickController{img: img}
	ctrl, err := maa.NewCustomController(ctrlImpl)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = mfw.DestroyController(ctrl) })
	if job, err := ctrl.PostConnect(); err != nil || !job.Wait().Success() {
		t.Fatalf("connect controller failed: %v", err)
	}

	adapter := mfw.NewMaaFWAdapter()
	t.Cleanup(adapter.Destroy)
	adapter.SetController(ctrl, "Custom", "test")
	if err := adapter.LoadResolvedResourcesWithProgress(stagedResolutions, nil); err != nil {
		t.Fatalf("LoadResolvedResourcesWithProgress failed: %v", err)
	}

	// 1. 节点定义应清除磁盘残留的 target_offset 和已删除的 LegacyOnly，同时保留 default_pipeline.json 的 pre_delay=300
	rawNodeJSON, ok := adapter.GetNodeJSON("VF_启动_进入游戏")
	if !ok {
		t.Fatal("expected VF_启动_进入游戏 in staged resource")
	}
	var parsedNode map[string]interface{}
	if err := json.Unmarshal([]byte(rawNodeJSON), &parsedNode); err != nil {
		t.Fatalf("unmarshal node json: %v", err)
	}
	if got := numericValue(parsedNode["pre_delay"]); got != 300 {
		t.Fatalf("expected default_pipeline pre_delay=300, got %v (json=%s)", parsedNode["pre_delay"], rawNodeJSON)
	}
	if _, exists := adapter.GetNodeJSON("LegacyOnly"); exists {
		t.Fatal("deleted disk node LegacyOnly should not exist in staged sandbox resource")
	}

	// 2. 实际执行 Click，点击坐标必须严格落在 [582, 410, 114, 34] 内，而不是偏移到 y=344~409
	if err := adapter.InitTasker(); err != nil {
		t.Fatalf("InitTasker failed: %v", err)
	}
	r := &Runtime{
		mode:           protocol.RunModeRunFromNode,
		entry:          "VF_启动_进入游戏",
		override:       map[string]interface{}{},
		adapter:        adapter,
		sandboxCleanup: stageCleanup,
	}
	if err := r.Start(); err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	if res := r.Wait(); !res.OK {
		t.Fatalf("task failed: %+v", res)
	}
	if len(ctrlImpl.clicks) != 1 {
		t.Fatalf("expected 1 click, got %d", len(ctrlImpl.clicks))
	}
	pt := ctrlImpl.clicks[0]
	if pt[0] < 582 || pt[0] >= 582+114 || pt[1] < 410 || pt[1] >= 410+34 {
		t.Fatalf("click point %v escaped OCR/DirectHit box [582, 410, 114, 34] (stale target_offset leaked)", pt)
	}

	// 3. 验证 SingleNodeRun / RecognitionOnly / ActionOnly 在空 override 下不 panic 且正常运行
	for _, mode := range []protocol.RunMode{
		protocol.RunModeSingleNodeRun,
		protocol.RunModeRecognitionOnly,
		protocol.RunModeActionOnly,
	} {
		r.mode = mode
		r.override = nil
		if err := r.Start(); err != nil {
			t.Fatalf("mode %s Start failed: %v", mode, err)
		}
		if res := r.Wait(); !res.OK {
			t.Fatalf("mode %s Wait failed: %+v", mode, res)
		}
	}

	// 4. 验证 AgentPool.SyncResource 在 sandbox 与 disk 之间切换时保留自定义 Action 且正确切换节点定义
	pool := NewAgentPool()
	t.Cleanup(pool.Close)
	agent := protocol.AgentProfile{ID: "test-agent", Transport: "identifier", Identifier: "sandbox-sync-test", Enabled: true}
	if _, err := pool.EnsureBound(agent, []string{bundleRoot}); err != nil {
		t.Fatalf("EnsureBound failed: %v", err)
	}
	poolRes := pool.GetResource(agent)
	if poolRes == nil {
		t.Fatal("expected non-nil pool resource")
	}
	if err := poolRes.RegisterCustomAction("KeepMeAction", noopCustomAction{}); err != nil {
		t.Fatalf("RegisterCustomAction failed: %v", err)
	}

	poolPlan, err := planSandboxBundleStage(bundleRoot, req, baseResolutions)
	if err != nil {
		t.Fatal(err)
	}
	var poolStagedRoot string
	materializeCalls := 0
	materialize := func() ([]mfw.ResourceBundleResolution, func(), error) {
		materializeCalls++
		res, cleanup, err := poolPlan.Materialize()
		if err == nil && len(res) > 0 {
			poolStagedRoot = res[0].ResolvedPath
		}
		return res, cleanup, err
	}
	if err := pool.SyncResource(baseResolutions, poolPlan.StateKey(), materialize); err != nil {
		t.Fatalf("SyncResource(sandbox) failed: %v", err)
	}
	if materializeCalls != 1 {
		t.Fatalf("expected 1 materialize call on cold sync, got %d", materializeCalls)
	}
	// 相同状态再次同步必须直接命中缓存，不重复构建沙盒临时目录
	if err := pool.SyncResource(baseResolutions, poolPlan.StateKey(), materialize); err != nil {
		t.Fatalf("SyncResource(sandbox cache hit) failed: %v", err)
	}
	if materializeCalls != 1 {
		t.Fatalf("expected cache hit to skip materialize, got %d calls", materializeCalls)
	}
	if _, err := poolRes.GetNodeJSON("LegacyOnly"); err == nil {
		t.Fatal("pool resource should not contain LegacyOnly while synced to sandbox")
	}
	customActions, err := poolRes.GetCustomActionList()
	if err != nil || len(customActions) != 1 || customActions[0] != "KeepMeAction" {
		t.Fatalf("expected custom action preserved across Clear+reload, got %v err=%v", customActions, err)
	}

	// 切回 disk 后，旧沙盒目录应被自动清理且 LegacyOnly 恢复可见
	diskPlan, err := planSandboxBundleStage(bundleRoot, protocol.RunRequest{
		Profile: protocol.RunProfile{SavePolicy: "use-disk"},
	}, baseResolutions)
	if err != nil {
		t.Fatal(err)
	}
	if err := pool.SyncResource(baseResolutions, diskPlan.StateKey(), diskPlan.Materialize); err != nil {
		t.Fatalf("SyncResource(disk) failed: %v", err)
	}
	if _, err := os.Stat(poolStagedRoot); !os.IsNotExist(err) {
		t.Fatalf("expected previous sandbox staging dir cleaned after switching back to disk, err=%v", err)
	}
	if _, err := poolRes.GetNodeJSON("LegacyOnly"); err != nil {
		t.Fatalf("expected LegacyOnly restored after switching pool resource back to disk: %v", err)
	}

	// 磁盘新增兄弟文件后，再次 SyncResource(disk) 必须感知指纹变化并重新加载
	if err := os.WriteFile(filepath.Join(pipelineDir, "extra.json"), []byte(`{"AddedOnDisk":{"action":"DoNothing"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	diskPlan2, err := planSandboxBundleStage(bundleRoot, protocol.RunRequest{
		Profile: protocol.RunProfile{SavePolicy: "use-disk"},
	}, baseResolutions)
	if err != nil {
		t.Fatal(err)
	}
	if err := pool.SyncResource(baseResolutions, diskPlan2.StateKey(), diskPlan2.Materialize); err != nil {
		t.Fatalf("SyncResource(disk updated) failed: %v", err)
	}
	if _, err := poolRes.GetNodeJSON("AddedOnDisk"); err != nil {
		t.Fatalf("expected AddedOnDisk loaded after disk update: %v", err)
	}

	// 5. 验证冷启动先 SyncResource(sandbox) 再 EnsureBound 可一次性加载沙盒，避免双重加载
	coldPool := NewAgentPool()
	t.Cleanup(coldPool.Close)
	coldMaterializeCalls := 0
	if err := coldPool.SyncResource(baseResolutions, poolPlan.StateKey(), func() ([]mfw.ResourceBundleResolution, func(), error) {
		coldMaterializeCalls++
		return poolPlan.Materialize()
	}); err != nil {
		t.Fatalf("cold SyncResource(sandbox) failed: %v", err)
	}
	if coldMaterializeCalls != 1 {
		t.Fatalf("expected 1 materialize call on cold SyncResource, got %d", coldMaterializeCalls)
	}
	if _, err := coldPool.EnsureBound(agent, []string{bundleRoot}); err != nil {
		t.Fatalf("cold EnsureBound failed: %v", err)
	}
	coldRes := coldPool.GetResource(agent)
	if coldRes == nil {
		t.Fatal("expected non-nil cold pool resource")
	}
	if _, err := coldRes.GetNodeJSON("LegacyOnly"); err == nil {
		t.Fatal("cold synced sandbox resource should not contain LegacyOnly")
	}
}
