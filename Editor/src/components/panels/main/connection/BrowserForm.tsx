import { memo } from "react";
import { Alert, Input, InputNumber, Segmented, Select, Space, Switch, Typography } from "antd";
import { useMFWStore } from "@/stores/connection/mfwStore";
import {
  browserViewportError,
  type BrowserConnectionMode,
  type BrowserControllerOptions,
  type BrowserInputMethod,
} from "@/services/protocols/extraControllers";

const { Text } = Typography;

export const BrowserForm = memo(
  ({
    value,
    onChange,
  }: {
    value: BrowserControllerOptions;
    onChange: (next: BrowserControllerOptions) => void;
  }) => {
    const pages = useMFWStore((s) => s.browserPages);
    const pending = useMFWStore((s) => s.browserDiscoveryPending);
    const error = useMFWStore((s) => s.browserDiscoveryError);
    const viewportError =
      value.mode === "Launch" ? browserViewportError(value.width, value.height) : null;

    const handleModeChange = (mode: BrowserConnectionMode) => {
      if (mode === value.mode) return;
      onChange({
        ...value,
        mode,
        ...(mode === "Launch" ? { target_id: "" } : {}),
      });
    };

    const modeDescription =
      value.mode === "Attach"
        ? "连接本机 Chrome（144+ 需在 chrome://inspect/#remote-debugging 启用远程调试）。先点击刷新枚举页面，再选择目标标签页。"
        : value.mode === "Endpoint"
          ? "连接已开启 CDP 的浏览器地址（如 http://127.0.0.1:9222 或 ws://.../devtools/browser/<id>）。填写地址后点击刷新枚举页面。"
          : "连接时自动启动独立 Chromium 浏览器并打开指定 URL，断开/销毁时自动关闭由其启动的浏览器。";

    return (
      <Space orientation="vertical" style={{ width: "100%" }} size={12}>
        <Alert
          type="info"
          showIcon
          title="Browser 控制器（CDP）"
          description={modeDescription}
        />

        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            连接模式
          </Text>
          <Segmented<BrowserConnectionMode>
            block
            value={value.mode}
            onChange={handleModeChange}
            options={[
              { label: "Attach 本机", value: "Attach" },
              { label: "Endpoint 地址", value: "Endpoint" },
              { label: "Launch 启动", value: "Launch" },
            ]}
          />
        </div>

        {value.mode !== "Launch" && error && (
          <Alert type="error" showIcon title="枚举浏览器页面失败" description={error} />
        )}

        {value.mode === "Endpoint" && (
          <div>
            <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
              CDP 调试地址 <span style={{ color: "#ff4d4f" }}>*</span>
            </Text>
            <Input
              aria-label="CDP 调试地址"
              placeholder="例如 http://127.0.0.1:9222 或 ws://127.0.0.1:9222/devtools/browser/..."
              value={value.endpoint || ""}
              onChange={(event) => onChange({ ...value, endpoint: event.target.value })}
              allowClear
            />
          </div>
        )}

        {value.mode !== "Launch" && (
          <>
            <div>
              <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                已发现页面
              </Text>
              <Select
                aria-label="已发现浏览器页面"
                style={{ width: "100%" }}
                loading={pending}
                allowClear
                value={
                  pages.some((page) => page.target_id === value.target_id)
                    ? value.target_id
                    : undefined
                }
                placeholder={
                  pending
                    ? "正在枚举页面…"
                    : pages.length > 0
                      ? "选择要连接的页面"
                      : "点击下方刷新枚举 HTTP(S) 页面"
                }
                options={pages.map((page) => ({
                  value: page.target_id,
                  label: page.title ? `${page.title} (${page.url})` : page.url || page.target_id,
                }))}
                onChange={(targetId) => {
                  const matched = pages.find((page) => page.target_id === targetId);
                  onChange({
                    ...value,
                    target_id: targetId || "",
                    name: matched?.title || matched?.url || value.name,
                  });
                }}
              />
            </div>

            <div>
              <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                页面 Target ID <span style={{ color: "#ff4d4f" }}>*</span>
              </Text>
              <Input
                aria-label="浏览器页面 Target ID"
                placeholder="从上方列表选择，或手动填写目标页面 Target ID"
                value={value.target_id || ""}
                onChange={(event) => onChange({ ...value, target_id: event.target.value })}
                allowClear
              />
            </div>
          </>
        )}

        {value.mode === "Launch" && (
          <>
            <div>
              <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                目标页面 URL <span style={{ color: "#ff4d4f" }}>*</span>
              </Text>
              <Input
                aria-label="启动页面 URL"
                placeholder="例如 https://example.com"
                value={value.url || ""}
                onChange={(event) => onChange({ ...value, url: event.target.value })}
                allowClear
              />
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                无头模式（Headless）
              </Text>
              <Switch
                aria-label="无头模式"
                checked={!!value.headless}
                onChange={(headless) => onChange({ ...value, headless })}
              />
            </div>

            <div>
              <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                固定视口尺寸（可选，需成对填写 1–16384）
              </Text>
              <Space style={{ width: "100%" }}>
                <InputNumber
                  aria-label="视口宽度"
                  placeholder="宽度"
                  min={1}
                  max={16384}
                  precision={0}
                  style={{ width: 140 }}
                  status={viewportError ? "error" : undefined}
                  value={value.width ?? null}
                  onChange={(val) => onChange({ ...value, width: val ?? undefined })}
                />
                <Text type="secondary">×</Text>
                <InputNumber
                  aria-label="视口高度"
                  placeholder="高度"
                  min={1}
                  max={16384}
                  precision={0}
                  style={{ width: 140 }}
                  status={viewportError ? "error" : undefined}
                  value={value.height ?? null}
                  onChange={(val) => onChange({ ...value, height: val ?? undefined })}
                />
              </Space>
              {viewportError && (
                <Text type="danger" style={{ fontSize: 12, display: "block", marginTop: 4 }}>
                  {viewportError}
                </Text>
              )}
            </div>

            <div>
              <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
                浏览器可执行文件路径（可选）
              </Text>
              <Input
                aria-label="浏览器可执行文件路径"
                placeholder="留空自动查找本机 Chrome / Chromium"
                value={value.executable || ""}
                onChange={(event) => onChange({ ...value, executable: event.target.value })}
                allowClear
              />
            </div>
          </>
        )}

        {value.mode !== "Endpoint" && (
          <div>
            <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
              用户数据目录 User Data Dir（可选）
            </Text>
            <Input
              aria-label="浏览器用户数据目录"
              placeholder={
                value.mode === "Attach"
                  ? "包含 DevToolsActivePort 的目录，留空使用默认 Chrome 配置"
                  : "留空使用 MaaFramework 专用目录（请勿复用日常浏览器目录）"
              }
              value={value.user_data_dir || ""}
              onChange={(event) => onChange({ ...value, user_data_dir: event.target.value })}
              allowClear
            />
          </div>
        )}

        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            输入方式
          </Text>
          <Select<BrowserInputMethod>
            aria-label="浏览器输入方式"
            style={{ width: "100%" }}
            value={value.input_method || "Mouse"}
            onChange={(input_method) => onChange({ ...value, input_method })}
            options={[
              { label: "Mouse（鼠标输入，默认）", value: "Mouse" },
              { label: "Touch（单指触控输入）", value: "Touch" },
            ]}
          />
        </div>
      </Space>
    );
  },
);
