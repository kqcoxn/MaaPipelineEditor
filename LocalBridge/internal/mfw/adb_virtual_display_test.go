package mfw

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/png"
	"strings"
	"sync"
	"testing"
	"time"
)

func makeTestPNG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	img.Set(0, 0, color.NRGBA{R: 12, G: 34, B: 56, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode test png: %v", err)
	}
	return buf.Bytes()
}

func TestParseSurfaceFlingerVirtualDisplays(t *testing.T) {
	sample := `
Display 4619827677550801152 (HWC display 0): port=0 pnpId=QCM displayName="Built-in Screen"
  isVirtual=false
  activeMode=DisplayMode{id=0, resolution=1264x2780, vsyncRate=120.00 Hz}
Display 11529215048918000950 (virtual):
  name="GameVirtual"
  activeMode=DisplayMode{id=0, hwcId=0, resolution=1280x720, vsyncRate=60.00 Hz}
Display 11529215048918000951 (HWC display 2):
  isVirtual=true
  displayName="GameVirtual"
  displayWidth=1920
  displayHeight=1080
Virtual Display 11529215048918000952:
  layerStack=3
`

	displays, err := parseSurfaceFlingerVirtualDisplays(sample)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(displays) != 3 {
		t.Fatalf("expected 3 virtual displays, got %d: %+v", len(displays), displays)
	}

	// 验证超过 JS 安全整数 (2^53) 的 ID 保持精确十进制字符串
	if displays[0].ID != "11529215048918000950" || displays[0].Name != "GameVirtual" || displays[0].Width != 1280 || displays[0].Height != 720 {
		t.Fatalf("unexpected first display: %+v", displays[0])
	}
	if displays[1].ID != "11529215048918000951" || displays[1].Name != "GameVirtual" || displays[1].Width != 1920 || displays[1].Height != 1080 {
		t.Fatalf("unexpected second display: %+v", displays[1])
	}
	// 无名称且无尺寸的虚拟屏也应保留，避免误滤合法目标
	if displays[2].ID != "11529215048918000952" || displays[2].Name != "" || displays[2].Width != 0 || displays[2].Height != 0 {
		t.Fatalf("unexpected third display: %+v", displays[2])
	}
}

func TestParseSurfaceFlingerFullDumpMergesCompositionSize(t *testing.T) {
	// Android 15 真实输出结构：Virtual Display 块仅含名称，分辨率在 Composition Display State 块中
	sample := `
Display 4630946652107814787
    connectionType=Internal
    activeMode={id=2, hwcId=2, resolution=1264x2780}
Virtual Display 11529215047107365983
    name="MaaWH-VD"
    powerMode=On
Virtual Display 11529215049089046592
    name="HeadlessAndroid"
    powerMode=On
Display 4630946652107814787 (physical, "")
   Composition Display State:
   displaySpace=ProjectionSpace{bounds=Rect(0, 0, 1264, 2780)}
Display 11529215047107365983 (virtual, "MaaWH-VD")
   Composition Display State:
   layerStackSpace=ProjectionSpace{bounds=Rect(0, 0, 1280, 720), content=Rect(0, 0, 1280, 720)}
   Composition RenderSurface State:
   size=[1280 720] ANativeWindow=0x1
  - Output Layer 0x1(FakeLayer)
      size=[100 100]
Display 11529215049089046592 (virtual, "HeadlessAndroid")
   Composition Display State:
   layerStackSpace=ProjectionSpace{bounds=Rect(0, 0, 1920, 1080), content=Rect(0, 0, 1920, 1080)}
`
	displays, err := parseSurfaceFlingerVirtualDisplays(sample)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(displays) != 2 {
		t.Fatalf("expected 2 merged virtual displays, got %d: %+v", len(displays), displays)
	}
	if displays[0] != (AdbVirtualDisplayInfo{ID: "11529215047107365983", Name: "MaaWH-VD", Width: 1280, Height: 720}) {
		t.Fatalf("unexpected first display: %+v", displays[0])
	}
	if displays[1] != (AdbVirtualDisplayInfo{ID: "11529215049089046592", Name: "HeadlessAndroid", Width: 1920, Height: 1080}) {
		t.Fatalf("unexpected second display: %+v", displays[1])
	}
}

