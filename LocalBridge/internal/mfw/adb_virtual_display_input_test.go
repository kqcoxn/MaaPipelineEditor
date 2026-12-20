package mfw

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
)

const sampleAndroid15SurfaceFlinger = `
Display 4630946652107814787
    connectionType=Internal
    activeMode={id=2, hwcId=2, resolution=1264x2780}
Virtual Display 11529215049089046592
    name="HeadlessAndroid"
    powerMode=On
Virtual Display 11529215049185310730
    name="MaaWH-VD"
    powerMode=On
Display 4630946652107814787 (physical, "")
   Composition Display State:
   layerFilter={layerStack=0 toInternalDisplay=true }
   displaySpace=ProjectionSpace{bounds=Rect(0, 0, 1264, 2780)}
Display 11529215049089046592 (virtual, "HeadlessAndroid")
   Composition Display State:
   layerFilter={layerStack=138 toInternalDisplay=false }
   layerStackSpace=ProjectionSpace{bounds=Rect(0, 0, 1920, 1080), content=Rect(0, 0, 1920, 1080)}
Display 11529215049185310730 (virtual, "MaaWH-VD")
   Composition Display State:
   layerFilter={layerStack=175 toInternalDisplay=false }
   layerStackSpace=ProjectionSpace{bounds=Rect(0, 0, 1280, 720), content=Rect(0, 0, 1280, 720)}
`

const sampleAndroid15DumpsysDisplay = `
Display Manager State:
  mViewports=[DisplayViewport{type=INTERNAL, valid=true, isActive=true, displayId=0, uniqueId='local:4630946652107814787', deviceWidth=1264, deviceHeight=2780}, DisplayViewport{type=VIRTUAL, valid=true, isActive=true, displayId=138, uniqueId='virtual:com.bliss.headless,0,HeadlessAndroid,135', deviceWidth=1920, deviceHeight=1080}, DisplayViewport{type=VIRTUAL, valid=true, isActive=true, displayId=175, uniqueId='virtual:com.android.shell,0,MaaWH-VD,172', deviceWidth=1280, deviceHeight=720}]

Logical Displays: size=3
  Display 0:
    mDisplayId=0
    mLayerStack=0
    mPrimaryDisplayDevice=内置屏幕
    mBaseDisplayInfo=DisplayInfo{"内置屏幕", displayId 0, real 1264 x 2780, type INTERNAL, uniqueId "local:4630946652107814787", layerStack 0}
  Display 138:
    mDisplayId=138
    mLayerStack=138
    mPrimaryDisplayDevice=HeadlessAndroid
    mBaseDisplayInfo=DisplayInfo{"HeadlessAndroid", displayId 138, real 1920 x 1080, type VIRTUAL, uniqueId "virtual:com.bliss.headless,0,HeadlessAndroid,135", layerStack 138}
  Display 175:
    mDisplayId=175
    mLayerStack=175
    mPrimaryDisplayDevice=MaaWH-VD
    mBaseDisplayInfo=DisplayInfo{"MaaWH-VD", displayId 175, real 1280 x 720, type VIRTUAL, uniqueId "virtual:com.android.shell,0,MaaWH-VD,172", layerStack 175}
Display Power Controller:
  mDisplayId=0
`

