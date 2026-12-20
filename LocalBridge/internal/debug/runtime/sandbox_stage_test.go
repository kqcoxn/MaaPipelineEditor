package runtime

import (
	"encoding/json"
	"os"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"testing"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
)

func TestRelativePathWithinDir(t *testing.T) {
	base := t.TempDir()
	pipelineDir := filepath.Join(base, "pipeline")

	rel, ok := relativePathWithinDir(pipelineDir, filepath.Join(pipelineDir, "sub", "vf_启动.json"))
	if !ok || rel != filepath.Join("sub", "vf_启动.json") {
		t.Fatalf("expected nested relative path, got ok=%v rel=%q", ok, rel)
	}

	// 同前缀兄弟目录绝不能误判为子路径
	if _, ok := relativePathWithinDir(pipelineDir, filepath.Join(base, "pipeline_backup", "vf_启动.json")); ok {
		t.Fatalf("sibling directory with shared prefix should not match")
	}

	if _, ok := relativePathWithinDir(pipelineDir, pipelineDir); ok {
		t.Fatalf("directory itself should not match as target file")
	}

	if goruntime.GOOS == "windows" {
		altCase := strings.ToLower(filepath.Join(pipelineDir, "VF_启动.json"))
		if rel, ok := relativePathWithinDir(strings.ToUpper(pipelineDir), altCase); !ok || !strings.EqualFold(rel, "vf_启动.json") {
			t.Fatalf("expected case-insensitive match on Windows, got ok=%v rel=%q", ok, rel)
		}
		// 含大小写 UTF-8 字节长度不同字符（如 İ）的路径不能因字节偏移切片而损坏或 panic
		unicodeDir := filepath.Join(base, "Pİpeline")
		unicodeTarget := filepath.Join(unicodeDir, "sub", "node.json")
		if rel, ok := relativePathWithinDir(unicodeDir, unicodeTarget); !ok || rel != filepath.Join("sub", "node.json") {
			t.Fatalf("expected unicode path match on Windows, got ok=%v rel=%q", ok, rel)
		}
	}
}

