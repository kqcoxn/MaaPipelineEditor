import { memo, useCallback, useMemo } from "react";
import { Button, Select, Tooltip, Typography } from "antd";
import { ReloadOutlined, DesktopOutlined, QuestionCircleOutlined } from "@ant-design/icons";
import { useMFWStore, type AdbVirtualDisplay } from "@/stores/connection/mfwStore";
import { mfwProtocol } from "@/services/server";

const DEFAULT_VALUE = "__default__";
const EMPTY_HINT =
  "未检测到虚拟显示器（依赖 Android SurfaceFlinger 支持），请确认已启动后刷新";
let activeRefreshSeq = 0;

const tailOf = (id: string) => (id.length > 4 ? `…${id.slice(-4)}` : id);

export const formatVirtualDisplaySize = (
  d: Pick<AdbVirtualDisplay, "width" | "height">,
) => (d.width > 0 && d.height > 0 ? `${d.width}×${d.height}` : "");

export function formatVirtualDisplayLabel(
  display: AdbVirtualDisplay,
  index: number,
  allDisplays: AdbVirtualDisplay[],
  nameCounts?: Map<string, number>,
): string {
  const name = (display.name ?? "").trim();
  const size = formatVirtualDisplaySize(display);
  const tail = tailOf(display.id);
  if (!name) {
    return size
      ? `虚拟显示器 #${index + 1} (${tail}) · ${size}`
      : `虚拟显示器 #${index + 1} (${tail})`;
  }
  const count = nameCounts
    ? (nameCounts.get(name) ?? 0)
    : allDisplays.reduce(
        (n, item) => n + ((item.name ?? "").trim() === name ? 1 : 0),
        0,
      );
  if (count > 1) {
    return size
      ? `${name} #${index + 1} (${tail}) · ${size}`
      : `${name} #${index + 1} (${tail})`;
  }
  return size ? `${name} (${size})` : name;
}

export function getSelectedVirtualDisplaySummary(
  displayId: string | null,
  displays: AdbVirtualDisplay[],
): string | null {
  if (!displayId) return null;
  const idx = displays.findIndex((item) => item.id === displayId);
  return idx >= 0
    ? formatVirtualDisplayLabel(displays[idx], idx, displays)
    : `虚拟显示器 (${tailOf(displayId)})`;
}

export async function refreshAdbVirtualDisplays(
  controllerId: string,
): Promise<boolean> {
  const isActive = (s: ReturnType<typeof useMFWStore.getState>) =>
    !!controllerId &&
    s.connectionStatus === "connected" &&
    s.controllerType === "adb" &&
    s.controllerId === controllerId;

  const state = useMFWStore.getState();
  if (!isActive(state)) return false;

  const seq = ++activeRefreshSeq;
  state.setAdbVirtualDisplaysState({ loading: true, error: null });
  try {
    const res = await mfwProtocol.listAdbVirtualDisplays(controllerId);
    const latest = useMFWStore.getState();
    if (seq !== activeRefreshSeq || !isActive(latest)) return false;

    if (res.success) {
      const displays: AdbVirtualDisplay[] = Array.isArray(res.displays)
        ? res.displays
            .filter(
              (d): d is AdbVirtualDisplay =>
                !!d && typeof d.id === "string" && d.id.length > 0,
            )
            .map((d) => ({
              id: d.id,
              name: typeof d.name === "string" ? d.name : "",
              width: typeof d.width === "number" ? d.width : 0,
              height: typeof d.height === "number" ? d.height : 0,
            }))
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
      error: res.error || "获取虚拟显示器列表失败",
    });
  } catch (err) {
    const latest = useMFWStore.getState();
    if (seq === activeRefreshSeq && isActive(latest)) {
      latest.setAdbVirtualDisplaysState({
        loaded: true,
        loading: false,
        error: err instanceof Error ? err.message : "获取虚拟显示器列表失败",
      });
    }
  }
  return false;
}

interface VirtualDisplaySelectProps {
  compact?: boolean;
  disabled?: boolean;
  onTargetChange?: (id: string | null) => void;
}