func TestParseSurfaceFlingerSectionBoundaryAndQuotedValues(t *testing.T) {
	sample := `
Virtual Display 11529215047107365983
    name="Game isVirtual=false size=100x200"
    activeMode 12 60 Hz
    resolution=1280x720
SurfaceFlinger global state:
    isVirtual=false
    size=[999 999]
Virtual Display 11529215047107365984
    powerMode=On
Allocated buffers:
    name="com.android.systemui"
    isVirtual=false
    width=800
    height=600
`
	displays, err := parseSurfaceFlingerVirtualDisplays(sample)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(displays) != 2 {
		t.Fatalf("expected 2 virtual displays, got %d: %+v", len(displays), displays)
	}
	if displays[0] != (AdbVirtualDisplayInfo{
		ID:     "11529215047107365983",
		Name:   "Game isVirtual=false size=100x200",
		Width:  1280,
		Height: 720,
	}) {
		t.Fatalf("unexpected first display: %+v", displays[0])
	}
	if displays[1] != (AdbVirtualDisplayInfo{ID: "11529215047107365984"}) {
		t.Fatalf("unexpected second display (leaked section data): %+v", displays[1])
	}
}

func TestListAdbVirtualDisplaysFallbackOnTruncateOrTimeout(t *testing.T) {
	origRunner, origAcquire := adbCommandRunner, acquireAdbProcess
	defer func() {
		adbCommandRunner, acquireAdbProcess = origRunner, origAcquire
	}()
	acquireAdbProcess = func(string) func() { return func() {} }

	fallbackOutput := []byte("Virtual Display 11529215047107365983\n  name=\"FallbackVD\"\n")

	for _, tc := range []struct {
		name           string
		firstOut       adbCommandOutput
		firstErr       error
		expectFallback bool
	}{
		{
			name:           "truncated",
			firstOut:       adbCommandOutput{stdoutTruncated: true},
			firstErr:       errors.New("killed"),
			expectFallback: true,
		},
		{
			name:           "timeout",
			firstErr:       context.DeadlineExceeded,
			expectFallback: true,
		},
		{
			name:           "normalError",
			firstOut:       adbCommandOutput{stderr: []byte("device offline")},
			firstErr:       errors.New("exit status 1"),
			expectFallback: false,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls [][]string
			adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
				calls = append(calls, append([]string(nil), args...))
				if len(calls) == 1 {
					return tc.firstOut, tc.firstErr
				}
				return adbCommandOutput{stdout: fallbackOutput}, nil
			}

			displays, err := listAdbVirtualDisplays("adb", "127.0.0.1:5555")
			if !tc.expectFallback {
				if err == nil || len(calls) != 1 {
					t.Fatalf("expected single failed call, got err=%v calls=%v", err, calls)
				}
				return
			}
			if err != nil {
				t.Fatalf("expected fallback to succeed, got err: %v", err)
			}
			if len(calls) != 2 || calls[1][len(calls[1])-1] != "--displays" {
				t.Fatalf("expected fallback to --displays, got calls: %v", calls)
			}
			if len(displays) != 1 || displays[0].Name != "FallbackVD" {
				t.Fatalf("unexpected fallback displays: %+v", displays)
			}
		})
	}
}

func TestParseSurfaceFlingerVirtualDisplaysPhysicalOnlyAndInvalid(t *testing.T) {
	physicalOnly := `
Display 4619827677550801152 (HWC display 0): displayName="Built-in Screen"
  resolution=1080x2400
`
	displays, err := parseSurfaceFlingerVirtualDisplays(physicalOnly)
	if err != nil {
		t.Fatalf("physical-only output should succeed with empty slice, got err: %v", err)
	}
	if len(displays) != 0 {
		t.Fatalf("expected 0 virtual displays, got %+v", displays)
	}

	for _, bad := range []string{"", "   \n ", "Permission Denial: can't dump SurfaceFlinger"} {
		if _, err := parseSurfaceFlingerVirtualDisplays(bad); err == nil {
			t.Fatalf("expected error for output %q, got nil", bad)
		}
	}
}