func TestParseAndMatchVirtualDisplayLogicalID(t *testing.T) {
	entries, err := parseSurfaceFlingerVirtualDisplayEntries(sampleAndroid15SurfaceFlinger)
	if err != nil {
		t.Fatalf("parseSurfaceFlingerVirtualDisplayEntries: %v", err)
	}
	if len(entries) != 2 {
		t.Fatalf("expected 2 entries, got %d: %+v", len(entries), entries)
	}
	if !entries[0].HasLayerStack || entries[0].LayerStack != 138 {
		t.Fatalf("expected layerStack 138 for HeadlessAndroid, got %+v", entries[0])
	}
	if !entries[1].HasLayerStack || entries[1].LayerStack != 175 {
		t.Fatalf("expected layerStack 175 for MaaWH-VD, got %+v", entries[1])
	}

	logicals := parseDisplayManagerVirtualDisplays(sampleAndroid15DumpsysDisplay)
	if len(logicals) != 2 {
		t.Fatalf("expected 2 virtual logical displays, got %d: %+v", len(logicals), logicals)
	}

	id0, err := matchVirtualDisplayLogicalID(entries[0], logicals)
	if err != nil || id0 != 138 {
		t.Fatalf("HeadlessAndroid logical id = (%d, %v), want 138", id0, err)
	}
	id1, err := matchVirtualDisplayLogicalID(entries[1], logicals)
	if err != nil || id1 != 175 {
		t.Fatalf("MaaWH-VD logical id = (%d, %v), want 175", id1, err)
	}
}

func TestMatchVirtualDisplayLogicalIDRejectsMirrorAndAmbiguity(t *testing.T) {
	logicals := parseDisplayManagerVirtualDisplays(sampleAndroid15DumpsysDisplay)

	// 镜像主屏（layerStack=0）必须拒绝，绝不回退主屏 0
	mirror := sfVirtualDisplayEntry{
		AdbVirtualDisplayInfo: AdbVirtualDisplayInfo{ID: "11529215049185310731", Name: "Mirror", Width: 1264, Height: 2780},
		LayerStack:            0,
		HasLayerStack:         true,
	}
	if _, err := matchVirtualDisplayLogicalID(mirror, logicals); err == nil || !strings.Contains(err.Error(), "镜像") {
		t.Fatalf("expected mirror display rejection, got err=%v", err)
	}

	// 同名同分辨率且无 layerStack 区分时必须报错拒绝
	dups := []logicalVirtualDisplay{
		{DisplayID: 2, Name: "GameVD", Width: 1280, Height: 720, IsVirtual: true},
		{DisplayID: 3, Name: "GameVD", Width: 1280, Height: 720, IsVirtual: true},
	}
	ambiguous := sfVirtualDisplayEntry{
		AdbVirtualDisplayInfo: AdbVirtualDisplayInfo{ID: "11529215049185310732", Name: "GameVD", Width: 1280, Height: 720},
	}
	if _, err := matchVirtualDisplayLogicalID(ambiguous, dups); err == nil {
		t.Fatalf("expected ambiguous virtual displays to fail")
	}

	// 仅有 mViewports 输出且名称含逗号时仍可准确匹配
	viewportOnly := `mViewports=[DisplayViewport{type=VIRTUAL, valid=true, displayId=175, uniqueId='virtual:com.android.shell,0,MaaWH,VD,172', deviceWidth=1280, deviceHeight=720}]`
	vpLogicals := parseDisplayManagerVirtualDisplays(viewportOnly)
	sfNoStack := sfVirtualDisplayEntry{
		AdbVirtualDisplayInfo: AdbVirtualDisplayInfo{ID: "11529215049185310730", Name: "MaaWH,VD", Width: 1280, Height: 720},
	}
	gotID, err := matchVirtualDisplayLogicalID(sfNoStack, vpLogicals)
	if err != nil || gotID != 175 {
		t.Fatalf("viewport fallback = (%d, %v), want 175", gotID, err)
	}

	// mPrimaryDisplayDevice 为对象描述时不得覆盖 DisplayInfo 中的真实名称
	objDeviceDump := `
Logical Displays: size=1
  Display 88 (state=ON):
    mDisplayId=88
    mLayerStack=88
    mPrimaryDisplayDevice=VirtualDisplayDevice{name=ignored}
    mBaseDisplayInfo=DisplayInfo{"RealVD", displayId 88, real 1280 x 720, type VIRTUAL, uniqueId "virtual:com.example,0,RealVD,1", layerStack 88}
`
	objLogicals := parseDisplayManagerVirtualDisplays(objDeviceDump)
	if len(objLogicals) != 1 || objLogicals[0].DisplayID != 88 || objLogicals[0].Name != "RealVD" {
		t.Fatalf("unexpected logical display parsed from object primary device: %+v", objLogicals)
	}
}

