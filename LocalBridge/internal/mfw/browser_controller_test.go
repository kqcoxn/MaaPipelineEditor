package mfw

import (
	"testing"

	"github.com/MaaXYZ/maa-framework-go/v4/controller/browser"
)

func TestBrowserControllerOptionsValidation(t *testing.T) {
	t.Run("Attach requires target_id and defaults to Mouse", func(t *testing.T) {
		targetID, conn, input, err := (BrowserControllerOptions{
			Mode:        "Attach",
			TargetID:    "PAGE-1",
			UserDataDir: "/tmp/chrome-profile",
		}).nativeParams()
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if targetID != "PAGE-1" || conn.Mode != browser.ConnectionAttach || conn.UserDataDir != "/tmp/chrome-profile" || input != browser.InputMouse {
			t.Fatalf("unexpected params: target=%q conn=%+v input=%v", targetID, conn, input)
		}

		if _, _, _, err := (BrowserControllerOptions{Mode: "Attach"}).nativeParams(); err == nil {
			t.Fatal("expected error when Attach target_id is empty")
		}
	})

	t.Run("Endpoint requires endpoint and target_id", func(t *testing.T) {
		targetID, conn, input, err := (BrowserControllerOptions{
			Mode:        "Endpoint",
			Endpoint:    "http://127.0.0.1:9222",
			TargetID:    "TAB-2",
			InputMethod: "Touch",
		}).nativeParams()
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if targetID != "TAB-2" || conn.Mode != browser.ConnectionEndpoint || conn.Endpoint != "http://127.0.0.1:9222" || input != browser.InputTouch {
			t.Fatalf("unexpected params: target=%q conn=%+v input=%v", targetID, conn, input)
		}

		if _, err := (BrowserControllerOptions{Mode: "Endpoint"}).buildConnection(true); err == nil {
			t.Fatal("expected error when Endpoint address is empty")
		}
	})

	t.Run("Launch requires url, forbids target_id, and validates paired viewport", func(t *testing.T) {
		targetID, conn, input, err := (BrowserControllerOptions{
			Mode:       "Launch",
			URL:        "https://example.com",
			Headless:   true,
			Width:      1280,
			Height:     720,
			Executable: "/usr/bin/chromium",
		}).nativeParams()
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if targetID != "" || conn.Mode != browser.ConnectionLaunch || !conn.Headless || conn.Width != 1280 || conn.Height != 720 || input != browser.InputMouse {
			t.Fatalf("unexpected params: target=%q conn=%+v input=%v", targetID, conn, input)
		}

		for _, invalid := range []BrowserControllerOptions{
			{Mode: "Launch"},
			{Mode: "Launch", URL: "https://example.com", TargetID: "TAB-1"},
			{Mode: "Launch", URL: "https://example.com", Width: 1280},
			{Mode: "Launch", URL: "https://example.com", Width: 1280, Height: 20000},
			{Mode: "Unknown", TargetID: "TAB-1"},
			{Mode: "Attach", TargetID: "TAB-1", InputMethod: "Invalid"},
			{Mode: "Attach", TargetID: "TAB\x001"},
		} {
			if _, _, _, err := invalid.nativeParams(); err == nil {
				t.Fatalf("expected validation error for %+v", invalid)
			}
		}

		if _, err := (BrowserControllerOptions{Mode: "Launch"}).buildConnection(true); err == nil {
			t.Fatal("expected Launch discovery rejection")
		}
	})
}
