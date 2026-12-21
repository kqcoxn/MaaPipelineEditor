import { describe, expect, it } from "vitest";
import type { ControllerConnectionRequest } from "@/services/protocols/controllerConnection";
import { sameControllerConnection } from "@/services/protocols/controllerConnection";
import { buildConnectionRequest, defaultConnectionForm, restoreConnectionForm } from "./connectionForm";

export const connections: ControllerConnectionRequest[] = [
  { type: "adb", params: { adb_path: "adb.exe", address: "127.0.0.1:5555", config: "{}", name: "My phone", screencap_methods: ["Encode"], input_methods: ["Maatouch"] } },
  { type: "win32", params: { hwnd: "42", screencap_method: "FramePool", input_method: "SendMessageWithCursorPos", keyboard_method: "Seize" } },
  { type: "win32", params: { hwnd: "", screencap_method: "DXGI_DesktopDup", input_method: "SendMessageWithCursorPos", keyboard_method: "SendMessage" } },
  { type: "playcover", params: { address: "127.0.0.1:1717", uuid: "game.app", name: "Game" } },
  { type: "gamepad", params: { hwnd: "42", gamepad_type: "DualShock4", screencap_method: "FramePool" } },
  { type: "macos", params: { window_id: "42", screencap_method: "ScreenCaptureKit", input_method: "PostToPid" } },
  { type: "ios", params: { udid: "iphone", connection: "WiFi", screencap_methods: ["ScreenshotService"], config: '{"wifi_address":"","shared_control":false,"max_fps":0}' } },
  { type: "linux", params: { socket_path: "", screencap_method: "PipeWire", input_method: "UInput", pw_node_id: 123, use_win32_vk_code: true, uinput_path: "/dev/uinput", uinput_screen_width: 1920, uinput_screen_height: 1080 } },
  { type: "linux", params: { socket_path: "/run/user/1000/wayland-0", screencap_method: "ExtImage", input_method: "Wlr", use_win32_vk_code: false } },
  { type: "linux", params: { socket_path: "", weston_socket_path: "/run/user/1000/weston-0", screencap_method: "Weston", input_method: "None", use_win32_vk_code: false } },
  { type: "browser", params: { mode: "Attach", target_id: "PAGE-1", user_data_dir: "/tmp/chrome", input_method: "Mouse" } },
  { type: "browser", params: { mode: "Endpoint", endpoint: "http://127.0.0.1:9222", target_id: "TAB-2", input_method: "Touch" } },
  { type: "browser", params: { mode: "Launch", url: "https://example.com", headless: true, width: 1280, height: 720, executable: "/usr/bin/chromium", input_method: "Mouse" } },
  { type: "harmonyos", params: { hdc_path: "hdc", serial: "127.0.0.1:5555", screencap_methods: ["SnapshotDisplayAndRecv", "ScreenCap"], input_methods: ["HdcShell"], config: "{}" } },
  { type: "ipc", params: { connection: "ipc://child-session-1", name: "Child Session" } },
  { type: "custom", params: { library_path: "/opt/controllers/libdemo.so", config: '{"port":"COM3"}', name: "Demo" } },
];

describe("controller connection form", () => {
  it.each(connections)("restores all submitted $type parameters without changing them", request => {
    const restored = restoreConnectionForm(defaultConnectionForm("adb"), request);
    expect(buildConnectionRequest(restored)).toEqual(request);
    expect(sameControllerConnection(buildConnectionRequest(restored), request)).toBe(true);
  });

  it("rejects invalid IOS configuration before disconnecting the applied controller", () => {
    const base = { ...defaultConnectionForm("ios"), ios: { udid: "phone", connection: "Auto" as const, screencap_methods: ["ScreenshotService"], config: "{}" } };
    for (const config of ['[]', 'null', '{"max_fps":241}', '{"shared_control":null}', '{"wifi_port":0}', '{"unknown":true}', '{"max_bitrate":18446744073709551616}', '{"max_fps":1.0}', '{"max_fps":1e1}']) {
      expect(buildConnectionRequest({ ...base, ios: { ...base.ios, config } })).toBeNull();
    }
    const config = '{"max_bitrate":18446744073709551615,"max_fps":0,"shared_control":false,"wifi_address":""}';
    expect(buildConnectionRequest({ ...base, ios: { ...base.ios, config } })?.params).toHaveProperty("config", config);
    expect(buildConnectionRequest({ ...base, ios: { ...base.ios, screencap_methods: [] } })).toBeNull();
    expect(buildConnectionRequest({ ...base, ios: { ...base.ios, udid: " " } })).toBeNull();
  });

  it("distinguishes a pending keyboard change from the applied controller", () => {
    const applied = connections[1];
    const form = restoreConnectionForm(defaultConnectionForm("win32"), applied);
    expect(form.customKeyboard).toBe("Seize");
    const edited = buildConnectionRequest({ ...form, customKeyboard: "SendMessage" });
    expect(sameControllerConnection(edited, applied)).toBe(false);
    expect(applied.params).toHaveProperty("keyboard_method", "Seize");
  });

  it("keeps manual ADB fields editable after reconnecting", () => {
    const form = { ...defaultConnectionForm("adb"), manualAdbPath: "adb.exe", manualAddress: "127.0.0.1:5555" };
    const restored = restoreConnectionForm(form, connections[0]);
    expect(restored.manualAdbPath).toBe("adb.exe");
    expect(buildConnectionRequest({ ...restored, manualConfig: '{"touch":true}' })?.params).toHaveProperty("config", '{"touch":true}');
  });

  it("does not depend on property order or discovery metadata", () => {
    const request: ControllerConnectionRequest = { type: "win32", params: { hwnd: "42", screencap_method: "FramePool", input_method: "Seize" } };
    expect(sameControllerConnection(request, { type: "win32", deviceInfo: { window_name: "new title" }, params: { input_method: "Seize", hwnd: "42", screencap_method: "FramePool" } })).toBe(true);
  });

  it("prevents submitting incomplete method selections before disconnecting", () => {
    const adb = restoreConnectionForm(defaultConnectionForm("adb"), connections[0]);
    expect(buildConnectionRequest({ ...adb, customInput: [] })).toBeNull();
    const linux = restoreConnectionForm(defaultConnectionForm("linux"), connections.find(c => c.type === "linux")!);
    expect(buildConnectionRequest({ ...linux, linuxOptions: { ...linux.linuxOptions, pw_node_id: undefined } })).toBeNull();
    const browserBase = defaultConnectionForm("browser");
    expect(buildConnectionRequest(browserBase)).toBeNull();
    expect(buildConnectionRequest({ ...browserBase, browser: { ...browserBase.browser, mode: "Endpoint", target_id: "TAB-1", endpoint: "" } })).toBeNull();
    expect(buildConnectionRequest({ ...browserBase, browser: { ...browserBase.browser, mode: "Launch", url: "https://example.com", width: 1280 } })).toBeNull();
    expect(buildConnectionRequest({ ...browserBase, browser: { ...browserBase.browser, mode: "Launch", url: "https://example.com", width: 1280, height: 20000 } })).toBeNull();
  });
});