func TestPrepareSandboxBundleStageLinksAssetsAndCleansUpSafely(t *testing.T) {
	bundleRoot := filepath.Join(t.TempDir(), "资源包_中文")
	pipelineDir := filepath.Join(bundleRoot, "pipeline")
	imageDir := filepath.Join(bundleRoot, "image")
	modelDir := filepath.Join(bundleRoot, "model", "ocr")
	for _, dir := range []string{pipelineDir, imageDir, modelDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	targetDiskPath := filepath.Join(pipelineDir, "vf_启动.json")
	otherDiskPath := filepath.Join(pipelineDir, "common.json")
	defaultPipelinePath := filepath.Join(bundleRoot, "default_pipeline.json")
	imageAssetPath := filepath.Join(imageDir, "renwu.png")
	modelAssetPath := filepath.Join(modelDir, "rec.onnx")

	if err := os.WriteFile(defaultPipelinePath, []byte(`{"Default":{"pre_delay":300}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(targetDiskPath, []byte(`{"VF_启动_进入游戏":{"action":{"type":"Click","param":{"target_offset":[0,0,0,-100]}}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(otherDiskPath, []byte(`{"CommonNode":{"action":"DoNothing"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(imageAssetPath, []byte("fake-png-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(modelAssetPath, []byte("fake-onnx-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	resolutions, err := mfw.ResolveResourceBundlePaths([]string{bundleRoot})
	if err != nil {
		t.Fatal(err)
	}

	req := protocol.RunRequest{
		Profile: protocol.RunProfile{
			SavePolicy: "sandbox",
			Entry: protocol.NodeTarget{
				FileID:      "vf_启动",
				RuntimeName: "VF_启动_进入游戏",
				SourcePath:  targetDiskPath,
			},
		},
		GraphSnapshot: protocol.GraphSnapshot{
			RootFileID: "vf_启动",
			Files: []protocol.GraphFileSnapshot{
				{
					FileID: "vf_启动",
					Path:   targetDiskPath,
					Pipeline: map[string]interface{}{
						"VF_启动_进入游戏": map[string]interface{}{
							"action": map[string]interface{}{"type": "Click"},
						},
					},
				},
			},
		},
	}

	plan, err := planSandboxBundleStage(bundleRoot, req, resolutions)
	if err != nil {
		t.Fatalf("planSandboxBundleStage failed: %v", err)
	}
	if plan.stateKey != "" {
		t.Fatalf("expected StateKey to be lazily computed, got %q", plan.stateKey)
	}
	if !plan.Staged || !strings.HasPrefix(plan.StateKey(), "sandbox:") {
		t.Fatalf("expected staged sandbox plan, got %+v", plan)
	}
	stagedResolutions, cleanup, err := plan.Materialize()
	if err != nil {
		t.Fatalf("Materialize failed: %v", err)
	}
	if cleanup == nil {
		t.Fatalf("expected non-nil cleanup for staged sandbox bundle")
	}
	stagedRoot := stagedResolutions[0].ResolvedPath
	if stagedRoot == bundleRoot {
		t.Fatalf("expected staged resolved path to differ from original bundle root")
	}

	// 验证目标文件被替换为画布快照，兄弟 pipeline 与 default_pipeline 完整保留，image/model 通过链接可读
	stagedTargetBytes, err := os.ReadFile(filepath.Join(stagedRoot, "pipeline", "vf_启动.json"))
	if err != nil {
		t.Fatalf("read staged target pipeline: %v", err)
	}
	var stagedTarget map[string]interface{}
	if err := json.Unmarshal(stagedTargetBytes, &stagedTarget); err != nil {
		t.Fatalf("unmarshal staged target pipeline: %v", err)
	}
	node := stagedTarget["VF_启动_进入游戏"].(map[string]interface{})
	action := node["action"].(map[string]interface{})
	if _, hasParam := action["param"]; hasParam {
		t.Fatalf("staged target unexpectedly retained old param: %#v", action)
	}
	if _, err := os.Stat(filepath.Join(stagedRoot, "pipeline", "common.json")); err != nil {
		t.Fatalf("expected sibling pipeline file to be copied: %v", err)
	}
	if _, err := os.Stat(filepath.Join(stagedRoot, "default_pipeline.json")); err != nil {
		t.Fatalf("expected default_pipeline.json to be copied: %v", err)
	}
	if got, err := os.ReadFile(filepath.Join(stagedRoot, "image", "renwu.png")); err != nil || string(got) != "fake-png-bytes" {
		t.Fatalf("expected image asset readable via link: err=%v got=%q", err, string(got))
	}
	if got, err := os.ReadFile(filepath.Join(stagedRoot, "model", "ocr", "rec.onnx")); err != nil || string(got) != "fake-onnx-bytes" {
		t.Fatalf("expected model asset readable via link: err=%v got=%q", err, string(got))
	}

	// 清理必须幂等、彻底移除临时目录，且绝对不能删除原资源目录中的任何文件
	cleanup()
	cleanup()

	if _, err := os.Stat(stagedRoot); !os.IsNotExist(err) {
		t.Fatalf("expected staged directory to be removed after cleanup, err=%v", err)
	}
	if got, err := os.ReadFile(imageAssetPath); err != nil || string(got) != "fake-png-bytes" {
		t.Fatalf("cleanup corrupted original image asset: err=%v got=%q", err, string(got))
	}
	if got, err := os.ReadFile(modelAssetPath); err != nil || string(got) != "fake-onnx-bytes" {
		t.Fatalf("cleanup corrupted original model asset: err=%v got=%q", err, string(got))
	}
}

func TestPrepareSandboxBundleStageSkipsNonSandboxOrUnsavedFile(t *testing.T) {
	bundleRoot := t.TempDir()
	pipelineDir := filepath.Join(bundleRoot, "pipeline")
	if err := os.MkdirAll(pipelineDir, 0o755); err != nil {
		t.Fatal(err)
	}
	resolutions, err := mfw.ResolveResourceBundlePaths([]string{bundleRoot})
	if err != nil {
		t.Fatal(err)
	}

	// use-disk 不应构造临时目录，且 StateKey 应追踪磁盘文件变更
	useDiskReq := protocol.RunRequest{
		Profile: protocol.RunProfile{SavePolicy: "use-disk"},
	}
	plan, err := planSandboxBundleStage(bundleRoot, useDiskReq, resolutions)
	if err != nil || plan.Staged || !strings.HasPrefix(plan.StateKey(), "disk:") {
		t.Fatalf("expected passthrough for use-disk, got plan=%+v err=%v", plan, err)
	}
	if gotRes, gotCleanup, err := plan.Materialize(); err != nil || gotCleanup != nil || len(gotRes) != len(resolutions) {
		t.Fatalf("expected zero-cost passthrough Materialize, got res=%v cleanup=%v err=%v", gotRes, gotCleanup != nil, err)
	}

	// 新增或修改磁盘 pipeline 文件后，disk 指纹必须变化以触发共享 Resource 重载
	siblingPath := filepath.Join(pipelineDir, "sibling.json")
	if err := os.WriteFile(siblingPath, []byte(`{"Sibling":{"action":"DoNothing"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	planAfterDiskWrite, err := planSandboxBundleStage(bundleRoot, useDiskReq, resolutions)
	if err != nil {
		t.Fatal(err)
	}
	if planAfterDiskWrite.StateKey() == plan.StateKey() {
		t.Fatalf("expected disk StateKey to change after writing sibling pipeline file")
	}

	// 修改 image/ 或 model/ 目录下的文件也必须使资源指纹变化，确保共享 Resource 及时重载
	imageDir := filepath.Join(bundleRoot, "image")
	if err := os.MkdirAll(imageDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(imageDir, "btn.png"), []byte("png-v1"), 0o644); err != nil {
		t.Fatal(err)
	}
	planAfterImageAdd, err := planSandboxBundleStage(bundleRoot, protocol.RunRequest{
		Profile: protocol.RunProfile{SavePolicy: "use-disk"},
	}, resolutions)
	if err != nil {
		t.Fatal(err)
	}
	if planAfterImageAdd.StateKey() == planAfterDiskWrite.StateKey() {
		t.Fatalf("expected StateKey to change after adding image asset")
	}
	if err := os.WriteFile(filepath.Join(imageDir, "btn.png"), []byte("png-v2-updated"), 0o644); err != nil {
		t.Fatal(err)
	}
	planAfterImageEdit, err := planSandboxBundleStage(bundleRoot, protocol.RunRequest{
		Profile: protocol.RunProfile{SavePolicy: "use-disk"},
	}, resolutions)
	if err != nil {
		t.Fatal(err)
	}
	if planAfterImageEdit.StateKey() == planAfterImageAdd.StateKey() {
		t.Fatalf("expected StateKey to change after modifying image asset")
	}

	// 未保存的新建文件（无磁盘 Path）不应构造临时目录
	plan, err = planSandboxBundleStage(bundleRoot, protocol.RunRequest{
		Profile: protocol.RunProfile{
			SavePolicy: "sandbox",
			Entry:      protocol.NodeTarget{FileID: "unsaved.json", RuntimeName: "NodeA"},
		},
		GraphSnapshot: protocol.GraphSnapshot{
			RootFileID: "unsaved.json",
			Files: []protocol.GraphFileSnapshot{
				{
					FileID:   "unsaved.json",
					Pipeline: map[string]interface{}{"NodeA": map[string]interface{}{}},
				},
			},
		},
	}, resolutions)
	if err != nil || plan.Staged {
		t.Fatalf("expected passthrough for unsaved file without path, got plan=%+v err=%v", plan, err)
	}
}

func TestResolveRuntimeOverrideSkipsDefaultMaterializationWhenStaged(t *testing.T) {
	plan := &sandboxStagePlan{
		Staged: true,
		TargetPipeline: map[string]interface{}{
			"Entry": map[string]interface{}{
				"action": map[string]interface{}{"type": "Click"},
			},
		},
	}
	req := protocol.RunRequest{
		Profile: protocol.RunProfile{SavePolicy: "sandbox"},
		Overrides: []protocol.PipelineOverride{
			{
				RuntimeName: "Entry",
				Pipeline:    map[string]interface{}{"timeout": 5000},
			},
		},
	}

	override, diagBundle, err := resolveRuntimeOverride("", req, "Entry", plan)
	if err != nil {
		t.Fatalf("resolveRuntimeOverride failed: %v", err)
	}
	entryOverride, ok := override["Entry"].(map[string]interface{})
	if !ok {
		t.Fatalf("expected Entry request override, got %#v", override)
	}
	if _, hasAction := entryOverride["action"]; hasAction {
		t.Fatalf("staged runtime override should only carry request overrides, got %#v", entryOverride)
	}
	if _, hasReco := entryOverride["recognition"]; hasReco {
		t.Fatalf("staged runtime override should not materialize default recognition, got %#v", entryOverride)
	}
	diagEntry, ok := diagBundle.Merged["Entry"].(map[string]interface{})
	if !ok {
		t.Fatalf("expected diagnostic merged Entry, got %#v", diagBundle.Merged)
	}
	if _, hasReco := diagEntry["recognition"]; hasReco {
		t.Fatalf("staged diagnostic merged Entry should not inject default recognition, got %#v", diagEntry)
	}
	if got := numericValue(diagEntry["timeout"]); got != 5000 {
		t.Fatalf("expected diagnostic merged timeout=5000, got %#v", diagEntry["timeout"])
	}
}

func TestSandboxStageSymlinkAssetsAndPathMatching(t *testing.T) {
	root := t.TempDir()
	realBundle := filepath.Join(root, "real_bundle")
	realPipeline := filepath.Join(realBundle, "pipeline")
	sharedImage := filepath.Join(root, "shared_image")
	sharedOCR := filepath.Join(root, "shared_ocr")
	for _, dir := range []string{realPipeline, sharedImage, sharedOCR, filepath.Join(realBundle, "model")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	targetFile := filepath.Join(realPipeline, "main.json")
	if err := os.WriteFile(targetFile, []byte(`{"Entry":{"action":"DoNothing"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	sharedImageFile := filepath.Join(sharedImage, "btn.png")
	if err := os.WriteFile(sharedImageFile, []byte("png-v1"), 0o644); err != nil {
		t.Fatal(err)
	}
	sharedOCRFile := filepath.Join(sharedOCR, "rec.onnx")
	if err := os.WriteFile(sharedOCRFile, []byte("onnx-v1"), 0o644); err != nil {
		t.Fatal(err)
	}

	// 顶层 image 目录、model/ocr 子目录及工作区 bundle 别名均为符号链接，并故意构造循环链接检验防环能力
	if err := os.Symlink(sharedImage, filepath.Join(realBundle, "image")); err != nil {
		t.Skipf("symlink not supported in current environment: %v", err)
	}
	if err := os.Symlink(sharedOCR, filepath.Join(realBundle, "model", "ocr")); err != nil {
		t.Skipf("symlink not supported in current environment: %v", err)
	}
	if err := os.Symlink(sharedImage, filepath.Join(sharedImage, "loop")); err != nil {
		t.Skipf("symlink not supported in current environment: %v", err)
	}
	linkedBundle := filepath.Join(root, "linked_bundle")
	if err := os.Symlink(realBundle, linkedBundle); err != nil {
		t.Skipf("symlink not supported in current environment: %v", err)
	}

	// 一侧通过软链路径、另一侧通过真实路径时，仍必须准确命中 bundle/pipeline
	if rel, ok := relativePathWithinDir(filepath.Join(linkedBundle, "pipeline"), targetFile); !ok || rel != "main.json" {
		t.Fatalf("expected symlink-normalized match, got ok=%v rel=%q", ok, rel)
	}
	if rel, ok := relativePathWithinDir(filepath.Join(linkedBundle, "pipeline"), filepath.Join(realPipeline, "sub", "new.json")); !ok || rel != filepath.Join("sub", "new.json") {
		t.Fatalf("expected symlink-normalized match for non-existent file under existing dir, got ok=%v rel=%q", ok, rel)
	}

	resolutions, err := mfw.ResolveResourceBundlePaths([]string{realBundle})
	if err != nil {
		t.Fatal(err)
	}
	useDiskReq := protocol.RunRequest{Profile: protocol.RunProfile{SavePolicy: "use-disk"}}

	planBefore, err := planSandboxBundleStage(root, useDiskReq, resolutions)
	if err != nil {
		t.Fatal(err)
	}
	keyBefore := planBefore.StateKey()

	// 修改顶层软链 image/ 内的文件，指纹必须变化
	if err := os.WriteFile(sharedImageFile, []byte("png-v2-changed"), 0o644); err != nil {
		t.Fatal(err)
	}
	planAfterImage, err := planSandboxBundleStage(root, useDiskReq, resolutions)
	if err != nil {
		t.Fatal(err)
	}
	keyAfterImage := planAfterImage.StateKey()
	if keyAfterImage == keyBefore {
		t.Fatalf("expected StateKey to change after editing file inside symlinked image/ dir")
	}

	// 修改子目录软链 model/ocr/ 内的文件，指纹必须变化
	if err := os.WriteFile(sharedOCRFile, []byte("onnx-v2-changed"), 0o644); err != nil {
		t.Fatal(err)
	}
	planAfterOCR, err := planSandboxBundleStage(root, useDiskReq, resolutions)
	if err != nil {
		t.Fatal(err)
	}
	if planAfterOCR.StateKey() == keyAfterImage {
		t.Fatalf("expected StateKey to change after editing file inside symlinked model/ocr/ dir")
	}
}
