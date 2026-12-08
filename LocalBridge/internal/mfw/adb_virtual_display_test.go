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
		if _, _, _, err := captureAdbVirtualDisplayPNG("adb", "127.0.0.1:5555", invalidID); err == nil {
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

	// 并发第二次虚拟屏截图应立即返回 ErrScreencapBusy
	_, errBusy := cm.Screencap(&ScreencapRequest{
		ControllerID:     "adb-1",
		VirtualDisplayID: "11529215048918000950",
	})
	if !errors.Is(errBusy, ErrScreencapBusy) {
		t.Fatalf("expected ErrScreencapBusy, got %v", errBusy)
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

	argsMu.Lock()
	defer argsMu.Unlock()
	wantArgs := []string{"-s", "3B6F71E910B2VUJJ", "exec-out", "screencap", "-p", "-d", "11529215048918000950"}
	if strings.Join(gotArgs, "|") != strings.Join(wantArgs, "|") {
		t.Fatalf("unexpected adb args: got %v, want %v", gotArgs, wantArgs)
	}
}

func TestControllerManagerVirtualDisplayRejectsNonAdbOrBackground(t *testing.T) {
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
		ControllerID:     "adb-offline",
		Background:       true,
		VirtualDisplayID: "123",
	}); err == nil {
		t.Fatalf("expected background virtual display screencap to be rejected")
	}
}
