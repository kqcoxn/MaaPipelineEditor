import { create } from "zustand";
import type { ControllerConnectionRequest } from "@/services/protocols/controllerConnection";
import type { AdbVirtualDisplay } from "@/services/protocols/screencapRequests";

export type { AdbVirtualDisplay };

const INITIAL_VIRTUAL_DISPLAY_STATE = {
  adbVirtualDisplays: [] as AdbVirtualDisplay[],
  adbVirtualDisplaysLoaded: false,
  adbVirtualDisplaysLoading: false,
  adbVirtualDisplaysError: null as string | null,
  selectedAdbVirtualDisplayId: null as string | null,
};

/**
 * 设备类型
 */
export type DeviceType =
  | "ios"
  | "adb"
  | "win32"
  | "playcover"
  | "gamepad"
  | "linux"
  | "macos"
  | "browser"
  | "harmonyos"
  | "ipc"
  | "custom"
  | null;

/**
 * 连接状态
 */
export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "failed";

/**
 * ADB 设备信息
 */
export interface IOSDevice {
  udid: string;
  name: string;
  state: string;
  connections: unknown[];
  screencap_methods: string[];
}

export interface AdbDevice {
  adb_path: string;
  address: string;
  name: string;
  screencap_methods: string[];
  input_methods: string[];
  available_screencap_methods?: string[];
  available_input_methods?: string[];
  config: string;
}

/**
 * Win32 窗口信息
 */
export interface Win32Window {
  hwnd: string;
  class_name: string;
  window_name: string;
  screencap_methods: string[];
  input_methods: string[];
}

/**
 * Linux 信息
 */
export interface LinuxCompositor {
  socket_path: string;
  name: string;
}

/**
 * PlayCover 设备信息 (macOS 上运行 iOS 应用)
 */
export interface PlayCoverDevice {
  address: string;
  uuid: string;
  name: string;
}

/**
 * macOS 设备信息
 */
export interface MacOSDevice {
  window_id: string; // CGWindowID
  window_name: string; // 窗口名称
  class_name: string; // 窗口类名
  screencap_methods: string[];
  input_methods: string[];
  name: string; // 显示名称
}

/**
 * Gamepad 设备信息
 */
export interface GamepadDevice {
  hwnd: string; // 窗口句柄(可选,用于截图)
  gamepad_type: "Xbox360" | "DualShock4"; // 手柄类型
  screencap_methods: string[]; // Win32截图方法列表
  name: string; // 显示名称
}

export interface HarmonyOSDevice {
  hdc_path: string;
  serial: string;
  name: string;
  screencap_methods?: string[];
  input_methods?: string[];
  config?: string;
}

export interface BrowserPage {
  target_id: string;
  title: string;
  url: string;
}

export interface BrowserDevice {
  mode: "Attach" | "Launch" | "Endpoint";
  target_id?: string;
  endpoint?: string;
  url?: string;
  name: string;
}

export interface IPCDevice {
  connection: string;
  name: string;
}

export interface CustomControllerDevice {
  library_path: string;
  name: string;
}

/**
 * 设备信息
 */
export type DeviceInfo =
  | Partial<IOSDevice>
  | Partial<AdbDevice>
  | Partial<Win32Window>
  | Partial<PlayCoverDevice>
  | Partial<GamepadDevice>
  | Partial<LinuxCompositor>
  | Partial<MacOSDevice>
  | Partial<BrowserDevice>
  | Partial<HarmonyOSDevice>
  | Partial<IPCDevice>
  | Partial<CustomControllerDevice>
  | null;

/**
 * MaaFramework 状态
 */
interface MFWState {
  // 连接状态
  connectionStatus: ConnectionStatus;
  controllerType: DeviceType;
  controllerId: string | null;
  deviceInfo: DeviceInfo;
  appliedConnection: ControllerConnectionRequest | null;

  // 设备列表
  iosDevices: IOSDevice[];
  iosDiscoveryPending: boolean;
  iosDiscoveryError: string | null;
  iosDiscoveryWarnings: unknown[];
  harmonyosDevices: HarmonyOSDevice[];
  harmonyosDiscoveryPending: boolean;
  harmonyosDiscoveryError: string | null;
  browserPages: BrowserPage[];
  browserDiscoveryPending: boolean;
  browserDiscoveryError: string | null;
  adbDevices: AdbDevice[];
  win32Windows: Win32Window[];
  linuxCompositors: LinuxCompositor[];

  // 当前已连接 ADB 控制器的会话级虚拟屏截图目标（断连/换设备自动清空）
  adbVirtualDisplays: AdbVirtualDisplay[];
  adbVirtualDisplaysLoaded: boolean;
  adbVirtualDisplaysLoading: boolean;
  adbVirtualDisplaysError: string | null;
  selectedAdbVirtualDisplayId: string | null;