func TestVirtualDisplayInputCommandsAndSafety(t *testing.T) {
	if err := logger.Init("ERROR", "", false); err != nil {
		t.Fatal(err)
	}
	origRunner, origAcquire := adbCommandRunner, acquireAdbProcess
	t.Cleanup(func() {
		adbCommandRunner, acquireAdbProcess = origRunner, origAcquire
	})
	acquireAdbProcess = func(string) func() { return func() {} }

	var callsMu sync.Mutex
	var calls [][]string
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		callsMu.Lock()
		calls = append(calls, append([]string(nil), args...))
		callsMu.Unlock()
		joined := strings.Join(args, " ")
		switch {
		case strings.Contains(joined, "dumpsys SurfaceFlinger"):
			return adbCommandOutput{stdout: []byte(sampleAndroid15SurfaceFlinger)}, nil
		case strings.Contains(joined, "dumpsys display"):
			return adbCommandOutput{stdout: []byte(sampleAndroid15DumpsysDisplay)}, nil
		case strings.Contains(joined, "resolve-activity"):
			return adbCommandOutput{stdout: []byte("priority=0 preferredOrder=0\ncom.cipaishe.laigu/.VideoSplashActivity\n")}, nil
		case strings.Contains(joined, "am start"):
			return adbCommandOutput{stdout: []byte("Starting: Intent { cmp=com.cipaishe.laigu/.VideoSplashActivity }\nWarning: Activity not started, intent has been delivered.\n")}, nil
		default:
			return adbCommandOutput{}, nil
		}
	}

	cm := NewControllerManager()
	cm.controllers["adb-1"] = &ControllerInfo{
		ControllerID: "adb-1",
		Type:         "ADB",
		Connected:    true,
		adbPath:      "adb.exe",
		address:      "3B6F71E910B2VUJJ",
	}

	ctrl := &adbVirtualDisplayController{
		cm:           cm,
		controllerID: "adb-1",
		displayID:    "11529215049185310730",
	}

	// Click 首次解析并缓存 logicalDisplayID=175
	if !ctrl.Click(-5, 265) {
		t.Fatalf("Click failed: %v", ctrl.lastActionError())
	}
	// Swipe 复用缓存，不重复 dumpsys
	if !ctrl.Swipe(100, 200, 300, 400, 250) {
		t.Fatalf("Swipe failed: %v", ctrl.lastActionError())
	}
	// 单指 TouchDown -> TouchMove -> TouchUp
	if !ctrl.TouchDown(0, 120, 220, 50) || !ctrl.TouchMove(0, 180, 260, 50) || !ctrl.TouchUp(0) {
		t.Fatalf("Touch sequence failed: %v", ctrl.lastActionError())
	}
	// 无前序 TouchDown 时直接 TouchMove 不应错误激活 touchActive，后续 TouchUp 仍应失败
	if !ctrl.TouchMove(0, 190, 270, 50) {
		t.Fatalf("TouchMove failed: %v", ctrl.lastActionError())
	}
	if ctrl.TouchUp(0) {
		t.Fatalf("expected TouchUp without prior TouchDown to fail")
	}
	// 多指触控拒绝
	if ctrl.TouchDown(1, 10, 20, 50) {
		t.Fatalf("expected multi-touch contact=1 to be rejected")
	}
	// ClickKey 定向虚拟屏
	if !ctrl.ClickKey(4) {
		t.Fatalf("ClickKey failed: %v", ctrl.lastActionError())
	}
	// InputText 安全转义，非 ASCII 拒绝
	if !ctrl.InputText("hi 'a;id' $(x)") {
		t.Fatalf("InputText failed: %v", ctrl.lastActionError())
	}
	if ctrl.InputText("中文") {
		t.Fatalf("expected non-ASCII InputText to be rejected")
	}
	// StartApp 拒绝以 '-' 开头的非法目标，且不清空已缓存的逻辑 ID
	if ctrl.StartApp("-a bad") {
		t.Fatalf("expected flag-like StartApp intent to be rejected")
	}
	// StartApp 仅包名时先 resolve-activity 再 am start --display 175
	if !ctrl.StartApp("com.cipaishe.laigu") {
		t.Fatalf("StartApp(pkg) failed: %v", ctrl.lastActionError())
	}
	// KeyDown / KeyUp / Scroll / RelativeMove 直接拒绝并记录 LastActionError，不串主屏
	if ctrl.KeyDown(4) || ctrl.KeyUp(4) {
		t.Fatalf("expected KeyDown/KeyUp to be rejected")
	}
	if err := ctrl.lastActionError(); err == nil || !strings.Contains(err.Error(), "KeyDown/KeyUp") {
		t.Fatalf("expected clear KeyDown/KeyUp error, got %v", err)
	}
	if ctrl.Scroll(0, 120) || ctrl.lastActionError() == nil || !strings.Contains(ctrl.lastActionError().Error(), "Scroll") {
		t.Fatalf("expected Scroll to fail with clear error, got %v", ctrl.lastActionError())
	}
	if ctrl.RelativeMove(10, 20) || ctrl.lastActionError() == nil || !strings.Contains(ctrl.lastActionError().Error(), "RelativeMove") {
		t.Fatalf("expected RelativeMove to fail with clear error, got %v", ctrl.lastActionError())
	}

	// 断言 dumpsys 只在首次动作时各执行一次（含参数校验失败也不误清缓存）
	sfCount, dispCount := 0, 0
	var cmds []string
	callsMu.Lock()
	for _, c := range calls {
		line := strings.Join(c, " ")
		cmds = append(cmds, line)
		if strings.Contains(line, "dumpsys SurfaceFlinger") {
			sfCount++
		}
		if strings.Contains(line, "dumpsys display") {
			dispCount++
		}
	}
	callsMu.Unlock()
	if sfCount != 1 || dispCount != 1 {
		t.Fatalf("expected dumpsys SurfaceFlinger & display called once each, got %d/%d", sfCount, dispCount)
	}

	wantSubstrings := []string{
		"shell input -d 175 tap 0 265",
		"shell input -d 175 swipe 100 200 300 400 250",
		"shell input -d 175 motionevent DOWN 120 220",
		"shell input -d 175 motionevent MOVE 180 260",
		"shell input -d 175 motionevent UP 180 260",
		"shell input -d 175 keyevent 4",
		`shell input -d 175 text 'hi%s'\''a;id'\''%s$(x)'`,
		"shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER 'com.cipaishe.laigu'",
		"shell am start --display 175 -n 'com.cipaishe.laigu/.VideoSplashActivity'",
	}
	all := strings.Join(cmds, "\n")
	for _, want := range wantSubstrings {
		if !strings.Contains(all, want) {
			t.Fatalf("missing expected command %q in:\n%s", want, all)
		}
	}
}

