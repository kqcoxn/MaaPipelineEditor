export type BrowserConnectionMode = "Attach" | "Launch" | "Endpoint";
export type BrowserInputMethod = "Mouse" | "Touch";

export interface BrowserControllerOptions {
  mode: BrowserConnectionMode;
  target_id?: string;
  user_data_dir?: string;
  endpoint?: string;
  url?: string;
  executable?: string;
  headless?: boolean;
  width?: number;
  height?: number;
  input_method: BrowserInputMethod;
  name?: string;
}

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

export const defaultBrowserOptions: BrowserControllerOptions = {
  mode: "Attach",
  target_id: "",
  user_data_dir: "",
  endpoint: "",
  url: "",
  executable: "",
  headless: false,
  input_method: "Mouse",
  name: "",
};

export function browserViewportError(width?: number, height?: number): string | null {
  const hasW = width !== undefined && width !== null;
  const hasH = height !== undefined && height !== null;
  if (!hasW && !hasH) return null;
  if (hasW !== hasH) return "视口宽度和高度必须成对填写";
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    (width as number) < 1 ||
    (width as number) > 16384 ||
    (height as number) < 1 ||
    (height as number) > 16384
  ) {
    return "视口尺寸必须为 1 到 16384 之间的整数";
  }
  return null;
}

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
