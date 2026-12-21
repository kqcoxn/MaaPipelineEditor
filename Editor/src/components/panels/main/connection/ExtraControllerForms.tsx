import { memo } from "react";
import { Alert, Input, Select, Space, Typography } from "antd";
import { useMFWStore } from "@/stores/connection/mfwStore";
import {
  HARMONYOS_DEFAULT_INPUT_METHODS,
  HARMONYOS_DEFAULT_SCREENCAP_METHODS,
  jsonObjectConfigError,
  type CustomControllerOptions,
  type HarmonyOSControllerOptions,
  type IPCControllerOptions,
} from "@/services/protocols/extraControllers";

const { Text } = Typography;

export const HarmonyOSForm = memo(
  ({
    value,
    onChange,
  }: {
    value: HarmonyOSControllerOptions;
    onChange: (next: HarmonyOSControllerOptions) => void;
  }) => {
    const devices = useMFWStore((s) => s.harmonyosDevices);
    const pending = useMFWStore((s) => s.harmonyosDiscoveryPending);
    const discoveryError = useMFWStore((s) => s.harmonyosDiscoveryError);
    const configError = jsonObjectConfigError(value.config);
    return (
      <Space orientation="vertical" style={{ width: "100%" }} size={12}>
        <Alert
          type="info"
          showIcon
          title="HarmonyOS 控制器（HDC）"
          description="通过本机 HDC CLI 连接鸿蒙设备，支持点击下方刷新自动扫描在线设备。当前优先使用 snapshot_display，失败时回退到 screenCap；暂不支持多指手势与独立触点/按键按下抬起，长按会退化为点击。"
        />
        {discoveryError && (
          <Alert type="error" showIcon title="HarmonyOS 设备发现失败" description={discoveryError} />
        )}
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            已发现设备
          </Text>
          <Select
            aria-label="已发现 HarmonyOS 设备"
            style={{ width: "100%" }}
            loading={pending}
            allowClear
            value={devices.some((d) => d.serial === value.serial) ? value.serial : undefined}
            placeholder={
              pending
                ? "正在扫描 HDC 设备…"
                : devices.length > 0
                  ? "选择已发现的 HarmonyOS 设备"
                  : "点击下方刷新扫描，或在下方手动填写序列号"
            }
            options={devices.map((device) => ({
              value: device.serial,
              label:
                device.name && device.name !== device.serial
                  ? `${device.name} (${device.serial})`
                  : device.serial,
            }))}
            onChange={(serial) => {
              const matched = devices.find((d) => d.serial === serial);
              if (!matched) {
                onChange({ ...value, serial: "", name: "" });
                return;
              }
              onChange({
                ...value,
                hdc_path: matched.hdc_path || value.hdc_path,
                serial: matched.serial,
                screencap_methods:
                  matched.screencap_methods?.length
                    ? matched.screencap_methods
                    : value.screencap_methods,
                input_methods:
                  matched.input_methods?.length
                    ? matched.input_methods
                    : value.input_methods,
                config: matched.config || value.config,
                name: matched.name || matched.serial,
              });
            }}
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            HDC 可执行文件路径
          </Text>
          <Input
            aria-label="HDC 路径"
            placeholder="默认 hdc（使用系统 PATH）"
            value={value.hdc_path}
            onChange={(event) => onChange({ ...value, hdc_path: event.target.value })}
            allowClear
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            设备序列号 / 地址（可选）
          </Text>
          <Input
            aria-label="HarmonyOS 设备序列号"
            placeholder="留空连接默认 HDC 设备，或填写 hdc list targets 输出的标识"
            value={value.serial}
            onChange={(event) => onChange({ ...value, serial: event.target.value })}
            allowClear
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            截图方式（可多选）
          </Text>
          <Select
            mode="multiple"
            aria-label="HarmonyOS 截图方式"
            style={{ width: "100%" }}
            value={value.screencap_methods}
            onChange={(methods) => onChange({ ...value, screencap_methods: methods })}
            options={HARMONYOS_DEFAULT_SCREENCAP_METHODS.map((method) => ({
              label: method,
              value: method,
            }))}
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            输入方式
          </Text>
          <Select
            mode="multiple"
            aria-label="HarmonyOS 输入方式"
            style={{ width: "100%" }}
            value={value.input_methods}
            onChange={(methods) => onChange({ ...value, input_methods: methods })}
            options={HARMONYOS_DEFAULT_INPUT_METHODS.map((method) => ({
              label: method,
              value: method,
            }))}
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            额外配置（JSON 对象，可选）
          </Text>
          <Input.TextArea
            aria-label="HarmonyOS 额外配置"
            rows={3}
            value={value.config}
            status={configError ? "error" : undefined}
            onChange={(event) => onChange({ ...value, config: event.target.value })}
          />
          {configError && <Text type="danger" style={{ fontSize: 12 }}>{configError}</Text>}
        </div>
      </Space>
    );
  },
);

