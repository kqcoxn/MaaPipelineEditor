import { emitAchievementEvent } from "@/features/achievements/bus";
import { message } from "@/utils/ui/antdAppApi";
import { memo, useState, useCallback, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Modal, Button, Space, Spin, Tooltip, Alert } from "antd";
import {
  ReloadOutlined,
  CheckOutlined,
  CloseOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
  FullscreenOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { useMFWStore } from "@/stores/connection/mfwStore";
import {
  useConfigStore,
  getScreenshotResolutionParams,
} from "@/stores/app/configStore";
import { mfwProtocol } from "../../services/server";
import { useCanvasViewport } from "../../hooks/useCanvasViewport";
import { usePanelOccupancy } from "../../hooks/usePanelOccupancy";
import {
  VirtualDisplaySelect,
  refreshAdbVirtualDisplays,
} from "../panels/main/connection/VirtualDisplaySelect";
import styles from "@/styles/modals/ScreenshotModalBase.module.less";

// 视口控制 Props
export interface ViewportProps {
  scale: number;
  panOffset: { x: number; y: number };
  isPanning: boolean;
  isSpacePressed: boolean;
  containerRef: React.RefObject<HTMLDivElement>;
  imageRef: React.RefObject<HTMLImageElement | null>;
  handleZoomIn: () => void;
  handleZoomOut: () => void;
  handleZoomReset: () => void;
  startPan: (
    clientX: number,
    clientY: number,
    isMiddleButton?: boolean
  ) => void;
  updatePan: (clientX: number, clientY: number) => void;
  endPan: () => void;
  initializeImage: (img: HTMLImageElement) => void;
  getBaseCursorStyle: () => "grab" | "grabbing" | undefined;
}

// Canvas 渲染 Props
export interface CanvasRenderProps extends ViewportProps {
  screenshot: string;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  imageLoaded: boolean;
  imageElement: HTMLImageElement | null;
}

// 基础组件 Props
interface ScreenshotModalBaseProps {
  // 基础属性
  open: boolean;
  onClose: () => void;
  title: string;
  width?: number;
  boundedLayout?: boolean;
  previewFooter?: ReactNode;

  // 确认按钮
  confirmText?: string;
  confirmDisabled?: boolean;
  onConfirm: () => void;

  // 额外按钮（渲染在确认按钮之前）
  extraButtons?: ReactNode;

  // 工具栏渲染
  renderToolbar?: (props: ViewportProps) => ReactNode;

  // Canvas 渲染
  renderCanvas: (props: CanvasRenderProps) => ReactNode;

  // Canvas 下方额外内容
  children?: ReactNode;

  // 截图变化回调
  onScreenshotChange?: (screenshot: string | null, source?: "device" | "upload") => void;

  // 图片加载完成回调
  onImageLoaded?: (img: HTMLImageElement) => void;

  // 关闭时的额外重置逻辑
  onReset?: () => void;
}

export const ScreenshotModalBase = memo(
  ({
    open,
    onClose,
    title,
    boundedLayout = false,
    previewFooter,
    confirmText = "确定",
    confirmDisabled = false,
    onConfirm,
    extraButtons,
    renderToolbar,
    renderCanvas,
    children,
    onScreenshotChange,
    onImageLoaded,
    onReset,
  }: ScreenshotModalBaseProps) => {
    const {
      connectionStatus,
      controllerType,
      controllerId,
      selectedAdbVirtualDisplayId = null,
      setAdbVirtualDisplayId,
      adbVirtualDisplaysLoading = false,
    } = useMFWStore();
    const { activate: openConnectionPanel } = usePanelOccupancy("connection");
    const resolutionMode = useConfigStore(
      (state) => state.configs.screenshotResolutionMode,
    );
    const resolutionValue = useConfigStore(
      (state) => state.configs.screenshotResolutionValue,
    );
    const expandWidth = useConfigStore((state) => state.configs.screenshotExpandWidth);
    const expandHeight = useConfigStore((state) => state.configs.screenshotExpandHeight);
    const [screenshot, setScreenshot] = useState<string | null>(null);
    const [screenshotSource, setScreenshotSource] = useState<"device" | "upload" | null>(null);
    const [screenshotError, setScreenshotError] = useState<string | null>(null);
    const [failedVirtualDisplay, setFailedVirtualDisplay] = useState(false);
    const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
    const [imageLoaded, setImageLoaded] = useState(false);
    const [isLoading, setIsLoading] = useState(false);

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const loadedImageRef = useRef<HTMLImageElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const requestAbortControllerRef = useRef<AbortController | null>(null);
    const selectedVirtualDisplayIdRef = useRef<string | null>(selectedAdbVirtualDisplayId);
    selectedVirtualDisplayIdRef.current = selectedAdbVirtualDisplayId;

    const isConnected = connectionStatus === "connected" && !!controllerId;
    const isConnectedAdb = isConnected && controllerType === "adb";

    // 使用视口控制 Hook
    const viewportProps = useCanvasViewport({ open, screenshot });
    const {
      scale,
      containerRef,
      resetViewport,
      handleZoomIn,
      handleZoomOut,
      handleZoomReset,
    } = viewportProps;

    // 存储回调
    const onScreenshotChangeRef = useRef(onScreenshotChange);
    const onImageLoadedRef = useRef(onImageLoaded);
    const onResetRef = useRef(onReset);
    useEffect(() => {
      onScreenshotChangeRef.current = onScreenshotChange;
      onImageLoadedRef.current = onImageLoaded;
      onResetRef.current = onReset;
    }, [onScreenshotChange, onImageLoaded, onReset]);

    // 请求截图
    const requestScreenshot = useCallback(
      async (overrideVirtualDisplayId?: string | null) => {
        if (connectionStatus !== "connected" || !controllerId) {
          return;
        }

        const virtualDisplayId =
          controllerType === "adb"
            ? overrideVirtualDisplayId !== undefined
              ? overrideVirtualDisplayId
              : selectedVirtualDisplayIdRef.current
            : null;
        const usingVirtualDisplay = !!virtualDisplayId;

        requestAbortControllerRef.current?.abort();
        const abortController = new AbortController();
        requestAbortControllerRef.current = abortController;
        setIsLoading(true);
        setScreenshotError(null);
        setFailedVirtualDisplay(false);
        try {
          const result = await mfwProtocol.requestScreencap(
            usingVirtualDisplay
              ? {
                  controller_id: controllerId,
                  virtual_display_id: virtualDisplayId,
                }
              : {
                  controller_id: controllerId,
                  ...getScreenshotResolutionParams({
                    screenshotResolutionMode: resolutionMode,
                    screenshotResolutionValue: resolutionValue,
                    screenshotExpandWidth: expandWidth,
                    screenshotExpandHeight: expandHeight,
                  }),
                },
            abortController.signal,
          );
          if (abortController.signal.aborted) return;

          if (result.success && result.image) {
            emitAchievementEvent("achievement:tool_screenshot_captured");
            setScreenshot(result.image);
            setScreenshotSource("device");
            setScreenshotError(null);
            setFailedVirtualDisplay(false);
            setImageLoaded(false);
            onScreenshotChangeRef.current?.(result.image, "device");
          } else {
            const errText = result.error || "截图失败";
            setScreenshotError(errText);
            setFailedVirtualDisplay(usingVirtualDisplay);
            message.error(errText);
          }
        } catch (error) {
          if (!(error instanceof DOMException && error.name === "AbortError")) {
            const errText = error instanceof Error ? error.message : "截图失败";
            setScreenshotError(errText);
            setFailedVirtualDisplay(usingVirtualDisplay);
            message.error(errText);
          }
        } finally {
          if (requestAbortControllerRef.current === abortController) {
            requestAbortControllerRef.current = null;
            setIsLoading(false);
          }
        }
      },
      [
        connectionStatus,
        controllerType,
        controllerId,
        resolutionMode,
        resolutionValue,
        expandWidth,
        expandHeight,
      ],
    );

    const handleVirtualDisplayTargetChange = useCallback(
      (nextDisplayId: string | null) => {
        selectedVirtualDisplayIdRef.current = nextDisplayId;
        void requestScreenshot(nextDisplayId);
      },
      [requestScreenshot],
    );

    const handleRefreshVirtualDisplays = useCallback(() => {
      if (!controllerId) return;
      void refreshAdbVirtualDisplays(controllerId);
    }, [controllerId]);

    const handleFallbackToDefaultScreen = useCallback(() => {
      setAdbVirtualDisplayId?.(null);
      selectedVirtualDisplayIdRef.current = null;
      void requestScreenshot(null);
    }, [setAdbVirtualDisplayId, requestScreenshot]);

    // 上传本地图片作为底图
    const handleUploadClick = useCallback(() => {
      fileInputRef.current?.click();
    }, []);

    const handleFileChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        // 清空 input 值，确保同一文件可重复选择
        e.target.value = "";
        if (!file) return;

        if (!file.type.startsWith("image/")) {
          message.warning("请选择图片文件");
          return;
        }

        requestAbortControllerRef.current?.abort();
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = reader.result as string;
          setScreenshot(dataUrl);
          setScreenshotSource("upload");
          setScreenshotError(null);
          setFailedVirtualDisplay(false);
          setImageLoaded(false);
          onScreenshotChangeRef.current?.(dataUrl, "upload");
        };
        reader.onerror = () => {
          message.error("图片读取失败");
        };
        reader.readAsDataURL(file);
      },
      [],
    );

    // 每次打开时重新截图（已连接设备时自动截一张；未连接则等待上传）
    useEffect(() => {
      if (!open) return;

      // 清除旧截图
      setScreenshot(null);
      setScreenshotSource(null);
      setScreenshotError(null);
      setFailedVirtualDisplay(false);
      setImageSize(null);
      setImageLoaded(false);
      onScreenshotChangeRef.current?.(null);
      resetViewport();
      onResetRef.current?.();
      let requestTimerId: ReturnType<typeof setTimeout> | undefined;
      if (connectionStatus === "connected" && controllerId) {
        // StrictMode 会对首次挂载执行一次 setup/cleanup 探测。延迟到下一任务，
        // 使探测轮能在请求到达 MaaFW 前取消，避免连续发出两个主动截图。
        requestTimerId = setTimeout(() => {
          void requestScreenshot();
        }, 0);
      }
      return () => {
        if (requestTimerId !== undefined) clearTimeout(requestTimerId);
        requestAbortControllerRef.current?.abort();
      };
    }, [open, requestScreenshot, resetViewport, connectionStatus, controllerId]);

    // 加载图片
    useEffect(() => {
      if (!screenshot) {
        setImageLoaded(false);
        setImageSize(null);
        loadedImageRef.current = null;
        return;
      }

      const img = new Image();
      img.onload = () => {
        // 存储到 ref 并触发重渲染
        loadedImageRef.current = img;
        setImageSize({ width: img.naturalWidth, height: img.naturalHeight });
        setImageLoaded(true);
        // 通知子组件图片
        onImageLoadedRef.current?.(img);
      };
      img.src = screenshot;
    }, [screenshot]);

    // 关闭时重置状态
    const handleClose = useCallback(() => {
      requestAbortControllerRef.current?.abort();
      requestAbortControllerRef.current = null;
      setScreenshot(null);
      setScreenshotSource(null);
      setScreenshotError(null);
      setFailedVirtualDisplay(false);
      setImageSize(null);
      setIsLoading(false);
      resetViewport();
      onReset?.();
      onClose();
    }, [onClose, resetViewport, onReset]);

    // Canvas 渲染 Props
    const canvasRenderProps: CanvasRenderProps | null = screenshot
      ? {
          ...viewportProps,
          screenshot,
          canvasRef,
          imageLoaded,
          imageElement: loadedImageRef.current,
        }
      : null;

    return (
      <Modal
        title={title}
        open={open}
        onCancel={handleClose}
        width={1300}
        footer={null}
        centered
        styles={{
          body: {
            maxHeight: "calc(100vh - 120px)",
            overflowY: "auto",
            padding: 16,
          },
        }}
      >
        <Spin spinning={isLoading} description="截图中...">
          {/* 左右分栏布局 */}
          <div className={boundedLayout ? styles.boundedLayout : undefined}
            style={boundedLayout ? undefined : { display: "flex", gap: 16, minHeight: 500 }}>
            {/* 截图显示区（左侧） */}
            <div className={boundedLayout ? styles.previewPane : undefined}
              style={boundedLayout ? undefined : { flex: 1, display: "flex", flexDirection: "column" }}>
              {/* 截图预览标题 */}
              <div
                style={{
                  marginBottom: 12,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                  flexShrink: 0,
                }}
              >
                <Space size={8} align="center">
                  <span
                    style={{
                      fontSize: 14,
                      fontWeight: 500,
                      color: "#262626",
                    }}
                  >
                    截图预览
                  </span>
                  <Button
                    icon={<UploadOutlined />}
                    onClick={handleUploadClick}
                    size="small"
                  >
                    上传图片
                  </Button>
                  {isConnectedAdb && (
                    <VirtualDisplaySelect
                      compact
                      onTargetChange={handleVirtualDisplayTargetChange}
                    />
                  )}
                </Space>

                {/* 视图控制 */}
                {screenshot && (
                  <Space size={4}>
                    <Tooltip title="缩小 (滚轮向下)">
                      <Button
                        size="small"
                        icon={<ZoomOutOutlined />}
                        onClick={handleZoomOut}
                      />
                    </Tooltip>
                    <Tooltip title="放大 (滚轮向上)">
                      <Button
                        size="small"
                        icon={<ZoomInOutlined />}
                        onClick={handleZoomIn}
                      />
                    </Tooltip>
                    <Tooltip title="适应窗口">
                      <Button
                        size="small"
                        icon={<FullscreenOutlined />}
                        onClick={handleZoomReset}
                      />
                    </Tooltip>
                    <span
                      style={{
                        marginLeft: 4,
                        fontSize: 12,
                        color: "#8c8c8c",
                        minWidth: 42,
                        textAlign: "center",
                      }}
                    >
                      {Math.round(scale * 100)}%
                    </span>
                  </Space>
                )}
              </div>

              {/* 虚拟屏截图失败（已有旧图时提供原地恢复条） */}
              {screenshot && screenshotError && failedVirtualDisplay && (
                <Alert
                  type="error"
                  showIcon
                  style={{ marginBottom: 8 }}
                  title={screenshotError}
                  action={
                    <Space size={4}>
                      <Button
                        size="small"
                        loading={adbVirtualDisplaysLoading}
                        onClick={handleRefreshVirtualDisplays}
                      >
                        刷新虚拟屏
                      </Button>
                      <Button
                        size="small"
                        onClick={handleFallbackToDefaultScreen}
                      >
                        切回默认屏幕
                      </Button>
                    </Space>
                  }
                />
              )}

              {/* 截图显示区 */}
              <div
                ref={containerRef}
                style={{
                  width: "100%",
                  ...(boundedLayout ? { flex: 1, minHeight: 0 } : { paddingBottom: "56.25%" }),
                  backgroundColor: "#fafafa",
                  borderRadius: 8,
                  overflow: "hidden",
                  position: "relative",
                  border: "1px solid #e8e8e8",
                }}
              >
                {canvasRenderProps ? (
                  renderCanvas(canvasRenderProps)
                ) : (
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      padding: 16,
                      textAlign: "center",
                    }}
                  >
                    <span style={{ color: screenshotError ? "#ff4d4f" : "#999", maxWidth: 520 }}>
                      {screenshotError
                        ? screenshotError
                        : isConnected
                          ? "等待截图..."
                          : "未连接设备，请点击上方“上传图片”选择本地图片作为底图"}
                    </span>
                    {screenshotError && failedVirtualDisplay && (
                      <Space size={8} style={{ marginTop: 12 }}>
                        <Button
                          size="small"
                          type="primary"
                          loading={adbVirtualDisplaysLoading}
                          onClick={handleRefreshVirtualDisplays}
                        >
                          刷新虚拟屏
                        </Button>
                        <Button
                          size="small"
                          onClick={handleFallbackToDefaultScreen}
                        >
                          切回默认屏幕
                        </Button>
                      </Space>
                    )}
                    {!isConnected && (
                      <Button
                        type="link"
                        onClick={() => {
                          handleClose();
                          openConnectionPanel();
                        }}
                      >
                        打开连接设备面板
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* 提示 */}
              {screenshot && (
                <div style={{ marginTop: 8, textAlign: "center" }}>
                  <span style={{ color: "#8c8c8c", fontSize: 12 }}>
                    💡 滚轮缩放 | 按住空格或中键拖动
                    {imageSize
                      ? ` | ${imageSize.width} × ${imageSize.height}`
                      : ""}
                    {isConnectedAdb &&
                      screenshotSource === "device" &&
                      !!selectedAdbVirtualDisplayId && (
                        <Tooltip title="虚拟显示器截图按原生尺寸返回，忽略全局截图分辨率设置">
                          <span style={{ color: "#1677ff", marginLeft: 4 }}>
                            （虚拟屏原生尺寸）
                          </span>
                        </Tooltip>
                      )}
                  </span>
                </div>
              )}
              {previewFooter && <div className={styles.previewFooter}>{previewFooter}</div>}
            </div>

            {/* 参数配置区（右侧） */}
            <div
              className={boundedLayout ? styles.parameterPane : undefined}
              style={boundedLayout ? undefined : {
                width: 340,
                display: "flex",
                flexDirection: "column",
              }}
            >
              {/* 调节参数标题 */}
              <div
                style={{
                  marginBottom: 12,
                  fontSize: 14,
                  fontWeight: 500,
                  color: "#262626",
                }}
              >
                调节参数
              </div>

              {/* 自定义工具栏 */}
              {screenshot && renderToolbar && (
                <div style={{ marginBottom: 16 }}>
                  {renderToolbar(viewportProps)}
                </div>
              )}

              {/* 参数配置区域 */}
              <div style={{ flex: 1, minHeight: 0, overflowY: "auto", ...(boundedLayout ? { paddingRight: 4, scrollbarGutter: "stable" } : {}) }}>{children}</div>

              {/* 分割线 */}
              <div
                style={{
                  marginTop: 16,
                  marginBottom: 12,
                  borderTop: "1px solid #f0f0f0",
                }}
              />

              {/* 操作按钮 */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  flexShrink: 0,
                }}
              >
                <Space size="small">
                  <Tooltip title={isConnected ? "" : "未连接设备"}>
                    <Button
                      icon={<ReloadOutlined />}
                      onClick={() => {
                        void requestScreenshot();
                      }}
                      disabled={isLoading || !isConnected}
                      size={boundedLayout ? undefined : "small"}
                    >
                      重新截图
                    </Button>
                  </Tooltip>
                  {!boundedLayout && <Button
                    icon={<CloseOutlined />}
                    onClick={handleClose}
                    size="small"
                  >
                    取消
                  </Button>}
                </Space>
                <Space size="small">
                  {extraButtons}
                  <Button
                    type={boundedLayout ? "default" : "primary"}
                    icon={boundedLayout ? <CloseOutlined /> : <CheckOutlined />}
                    onClick={onConfirm}
                    disabled={confirmDisabled}
                    size={boundedLayout ? undefined : "small"}
                  >
                    {confirmText}
                  </Button>
                </Space>
              </div>
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={handleFileChange}
          />
        </Spin>
      </Modal>
    );
  }
);