func TestVirtualDisplayIDValidationAndPNGChecks(t *testing.T) {
	origRunner := adbCommandRunner
	defer func() { adbCommandRunner = origRunner }()

	called := false
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		called = true
		return adbCommandOutput{}, nil
	}

	for _, invalidID := range []string{"", " 123", "123 ", "-1", "123;id", "0x10", strings.Repeat("9", maxVirtualDisplayIDLength+1)} {
		if _, _, err := captureAdbVirtualDisplayPNG("adb", "127.0.0.1:5555", invalidID, nil, 0); err == nil {
			t.Fatalf("expected invalid display id %q to fail", invalidID)
		}
	}
	if called {
		t.Fatalf("adb command should not be executed for invalid display IDs")
	}

	// 截断损坏的 PNG 必须校验失败
	validPNG := makeTestPNG(t, 16, 9)
	if _, _, err := validatePNGBytes(validPNG[:len(validPNG)/2]); err == nil {
		t.Fatalf("expected truncated PNG to fail validation")
	}
	if _, _, err := validatePNGBytes([]byte("Failed to take screenshot. Status: -2")); err == nil {
		t.Fatalf("expected non-PNG output to fail validation")
	}
}

func TestVirtualDisplayResolutionScalingAndProcessGuard(t *testing.T) {
	origRunner, origAcquire := adbCommandRunner, acquireAdbProcess
	defer func() {
		adbCommandRunner, acquireAdbProcess = origRunner, origAcquire
	}()

	var acquireCount, releaseCount int
	acquireAdbProcess = func(path string) func() {
		acquireCount++
		return func() { releaseCount++ }
	}
	png1080p := makeTestPNG(t, 1920, 1080)
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		return adbCommandOutput{stdout: png1080p}, nil
	}

	// 短边 720 缩放：1920x1080 -> 1280x720
	scaled, geom, err := captureAdbVirtualDisplayPNG("adb", "127.0.0.1:5555", "11529215048918000950", &ScreenshotResolution{TargetShortSide: 720}, 0)
	if err != nil || geom.RawWidth != 1920 || geom.RawHeight != 1080 || geom.ScaledWidth != 1280 || geom.ScaledHeight != 720 {
		t.Fatalf("expected raw 1920x1080 scaled 1280x720, got geom=%+v err=%v", geom, err)
	}
	if dw, dh, err := validatePNGBytes(scaled); err != nil || dw != 1280 || dh != 720 {
		t.Fatalf("scaled png invalid: %dx%d err=%v", dw, dh, err)
	}

	// 原始尺寸模式应零重编码直接返回原字节
	rawOut, geom, err := captureAdbVirtualDisplayPNG("adb", "127.0.0.1:5555", "11529215048918000950", &ScreenshotResolution{UseRawSize: true}, 0)
	if err != nil || geom.RawWidth != 1920 || geom.RawHeight != 1080 || geom.ScaledWidth != 1920 || geom.ScaledHeight != 1080 || !bytes.Equal(rawOut, png1080p) {
		t.Fatalf("expected raw passthrough 1920x1080, got geom=%+v err=%v", geom, err)
	}

	// Expand 参考分辨率：[1280, 720] 对 1080x1920 -> 1280x2276
	tw, th := resolveScreenshotTargetSize(1080, 1920, &ScreenshotResolution{TargetExpand: [2]int32{1280, 720}}, 0)
	if tw != 1280 || th != 2276 {
		t.Fatalf("unexpected expand target: %dx%d", tw, th)
	}

	if acquireCount != 2 || releaseCount != 2 {
		t.Fatalf("expected adbprocess acquire/release balanced (2/2), got %d/%d", acquireCount, releaseCount)
	}
}

