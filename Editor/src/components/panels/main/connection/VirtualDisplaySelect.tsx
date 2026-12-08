import { memo, useCallback, useMemo } from "react";
import { Button, Select, Tooltip, Typography } from "antd";
import { ReloadOutlined, DesktopOutlined } from "@ant-design/icons";
import {
  useMFWStore,
  type AdbVirtualDisplay,
} from "@/stores/connection/mfwStore";
import { mfwProtocol } from "@/services/server";

const { Text } = Typography;

const DEFAULT_DISPLAY_VALUE = "__default__";

let activeRefreshSeq = 0;

function formatDisplayTail(id: string): string {
  return id.length > 4 ? `…${id.slice(-4)}` : id;
}

export function formatVirtualDisplaySize(display: Pick<AdbVirtualDisplay, "width" | "height">): string {
  return display.width > 0 && display.height > 0
    ? `${display.width}×${display.height}`
    : "尺寸未知";
}

export function formatVirtualDisplayLabel(
  display: AdbVirtualDisplay,
  index: number,
  allDisplays: AdbVirtualDisplay[],
): string {
  const rawName = display.name.trim();
  const sizeText = formatVirtualDisplaySize(display);
  const tail = formatDisplayTail(display.id);

  if (!rawName) {
    return `虚拟显示器 #${index + 1} (${tail}) · ${sizeText}`;
  }

  const isDuplicateName =
    allDisplays.filter((item) => item.name.trim() === rawName).length > 1;
  if (isDuplicateName) {
    return `${rawName} #${index + 1} (${tail}) · ${sizeText}`;
  }

  return `${rawName} (${sizeText})`;
}

export function getSelectedVirtualDisplaySummary(
  displayId: string | null,
  displays: AdbVirtualDisplay[],
): string | null {
  if (!displayId) return null;
  const index = displays.findIndex((item) => item.id === displayId);
  if (index >= 0) {
    return formatVirtualDisplayLabel(displays[index], index, displays);
  }
  return `虚拟显示器 (${formatDisplayTail(displayId)})`;
}

export async function refreshAdbVirtualDisplays(
  controllerId: string,
): Promise<boolean> {
  const state = useMFWStore.getState();
  if (
    !controllerId ||
    state.connectionStatus !== "connected" ||
    state.controllerType !== "adb" ||
    state.controllerId !== controllerId
  ) {
    return false;
  }

  const seq = ++activeRefreshSeq;
  state.setAdbVirtualDisplaysState({ loading: true, error: null });

  try {
    const result = await mfwProtocol.listAdbVirtualDisplays(controllerId);
    const latest = useMFWStore.getState();
    if (
      seq !== activeRefreshSeq ||
      latest.controllerId !== controllerId ||
      latest.controllerType !== "adb"
    ) {
      return false;
    }

    if (result.success) {
      const displays = Array.isArray(result.displays)
        ? result.displays.filter(
            (item): item is AdbVirtualDisplay =>
              !!item && typeof item.id === "string" && item.id.length > 0,
          )
        : [];
      latest.setAdbVirtualDisplaysState({
        displays,
        loaded: true,
        loading: false,
        error: null,
      });
      return true;
    }

    latest.setAdbVirtualDisplaysState({
      loaded: true,
      loading: false,
      error: result.error || "获取虚拟显示器列表失败",
    });
    return false;
  } catch (error) {
    const latest = useMFWStore.getState();
    if (
      seq !== activeRefreshSeq ||
      latest.controllerId !== controllerId ||
      latest.controllerType !== "adb"
    ) {
      return false;
    }
    latest.setAdbVirtualDisplaysState({
      loaded: true,
      loading: false,
      error: error instanceof Error ? error.message : "获取虚拟显示器列表失败",
    });
    return false;
  }
}

interface VirtualDisplaySelectProps {
  compact?: boolean;
  onTargetChange?: (displayId: string | null) => void;
}