export const IPCForm = memo(
  ({
    value,
    onChange,
  }: {
    value: IPCControllerOptions;
    onChange: (next: IPCControllerOptions) => void;
  }) => (
    <Space orientation="vertical" style={{ width: "100%" }} size={12}>
      <Alert
        type="info"
        showIcon
        title="IPC 控制器"
        description="使用 Provider 提供的连接描述符创建控制器（包括 Windows 子会话 Provider）。截图与输入由 Provider 执行，任务识别与坐标换算仍在主进程完成。"
      />
      <div>
        <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
          连接描述符 <span style={{ color: "#ff4d4f" }}>*</span>
        </Text>
        <Input
          aria-label="IPC 连接描述符"
          placeholder="填写 Provider 输出的连接串"
          value={value.connection}
          onChange={(event) => onChange({ ...value, connection: event.target.value })}
          allowClear
        />
      </div>
      <div>
        <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
          显示名称（可选）
        </Text>
        <Input
          aria-label="IPC 显示名称"
          placeholder="默认使用连接描述符摘要"
          value={value.name || ""}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
          allowClear
        />
      </div>
    </Space>
  ),
);

export const CustomForm = memo(
  ({
    value,
    onChange,
  }: {
    value: CustomControllerOptions;
    onChange: (next: CustomControllerOptions) => void;
  }) => {
    const configError = jsonObjectConfigError(value.config);
    return (
      <Space orientation="vertical" style={{ width: "100%" }} size={12}>
        <Alert
          type="warning"
          showIcon
          title="加载外部原生动态库"
          description="Custom 控制器会通过 MaaCustomControllerCreateFromLibrary 加载指定的原生动态库（.dll / .so / .dylib），其代码将以 LocalBridge 进程权限运行。请仅加载来源可信的动态库。"
        />
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            动态库绝对路径 <span style={{ color: "#ff4d4f" }}>*</span>
          </Text>
          <Input
            aria-label="自定义控制器动态库路径"
            placeholder="例如 /path/to/libdevice.so 或 C:\path\to\device.dll"
            value={value.library_path}
            onChange={(event) => onChange({ ...value, library_path: event.target.value })}
            allowClear
          />
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            初始化配置（JSON 对象）
          </Text>
          <Input.TextArea
            aria-label="自定义控制器初始化配置"
            rows={4}
            placeholder="{}"
            value={value.config}
            status={configError ? "error" : undefined}
            onChange={(event) => onChange({ ...value, config: event.target.value })}
          />
          {configError && <Text type="danger" style={{ fontSize: 12 }}>{configError}</Text>}
        </div>
        <div>
          <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            显示名称（可选）
          </Text>
          <Input
            aria-label="自定义控制器名称"
            placeholder="默认使用动态库文件名"
            value={value.name || ""}
            onChange={(event) => onChange({ ...value, name: event.target.value })}
            allowClear
          />
        </div>
      </Space>
    );
  },
);
