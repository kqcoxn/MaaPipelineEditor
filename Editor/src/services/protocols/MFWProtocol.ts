import type { MPELogExportPayload } from "@/utils/logExportPayload";
import { message } from "@/utils/ui/antdAppApi";

import { BaseProtocol } from "./BaseProtocol";
import type { LinuxControllerOptions } from "./linuxController";
import type {
  BrowserControllerOptions,
  CustomControllerOptions,
  HarmonyOSControllerOptions,
  IPCControllerOptions,
} from "./extraControllers";
import type { IOSControllerOptions } from "./iosController";
import type { LocalWebSocketServer } from "../server";
import {
  useMFWStore,
  type IOSDevice,
  type AdbDevice,
  type Win32Window,
  type PlayCoverDevice,
  type GamepadDevice,
  type LinuxCompositor,
  type MacOSDevice,
  type BrowserDevice,
  type HarmonyOSDevice,
  type IPCDevice,
  type CustomControllerDevice,
  type DeviceInfo,
} from "@/stores/connection/mfwStore";
import {
  PendingRequestManager,
  ScreencapRequestManager,
  type AdbVirtualDisplayListResult,
  type ScreencapRequestParams,
  type ScreencapResult,
} from "./screencapRequests";
import { useConfigStore } from "@/stores/app/configStore";
import { ControllerDisconnection } from "./controllerDisconnection";

import type { ControllerConnectionRequest } from "./controllerConnection";

type ControllerConnectionDevice =
  | IOSDevice
  | AdbDevice
  | Win32Window
  | PlayCoverDevice
  | GamepadDevice
  | LinuxCompositor
  | MacOSDevice
  | BrowserDevice
  | HarmonyOSDevice
  | IPCDevice
  | CustomControllerDevice;

const LAST_CONTROLLER_STORAGE_KEY = "mpe_last_controller";

function readLastController(): ControllerConnectionRequest | null {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(LAST_CONTROLLER_STORAGE_KEY) || "null",
    );
    if (parsed && typeof parsed === "object" && typeof parsed.type === "string") {
      if (
        parsed.type === "macos" &&
        (!parsed.params || typeof parsed.params.window_id !== "string")
      ) {
        return null;
      }
      return parsed as ControllerConnectionRequest;
    }
  } catch {
    // 忽略损坏的缓存，用户仍可从连接面板手动连接。
  }
  return null;
}

/**
 * MaaFramework 协议处理器
 * 处理所有 MaaFramework 相关的 WebSocket 消息
 */
export class MFWProtocol extends BaseProtocol {
  private disconnection = new ControllerDisconnection();
  private screencapRequests = new ScreencapRequestManager();
  private virtualDisplayRequests =
    new PendingRequestManager<AdbVirtualDisplayListResult>(
      "/etl/mfw/list_adb_virtual_displays",
      12000,
      "虚拟显示器列表请求",
    );
  private statusUnsubscribe: (() => void) | null = null;
  // OCR结果回调函数
  private ocrCallbacks: Array<(data: any) => void> = [];
  // 模板匹配结果回调函数
  private templateMatchCallbacks: Array<(data: any) => void> = [];
  // 图片路径解析结果回调函数
  private imagePathCallbacks: Array<(data: any) => void> = [];
  // 打开日志结果回调函数
  private openLogCallbacks: Array<(data: any) => void> = [];
  // maafw.log 内容回调函数
  private maafwLogContentCallbacks: Array<(data: any) => void> = [];
  // maafw.log 打开结果回调函数
  private maafwLogOpenedCallbacks: Array<(data: any) => void> = [];
  private logsExportedCallbacks: Array<(data: any) => void> = [];
  private mfwLogsExportedCallbacks: Array<(data: any) => void> = [];
  // 执行动作结果回调函数
  private executeActionCallbacks: Array<(data: any) => void> = [];
  // 记录最后一次连接请求的设备信息
  private lastConnectionDevice: {
    type: ControllerConnectionRequest["type"];
    deviceInfo: Exclude<DeviceInfo, null>;
  } | null = null;
  private lastConnectionRequest: ControllerConnectionRequest | null = null;
  private isAutoConnecting = false;
  private connectionTimeout: number | null = null;
  private connectionAttempt = 0;
  private readonly CONTROLLER_CONNECTION_TIMEOUT = 12_000;
  getName(): string {
    return "MFWProtocol";
  }

  getVersion(): string {
    return "1.0.0";
  }