func TestControllerManagerVirtualDisplayScreencapIsolationAndBusy(t *testing.T) {
	origRunner := adbCommandRunner
	defer func() { adbCommandRunner = origRunner }()

	cm := NewControllerManager()
	info := &ControllerInfo{
		ControllerID: "adb-1",
		Type:         "ADB",
		Connected:    true,
		adbPath:      `D:\Tools\adb\adb.exe`,
		address:      "3B6F71E910B2VUJJ",
	}
	cm.controllers["adb-1"] = info

	// 验证内部连接元数据不经 JSON 序列化暴露
	encodedInfo, err := json.Marshal(info)
	if err != nil {
		t.Fatalf("marshal controller info: %v", err)
	}
	if strings.Contains(string(encodedInfo), "3B6F71E910B2VUJJ") || strings.Contains(string(encodedInfo), "adb.exe") {
		t.Fatalf("internal adb metadata leaked in json: %s", string(encodedInfo))
	}

	// 模拟后台物理屏截图正占用 screenshotGate，虚拟屏截图绝不能 takeover 该帧
	bgFlight, ok := info.screenshotGate.beginBackground()
	if !ok {
		t.Fatalf("failed to start background flight")
	}
	defer info.screenshotGate.finishBackground(bgFlight, screenshotCaptureOutcome{failure: "physical"})

	expectedPNG := makeTestPNG(t, 128, 72)
	started := make(chan struct{})
	release := make(chan struct{})
	var gotArgs []string
	var argsMu sync.Mutex

	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		argsMu.Lock()
		gotArgs = append([]string(nil), args...)
		argsMu.Unlock()
		close(started)
		<-release
		return adbCommandOutput{stdout: expectedPNG}, nil
	}

	var wg sync.WaitGroup
	var res1 *ScreencapResult
	var err1 error
	wg.Add(1)
	go func() {
		defer wg.Done()
		res1, err1 = cm.Screencap(&ScreencapRequest{
			ControllerID:     "adb-1",
			VirtualDisplayID: "11529215048918000950",
		})
	}()

	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatalf("virtual display screencap did not start while background gate was active")
	}

	// 并发第二次主动虚拟屏截图应立即返回 ErrScreencapBusy
	_, errBusy := cm.Screencap(&ScreencapRequest{
		ControllerID:     "adb-1",
		VirtualDisplayID: "11529215048918000950",
	})
	if !errors.Is(errBusy, ErrScreencapBusy) {
		t.Fatalf("expected ErrScreencapBusy, got %v", errBusy)
	}

	// 并发后台虚拟屏截图应立即返回 ErrScreencapSkipped（不阻塞、不报错）
	_, errSkipped := cm.Screencap(&ScreencapRequest{
		ControllerID:     "adb-1",
		Background:       true,
		VirtualDisplayID: "11529215048918000950",
	})
	if !errors.Is(errSkipped, ErrScreencapSkipped) {
		t.Fatalf("expected ErrScreencapSkipped, got %v", errSkipped)
	}

	close(release)
	wg.Wait()

	if err1 != nil {
		t.Fatalf("virtual display screencap failed: %v", err1)
	}
	if !res1.Success || res1.Width != 128 || res1.Height != 72 {
		t.Fatalf("unexpected screencap result: %+v", res1)
	}
	wantDataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(expectedPNG)
	if res1.ImageData != wantDataURL {
		t.Fatalf("expected original PNG bytes encoded directly without re-encoding")
	}

	// 锁空闲后，后台虚拟屏截图应正常成功（供 MPE Recorder 实时画面轮询使用）
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		return adbCommandOutput{stdout: expectedPNG}, nil
	}
	resBg, errBg := cm.Screencap(&ScreencapRequest{
		ControllerID:     "adb-1",
		Background:       true,
		VirtualDisplayID: "11529215048918000950",
	})
	if errBg != nil || !resBg.Success || resBg.Width != 128 || resBg.Height != 72 {
		t.Fatalf("expected background virtual display screencap to succeed, got res=%+v err=%v", resBg, errBg)
	}

	argsMu.Lock()
	defer argsMu.Unlock()
	wantArgs := []string{"-s", "3B6F71E910B2VUJJ", "exec-out", "screencap", "-p", "-d", "11529215048918000950"}
	if strings.Join(gotArgs, "|") != strings.Join(wantArgs, "|") {
		t.Fatalf("unexpected adb args: got %v, want %v", gotArgs, wantArgs)
	}
}

func TestControllerManagerVirtualDisplayRejectsNonAdbOrOffline(t *testing.T) {
	cm := NewControllerManager()
	cm.controllers["win32-1"] = &ControllerInfo{
		ControllerID: "win32-1",
		Type:         "Win32",
		Connected:    true,
	}
	cm.controllers["adb-offline"] = &ControllerInfo{
		ControllerID: "adb-offline",
		Type:         "ADB",
		Connected:    false,
		adbPath:      "adb",
		address:      "127.0.0.1:5555",
	}

	if _, err := cm.ListAdbVirtualDisplays("win32-1"); err == nil {
		t.Fatalf("expected non-ADB controller to be rejected")
	}
	if _, err := cm.ListAdbVirtualDisplays("adb-offline"); !errors.Is(err, ErrNotConnected) {
		t.Fatalf("expected ErrNotConnected for offline controller, got %v", err)
	}
	if _, err := cm.Screencap(&ScreencapRequest{
		ControllerID:     "win32-1",
		Background:       true,
		VirtualDisplayID: "123",
	}); err == nil {
		t.Fatalf("expected non-ADB virtual display screencap to be rejected")
	}
	if _, err := cm.Screencap(&ScreencapRequest{
		ControllerID:     "adb-offline",
		Background:       true,
		VirtualDisplayID: "123",
	}); !errors.Is(err, ErrNotConnected) {
		t.Fatalf("expected ErrNotConnected for offline virtual display screencap, got %v", err)
	}
}