export const VirtualDisplaySelect = memo(
  ({ compact = false, onTargetChange }: VirtualDisplaySelectProps) => {
    const {
      connectionStatus,
      controllerType,
      controllerId,
      adbVirtualDisplays: displays = [],
      adbVirtualDisplaysLoaded: loaded = false,
      adbVirtualDisplaysLoading: loading = false,
      adbVirtualDisplaysError: error = null,
      selectedAdbVirtualDisplayId: selectedId = null,
      setAdbVirtualDisplayId: setSelectedId,
    } = useMFWStore();

    const isConnectedAdb =
      connectionStatus === "connected" &&
      controllerType === "adb" &&
      !!controllerId;

    const handleRefresh = useCallback(() => {
      if (!controllerId) return;
      void refreshAdbVirtualDisplays(controllerId);
    }, [controllerId]);

    const handleOpenChange = useCallback(
      (open: boolean) => {
        if (open && controllerId && !loaded && !loading) {
          void refreshAdbVirtualDisplays(controllerId);
        }
      },
      [controllerId, loaded, loading],
    );

    const handleChange = useCallback(
      (value: string) => {
        const nextId = value === DEFAULT_DISPLAY_VALUE ? null : value;
        if (nextId === selectedId) return;
        setSelectedId(nextId);
        onTargetChange?.(nextId);
      },
      [selectedId, setSelectedId, onTargetChange],
    );

    const isSelectedStale =
      !!selectedId &&
      loaded &&
      !loading &&
      !displays.some((item) => item.id === selectedId);

    const options = useMemo(() => {
      const list: Array<{ label: string; value: string; disabled?: boolean }> = [
        { label: "默认屏幕", value: DEFAULT_DISPLAY_VALUE },
      ];

      displays.forEach((display, index) => {
        list.push({
          label: formatVirtualDisplayLabel(display, index, displays),
          value: display.id,
        });
      });

      if (selectedId && !displays.some((item) => item.id === selectedId)) {
        list.push({
          label: isSelectedStale
            ? `已失效虚拟屏 (${formatDisplayTail(selectedId)})`
            : `虚拟显示器 (${formatDisplayTail(selectedId)})`,
          value: selectedId,
          disabled: isSelectedStale,
        });
      }

      return list;
    }, [displays, selectedId, isSelectedStale]);

    if (!isConnectedAdb) {
      return null;
    }

    const selectValue = selectedId ?? DEFAULT_DISPLAY_VALUE;
    const isUsingVirtual = !!selectedId;

    return (
      <div
        style={{
          display: "flex",
          flexDirection: compact ? "row" : "column",
          alignItems: compact ? "center" : "stretch",
          gap: compact ? 6 : 6,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            width: compact ? "auto" : "100%",
          }}
        >
          {compact ? (
            <Tooltip title="选择手动截图目标（虚拟屏按原生尺寸返回，忽略全局截图分辨率设置）">
              <DesktopOutlined
                style={{
                  color: isSelectedStale
                    ? "#ff4d4f"
                    : isUsingVirtual
                      ? "#1677ff"
                      : "#8c8c8c",
                  fontSize: 13,
                }}
              />
            </Tooltip>
          ) : (
            <Text
              type="secondary"
              style={{ fontSize: 12, whiteSpace: "nowrap", flexShrink: 0 }}
            >
              截图目标
            </Text>
          )}
          <Select
            aria-label="截图目标"
            size="small"
            value={selectValue}
            onChange={handleChange}
            onOpenChange={handleOpenChange}
            loading={loading}
            status={isSelectedStale ? "error" : undefined}
            popupMatchSelectWidth={false}
            style={{
              width: compact ? 210 : undefined,
              flex: compact ? undefined : 1,
              minWidth: compact ? 180 : 0,
            }}
            options={options}
            popupRender={(menu) => (
              <div>
                {menu}
                {error ? (
                  <div
                    style={{
                      padding: "6px 12px",
                      borderTop: "1px solid #f0f0f0",
                      color: "#ff4d4f",
                      fontSize: 12,
                      maxWidth: 320,
                      whiteSpace: "normal",
                    }}
                  >
                    {error}
                  </div>
                ) : loaded && !loading && displays.length === 0 ? (
                  <div
                    style={{
                      padding: "6px 12px",
                      borderTop: "1px solid #f0f0f0",
                      color: "#8c8c8c",
                      fontSize: 12,
                    }}
                  >
                    未检测到虚拟显示器，请确认已启动后刷新
                  </div>
                ) : null}
              </div>
            )}
          />
          <Tooltip title="刷新虚拟显示器列表">
            <Button
              aria-label="刷新虚拟显示器列表"
              size="small"
              icon={<ReloadOutlined spin={loading} />}
              onClick={handleRefresh}
              loading={loading}
            />
          </Tooltip>
        </div>
        {!compact && (
          <Text
            type={error || isSelectedStale ? "danger" : "secondary"}
            style={{ fontSize: 12 }}
          >
            {error
              ? error
              : isSelectedStale
                ? "当前虚拟显示器已失效，请刷新并重新选择或切回默认屏幕"
                : isUsingVirtual
                  ? "按虚拟屏原生尺寸返回，忽略全局截图分辨率设置；仅手动截图工具生效，无需重连"
                  : "仅手动截图工具生效，即时切换无需重连"}
          </Text>
        )}
      </div>
    );
  },
);