  register(wsClient: LocalWebSocketServer): void {
    this.wsClient = wsClient;

    this.statusUnsubscribe?.();
    this.statusUnsubscribe = this.wsClient.onStatus((connected) => {
      if (!connected) {
        useMFWStore.setState({
          iosDiscoveryPending: false,
          harmonyosDiscoveryPending: false,
          browserDiscoveryPending: false,
        });
        this.disconnection.cancel("LocalBridge 连接已断开");
        this.screencapRequests.rejectAll("LocalBridge 连接已断开");
        this.virtualDisplayRequests.rejectAll("LocalBridge 连接已断开");
        this.clearControllerConnection();
        this.lastConnectionDevice = null;
        this.lastConnectionRequest = null;
        this.isAutoConnecting = false;
      }
    });

    this.wsClient.registerRoute("/lte/mfw/ios_devices", (data) => {
      useMFWStore.setState({
        iosDevices: Array.isArray(data.devices) ? data.devices : [],
        iosDiscoveryPending: false,
        iosDiscoveryError: data.success ? null : data.error || "iOS 设备发现失败",
        iosDiscoveryWarnings: Array.isArray(data.warnings) ? data.warnings : [],
      });
    });

    this.wsClient.registerRoute("/lte/mfw/harmonyos_devices", (data) => {
      useMFWStore.setState({
        harmonyosDevices: Array.isArray(data.devices) ? data.devices : [],
        harmonyosDiscoveryPending: false,
        harmonyosDiscoveryError: data.success
          ? null
          : data.error || "HarmonyOS 设备发现失败",
      });
    });

    this.wsClient.registerRoute("/lte/mfw/browser_pages", (data) => {
      useMFWStore.setState({
        browserPages: Array.isArray(data.pages) ? data.pages : [],
        browserDiscoveryPending: false,
        browserDiscoveryError: data.success
          ? null
          : data.error || "枚举浏览器页面失败",
      });
    });

    // 注册设备列表路由
    this.wsClient.registerRoute("/lte/mfw/adb_devices", (data) =>
      this.handleAdbDevices(data),
    );
    this.wsClient.registerRoute("/lte/mfw/win32_windows", (data) =>
      this.handleWin32Windows(data),
    );
    this.wsClient.registerRoute("/lte/mfw/linux_sockets", (data) =>
      this.handleLinuxSockets(data),
    );

    // 注册控制器路由
    this.wsClient.registerRoute("/lte/mfw/controller_created", (data) =>
      this.handleControllerCreated(data),
    );
    this.wsClient.registerRoute("/lte/mfw/controller_status", (data) =>
      this.handleControllerStatus(data),
    );

    // 注册截图路由
    this.wsClient.registerRoute("/lte/mfw/screencap_result", (data) =>
      this.handleScreencapResult(data),
    );
    this.wsClient.registerRoute("/lte/mfw/adb_virtual_displays", (data) =>
      this.handleAdbVirtualDisplays(data),
    );

    // 注册 OCR 结果路由
    this.wsClient.registerRoute("/lte/utility/ocr_result", (data) =>
      this.handleOCRResult(data),
    );

    // 注册模板匹配结果路由
    this.wsClient.registerRoute("/lte/utility/template_match_result", (data) =>
      this.handleTemplateMatchResult(data),
    );

    // 注图片路径解析结果路由
    this.wsClient.registerRoute("/lte/utility/image_path_resolved", (data) =>
      this.handleImagePathResolved(data),
    );

    // 注册打开日志结果路由
    this.wsClient.registerRoute("/lte/utility/log_opened", (data) =>
      this.handleLogOpened(data),
    );

    // 注册 maafw.log 内容路由
    this.wsClient.registerRoute("/lte/utility/maafw_log_content", (data) =>
      this.handleMaafwLogContent(data),
    );

    // 注册 maafw.log 打开结果路由
    this.wsClient.registerRoute("/lte/utility/maafw_log_opened", (data) =>
      this.handleMaafwLogOpened(data),
    );
    this.wsClient.registerRoute("/lte/utility/logs_exported", (data) =>
      this.handleLogsExported(data),
    );
    this.wsClient.registerRoute("/lte/utility/mfw_logs_exported", (data) =>
      this.handleMFWLogsExported(data),
    );

    // 注册操作结果路由
    this.wsClient.registerRoute(
      "/lte/mfw/controller_operation_result",
      (data) => this.handleOperationResult(data),
    );

    // 注册执行动作结果路由
    this.wsClient.registerRoute("/lte/mfw/execute_action_result", (data) =>
      this.handleExecuteActionResult(data),
    );
  }

  override unregister(): void {
    useMFWStore.setState({
      iosDiscoveryPending: false,
      harmonyosDiscoveryPending: false,
      browserDiscoveryPending: false,
    });
    this.disconnection.cancel("MaaFramework 协议已注销");
    this.statusUnsubscribe?.();
    this.statusUnsubscribe = null;
    this.screencapRequests.rejectAll("MaaFramework 协议已注销");
    this.virtualDisplayRequests.rejectAll("MaaFramework 协议已注销");
    this.clearControllerConnection();
    this.lastConnectionDevice = null;
    this.lastConnectionRequest = null;
    this.isAutoConnecting = false;
    super.unregister();
  }

  private beginControllerConnection(
    request: ControllerConnectionRequest,
    deviceInfo: ControllerConnectionDevice,
  ): void {
    this.clearControllerConnection();
    const attempt = ++this.connectionAttempt;
    this.lastConnectionRequest = request;
    this.lastConnectionDevice = { type: request.type, deviceInfo };
    useMFWStore.getState().setConnectionStatus("connecting");
    this.connectionTimeout = window.setTimeout(() => {
      if (attempt !== this.connectionAttempt) return;
      this.connectionTimeout = null;
      const store = useMFWStore.getState();
      if (store.connectionStatus !== "connecting") return;
      store.setErrorMessage("控制器连接超时（12 秒）");
      if (!this.isAutoConnecting) message.error("控制器连接超时（12 秒）");
      this.lastConnectionDevice = null;
      this.lastConnectionRequest = null;
      this.isAutoConnecting = false;
    }, this.CONTROLLER_CONNECTION_TIMEOUT);
  }

