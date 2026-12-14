export interface CustomControllerOptions {
  library_path: string;
  config: string;
  name?: string;
}

export interface HarmonyOSControllerOptions {
  hdc_path: string;
  serial: string;
  screencap_methods: string[];
  input_methods: string[];
  config: string;
  name?: string;
}

export interface IPCControllerOptions {
  connection: string;
  name?: string;
}

export const HARMONYOS_DEFAULT_SCREENCAP_METHODS = [
  "SnapshotDisplayAndRecv",
  "ScreenCap",
];

export const HARMONYOS_DEFAULT_INPUT_METHODS = ["HdcShell"];

export const defaultCustomOptions: CustomControllerOptions = {
  library_path: "",
  config: "{}",
  name: "",
};

export const defaultHarmonyOSOptions: HarmonyOSControllerOptions = {
  hdc_path: "hdc",
  serial: "",
  screencap_methods: [...HARMONYOS_DEFAULT_SCREENCAP_METHODS],
  input_methods: [...HARMONYOS_DEFAULT_INPUT_METHODS],
  config: "{}",
  name: "",
};

export const defaultIPCOptions: IPCControllerOptions = {
  connection: "",
  name: "",
};

export function jsonObjectConfigError(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes("\0")) return "配置不能包含空字符";
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "配置必须是 JSON 对象";
    }
    return null;
  } catch {
    return "配置 JSON 格式无效";
  }
}
