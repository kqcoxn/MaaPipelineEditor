import { List } from "../../../SimpleList";
import { memo, useMemo, useState } from "react";
import { Typography, Input, InputNumber, Select, Alert, Checkbox, Space } from "antd";
import type { LinuxControllerOptions } from "@/services/protocols/linuxController";
import {
  DesktopOutlined,
  CheckCircleOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import type { LinuxCompositor } from "@/stores/connection/mfwStore";
import { filterControllerList } from "./listSearch";

const { Text } = Typography;

interface LinuxFormProps {
  options: LinuxControllerOptions;
  onOptionsChange: (value: LinuxControllerOptions) => void;
  sockets: LinuxCompositor[];
  selectedSocket: LinuxCompositor | null;
  onSelect: (socket: LinuxCompositor) => void;
  manualPath: string;
  onManualPathChange: (value: string) => void;
  useWin32VkCode: boolean;
  onUseWin32VkCodeChange: (value: boolean) => void;
  loading: boolean;
}

export const LinuxForm = memo(
  ({
    options,
    onOptionsChange,
    sockets,
    selectedSocket,
    onSelect,
    manualPath,
    onManualPathChange,
    useWin32VkCode,
    onUseWin32VkCodeChange,
    loading,
  }: LinuxFormProps) => {
    const [searchText, setSearchText] = useState("");
    const filteredSockets = useMemo(
      () =>
        filterControllerList(sockets, searchText, (socket) => [
          socket.name,
          socket.socket_path,
        ]),
      [searchText, sockets],
    );

    const handleSelectPreset = (socket: LinuxCompositor) => {
      onSelect(socket);
      onManualPathChange(""); // 清空手动输入
    };

    const handleManualChange = (value: string) => {
      onManualPathChange(value);
      if (selectedSocket) {
        onSelect(null as any); // 清空选择
      }
    };

    const hasListSelection = !!selectedSocket;
    const hasManualInput = manualPath.trim().length > 0;

    return (
      <div style={{ padding: "16px 24px" }}>
        <Space orientation="vertical" style={{ width: "100%", marginBottom: 16 }}>
          <Text>截图方式</Text>
          <Select aria-label="Linux 截图方式" style={{ width: "100%" }} value={options.screencap_method} onChange={(value) => onOptionsChange({ ...options, screencap_method: value })} options={[{value:"ExtImage",label:"ExtImage（ext-image-copy-capture-v1，推荐）"},{value:"Wlr",label:"Wlr（wlr-screencopy，已弃用）"},{value:"PipeWire",label:"PipeWire daemon 节点"},{value:"Weston",label:"Weston（weston_capture_v1）"}]} />
          {options.screencap_method === "Wlr" && <Alert type="warning" showIcon title="wlr-screencopy 协议已被 wlroots 上游弃用，建议迁移至 ExtImage。" />}
          {options.screencap_method === "Weston" && <Text type="secondary">Weston 会将下方选择或输入的 Wayland Socket 作为 weston_socket_path 连接。</Text>}
          <Text>输入方式</Text>
          <Select aria-label="Linux 输入方式" style={{ width: "100%" }} value={options.input_method} onChange={(value) => onOptionsChange({ ...options, input_method: value })} options={["None","Wlr","UInput","Libei"].map((value) => ({value,label:value}))} />
          {options.screencap_method === "PipeWire" && <><Text>PipeWire 节点 ID</Text><InputNumber aria-label="PipeWire 节点 ID" min={1} max={4294967295} precision={0} value={options.pw_node_id} onChange={(value) => onOptionsChange({...options,pw_node_id:value ?? undefined})} /><Text type="secondary">填写 gamescope 等会话 daemon 的节点 ID。桌面 portal 捕获需要在 LocalBridge 内建立授权会话，当前不提供。</Text></>}
          {options.input_method === "Libei" && <><Text>EIS socket 路径</Text><Input value={options.eis_socket_path} placeholder="/run/user/1000/gamescope-0-ei" onChange={(event) => onOptionsChange({...options,eis_socket_path:event.target.value})} /></>}
          {options.input_method === "UInput" && <><Text>UInput 设备路径</Text><Input value={options.uinput_path} placeholder="/dev/uinput" onChange={(event) => onOptionsChange({...options,uinput_path:event.target.value})} /><Text>UInput 屏幕宽 / 高</Text><Space><InputNumber aria-label="UInput 屏幕宽" min={1} precision={0} value={options.uinput_screen_width} onChange={(value) => onOptionsChange({...options,uinput_screen_width:value ?? undefined})} /><InputNumber aria-label="UInput 屏幕高" min={1} precision={0} value={options.uinput_screen_height} onChange={(value) => onOptionsChange({...options,uinput_screen_height:value ?? undefined})} /></Space></>}
        </Space>
        {/* 预设列表 */}
        <div style={{ marginBottom: 16 }}>
          <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
            可用 Socket 路径
          </Text>
          <Input
            placeholder="搜索名称或 Socket 路径..."
            prefix={<SearchOutlined />}
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            allowClear
            style={{ marginBottom: 12 }}
          />
          <List
            loading={loading}
            dataSource={filteredSockets}
            locale={{
              emptyText:
                sockets.length === 0
                  ? "暂无可用路径，请手动输入或点击刷新"
                  : "未找到匹配的 Socket 路径",
            }}
            split={false}
            renderItem={(socket) => {
              const isSelected =
                selectedSocket?.socket_path === socket.socket_path;
              return (
                <div
                  onClick={() => handleSelectPreset(socket)}
                  style={{
                    cursor: "pointer",
                    padding: "12px 16px",
                    marginBottom: 8,
                    borderRadius: 8,
                    border: isSelected
                      ? "2px solid #1890ff"
                      : "1px solid #f0f0f0",
                    backgroundColor: isSelected ? "#e6f7ff" : "#fafafa",
                    transition: "all 0.2s ease",
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected)
                      e.currentTarget.style.backgroundColor = "#f5f5f5";
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected)
                      e.currentTarget.style.backgroundColor = "#fafafa";
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <DesktopOutlined
                      style={{
                        fontSize: 24,
                        color: isSelected ? "#1890ff" : "#999",
                      }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        strong
                        ellipsis
                        style={{ display: "block", marginBottom: 4 }}
                      >
                        {socket.socket_path}
                      </Text>
                    </div>
                    {isSelected && (
                      <CheckCircleOutlined
                        style={{ color: "#1890ff", fontSize: 18 }}
                      />
                    )}
                  </div>
                </div>
              );
            }}
          />
        </div>

        {/* 分隔线 */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            margin: "16px 0",
          }}
        >
          <div style={{ flex: 1, height: 1, backgroundColor: "#f0f0f0" }} />
          <Text type="secondary" style={{ padding: "0 12px" }}>
            或手动输入
          </Text>
          <div style={{ flex: 1, height: 1, backgroundColor: "#f0f0f0" }} />
        </div>

        {/* 手动输入 */}
        <div style={{ marginBottom: 16 }}>
          <Input
            placeholder="例如: /run/user/1000/wayland-0"
            value={manualPath}
            onChange={(e) => handleManualChange(e.target.value)}
            prefix={<DesktopOutlined style={{ color: "#999" }} />}
            allowClear
            status={hasManualInput && hasListSelection ? "warning" : undefined}
          />
          {hasManualInput && hasListSelection && (
            <Text
              type="warning"
              style={{
                display: "block",
                marginTop: 4,
                fontSize: 12,
              }}
            >
              将使用手动输入的路径，列表选择将被忽略
            </Text>
          )}
        </div>

        {/* 键盘输入 Win32 Virtual Keycode 转换 */}
        <div style={{ marginBottom: 16 }}>
          <Checkbox
            checked={useWin32VkCode}
            onChange={(e) => onUseWin32VkCodeChange(e.target.checked)}
          >
            键盘输入使用 Win32 Virtual Keycode
          </Checkbox>
        </div>

        {/* 提示信息 */}
        <Alert
          title="提示"
          description={
            <div>
              <div>
                选择上方列表中的 socket 路径，或手动输入自定义路径。通常为{" "}
                <Text code>/run/user/$UID/wayland-0</Text>
              </div>
              <div style={{ marginTop: 4 }}>
                建议使用嵌套合成器会话，避免控制当前桌面。
              </div>
            </div>
          }
          type="info"
          showIcon
          style={{ marginTop: 16 }}
        />
      </div>
    );
  },
);
