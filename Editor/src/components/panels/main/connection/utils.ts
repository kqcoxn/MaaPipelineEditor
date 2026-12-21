import type { ControllerTab } from "./connectionForm";
export { detectPlatform } from "@/utils/platform";

// 平台对应的可用连接类型
export const PLATFORM_TABS: Record<
  "windows" | "macos" | "linux",
  ControllerTab[]
> = {
  windows: ["adb", "ios", "win32", "gamepad", "browser", "harmonyos", "ipc", "custom"],
  macos: ["adb", "ios", "macos", "playcover", "browser", "harmonyos", "ipc", "custom"],
  linux: ["adb", "ios", "linux", "browser", "harmonyos", "ipc", "custom"],
};

// macOS 默认方法配置
export const MACOS_DEFAULT_METHODS = {
  screencap: ["ScreenCaptureKit"],
  input: ["GlobalEvent", "PostToPid", "Gesture"],
};