func TestControllerManagerClickAdbVirtualDisplayScalingAndGuards(t *testing.T) {
	origRunner := adbCommandRunner
	origAcquire := acquireAdbProcess
	t.Cleanup(func() {
		adbCommandRunner = origRunner
		acquireAdbProcess = origAcquire
	})
	acquireAdbProcess = func(string) func() { return func() {} }

	cm := NewControllerManager()
	cm.controllers["adb-1"] = &ControllerInfo{
		ControllerID: "adb-1",
		Type:         "ADB",
		Connected:    true,
		adbPath:      "adb.exe",
		address:      "3B6F71E910B2VUJJ",
	}

	const sfID = "11529215049185310730"
	// 未截过该虚拟屏时必须拒绝点击
	if err := cm.ClickAdbVirtualDisplay(context.Background(), "adb-1", sfID, 100, 200, 1280, 720); err == nil {
		t.Fatalf("expected click before screencap to fail")
	}

	raw1080 := makeTestPNG(t, 1920, 1080)
	var recordedTapArgs []string
	failTap := false
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		joined := strings.Join(args, " ")
		switch {
		case strings.Contains(joined, "exec-out screencap"):
			return adbCommandOutput{stdout: raw1080}, nil
		case strings.Contains(joined, "dumpsys SurfaceFlinger"):
			return adbCommandOutput{stdout: []byte(`Display 11529215049185310730 (virtual):
  name="MaaWH-VD"
  layerFilter={layerStack=175 isInternal=false}
  bounds=Rect(0, 0, 1920, 1080)
`)}, nil
		case strings.Contains(joined, "dumpsys display"):
			return adbCommandOutput{stdout: []byte(`Logical Displays: size=2
  Display 175:
    mDisplayId=175
    mLayerStack=175
    mDisplayInfo=DisplayInfo{"MaaWH-VD", displayId 175, layerStack 175, real 1920 x 1080, type VIRTUAL}
`)}, nil
		case strings.Contains(joined, "shell input -d"):
			recordedTapArgs = append([]string(nil), args...)
			if failTap {
				return adbCommandOutput{stderr: []byte("Error: failed to inject")}, nil
			}
			return adbCommandOutput{}, nil
		default:
			t.Fatalf("unexpected adb command: %v", args)
			return adbCommandOutput{}, nil
		}
	}

	// 按全局短边 720 截取后台帧（1920x1080 -> 1280x720）
	res, err := cm.Screencap(&ScreencapRequest{
		ControllerID:     "adb-1",
		Background:       true,
		VirtualDisplayID: sfID,
		Resolution:       &ScreenshotResolution{TargetShortSide: 720},
	})
	if err != nil || !res.Success || res.Width != 1280 || res.Height != 720 {
		t.Fatalf("unexpected screencap result: res=%+v err=%v", res, err)
	}
	if lastRes, ok := cm.LastVirtualDisplayResolution("adb-1", sfID); !ok || lastRes.TargetShortSide != 720 {
		t.Fatalf("expected LastVirtualDisplayResolution TargetShortSide=720, got %+v ok=%v", lastRes, ok)
	}

	// 缩略预览（OutputLongSide > 0）与内部原始图像抓取（CustomController.Screencap）均不应污染点击坐标空间
	if _, err := cm.Screencap(&ScreencapRequest{
		ControllerID:     "adb-1",
		Background:       true,
		VirtualDisplayID: sfID,
		OutputLongSide:   400,
	}); err != nil {
		t.Fatalf("thumbnail screencap failed: %v", err)
	}
	if _, err := cm.captureVirtualDisplayImage("adb-1", sfID, nil, true); err != nil {
		t.Fatalf("internal raw captureVirtualDisplayImage failed: %v", err)
	}

	// 尺寸不一致或越界点击应被拦截，不能向设备发送输入
	if err := cm.ClickAdbVirtualDisplay(context.Background(), "adb-1", sfID, 100, 200, 1920, 1080); err == nil {
		t.Fatalf("expected mismatched frame size click to fail")
	}
	if err := cm.ClickAdbVirtualDisplay(context.Background(), "adb-1", sfID, 1280, 200, 1280, 720); err == nil {
		t.Fatalf("expected out-of-range click to fail")
	}
	if len(recordedTapArgs) != 0 {
		t.Fatalf("expected no adb input on rejected clicks, got %v", recordedTapArgs)
	}

	// 1280x720 坐标 (100, 200) -> 1920x1080 原生像素 (150, 300)
	if err := cm.ClickAdbVirtualDisplay(context.Background(), "adb-1", sfID, 100, 200, 1280, 720); err != nil {
		t.Fatalf("ClickAdbVirtualDisplay failed: %v", err)
	}
	wantTap := []string{"-s", "3B6F71E910B2VUJJ", "shell", "input", "-d", "175", "tap", "150", "300"}
	if strings.Join(recordedTapArgs, "|") != strings.Join(wantTap, "|") {
		t.Fatalf("unexpected tap args: got %v, want %v", recordedTapArgs, wantTap)
	}

	// 上下文已取消时应立即返回 context.Canceled 且不误清有效逻辑 ID 缓存
	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := cm.ClickAdbVirtualDisplay(canceledCtx, "adb-1", sfID, 100, 200, 1280, 720); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
	if _, cached := cm.controllers["adb-1"].virtualDisplays.getLogicalID(sfID); !cached {
		t.Fatalf("expected logical ID cache to survive context cancellation")
	}

	// 点击命令被拒时应清理逻辑 ID 缓存
	failTap = true
	if err := cm.ClickAdbVirtualDisplay(context.Background(), "adb-1", sfID, 100, 200, 1280, 720); err == nil {
		t.Fatalf("expected rejected adb input to return error")
	}
	if _, cached := cm.controllers["adb-1"].virtualDisplays.getLogicalID(sfID); cached {
		t.Fatalf("expected logical ID cache to be invalidated on failed tap")
	}
}