func TestVirtualDisplayCacheWarmupReuseAndInvalidation(t *testing.T) {
	if err := logger.Init("ERROR", "", false); err != nil {
		t.Fatal(err)
	}
	origRunner, origAcquire := adbCommandRunner, acquireAdbProcess
	t.Cleanup(func() {
		adbCommandRunner, acquireAdbProcess = origRunner, origAcquire
	})
	acquireAdbProcess = func(string) func() { return func() {} }

	var mu sync.Mutex
	sfCalls, dispCalls := 0, 0
	rejectTap := false
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		joined := strings.Join(args, " ")
		mu.Lock()
		shouldReject := rejectTap
		switch {
		case strings.Contains(joined, "dumpsys SurfaceFlinger"):
			sfCalls++
		case strings.Contains(joined, "dumpsys display"):
			dispCalls++
		}
		mu.Unlock()

		switch {
		case strings.Contains(joined, "dumpsys SurfaceFlinger"):
			return adbCommandOutput{stdout: []byte(sampleAndroid15SurfaceFlinger)}, nil
		case strings.Contains(joined, "dumpsys display"):
			return adbCommandOutput{stdout: []byte(sampleAndroid15DumpsysDisplay)}, nil
		case strings.Contains(joined, "input -d") && shouldReject:
			return adbCommandOutput{stderr: []byte("Usage: input [<source>] [-d DISPLAY_ID] <command>")}, nil
		default:
			return adbCommandOutput{}, nil
		}
	}

	cm := NewControllerManager()
	cm.controllers["adb-1"] = &ControllerInfo{
		ControllerID: "adb-1",
		Type:         "ADB",
		Connected:    true,
		adbPath:      "adb.exe",
		address:      "3B6F71E910B2VUJJ",
	}

	// 1. 先刷新列表预热 SF 缓存（1 次 SurfaceFlinger）
	if _, err := cm.ListAdbVirtualDisplays("adb-1"); err != nil {
		t.Fatalf("ListAdbVirtualDisplays failed: %v", err)
	}
	// 2. 首次虚拟屏调试动作应复用 SF 缓存，仅跑 1 次 dumpsys display（不重复 SurfaceFlinger）
	ctrl1 := &adbVirtualDisplayController{cm: cm, controllerID: "adb-1", displayID: "11529215049185310730"}
	if !ctrl1.Click(10, 20) {
		t.Fatalf("ctrl1.Click failed: %v", ctrl1.lastActionError())
	}
	// 3. 第二次调试运行创建新临时控制器，应直接命中会话级 logicalID 缓存（0 次额外 dumpsys）
	ctrl2 := &adbVirtualDisplayController{cm: cm, controllerID: "adb-1", displayID: "11529215049185310730"}
	if !ctrl2.Click(30, 40) {
		t.Fatalf("ctrl2.Click failed: %v", ctrl2.lastActionError())
	}
	if infoJSON, ok := ctrl2.GetInfo(); !ok || !strings.Contains(infoJSON, `"logical_display_id":"175"`) {
		t.Fatalf("expected GetInfo to reflect cached logical_display_id=175, got %q ok=%v", infoJSON, ok)
	}
	// 外部会话级缓存失效后，既有控制器实例应立即同步感知，不保留陈旧本地字段
	cm.controllers["adb-1"].virtualDisplays.updateSFEntries(nil)
	if infoJSON, ok := ctrl2.GetInfo(); !ok || strings.Contains(infoJSON, `"logical_display_id"`) {
		t.Fatalf("expected GetInfo to drop logical_display_id after session cache cleared, got %q", infoJSON)
	}
	// 恢复缓存以便继续验证后续失败失效路径
	cm.controllers["adb-1"].virtualDisplays.setLogicalID("11529215049185310730", 175)
	mu.Lock()
	gotSF, gotDisp := sfCalls, dispCalls
	mu.Unlock()
	if gotSF != 1 || gotDisp != 1 {
		t.Fatalf("expected sf=1 disp=1 across list + two debug runs, got sf=%d disp=%d", gotSF, gotDisp)
	}

	// 4. 设备返回 Usage 错误必须拦截并使缓存失效，后续重试重新拉取最新映射
	mu.Lock()
	rejectTap = true
	mu.Unlock()
	if ctrl2.Click(50, 60) {
		t.Fatalf("expected Usage error output to fail action")
	}
	if err := ctrl2.lastActionError(); err == nil || !strings.Contains(err.Error(), "Usage:") {
		t.Fatalf("expected Usage rejection error, got %v", err)
	}

	mu.Lock()
	rejectTap = false
	mu.Unlock()
	if !ctrl2.Click(50, 60) {
		t.Fatalf("ctrl2.Click after invalidation failed: %v", ctrl2.lastActionError())
	}
	mu.Lock()
	gotSF, gotDisp = sfCalls, dispCalls
	mu.Unlock()
	if gotSF != 2 || gotDisp != 2 {
		t.Fatalf("expected cache invalidation to re-query sf & display (2/2), got %d/%d", gotSF, gotDisp)
	}
}