  // 错误信息
  errorMessage: string | null;

  // 操作方法
  setConnectionStatus: (status: ConnectionStatus) => void;
  setControllerInfo: (
    type: DeviceType,
    id: string | null,
    info: DeviceInfo,
    appliedConnection?: ControllerConnectionRequest | null,
  ) => void;
  updateDeviceInfo: (info: DeviceInfo) => void;
  updateAdbDevices: (devices: AdbDevice[]) => void;
  updateWin32Windows: (windows: Win32Window[]) => void;
  updateLinuxCompositors: (compositors: LinuxCompositor[]) => void;
  setAdbVirtualDisplayId: (displayId: string | null) => void;
  setAdbVirtualDisplaysState: (patch: {
    displays?: AdbVirtualDisplay[];
    loaded?: boolean;
    loading?: boolean;
    error?: string | null;
  }) => void;
  setErrorMessage: (message: string | null) => void;
  clearConnection: () => void;
}

export const selectActiveAdbVirtualDisplayId = (
  state: Pick<MFWState, "controllerType" | "selectedAdbVirtualDisplayId">,
): string | undefined =>
  state.controllerType === "adb"
    ? (state.selectedAdbVirtualDisplayId ?? undefined)
    : undefined;

/**
 * MaaFramework Store
 */
export const useMFWStore = create<MFWState>()((set) => ({
  // 初始状态
  connectionStatus: "disconnected",
  controllerType: null,
  controllerId: null,
  deviceInfo: null,
  appliedConnection: null,
  iosDevices: [],
  iosDiscoveryPending: false,
  iosDiscoveryError: null,
  iosDiscoveryWarnings: [],
  harmonyosDevices: [],
  harmonyosDiscoveryPending: false,
  harmonyosDiscoveryError: null,
  browserPages: [],
  browserDiscoveryPending: false,
  browserDiscoveryError: null,
  adbDevices: [],
  win32Windows: [],
  linuxCompositors: [],
  ...INITIAL_VIRTUAL_DISPLAY_STATE,
  errorMessage: null,

  // 设置连接状态
  setConnectionStatus: (status) =>
    set({
      connectionStatus: status,
      errorMessage: status === "failed" ? null : undefined,
      ...(status === "disconnected" || status === "failed"
        ? INITIAL_VIRTUAL_DISPLAY_STATE
        : {}),
    }),

  // 设置控制器信息
  setControllerInfo: (type, id, info, appliedConnection = null) =>
    set((state) => ({
      controllerType: type,
      controllerId: id,
      deviceInfo: info,
      appliedConnection,
      connectionStatus: id ? "connected" : "disconnected",
      errorMessage: null,
      ...(type === "adb" && !!id && state.controllerId === id
        ? {}
        : INITIAL_VIRTUAL_DISPLAY_STATE),
    })),

  updateDeviceInfo: (info) => set({ deviceInfo: info }),

  // 更新 ADB 设备列表
  updateAdbDevices: (devices) =>
    set({
      adbDevices: devices,
    }),

  // 更新 Win32 窗口列表
  updateWin32Windows: (windows) =>
    set({
      win32Windows: windows,
    }),

  // 更新 Linux 合成器列表
  updateLinuxCompositors: (compositors) =>
    set({
      linuxCompositors: compositors,
    }),

  setAdbVirtualDisplayId: (displayId) =>
    set({ selectedAdbVirtualDisplayId: displayId }),
  setAdbVirtualDisplaysState: ({ displays, loaded, loading, error }) =>
    set((state) => ({
      adbVirtualDisplays: displays ?? state.adbVirtualDisplays,
      adbVirtualDisplaysLoaded: loaded ?? state.adbVirtualDisplaysLoaded,
      adbVirtualDisplaysLoading: loading ?? state.adbVirtualDisplaysLoading,
      adbVirtualDisplaysError:
        error !== undefined ? error : state.adbVirtualDisplaysError,
    })),

  // 设置错误信息
  setErrorMessage: (message) =>
    set({
      errorMessage: message,
      connectionStatus: message ? "failed" : undefined,
      ...(message ? INITIAL_VIRTUAL_DISPLAY_STATE : {}),
    }),

  // 清除连接状态
  clearConnection: () =>
    set({
      connectionStatus: "disconnected",
      controllerType: null,
      controllerId: null,
      deviceInfo: null,
      appliedConnection: null,
      ...INITIAL_VIRTUAL_DISPLAY_STATE,
      errorMessage: null,
    }),
}));