func TestVirtualDisplayIDFromControllerOptionsAndCaptureImage(t *testing.T) {
	id, err := VirtualDisplayIDFromControllerOptions(map[string]interface{}{"virtualDisplayId": "11529215048918000950"})
	if err != nil || id != "11529215048918000950" {
		t.Fatalf("got (%q, %v), want valid id", id, err)
	}
	id, err = VirtualDisplayIDFromControllerOptions(map[string]interface{}{"virtual_display_id": "42"})
	if err != nil || id != "42" {
		t.Fatalf("got (%q, %v), want 42", id, err)
	}
	if _, err := VirtualDisplayIDFromControllerOptions(map[string]interface{}{"virtualDisplayId": 123}); err == nil {
		t.Fatalf("expected non-string virtualDisplayId to fail")
	}
	if _, err := VirtualDisplayIDFromControllerOptions(map[string]interface{}{"virtualDisplayId": "12;id"}); err == nil {
		t.Fatalf("expected non-decimal virtualDisplayId to fail")
	}
	if err := ValidateVirtualDisplayID(" 42 "); err == nil {
		t.Fatalf("expected whitespace-padded virtualDisplayId to fail")
	}

	origRunner := adbCommandRunner
	origAcquire := acquireAdbProcess
	t.Cleanup(func() {
		adbCommandRunner = origRunner
		acquireAdbProcess = origAcquire
	})
	acquireAdbProcess = func(string) func() { return func() {} }

	cm := NewControllerManager()
	cm.controllers["adb-1"] = &ControllerInfo{
		ControllerID: "adb-1",
		Type:         "ADB",
		Connected:    true,
		adbPath:      "adb.exe",
		address:      "127.0.0.1:5555",
	}

	raw1080 := makeTestPNG(t, 1920, 1080)
	raw720 := makeTestPNG(t, 1280, 720)
	currentPNG := raw1080
	var gotArgs []string
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		gotArgs = append([]string(nil), args...)
		return adbCommandOutput{stdout: currentPNG}, nil
	}

	res := ScreenshotResolution{TargetShortSide: 720}
	img, err := cm.CaptureImageWithOptions("adb-1", true, &res, "11529215048918000950")
	if err != nil {
		t.Fatalf("CaptureImageWithOptions failed: %v", err)
	}
	if img.Bounds().Dx() != 1280 || img.Bounds().Dy() != 720 {
		t.Fatalf("unexpected resized image bounds: %v", img.Bounds())
	}
	wantArgs := []string{"-s", "127.0.0.1:5555", "exec-out", "screencap", "-p", "-d", "11529215048918000950"}
	if strings.Join(gotArgs, "|") != strings.Join(wantArgs, "|") {
		t.Fatalf("unexpected adb args: got %v, want %v", gotArgs, wantArgs)
	}

	// 原尺寸命中时，CapturePNGWithOptions 应零重编码直出原始 PNG 字节流
	currentPNG = raw720
	gotPNG, bounds, err := cm.CapturePNGWithOptions("adb-1", true, &res, "11529215048918000950")
	if err != nil {
		t.Fatalf("CapturePNGWithOptions (raw match) failed: %v", err)
	}
	if bounds.Dx() != 1280 || bounds.Dy() != 720 || !bytes.Equal(gotPNG, raw720) {
		t.Fatalf("expected raw PNG passthrough 1280x720, got bounds=%v equal=%v", bounds, bytes.Equal(gotPNG, raw720))
	}

	// 需要缩放时，CapturePNGWithOptions 应返回缩放后的有效 PNG
	currentPNG = raw1080
	gotPNG, bounds, err = cm.CapturePNGWithOptions("adb-1", true, &res, "11529215048918000950")
	if err != nil {
		t.Fatalf("CapturePNGWithOptions (resized) failed: %v", err)
	}
	if bounds.Dx() != 1280 || bounds.Dy() != 720 || bytes.Equal(gotPNG, raw1080) {
		t.Fatalf("expected resized PNG 1280x720, got bounds=%v", bounds)
	}
}