export const VirtualDisplaySelect = memo(
  ({ compact = false, disabled = false, onTargetChange }: VirtualDisplaySelectProps) => {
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

    const handleRefresh = useCallback(() => {
      if (controllerId) void refreshAdbVirtualDisplays(controllerId);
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
        const nextId = value === DEFAULT_VALUE ? null : value;
        if (nextId !== selectedId) {
          setSelectedId(nextId);
          onTargetChange?.(nextId);
        }
      },
      [selectedId, setSelectedId, onTargetChange],
    );

    const hasSelected =
      !!selectedId && displays.some((item) => item.id === selectedId);
    const isStale = !!selectedId && loaded && !loading && !hasSelected;

    const options = useMemo(() => {
      const counts = new Map<string, number>();
      for (const d of displays) {
        const name = (d.name ?? "").trim();
        if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      const list: Array<{ label: string; value: string; disabled?: boolean }> = [
        { label: "默认屏幕", value: DEFAULT_VALUE },
        ...displays.map((d, i) => ({
          label: formatVirtualDisplayLabel(d, i, displays, counts),
          value: d.id,
        })),
      ];
      if (selectedId && !hasSelected) {
        list.push({
          label: `${isStale ? "已失效虚拟屏" : "虚拟显示器"} (${tailOf(selectedId)})`,
          value: selectedId,
          disabled: isStale,
        });
      }
      return list;
    }, [displays, selectedId, hasSelected, isStale]);

    if (connectionStatus !== "connected" || controllerType !== "adb" || !controllerId) {
      return null;
    }

    const footerNote =
      error || (loaded && !loading && displays.length === 0 ? EMPTY_HINT : null);
    const helpTooltip =
      "对手动截图工具、MPE Recorder 与 FlowScope 调试（画面与定向输入动作）生效，遵循全局截图分辨率设置，即时切换无需重连（依赖系统 SurfaceFlinger / screencap / input -d 支持）";
    const statusError =
      error ||
      (isStale
        ? "当前虚拟显示器已失效，请刷新并重新选择或切回默认屏幕"
        : null);

    return (
      <div
        style={{
          display: "flex",
          flexDirection: compact ? "row" : "column",
          alignItems: compact ? "center" : "stretch",
          gap: 4,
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
            <Tooltip title="选择虚拟显示器目标（手动截图工具、MPE Recorder 与 FlowScope 调试画面及定向输入动作生效，遵循全局截图分辨率设置）">
              <DesktopOutlined
                style={{
                  color: isStale ? "#ff4d4f" : selectedId ? "#1677ff" : "#8c8c8c",
                  fontSize: 13,
                }}
              />
            </Tooltip>
          ) : (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                截图目标
              </Typography.Text>
              <Tooltip title={helpTooltip}>
                <QuestionCircleOutlined
                  style={{ fontSize: 12, color: "#8c8c8c", cursor: "help" }}
                />
              </Tooltip>
            </span>
          )}
          <Select
            aria-label="截图目标"
            size="small"
            disabled={disabled}
            value={selectedId ?? DEFAULT_VALUE}
            onChange={handleChange}
            onOpenChange={handleOpenChange}
            loading={loading}
            status={isStale ? "error" : undefined}
            popupMatchSelectWidth={false}
            style={compact ? { width: 210, minWidth: 180 } : { flex: 1, minWidth: 0 }}
            options={options}
            popupRender={(menu) => (
              <div>
                {menu}
                {footerNote && (
                  <div
                    style={{
                      padding: "6px 12px",
                      borderTop: "1px solid #f0f0f0",
                      color: error ? "#ff4d4f" : "#8c8c8c",
                      fontSize: 12,
                      maxWidth: 320,
                      whiteSpace: "normal",
                    }}
                  >
                    {footerNote}
                  </div>
                )}
              </div>
            )}
          />
          <Tooltip title="刷新虚拟显示器列表">
            <Button
              aria-label="刷新虚拟显示器列表"
              size="small"
              disabled={disabled}
              icon={<ReloadOutlined />}
              onClick={handleRefresh}
              loading={loading}
            />
          </Tooltip>
        </div>
        {!compact && statusError && (
          <Typography.Text
            type="danger"
            style={{ fontSize: 12 }}
          >
            {statusError}
          </Typography.Text>
        )}
      </div>
    );
  },
);
