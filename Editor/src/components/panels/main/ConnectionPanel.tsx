import { ControllerTypeSelect } from "./connection/ControllerTypeSelect";
import { IOSForm } from "./connection/IOSForm";
import { useConnectionForm } from "./connection/useConnectionForm";
import { buildConnectionRequest, defaultConnectionForm, restoreConnectionForm } from "./connection/connectionForm";
import { sameControllerConnection } from "@/services/protocols/controllerConnection";
import { useDebugSessionStore } from "@/stores/debug/debugSessionStore";
import { useInterfaceRunStore } from "@/features/project-interface/interfaceRunStore";
import { isInterfaceRunning } from "@/features/project-interface/interfaceRunTypes";
import { memo, useEffect, useState, useCallback, useMemo, useRef } from "react";
import {
  Drawer,
  Button,
  Alert,
  Modal,
  Typography,
  Badge,
  Tooltip,
  theme,
} from "antd";
import {
  ReloadOutlined,
  ApiOutlined,
  DisconnectOutlined,
  CheckCircleOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import {
  useMFWStore,
} from "@/stores/connection/mfwStore";
import { mfwProtocol } from "../../../services/server";
import {
  AdbDeviceList,
  Win32WindowList,
  PlayCoverForm,
  GamepadForm,
  LinuxForm,
  MacOSForm,
  BrowserForm,
  HarmonyOSForm,
  IPCForm,
  CustomForm,
  MethodConfig,
  VirtualDisplaySelect,
  detectPlatform,
  PLATFORM_TABS,
  MACOS_DEFAULT_METHODS,
} from "./connection";
import { WikiAnchor } from "../../wiki/WikiAnchor";

const { Text } = Typography;

interface ConnectionPanelProps {
  open: boolean;
  onClose: () => void;
}

const ConnectionPanelContent = memo(
  ({ open, onClose }: ConnectionPanelProps) => {
    const { token } = theme.useToken();
    const {
      connectionStatus,
      controllerType,
      controllerId,
      deviceInfo,
      adbDevices,
      win32Windows,
      linuxCompositors: linuxSockets,
      errorMessage,
      appliedConnection,
    } = useMFWStore();
    const debugBusy = useDebugSessionStore(state =>
      ["preparing", "running", "stopping"].includes(state.session?.status || ""));
    const interfaceBusy = useInterfaceRunStore(state =>
      !!state.pending || isInterfaceRunning(state.run?.status));
    const executionBusy = debugBusy || interfaceBusy;

    // 检测当前平台
    const currentPlatform = useMemo(() => detectPlatform(), []);
    const availableTabs = useMemo(
      () => PLATFORM_TABS[currentPlatform],
      [currentPlatform],
    );

    const {
      ios, setIOS,
      activeTab,
      selectedAdbDevice,
      selectedWin32Window,
      selectedLinuxSocket,
      linuxSocketPath,
      manualAdbPath,
      manualAddress,
      manualConfig,
      manualName,
      playCoverAddress,
      playCoverUUID,
      playCoverName,
      gamepadType,
      gamepadHwnd,
      gamepadScreencap,
      macosScreencap,
      macosInput,
      linuxOptions,
      linuxUseWin32VkCode,
      browser,
      harmonyos,
      ipc,
      customController,
      customScreencap,
      customInput,
      customKeyboard,
      setActiveTab,
      setSelectedAdbDevice,
      setSelectedWin32Window,
      setSelectedLinuxSocket,
      setLinuxSocketPath,
      setManualAdbPath,
      setManualAddress,
      setManualConfig,
      setManualName,
      setPlayCoverAddress,
      setPlayCoverUUID,
      setPlayCoverName,
      setGamepadType,
      setGamepadHwnd,
      setGamepadScreencap,
      setMacosScreencap,
      setMacosInput,
      setLinuxOptions,
      setLinuxUseWin32VkCode,
      setBrowser,
      setHarmonyOS,
      setIPC,
      setCustomController,
      setCustomScreencap,
      setCustomInput,
      setCustomKeyboard,
      isAdbManualMode,
      form
    } = useConnectionForm(availableTabs, appliedConnection);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [visitedTabs, setVisitedTabs] = useState<Set<string>>(new Set());
    const [isApplying, setIsApplying] = useState(false);
    const applyingRef = useRef(false);
    const [applyError, setApplyError] = useState<string | null>(null);
    const handleRefresh = useCallback(() => {
      setIsRefreshing(true);
      if (activeTab === "ios") {
        mfwProtocol.refreshIOSDevices(ios.connection, ios.config);
      } else if (activeTab === "adb") {
        mfwProtocol.refreshAdbDevices();
      } else if (activeTab === "win32") {
        mfwProtocol.refreshWin32Windows();
      } else if (activeTab === "linux") {
        mfwProtocol.refreshLinuxSockets();
      } else if (activeTab === "macos") {
        mfwProtocol.refreshWin32Windows();
      } else if (activeTab === "harmonyos") {
        mfwProtocol.refreshHarmonyOSDevices(harmonyos.hdc_path);
      } else if (activeTab === "browser" && browser.mode !== "Launch") {
        mfwProtocol.refreshBrowserPages(browser);
      }
      setTimeout(() => setIsRefreshing(false), 1000);
    }, [activeTab, browser, harmonyos.hdc_path, ios.connection, ios.config]);

    // 第一次打开时自动刷新设备列表，即使当前已有控制器连接
    useEffect(() => {
      if (open && !visitedTabs.has(activeTab)) {
        setVisitedTabs((prev) => new Set(prev).add(activeTab));
        if (
          activeTab === "browser" &&
          (browser.mode === "Launch" || (browser.mode === "Endpoint" && !browser.endpoint?.trim()))
        ) {
          return;
        }
        handleRefresh();
      }
    }, [activeTab, browser.endpoint, browser.mode, connectionStatus, handleRefresh, open, visitedTabs]);

    const request = buildConnectionRequest(form);
    const appliedRequest = appliedConnection
      ? buildConnectionRequest(restoreConnectionForm(defaultConnectionForm(appliedConnection.type), appliedConnection))
      : null;
    const hasChanges = !sameControllerConnection(request, appliedRequest);
    const canConnect = !!request && connectionStatus !== "connecting" && !isApplying && !executionBusy;

    const executeConnect = async () => {
      if (!request || !canConnect || applyingRef.current) return;
      applyingRef.current = true;
      setIsApplying(true);
      setApplyError(null);
      try {
        // 捕获本次提交的参数，等待断开期间的表单修改不会混入请求。
        if (controllerId) await mfwProtocol.disconnectControllerAndWait(controllerId);
        mfwProtocol.connectController(request);
      } catch (error) {
        setApplyError(error instanceof Error ? error.message : "连接失败");
      } finally {
        applyingRef.current = false;
        setIsApplying(false);
      }
    };

    const handleConnect = async () => {
      if (!request || !canConnect || applyingRef.current) return;
      if (request.type === "custom") {
        Modal.confirm({
          title: "确认加载外部原生控制器动态库",
          content: (
            <div>
              <div>即将加载以下动态库并以 LocalBridge 进程权限执行其中代码：</div>
              <Text code style={{ display: "block", marginTop: 8, wordBreak: "break-all" }}>
                {request.params.library_path}
              </Text>
              <div style={{ marginTop: 8 }}>请确认该动态库来自可信来源。</div>
            </div>
          ),
          okText: "信任并连接",
          cancelText: "取消",
          onOk: () => executeConnect(),
        });
        return;
      }
      await executeConnect();
    };

    const handleDisconnect = async () => {
      if (!controllerId || applyingRef.current || executionBusy) return;
      applyingRef.current = true;
      setIsApplying(true);
      setApplyError(null);
      try {
        await mfwProtocol.disconnectControllerAndWait(controllerId);
        mfwProtocol.forgetLastController();
      } catch (error) {
        setApplyError(error instanceof Error ? error.message : "断开失败");
      } finally {
        applyingRef.current = false;
        setIsApplying(false);
      }
    };

    // 渲染连接状态徽章
    const getStatusBadge = () => {
      const statusConfig = {
        disconnected: { status: "default" as const, text: "未连接" },
        connecting: { status: "processing" as const, text: "连接中" },
        connected: { status: "success" as const, text: "已连接" },
        failed: { status: "error" as const, text: "连接失败" },
      };
      return statusConfig[connectionStatus];
    };

    const statusBadge = getStatusBadge();
    const canRefresh =
      activeTab === "adb" ||
      activeTab === "win32" ||
      activeTab === "macos" ||
      activeTab === "linux" ||
      activeTab === "ios" ||
      activeTab === "harmonyos" ||
      (activeTab === "browser" && browser.mode !== "Launch");
    const connectedDeviceName =
      (deviceInfo as any)?.name ||
      (deviceInfo as any)?.window_name ||
      "未知设备";
    const showConnectedBar = connectionStatus === "connected" && !!deviceInfo;
    const statusNotice =
      connectionStatus === "connected"
        ? executionBusy
          ? "任务运行或准备期间无法更换连接，请先停止任务"
          : hasChanges
            ? "配置已修改，点击下方“应用并重连”生效"
            : null
        : null;
    const errorNotice = applyError || errorMessage;
    const hasTopSection = showConnectedBar || !!statusNotice || !!errorNotice;

    return (
      <Drawer
        title={
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontSize: 16,
            }}
          >
            <span>连接配置</span>
            <Badge status={statusBadge.status} text={statusBadge.text} />
            <span style={{ marginLeft: -10, marginTop: 3 }}>
              <WikiAnchor path="20.本地服务/15.设备连接.html" title="设备连接" description="配置与管理设备连接" />
            </span>
          </div>
        }
        placement="right"
        size={440}
        open={open}
        onClose={onClose}
        rootStyle={{ overflow: "hidden" }}
        styles={{
          body: { display: "flex", flexDirection: "column", padding: 0, overflow: "hidden" },
        }}
      >
        <div
          style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}
        >
          {/* 顶部精简状态区：仅已连接、变更提醒或错误时展示 */}
          {hasTopSection && (
            <div
              style={{
                flexShrink: 0,
                padding: "12px 16px",
                borderBottom: `1px solid ${token.colorBorderSecondary}`,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              {showConnectedBar && (
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: 8,
                    backgroundColor: token.colorSuccessBg,
                    border: `1px solid ${token.colorSuccessBorder}`,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <CheckCircleOutlined
                      style={{ color: token.colorSuccess, fontSize: 15, flexShrink: 0 }}
                    />
                    <Text
                      ellipsis={{ tooltip: `已连接: ${connectedDeviceName}` }}
                      style={{ fontSize: 13, flex: 1, minWidth: 0 }}
                    >
                      已连接: {connectedDeviceName}
                    </Text>
                  </div>
                  {controllerType === "adb" && (
                    <div
                      style={{
                        marginTop: 8,
                        paddingTop: 8,
                        borderTop: `1px solid ${token.colorSuccessBorder}`,
                      }}
                    >
                      <VirtualDisplaySelect />
                    </div>
                  )}
                </div>
              )}

              {statusNotice && (
                <Alert
                  type="warning"
                  showIcon
                  title={statusNotice}
                />
              )}

              {errorNotice && (
                <Alert
                  type="error"
                  showIcon
                  title={errorNotice}
                />
              )}
            </div>
          )}

          {/* 中间统一滚动区：控制器类型 → 方法配置 → 设备列表/表单 */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              padding: "12px 16px 20px",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <ControllerTypeSelect
              value={activeTab}
              options={availableTabs}
              onChange={setActiveTab}
            />

            <MethodConfig
              activeTab={activeTab}
              selectedAdbDevice={adbDevices.find(device => device.address === selectedAdbDevice?.address && device.adb_path === selectedAdbDevice?.adb_path) || selectedAdbDevice}
              selectedWin32Window={win32Windows.find(window => window.hwnd === selectedWin32Window?.hwnd) || selectedWin32Window}
              adbDevices={adbDevices}
              win32Windows={win32Windows}
              customScreencap={customScreencap}
              customInput={customInput}
              customKeyboard={customKeyboard}
              onKeyboardChange={setCustomKeyboard}
              onScreencapChange={setCustomScreencap}
              onInputChange={setCustomInput}
              isAdbManualMode={isAdbManualMode}
            />

            <div>
              {activeTab === "ios" ? (
                <IOSForm value={ios} onChange={setIOS} />
              ) : activeTab === "adb" ? (
                <AdbDeviceList
                  devices={adbDevices}
                  selectedDevice={selectedAdbDevice}
                  onSelect={setSelectedAdbDevice}
                  loading={isRefreshing}
                  manualAdbPath={manualAdbPath}
                  manualAddress={manualAddress}
                  manualConfig={manualConfig}
                  manualName={manualName}
                  onManualAdbPathChange={setManualAdbPath}
                  onManualAddressChange={setManualAddress}
                  onManualConfigChange={setManualConfig}
                  onManualNameChange={setManualName}
                />
              ) : activeTab === "win32" ? (
                <Win32WindowList
                  windows={win32Windows}
                  selectedWindow={selectedWin32Window}
                  onSelect={setSelectedWin32Window}
                  loading={isRefreshing}
                />
              ) : activeTab === "playcover" ? (
                <PlayCoverForm
                  address={playCoverAddress}
                  uuid={playCoverUUID}
                  name={playCoverName}
                  onAddressChange={setPlayCoverAddress}
                  onUuidChange={setPlayCoverUUID}
                  onNameChange={setPlayCoverName}
                />
              ) : activeTab === "linux" ? (
                <LinuxForm
                  options={linuxOptions}
                  onOptionsChange={setLinuxOptions}
                  sockets={linuxSockets}
                  selectedSocket={selectedLinuxSocket}
                  onSelect={setSelectedLinuxSocket}
                  manualPath={linuxSocketPath}
                  onManualPathChange={setLinuxSocketPath}
                  useWin32VkCode={linuxUseWin32VkCode}
                  onUseWin32VkCodeChange={setLinuxUseWin32VkCode}
                  loading={isRefreshing}
                />
              ) : activeTab === "macos" ? (
                <>
                  <MacOSForm
                    screencapMethod={macosScreencap}
                    inputMethod={macosInput}
                    screencapMethods={MACOS_DEFAULT_METHODS.screencap}
                    inputMethods={MACOS_DEFAULT_METHODS.input}
                    onScreencapMethodChange={setMacosScreencap}
                    onInputMethodChange={setMacosInput}
                  />
                  <Win32WindowList
                    windows={win32Windows}
                    selectedWindow={selectedWin32Window}
                    onSelect={setSelectedWin32Window}
                    loading={isRefreshing}
                    platform="macos"
                  />
                </>
              ) : activeTab === "browser" ? (
                <BrowserForm value={browser} onChange={setBrowser} />
              ) : activeTab === "harmonyos" ? (
                <HarmonyOSForm value={harmonyos} onChange={setHarmonyOS} />
              ) : activeTab === "ipc" ? (
                <IPCForm value={ipc} onChange={setIPC} />
              ) : activeTab === "custom" ? (
                <CustomForm value={customController} onChange={setCustomController} />
              ) : (
                <GamepadForm
                  gamepadType={gamepadType}
                  hwnd={gamepadHwnd}
                  screencap={gamepadScreencap}
                  onTypeChange={setGamepadType}
                  onHwndChange={setGamepadHwnd}
                  onScreencapChange={setGamepadScreencap}
                />
              )}
            </div>
          </div>

          {/* 底部固定操作栏 */}
          <div
            style={{
              flexShrink: 0,
              padding: "12px 16px",
              borderTop: `1px solid ${token.colorBorderSecondary}`,
              backgroundColor: token.colorBgContainer,
              display: "flex",
              gap: 8,
            }}
          >
            {connectionStatus === "connected" ? (
              <>
                {canRefresh && (
                  <Tooltip title="刷新设备列表">
                    <Button
                      icon={<ReloadOutlined spin={isRefreshing} />}
                      onClick={handleRefresh}
                      loading={isRefreshing}
                      aria-label="刷新设备列表"
                    />
                  </Tooltip>
                )}
                {hasChanges && (
                  <Button
                    type="primary"
                    icon={<SwapOutlined />}
                    onClick={handleConnect}
                    disabled={!canConnect}
                    loading={isApplying}
                    style={{ flex: 1 }}
                  >
                    应用并重连
                  </Button>
                )}
                <Button
                  type="primary"
                  danger
                  icon={<DisconnectOutlined />}
                  onClick={handleDisconnect}
                  disabled={isApplying || executionBusy}
                  style={{
                    flex: !hasChanges ? 1 : undefined,
                  }}
                >
                  断开连接
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="primary"
                  icon={<ApiOutlined />}
                  onClick={handleConnect}
                  loading={connectionStatus === "connecting" || isApplying}
                  disabled={!canConnect}
                  style={{ flex: 1 }}
                >
                  连接设备
                </Button>
                {canRefresh && (
                  <Button
                    icon={<ReloadOutlined spin={isRefreshing} />}
                    onClick={handleRefresh}
                    loading={isRefreshing}
                  >
                    刷新
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </Drawer>
    );
  },
);

/** 重新打开或连接成功时恢复实际配置，列表刷新不会覆盖正在编辑的参数。 */
export const ConnectionPanel = memo((props: ConnectionPanelProps) => {
  const controllerId = useMFWStore(state => state.controllerId);
  const lastControllerId = useRef(controllerId);
  if (controllerId) lastControllerId.current = controllerId;
  return props.open ? <ConnectionPanelContent key={lastControllerId.current || "initial"} {...props} /> : null;
});