func BenchmarkValidatePNG1280x720(b *testing.B) {
	img := image.NewNRGBA(image.Rect(0, 0, 1280, 720))
	for y := 0; y < 720; y++ {
		for x := 0; x < 1280; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: uint8(x), G: uint8(y), B: uint8(x ^ y), A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		b.Fatal(err)
	}
	raw := buf.Bytes()
	b.ResetTimer()
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		w, h, err := validatePNGBytes(raw)
		if err != nil || w != 1280 || h != 720 {
			b.Fatal(err)
		}
	}
}

func BenchmarkParseSurfaceFlingerVirtualDisplays(b *testing.B) {
	sample := strings.Repeat(`Display 4619827677550801152 (HWC display 0): port=0 pnpId=QCM displayName="Built-in Screen"
  isVirtual=false
  powerMode=ON
  activeMode=DisplayMode{id=0, resolution=1264x2780, vsyncRate=120.00 Hz}
  supportedModes=[DisplayMode{id=0, resolution=1264x2780, vsyncRate=120.00 Hz}, DisplayMode{id=1, resolution=1264x2780, vsyncRate=60.00 Hz}]
  colorModes=[NATIVE, SRGB, DISPLAY_P3]
  viewport=Rect(0, 0, 1264, 2780)
`, 3) + `Display 11529215048918000950 (virtual):
  name="GameVirtual"
  activeMode=DisplayMode{id=0, hwcId=0, resolution=1280x720, vsyncRate=60.00 Hz}
  layerStackSpaceRect=Rect(0, 0, 1280, 720)
Display 11529215048918000951 (HWC display 2):
  isVirtual=true
  displayName="GameVirtual"
  displayWidth=1920
  displayHeight=1080
Virtual Display 11529215048918000952:
  layerStack=3
  bounds=Rect(0, 0, 1600, 900)
`
	b.ResetTimer()
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		displays, err := parseSurfaceFlingerVirtualDisplays(sample)
		if err != nil || len(displays) != 3 {
			b.Fatal(err)
		}
	}
}

func BenchmarkEncodePNGDataURL1280x720(b *testing.B) {
	raw := make([]byte, 512*1024)
	b.ResetTimer()
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if len(encodePNGDataURL(raw)) == 0 {
			b.Fatal("empty")
		}
	}
}
