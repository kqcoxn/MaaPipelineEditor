package mfw

import (
	"context"
	"errors"
	"image"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/logger"
)

type virtualDisplayBaseProbe struct {
	maa.BlankController
	mu           sync.Mutex
	clicks       [][2]int32
	keyDowns     []int32
	baseCaptures int
}

func (p *virtualDisplayBaseProbe) GetFeature() maa.ControllerFeature {
	return maa.ControllerFeatureNoScalingTouchPoints
}

func (p *virtualDisplayBaseProbe) Screencap() (image.Image, bool) {
	p.mu.Lock()
	p.baseCaptures++
	p.mu.Unlock()
	return image.NewRGBA(image.Rect(0, 0, 1080, 2400)), true
}

func (p *virtualDisplayBaseProbe) Click(x, y int32) bool {
	p.mu.Lock()
	p.clicks = append(p.clicks, [2]int32{x, y})
	p.mu.Unlock()
	return true
}

func (p *virtualDisplayBaseProbe) KeyDown(keycode int32) bool {
	p.mu.Lock()
	p.keyDowns = append(p.keyDowns, keycode)
	p.mu.Unlock()
	return true
}

func TestNativeVirtualDisplayControllerDebugFlow(t *testing.T) {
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

	origRunner := adbCommandRunner
	origAcquire := acquireAdbProcess
	t.Cleanup(func() {
		adbCommandRunner = origRunner
		acquireAdbProcess = origAcquire
	})
	acquireAdbProcess = func(string) func() { return func() {} }

	baseProbe := &virtualDisplayBaseProbe{}
	baseCtrl, err := maa.NewCustomController(baseProbe)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := DestroyController(baseCtrl); err != nil {
			t.Errorf("destroy base controller: %v", err)
		}
	})
	if job, err := baseCtrl.PostConnect(); err != nil || !job.Wait().Success() {
		t.Fatalf("connect base controller failed: %v", err)
	}

	cm := NewControllerManager()
	cm.controllers["adb-1"] = &ControllerInfo{
		ControllerID: "adb-1",
		Type:         "ADB",
		Controller:   baseCtrl,
		Connected:    true,
		UUID:         "adb-uuid-1",
		adbPath:      "adb.exe",
		address:      "127.0.0.1:5555",
	}

	// 虚拟屏原始分辨率为 1920x1080（与主屏 1080x2400 不同），全局短边 720 缩放后为 1280x720（比例 1.5x）
	virtualPNG := makeTestPNG(t, 1920, 1080)
	var mu sync.Mutex
	var recordedArgs [][]string
	failVirtual := false
	adbCommandRunner = func(ctx context.Context, adbPath string, args []string, maxStdout, maxStderr int) (adbCommandOutput, error) {
		mu.Lock()
		recordedArgs = append(recordedArgs, append([]string(nil), args...))
		shouldFail := failVirtual
		mu.Unlock()

		joined := strings.Join(args, " ")
		switch {
		case strings.Contains(joined, "exec-out screencap"):
			if shouldFail {
				return adbCommandOutput{stderr: []byte("display removed")}, errors.New("exit status 1")
			}
			return adbCommandOutput{stdout: virtualPNG}, nil
		case strings.Contains(joined, "dumpsys SurfaceFlinger"):
			return adbCommandOutput{stdout: []byte(sampleAndroid15SurfaceFlinger)}, nil
		case strings.Contains(joined, "dumpsys display"):
			return adbCommandOutput{stdout: []byte(sampleAndroid15DumpsysDisplay)}, nil
		default:
			return adbCommandOutput{}, nil
		}
	}

	vdHandle, err := cm.NewAdbVirtualDisplayController("adb-1", "11529215049089046592")
	if err != nil {
		t.Fatalf("NewAdbVirtualDisplayController failed: %v", err)
	}
	vdDestroyed := false
	t.Cleanup(func() {
		if !vdDestroyed {
			_ = DestroyController(vdHandle.Controller)
		}
	})

	res := ScreenshotResolution{TargetShortSide: 720}
	if err := ApplyScreenshotResolution(baseCtrl, res); err != nil {
		t.Fatalf("ApplyScreenshotResolution(base): %v", err)
	}
	if err := ApplyScreenshotResolution(vdHandle.Controller, res); err != nil {
		t.Fatalf("ApplyScreenshotResolution(vd): %v", err)
	}

	resource, err := maa.NewResource()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = resource.Destroy() })

	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "pipeline"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "pipeline", "main.json"), []byte(`{"Entry":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if job, err := resource.PostBundle(root); err != nil || !job.Wait().Success() {
		t.Fatalf("load bundle failed: %v", err)
	}

	adapter := NewMaaFWAdapter()
	t.Cleanup(adapter.Destroy)
	adapter.SetController(vdHandle.Controller, "ADB", "adb-uuid-1")
	adapter.SetBorrowedResource(resource)
	if err := adapter.InitTasker(); err != nil {
		t.Fatalf("InitTasker failed: %v", err)
	}

	cached, err := vdHandle.Controller.CacheImage()
	if err != nil || cached == nil {
		t.Fatalf("CacheImage failed: %v", err)
	}
	if cached.Bounds().Dx() != 1280 || cached.Bounds().Dy() != 720 {
		t.Fatalf("expected scaled virtual display 1280x720, got %v", cached.Bounds())
	}

	// 1. 仅识别/无动作模式不应触发底层物理屏截图，也不应触发 dumpsys display
	job, err := adapter.RunTask("Entry", `{"Entry":{"recognition":"DirectHit","action":"DoNothing","post_delay":0}}`)
	if err != nil || !job.Success() {
		t.Fatalf("DoNothing task failed: %v", err)
	}
	baseProbe.mu.Lock()
	if baseProbe.baseCaptures != 0 {
		t.Fatalf("expected 0 base captures during DoNothing, got %d", baseProbe.baseCaptures)
	}
	baseProbe.mu.Unlock()

	// 2. Click 坐标应从 1280x720 自动按虚拟屏原始分辨率 1920x1080 还原为 (480, 270)，
	//    经 input -d 138 tap 480 270 定向虚拟屏，不触碰底层物理屏控制器
	job, err = adapter.RunTask("ClickNode", `{"ClickNode":{"recognition":"DirectHit","action":{"type":"Click","param":{"target":[320,180,1,1]}},"post_delay":0}}`)
	if err != nil || !job.Success() {
		t.Fatalf("Click task failed: %v", err)
	}
	// 3. Swipe 与 LongPress 也应按虚拟屏原生坐标定向到 display 138，且不触碰主屏
	job, err = adapter.RunTask("SwipeNode", `{"SwipeNode":{"recognition":"DirectHit","action":{"type":"Swipe","param":{"begin":[100,200,1,1],"end":[300,400,1,1],"duration":200}},"post_delay":0}}`)
	if err != nil || !job.Success() {
		t.Fatalf("Swipe task failed: %v", err)
	}
	job, err = adapter.RunTask("LongPressNode", `{"LongPressNode":{"recognition":"DirectHit","action":{"type":"LongPress","param":{"target":[200,100,1,1],"duration":200}},"post_delay":0}}`)
	if err != nil || !job.Success() {
		t.Fatalf("LongPress task failed: %v", err)
	}
	job, err = adapter.RunTask("ClickKeyNode", `{"ClickKeyNode":{"recognition":"DirectHit","action":{"type":"ClickKey","param":{"key":[4]}},"post_delay":0}}`)
	if err != nil || !job.Success() {
		t.Fatalf("ClickKey task failed: %v", err)
	}
	job, err = adapter.RunTask("InputTextNode", `{"InputTextNode":{"recognition":"DirectHit","action":{"type":"InputText","param":{"input_text":"hello world"}},"post_delay":0}}`)
	if err != nil || !job.Success() {
		t.Fatalf("InputText task failed: %v", err)
	}
	if tdJob, err := vdHandle.Controller.PostTouchDown(0, 200, 100, 1); err != nil || !tdJob.Wait().Success() {
		t.Fatalf("PostTouchDown failed: %v", err)
	}
	if tmJob, err := vdHandle.Controller.PostTouchMove(0, 240, 140, 1); err != nil || !tmJob.Wait().Success() {
		t.Fatalf("PostTouchMove failed: %v", err)
	}
	if tuJob, err := vdHandle.Controller.PostTouchUp(0); err != nil || !tuJob.Wait().Success() {
		t.Fatalf("PostTouchUp failed: %v", err)
	}

	baseProbe.mu.Lock()
	if len(baseProbe.clicks) != 0 || baseProbe.baseCaptures != 0 {
		t.Fatalf("virtual display actions must not hit base controller: clicks=%v captures=%d", baseProbe.clicks, baseProbe.baseCaptures)
	}
	baseProbe.mu.Unlock()

	// 4. KeyDown / LongPressKey 必须被拦截失败并记录 LastActionError，不转发给主屏
	keyJob, err := vdHandle.Controller.PostKeyDown(4)
	if err != nil {
		t.Fatalf("PostKeyDown error: %v", err)
	}
	keyJob.Wait()
	if keyJob.Success() {
		t.Fatalf("expected KeyDown to be rejected in pure adb virtual display mode")
	}
	if actErr := vdHandle.LastActionError(); actErr == nil || !strings.Contains(actErr.Error(), "KeyDown/KeyUp") {
		t.Fatalf("expected LastActionError for KeyDown, got %v", actErr)
	}
	baseProbe.mu.Lock()
	if len(baseProbe.keyDowns) != 0 {
		t.Fatalf("KeyDown must not forward to base controller: %v", baseProbe.keyDowns)
	}
	baseProbe.mu.Unlock()

	// 5. 虚拟屏失效时，LastScreencapError 应记录清晰错误原因
	mu.Lock()
	failVirtual = true
	mu.Unlock()
	scJob, err := vdHandle.Controller.PostScreencap()
	if err != nil {
		t.Fatalf("PostScreencap error: %v", err)
	}
	scJob.Wait()
	if scJob.Success() {
		t.Fatalf("expected screencap failure when virtual display fails")
	}
	if lastErr := vdHandle.LastScreencapError(); lastErr == nil || !strings.Contains(lastErr.Error(), "display removed") {
		t.Fatalf("expected detailed LastScreencapError, got %v", lastErr)
	}

	// 6. 销毁临时虚拟屏控制器不得影响底层共享控制器
	adapter.Destroy()
	if err := DestroyController(vdHandle.Controller); err != nil {
		t.Fatalf("destroy virtual display controller failed: %v", err)
	}
	vdDestroyed = true
	if !baseCtrl.Connected() {
		t.Fatalf("base controller should remain connected after releasing wrapper")
	}

	mu.Lock()
	defer mu.Unlock()
	var lines []string
	for _, a := range recordedArgs {
		lines = append(lines, strings.Join(a, " "))
	}
	joinedAll := strings.Join(lines, "\n")
	for _, want := range []string{
		"-s 127.0.0.1:5555 exec-out screencap -p -d 11529215049089046592",
		"-s 127.0.0.1:5555 shell input -d 138 tap 480 270",
		"-s 127.0.0.1:5555 shell input -d 138 swipe 150 300 450 600 200",
		"-s 127.0.0.1:5555 shell input -d 138 keyevent 4",
		"-s 127.0.0.1:5555 shell input -d 138 text 'hello%sworld'",
		"-s 127.0.0.1:5555 shell input -d 138 motionevent DOWN 300 150",
		"-s 127.0.0.1:5555 shell input -d 138 motionevent MOVE 360 210",
		"-s 127.0.0.1:5555 shell input -d 138 motionevent UP 360 210",
	} {
		if !strings.Contains(joinedAll, want) {
			t.Fatalf("missing expected adb call %q in:\n%s", want, joinedAll)
		}
	}
}
