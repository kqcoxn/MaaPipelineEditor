import { desktopContext, desktopInvoke } from "@/features/desktop/host";

export interface OpenFileOptions {
  title?: string;
  filterName: string;
  extensions: string[];
  accept?: string;
  mimeType?: string;
  startIn?: string;
  preferNativePicker?: boolean;
}

export interface OpenedFile {
  name: string;
  mimeType: string;
  path?: string;
  text: () => Promise<string>;
  dataUrl: () => Promise<string>;
}

export type OpenFileResult =
  | { status: "selected"; file: OpenedFile; method: "desktop" | "picker" | "input" }
  | { status: "cancelled" };

interface DesktopOpenedFile {
  path: string;
  name: string;
  mimeType: string;
  contentBase64: string;
}

interface OpenFilePickerHandle {
  getFile(): Promise<File>;
}

type ShowOpenFilePickerFn = (options?: {
  startIn?: string;
  multiple?: boolean;
  types?: Array<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
}) => Promise<OpenFilePickerHandle[]>;

function getShowOpenFilePicker(): ShowOpenFilePickerFn | undefined {
  if (typeof window === "undefined") return undefined;
  const picker = (window as Window & { showOpenFilePicker?: unknown }).showOpenFilePicker;
  return typeof picker === "function" ? (picker as ShowOpenFilePickerFn) : undefined;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function normalizeDotExtensions(extensions: string[]): string[] {
  return extensions
    .map((ext) => ext.trim().toLowerCase())
    .filter(Boolean)
    .map((ext) => (ext.startsWith(".") ? ext : `.${ext}`));
}

function normalizeBareExtensions(extensions: string[]): string[] {
  return extensions
    .map((ext) => ext.trim().replace(/^\.+/, "").toLowerCase())
    .filter(Boolean);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

function wrapBrowserFile(file: File): OpenedFile {
  return {
    name: file.name,
    mimeType: file.type || "application/octet-stream",
    text: () => file.text(),
    dataUrl: () => readFileAsDataUrl(file),
  };
}

function openFileViaInput(accept: string): Promise<OpenFileResult> {
  return new Promise<OpenFileResult>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (accept) {
      input.accept = accept;
    }
    let settled = false;
    const finish = (result: OpenFileResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    input.addEventListener(
      "change",
      () => {
        const file = input.files?.[0];
        if (!file) {
          finish({ status: "cancelled" });
          return;
        }
        finish({
          status: "selected",
          file: wrapBrowserFile(file),
          method: "input",
        });
      },
      { once: true },
    );
    input.addEventListener(
      "cancel",
      () => {
        finish({ status: "cancelled" });
      },
      { once: true },
    );
    input.click();
  });
}

export async function openFileWithPicker(
  options: OpenFileOptions,
): Promise<OpenFileResult> {
  if (desktopContext) {
    const opened = await desktopInvoke<DesktopOpenedFile | null>("desktop_open_file", {
      title: options.title,
      filterName: options.filterName,
      extensions: normalizeBareExtensions(options.extensions),
    });
    if (!opened) {
      return { status: "cancelled" };
    }
    const mimeType = opened.mimeType || "application/octet-stream";
    return {
      status: "selected",
      method: "desktop",
      file: {
        name: opened.name,
        mimeType,
        path: opened.path,
        text: async () => new TextDecoder().decode(base64ToUint8Array(opened.contentBase64)),
        dataUrl: async () => `data:${mimeType};base64,${opened.contentBase64}`,
      },
    };
  }

  const dotExtensions = normalizeDotExtensions(options.extensions);
  const accept = options.accept ?? dotExtensions.join(",");
  const showOpenFilePicker = options.preferNativePicker
    ? getShowOpenFilePicker()
    : undefined;

  if (showOpenFilePicker) {
    try {
      const [fileHandle] = await showOpenFilePicker({
        startIn: options.startIn,
        multiple: false,
        types: options.mimeType
          ? [
              {
                description: options.filterName,
                accept: { [options.mimeType]: dotExtensions },
              },
            ]
          : undefined,
      });
      if (!fileHandle) {
        return { status: "cancelled" };
      }
      const file = await fileHandle.getFile();
      return {
        status: "selected",
        file: wrapBrowserFile(file),
        method: "picker",
      };
    } catch (error) {
      if (isAbortError(error)) {
        return { status: "cancelled" };
      }
      console.warn(
        "[openFile] showOpenFilePicker failed, fallback to file input:",
        error,
      );
    }
  }

  return openFileViaInput(accept);
}
