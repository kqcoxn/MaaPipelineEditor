package mfw

import (
	"testing"

	"github.com/MaaXYZ/maa-framework-go/v4/controller/harmonyos"
)

func TestCustomControllerOptionsValidation(t *testing.T) {
	lib, cfg, err := (CustomControllerOptions{LibraryPath: "/tmp/libdemo.so"}).validate()
	if err != nil || lib != "/tmp/libdemo.so" || cfg != "{}" {
		t.Fatalf("unexpected result: lib=%q cfg=%q err=%v", lib, cfg, err)
	}
	if _, _, err := (CustomControllerOptions{LibraryPath: ""}).validate(); err == nil {
		t.Fatal("expected empty library path error")
	}
	if _, _, err := (CustomControllerOptions{LibraryPath: "/tmp/libdemo.so", Config: "[]"}).validate(); err == nil {
		t.Fatal("expected non-object config error")
	}
}

func TestHarmonyOSControllerOptionsNativeParams(t *testing.T) {
	hdc, serial, sc, in, cfg, err := (HarmonyOSControllerOptions{
		Serial:           "127.0.0.1:5555",
		ScreencapMethods: []string{"SnapshotDisplayAndRecv", "ScreenCap"},
		InputMethods:     []string{"HdcShell"},
	}).nativeParams()
	if err != nil {
		t.Fatalf("nativeParams failed: %v", err)
	}
	if hdc != "hdc" || serial != "127.0.0.1:5555" || sc != harmonyos.ScreencapAll || in != harmonyos.InputHdcShell || cfg != "" {
		t.Fatalf("unexpected params: hdc=%q serial=%q sc=%v in=%v cfg=%q", hdc, serial, sc, in, cfg)
	}
	if _, _, _, _, _, err := (HarmonyOSControllerOptions{ScreencapMethods: []string{"Unknown"}}).nativeParams(); err == nil {
		t.Fatal("expected unknown screencap method error")
	}
}

func TestIPCControllerOptionsValidation(t *testing.T) {
	conn, err := (IPCControllerOptions{Connection: "ipc://demo"}).validate()
	if err != nil || conn != "ipc://demo" {
		t.Fatalf("unexpected ipc result: conn=%q err=%v", conn, err)
	}
	if _, err := (IPCControllerOptions{Connection: "  "}).validate(); err == nil {
		t.Fatal("expected empty connection error")
	}
}