  private clearControllerConnection(): void {
    if (this.connectionTimeout !== null) {
      window.clearTimeout(this.connectionTimeout);
      this.connectionTimeout = null;
    }
  }

  private finishControllerConnection(): void {
    this.clearControllerConnection();
  }

  private failControllerConnection(messageText: string): void {
    this.finishControllerConnection();
    const store = useMFWStore.getState();
    store.setErrorMessage(messageText);
    if (!this.isAutoConnecting) message.error(messageText);
    this.lastConnectionDevice = null;
    this.lastConnectionRequest = null;
    this.isAutoConnecting = false;
  }

  /** 由统一错误协议调用，结束后端通过 /error 返回的连接失败尝试。 */
  public handleConnectionFailure(messageText: string): void {
    const store = useMFWStore.getState();
    const isConnectionAttempt =
      store.connectionStatus === "connecting" || this.connectionTimeout !== null;
    this.clearControllerConnection();
    if (!isConnectionAttempt) return;
    this.failControllerConnection(messageText);
  }

  private sendControllerConnection(
    path: string,
    request: ControllerConnectionRequest,
    deviceInfo: ControllerConnectionDevice,
  ): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    this.beginControllerConnection(request, deviceInfo);
    const sent = this.wsClient.send(path, request.params);
    if (!sent) this.failControllerConnection("无法发送控制器连接请求");
    return sent;
  }

  protected handleMessage(_path: string, _data: any): void {}

  /**
   * 处理 ADB 设备列表
   * 路由: /lte/mfw/adb_devices
   */
  private handleAdbDevices(data: any): void {
    try {
      const { devices } = data;

      if (!Array.isArray(devices)) {
        console.error("[MFWProtocol] Invalid ADB devices data:", data);
        return;
      }

      const mfwStore = useMFWStore.getState();
      mfwStore.updateAdbDevices(devices as AdbDevice[]);
    } catch (error) {
      console.error("[MFWProtocol] Failed to handle ADB devices:", error);
      message.error("设备列表更新失败");
    }
  }

  /**
   * 处理 Win32 窗口列表
   * 路由: /lte/mfw/win32_windows
   */
  private handleWin32Windows(data: any): void {
    try {
      const { windows } = data;

      if (!Array.isArray(windows)) {
        console.error("[MFWProtocol] Invalid Win32 windows data:", data);
        return;
      }

      const mfwStore = useMFWStore.getState();
      mfwStore.updateWin32Windows(windows as Win32Window[]);
      if (
        (mfwStore.controllerType === "win32" || mfwStore.controllerType === "macos") &&
        mfwStore.deviceInfo
      ) {
        const hwnd =
          mfwStore.controllerType === "macos"
            ? (mfwStore.deviceInfo as Partial<MacOSDevice>).window_id
            : (mfwStore.deviceInfo as Partial<Win32Window>).hwnd;
        const currentWindow = (windows as Win32Window[]).find(
          (window) => window.hwnd === hwnd,
        );
        if (currentWindow) {
          mfwStore.updateDeviceInfo(
            mfwStore.controllerType === "macos"
              ? {
                  window_id: currentWindow.hwnd,
                  window_name: currentWindow.window_name,
                  class_name: currentWindow.class_name,
                  screencap_methods: currentWindow.screencap_methods,
                  input_methods: currentWindow.input_methods,
                  name: currentWindow.window_name || currentWindow.hwnd,
                }
              : currentWindow,
          );
        }
      }
      if (
        (this.lastConnectionRequest?.type === "win32" ||
          this.lastConnectionRequest?.type === "macos")
      ) {
        const targetWindowId =
          this.lastConnectionRequest.type === "macos"
            ? this.lastConnectionRequest.params.window_id
            : this.lastConnectionRequest.params.hwnd;
        const currentWindow = (windows as Win32Window[]).find(
          (window) => window.hwnd === targetWindowId,
        );
        if (currentWindow) {
          this.lastConnectionDevice = {
            type: this.lastConnectionRequest.type,
            deviceInfo:
              this.lastConnectionRequest.type === "macos"
                ? {
                    window_id: currentWindow.hwnd,
                    window_name: currentWindow.window_name,
                    class_name: currentWindow.class_name,
                    screencap_methods: currentWindow.screencap_methods,
                    input_methods: currentWindow.input_methods,
                    name: currentWindow.window_name || currentWindow.hwnd,
                  }
                : currentWindow,
          };
        }
      }
    } catch (error) {
      console.error("[MFWProtocol] Failed to handle Win32 windows:", error);
      message.error("窗口列表更新失败");
    }
  }

  /**
   * 处理 Linux 合成器列表
   * 路由: /lte/mfw/linux_sockets
   */
  private handleLinuxSockets(data: any): void {
    try {
      const { compositors } = data;

      if (!Array.isArray(compositors)) {
        console.error("[MFWProtocol] Invalid Linux sockets data:", data);
        return;
      }

      const mfwStore = useMFWStore.getState();
      mfwStore.updateLinuxCompositors(compositors as LinuxCompositor[]);
    } catch (error) {
      console.error("[MFWProtocol] Failed to handle Linux sockets:", error);
      message.error("设备列表更新失败");
    }
  }

  /**
   * 处理控制器创建结果
   * 路由: /lte/mfw/controller_created
   */
  private handleControllerCreated(data: any): void {
    try {
      const { success, controller_id, type, error, warning, input_methods } = data;

      const mfwStore = useMFWStore.getState();

      if (success && controller_id) {
        this.finishControllerConnection();
        // 使用记录的设备信息
        const deviceInfo =
          this.lastConnectionDevice?.type === type
            ? this.lastConnectionDevice?.deviceInfo
            : null;

        mfwStore.setControllerInfo(type, controller_id, deviceInfo || null,
          this.lastConnectionRequest ? { ...this.lastConnectionRequest, deviceInfo: deviceInfo || undefined } : null);
        if (!this.isAutoConnecting && warning) {
          message.warning(`控制器已连接：${warning}`);
        } else if (!this.isAutoConnecting) {
          message.success(`控制器连接成功`);
        }
        if (type === "adb") {
          console.info("[MFWProtocol] ADB input method candidates:", input_methods);
        }

        if (this.lastConnectionRequest) {
          try {
            localStorage.setItem(
              LAST_CONTROLLER_STORAGE_KEY,
              JSON.stringify({
                ...this.lastConnectionRequest,
                deviceInfo,
              }),
            );
          } catch {
            // 忽略缓存写入失败，不影响已建立的控制器连接。
          }
        }
        this.isAutoConnecting = false;
        // 清除记录的设备信息
        this.lastConnectionDevice = null;
        this.lastConnectionRequest = null;
      } else {
        this.failControllerConnection(error || "控制器连接失败");
        console.error("[MFWProtocol] Controller creation failed:", error);
      }
    } catch (error) {
      console.error(
        "[MFWProtocol] Failed to handle controller created:",
        error,
      );
      this.failControllerConnection("控制器连接失败");
    }
  }

  /**
   * 处理控制器状态更新
   * 路由: /lte/mfw/controller_status
   */
  private handleControllerStatus(data: any): void {
    try {
      const { connected, controller_id, error } = data;

      const mfwStore = useMFWStore.getState();

      if (error) {
        this.disconnection.complete(controller_id, error);
        message.error(error);
        return;
      }
      if (!connected && controller_id === mfwStore.controllerId) {
        this.finishControllerConnection();
        // 控制器断开
        mfwStore.clearConnection();
        message.info("控制器已断开");
      }
      if (!connected) this.disconnection.complete(controller_id);
    } catch (error) {
      console.error("[MFWProtocol] Failed to handle controller status:", error);
    }
  }

  /**
   * 处理截图结果
   * 路由: /lte/mfw/screencap_result
   */
  private handleScreencapResult(data: ScreencapResult): void {
    this.screencapRequests.resolve(data);
  }

  /**
   * 处理 ADB 虚拟显示器列表结果
   * 路由: /lte/mfw/adb_virtual_displays
   */
  private handleAdbVirtualDisplays(data: AdbVirtualDisplayListResult): void {
    this.virtualDisplayRequests.resolve(data);
  }

  /**
   * 处理操作结果（存根）
   * 路由: /lte/mfw/controller_operation_result
   */
  private handleOperationResult(_data: any): void {}

  /**
   * 处理执行动作结果
   * 路由: /lte/mfw/execute_action_result
   */
  private handleExecuteActionResult(data: any): void {
    // 触发所有注册的回调
    this.executeActionCallbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[MFWProtocol] Error in execute action callback:", error);
      }
    });
  }

  /**
   * 处理 OCR 识别结果
   * 路由: /lte/utility/ocr_result
   */
  private handleOCRResult(data: any): void {
    // 触发所有注册的回调
    this.ocrCallbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[MFWProtocol] Error in OCR callback:", error);
      }
    });
  }

  /**
   * 处理模板匹配结果
   * 路由: /lte/utility/template_match_result
   */
  private handleTemplateMatchResult(data: any): void {
    this.templateMatchCallbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[MFWProtocol] Error in template match callback:", error);
      }
    });
  }

  /**
   * 处理图片路径解析结果
   * 路由: /lte/utility/image_path_resolved
   */
  private handleImagePathResolved(data: any): void {
    // 触发所有注册的回调
    this.imagePathCallbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[MFWProtocol] Error in image path callback:", error);
      }
    });
  }

  /**
   * 处理打开日志结果
   * 路由: /lte/utility/log_opened
   */
  private handleLogOpened(data: any): void {
    // 触发所有注册的回调
    this.openLogCallbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[MFWProtocol] Error in open log callback:", error);
      }
    });
  }

  /**
   * 处理 maafw.log 内容
   * 路由: /lte/utility/maafw_log_content
   */
  private handleMaafwLogContent(data: any): void {
    this.maafwLogContentCallbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[MFWProtocol] Error in maafw log content callback:", error);
      }
    });
  }

  /**
   * 处理 maafw.log 打开结果
   * 路由: /lte/utility/maafw_log_opened
   */
  private handleMaafwLogOpened(data: any): void {
    this.maafwLogOpenedCallbacks.forEach((callback) => {
      try {
        callback(data);
      } catch (error) {
        console.error("[MFWProtocol] Error in maafw log opened callback:", error);
      }
    });
  }

  private handleLogsExported(data: any): void {
    this.logsExportedCallbacks.forEach((callback) => callback(data));
  }

  private handleMFWLogsExported(data: any): void {
    this.mfwLogsExportedCallbacks.forEach((callback) => callback(data));
  }

  // === 发送方法 ===

  /**
   * 刷新 ADB 设备列表
   */
  public refreshAdbDevices(): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/mfw/refresh_adb_devices", {});
  }

  /**
   * 刷新 Win32 窗口列表
   */
  public refreshWin32Windows(): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/mfw/refresh_win32_windows", {});
  }

  /**
   * 刷新 Linux 合成器列表
   */
  public refreshLinuxSockets(): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/mfw/refresh_linux_sockets", {});
  }

  /**
   * 创建 ADB 控制器
   */
  public createAdbController(params: {
    adb_path: string;
    address: string;
    screencap_methods: string[];
    input_methods: string[];
    config?: string;
    name?: string;
  }): boolean {
    const mfwStore = useMFWStore.getState();
    const device = mfwStore.adbDevices.find(
      (d) => d.address === params.address,
    );
    return this.sendControllerConnection(
      "/etl/mfw/create_adb_controller",
      { type: "adb", params },
      device || {
        adb_path: params.adb_path,
        address: params.address,
        name: params.name || params.address,
        screencap_methods: params.screencap_methods,
        input_methods: params.input_methods,
        available_screencap_methods: params.screencap_methods,
        available_input_methods: params.input_methods,
        config: params.config || "",
      },
    );
  }

  /**
   * 创建 Win32 控制器
   */
  public createWin32Controller(params: {
    hwnd: string;
    screencap_method: string;
    input_method: string;
    keyboard_method?: string;
  }): boolean {
    const mfwStore = useMFWStore.getState();
    const window = params.hwnd ? mfwStore.win32Windows.find((w) => w.hwnd === params.hwnd) : undefined;
    return this.sendControllerConnection(
      "/etl/mfw/create_win32_controller",
      { type: "win32", params },
      window || {
        hwnd: params.hwnd,
        class_name: "",
        window_name: params.hwnd ? `窗口 ${params.hwnd}` : "延迟绑定（连接本机）",
        screencap_methods: [params.screencap_method],
        input_methods: [params.input_method],
      },
    );
  }

  /** 按当前连接方式和服务端口发现真机，不修改已连接控制器。 */
  public refreshIOSDevices(connection = "Auto", config = "{}"): boolean {
    if (useMFWStore.getState().iosDiscoveryPending) return false;
    useMFWStore.setState({ iosDiscoveryPending: true, iosDiscoveryError: null, iosDiscoveryWarnings: [] });
    const sent = this.wsClient?.send("/etl/mfw/refresh_ios_devices", { connection, config }) ?? false;
    if (!sent) useMFWStore.setState({ iosDiscoveryPending: false, iosDiscoveryError: "无法发送 iOS 设备发现请求" });
    return sent;
  }

  public createIOSController(params: IOSControllerOptions): boolean {
    const device = useMFWStore.getState().iosDevices.find(item => item.udid === params.udid);
    return this.sendControllerConnection("/etl/mfw/create_ios_controller", { type: "ios", params },
      device || { udid: params.udid, name: params.udid, state: "", connections: [], screencap_methods: params.screencap_methods });
  }

  /** 创建 PlayCover 控制器（macOS 上运行 iOS 应用）。 */
  public createPlayCoverController(params: {
    address: string;
    uuid: string;
    name?: string;
  }): boolean {
    return this.sendControllerConnection(
      "/etl/mfw/create_playcover_controller",
      { type: "playcover", params },
      {
        address: params.address,
        uuid: params.uuid,
        name: params.name || "PlayCover Device",
      },
    );
  }

  /**
   * 创建 Gamepad 控制器
   */
  public createGamepadController(params: {
    hwnd?: string;
    gamepad_type: "Xbox360" | "DualShock4";
    screencap_method?: string;
  }): boolean {
    return this.sendControllerConnection(
      "/etl/mfw/create_gamepad_controller",
      { type: "gamepad", params },
      {
        hwnd: params.hwnd || "",
        gamepad_type: params.gamepad_type,
        screencap_methods: [],
        name: `${params.gamepad_type} Controller`,
      },
    );
  }

  /**
   * 创建 Linux 控制器
   */
  public createLinuxController(params: LinuxControllerOptions): boolean {
    const socketPath = params.weston_socket_path || params.socket_path || "";
    const parts = socketPath.split("/").filter(Boolean);
    const name = parts[parts.length - 1] || params.screencap_method;
    return this.sendControllerConnection(
      "/etl/mfw/create_linux_controller",
      { type: "linux", params },
      {
        socket_path: socketPath,
        name: `Linux ${name}`,
      },
    );
  }

  /**
   * 创建 macOS 控制器
   */
  public createMacosController(params: {
    window_id: string;
    screencap_method: string;
    input_method: string;
  }): boolean {
    return this.sendControllerConnection(
      "/etl/mfw/create_macos_controller",
      { type: "macos", params },
      {
        window_id: params.window_id,
        window_name: `窗口 ${params.window_id}`,
        class_name: "",
        screencap_methods: [params.screencap_method],
        input_methods: [params.input_method],
        name: `macOS 窗口 ${params.window_id}`,
      },
    );
  }

  /**
   * 断开控制器
   */
  public disconnectController(controllerId: string): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/mfw/disconnect_controller", {
      controller_id: controllerId,
    });
  }

  public disconnectControllerAndWait(controllerId: string): Promise<void> {
    return this.disconnection.wait(controllerId, () => this.disconnectController(controllerId));
  }

  /** 手动连接与自动恢复共用同一份提交参数。 */
  public connectController(request: ControllerConnectionRequest): boolean {
    switch (request.type) {
      case "ios": return this.createIOSController(request.params);
      case "adb": return this.createAdbController(request.params);
      case "win32": return this.createWin32Controller(request.params);
      case "playcover": return this.createPlayCoverController(request.params);
      case "gamepad": return this.createGamepadController(request.params);
      case "linux": return this.createLinuxController(request.params);
      case "macos": return this.createMacosController(request.params);
      case "browser": return this.createBrowserController(request.params);
      case "harmonyos": return this.createHarmonyOSController(request.params);
      case "ipc": return this.createIPCController(request.params);
      case "custom": return this.createCustomController(request.params);
    }
  }

  public refreshHarmonyOSDevices(hdcPath = ""): boolean {
    if (useMFWStore.getState().harmonyosDiscoveryPending) return false;
    useMFWStore.setState({
      harmonyosDiscoveryPending: true,
      harmonyosDiscoveryError: null,
    });
    const payload = hdcPath.trim() ? { hdc_path: hdcPath.trim() } : {};
    const sent =
      this.wsClient?.send("/etl/mfw/refresh_harmonyos_devices", payload) ?? false;
    if (!sent) {
      useMFWStore.setState({
        harmonyosDiscoveryPending: false,
        harmonyosDiscoveryError: "无法发送 HarmonyOS 设备发现请求",
      });
    }
    return sent;
  }

  public refreshBrowserPages(params: Pick<BrowserControllerOptions, "mode" | "user_data_dir" | "endpoint">): boolean {
    if (params.mode === "Launch") return false;
    if (useMFWStore.getState().browserDiscoveryPending) return false;
    useMFWStore.setState({
      browserDiscoveryPending: true,
      browserDiscoveryError: null,
    });
    const payload = {
      mode: params.mode,
      ...(params.user_data_dir?.trim() ? { user_data_dir: params.user_data_dir.trim() } : {}),
      ...(params.endpoint?.trim() ? { endpoint: params.endpoint.trim() } : {}),
    };
    const sent =
      this.wsClient?.send("/etl/mfw/refresh_browser_pages", payload) ?? false;
    if (!sent) {
      useMFWStore.setState({
        browserDiscoveryPending: false,
        browserDiscoveryError: "无法发送浏览器页面枚举请求",
      });
    }
    return sent;
  }

  public createBrowserController(params: BrowserControllerOptions): boolean {
    const matchedPage = params.target_id
      ? useMFWStore.getState().browserPages.find((p) => p.target_id === params.target_id)
      : undefined;
    const label =
      params.name?.trim() ||
      matchedPage?.title?.trim() ||
      matchedPage?.url?.trim() ||
      params.url?.trim() ||
      params.endpoint?.trim() ||
      params.target_id?.trim() ||
      `Browser (${params.mode})`;
    return this.sendControllerConnection(
      "/etl/mfw/create_browser_controller",
      { type: "browser", params },
      {
        mode: params.mode,
        target_id: params.target_id,
        endpoint: params.endpoint,
        url: matchedPage?.url || params.url,
        name: label,
      },
    );
  }

  public createHarmonyOSController(params: HarmonyOSControllerOptions): boolean {
    const label = params.name?.trim() || params.serial.trim() || "HarmonyOS 设备";
    return this.sendControllerConnection(
      "/etl/mfw/create_harmonyos_controller",
      { type: "harmonyos", params },
      { hdc_path: params.hdc_path, serial: params.serial, name: label },
    );
  }

  public createIPCController(params: IPCControllerOptions): boolean {
    const label = params.name?.trim() || params.connection.trim() || "IPC 控制器";
    return this.sendControllerConnection(
      "/etl/mfw/create_ipc_controller",
      { type: "ipc", params },
      { connection: params.connection, name: label },
    );
  }

  public createCustomController(params: CustomControllerOptions): boolean {
    const parts = params.library_path.split(/[\\/]/).filter(Boolean);
    const label = params.name?.trim() || parts[parts.length - 1] || "自定义控制器";
    return this.sendControllerConnection(
      "/etl/mfw/create_custom_controller",
      { type: "custom", params },
      { library_path: params.library_path, name: label },
    );
  }

  /** 在用户主动断开时清除自动恢复目标。 */
  public forgetLastController(): void {
    try {
      localStorage.removeItem(LAST_CONTROLLER_STORAGE_KEY);
    } catch {
      // 忽略缓存清理失败。
    }
  }

  /** LocalBridge 建立后按用户配置恢复最近一次成功的控制器。 */
  public autoConnectLastController(): boolean {
    if (!useConfigStore.getState().configs.autoConnectLastController) return false;
    if (useMFWStore.getState().connectionStatus !== "disconnected") return false;
    if (this.isAutoConnecting) return false;

    const request = readLastController();
    if (!request) return false;

    this.isAutoConnecting = true;
    let sent = false;
    if (request.type === "adb") this.refreshAdbDevices();
    if (request.type === "win32") this.refreshWin32Windows();
    sent = this.connectController(request);
    if (!sent) this.isAutoConnecting = false;
    if (sent && request.deviceInfo) {
      this.lastConnectionDevice = {
        type: request.type,
        deviceInfo: request.deviceInfo,
      };
    }
    return sent;
  }

  public listAdbVirtualDisplays(
    controllerId: string,
    signal?: AbortSignal,
  ): Promise<AdbVirtualDisplayListResult> {
    return this.virtualDisplayRequests.request(
      this.wsClient,
      { controller_id: controllerId },
      signal,
    );
  }

  /**
   * 请求截图
   */
  public requestScreencap(
    params: ScreencapRequestParams,
    signal?: AbortSignal,
  ): Promise<ScreencapResult> {
    return this.screencapRequests.request(this.wsClient, params, signal);
  }

  /**
   * 请求 OCR 识别
   * 识别基于前端固定下来的底图（base_image），不再二次截取设备画面。
   */
  public requestOCR(params: {
    base_image: string;
    resource_id?: string;
    request_id?: string;
    params?: Record<string, unknown>;
    roi: [number, number, number, number];
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/utility/ocr_recognize", params);
  }

  /**
   * 注册 OCR 结果回调
   * @param callback OCR 结果回调函数
   * @returns 注销函数
   */
  public onOCRResult(callback: (data: any) => void): () => void {
    this.ocrCallbacks.push(callback);

    // 返回注销函数
    return () => {
      const index = this.ocrCallbacks.indexOf(callback);
      if (index > -1) {
        this.ocrCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * 请求模板匹配快速验证
   * 在前端固定底图上，用指定模板图跑一次 TemplateMatch 识别。
   */
  public requestTemplateMatch(params: {
    base_image: string;
    template_image: string;
    roi?: [number, number, number, number];
    threshold?: number;
    method?: number;
    green_mask?: boolean;
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/utility/template_match", params);
  }

  /**
   * 注册模板匹配结果回调
   * @param callback 模板匹配结果回调函数
   * @returns 注销函数
   */
  public onTemplateMatchResult(callback: (data: any) => void): () => void {
    this.templateMatchCallbacks.push(callback);

    return () => {
      const index = this.templateMatchCallbacks.indexOf(callback);
      if (index > -1) {
        this.templateMatchCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * 请求解析图片路径
   */
  public requestResolveImagePath(fileName: string): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/utility/resolve_image_path", {
      file_name: fileName,
    });
  }

  /**
   * 注册图片路径解析结果回调
   * @param callback 图片路径解析结果回调函数
   * @returns 注销函数
   */
  public onImagePathResolved(
    callback: (data: {
      success: boolean;
      relative_path: string;
      absolute_path: string;
      message: string;
    }) => void,
  ): () => void {
    this.imagePathCallbacks.push(callback);

    // 返回注销函数
    return () => {
      const index = this.imagePathCallbacks.indexOf(callback);
      if (index > -1) {
        this.imagePathCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * 请求打开日志文件
   */
  public requestOpenLog(): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/utility/open_log", {});
  }

  /**
   * 注册打开日志结果回调
   * @param callback 打开日志结果回调函数
   * @returns 注销函数
   */
  public onLogOpened(
    callback: (data: {
      success: boolean;
      message: string;
      path?: string;
    }) => void,
  ): () => void {
    this.openLogCallbacks.push(callback);

    // 返回注销函数
    return () => {
      const index = this.openLogCallbacks.indexOf(callback);
      if (index > -1) {
        this.openLogCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * 请求读取 maafw.log 尾部内容
   */
  public requestMaafwLogContent(): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/utility/read_maafw_log", {});
  }

  /**
   * 请求打开 maafw.log 所在文件夹
   */
  public requestOpenMaafwLogDir(): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }

    return this.wsClient.send("/etl/utility/open_maafw_log_dir", {});
  }

  private sendLogPayload(route: string, payload: MPELogExportPayload): boolean {
    if (!this.wsClient) return false;
    return this.wsClient.send(route, {
      frontend_logs: payload.frontendLogs,
      frontend_state: payload.frontendState,
      opened_files: payload.openedFiles,
      manifest: payload.manifest,
    });
  }

  public requestExportLogs(payload: MPELogExportPayload): boolean {
    return this.sendLogPayload("/etl/utility/export_logs", payload);
  }

  public snapshotLogs(payload: MPELogExportPayload): boolean {
    return this.sendLogPayload("/etl/utility/snapshot_logs", payload);
  }

  public onLogsExported(callback: (data: {
    success: boolean;
    filename?: string;
    download_path?: string;
    message?: string;
  }) => void): () => void {
    this.logsExportedCallbacks.push(callback);
    return () => {
      const index = this.logsExportedCallbacks.indexOf(callback);
      if (index > -1) this.logsExportedCallbacks.splice(index, 1);
    };
  }

  public requestExportMFWLogs(payload: MPELogExportPayload): boolean {
    return this.sendLogPayload("/etl/utility/export_mfw_logs", payload);
  }

  public onMFWLogsExported(callback: (data: {
    success: boolean;
    filename?: string;
    download_path?: string;
    message?: string;
  }) => void): () => void {
    this.mfwLogsExportedCallbacks.push(callback);
    return () => {
      const index = this.mfwLogsExportedCallbacks.indexOf(callback);
      if (index > -1) this.mfwLogsExportedCallbacks.splice(index, 1);
    };
  }

  /**
   * 注册 maafw.log 内容回调
   * @returns 注销函数
   */
  public onMaafwLogContent(
    callback: (data: {
      success: boolean;
      exists: boolean;
      dir?: string;
      path?: string;
      content?: string;
      size?: number;
      truncated?: boolean;
      modTime?: string;
      message?: string;
    }) => void,
  ): () => void {
    this.maafwLogContentCallbacks.push(callback);

    return () => {
      const index = this.maafwLogContentCallbacks.indexOf(callback);
      if (index > -1) {
        this.maafwLogContentCallbacks.splice(index, 1);
      }
    };
  }

  /**
   * 注册 maafw.log 打开结果回调
   * @returns 注销函数
   */
  public onMaafwLogOpened(
    callback: (data: {
      success: boolean;
      target: "file" | "dir";
      path?: string;
      message: string;
    }) => void,
  ): () => void {
    this.maafwLogOpenedCallbacks.push(callback);

    return () => {
      const index = this.maafwLogOpenedCallbacks.indexOf(callback);
      if (index > -1) {
        this.maafwLogOpenedCallbacks.splice(index, 1);
      }
    };
  }

  // === 控制器操作方法 ===

  /**
   * 点击操作
   */
  public click(params: {
    controller_id: string;
    x: number;
    y: number;
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_click", params);
  }

  /**
   * 滑动操作
   */
  public swipe(params: {
    controller_id: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    duration: number;
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_swipe", params);
  }

  /**
   * 输入文本
   */
  public inputText(params: { controller_id: string; text: string }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_input_text", params);
  }

  /**
   * 启动应用
   */
  public startApp(params: { controller_id: string; package: string }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_start_app", params);
  }

  /**
   * 停止应用
   */
  public stopApp(params: { controller_id: string; package: string }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_stop_app", params);
  }

  /**
   * 点击按键
   */
  public clickKey(params: { controller_id: string; keycode: number }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_click_key", params);
  }

  /**
   * 手柄触摸操作
   */
  public touchGamepad(params: {
    controller_id: string;
    contact: number;
    x: number;
    y: number;
    pressure: number;
    action: "down" | "move" | "up";
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_touch_gamepad", params);
  }

  /**
   * 滚动操作
   */
  public scroll(params: {
    controller_id: string;
    dx: number;
    dy: number;
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_scroll", params);
  }

  /**
   * 按键按下
   */
  public keyDown(params: { controller_id: string; keycode: number }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_key_down", params);
  }

  /**
   * 按键释放
   */
  public keyUp(params: { controller_id: string; keycode: number }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_key_up", params);
  }

  /**
   * 带接触点和压力的点击 (ClickV2)
   */
  public clickV2(params: {
    controller_id: string;
    x: number;
    y: number;
    contact: number;
    pressure: number;
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_click_v2", params);
  }

  /**
   * 带接触点和压力的滑动 (SwipeV2)
   */
  public swipeV2(params: {
    controller_id: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    duration: number;
    contact: number;
    pressure: number;
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_swipe_v2", params);
  }

  /**
   * 执行 Shell 命令 (仅 ADB 控制器)
   */
  public shell(params: {
    controller_id: string;
    command: string;
    timeout?: number; // 超时时间(毫秒)
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_shell", {
      ...params,
      timeout: params.timeout || 10000, // 默认 10 秒
    });
  }

  /**
   * 恢复控制器/窗口状态
   */
  public inactive(params: { controller_id: string }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/controller_inactive", params);
  }

  // === 探索模式执行动作方法 ===

  /**
   * 执行单节点动作
   * 用于探索模式，执行一个完整的 Pipeline 节点动作
   */
  public executeAction(params: {
    controller_id: string;
    resource_path: string;
    entry: string;
    pipeline_override?: Record<string, any>;
  }): boolean {
    if (!this.wsClient) {
      console.error("[MFWProtocol] WebSocket client not initialized");
      return false;
    }
    return this.wsClient.send("/etl/mfw/execute_action", params);
  }

  /**
   * 注册执行动作结果回调
   * @param callback 执行动作结果回调函数
   * @returns 注销函数
   */
  public onExecuteActionResult(
    callback: (data: {
      success: boolean;
      error?: string;
      result?: any;
    }) => void,
  ): () => void {
    this.executeActionCallbacks.push(callback);

    // 返回注销函数
    return () => {
      const index = this.executeActionCallbacks.indexOf(callback);
      if (index > -1) {
        this.executeActionCallbacks.splice(index, 1);
      }
    };
  }
}
