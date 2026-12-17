import { desktopContext, desktopInvoke } from "@/features/desktop/host";

export interface SaveFileType {
  description: string;
  mimeType: string;
  extensions: string[];
}

export interface SaveFileOptions {
  suggestedName: string;
  title?: string;
  fileType: SaveFileType;
  /** 延迟生成文件内容，保证在浏览器环境中先同步触发 showSaveFilePicker 而不丢失用户手势激活。 */
  getBlob: () => Blob | Promise<Blob>;
}

export type SaveFileResult =
  | {
      status: "saved";
      filename: string;
      path?: string;
      method: "desktop" | "picker" | "download";
    }
  | { status: "cancelled" };

interface DesktopSavedFile {
  path: string;
  name: string;
}

interface SaveFilePickerWritable {
  write(data: Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?: () => Promise<void>;
}

interface SaveFilePickerHandle {
  name?: string;
  createWritable(): Promise<SaveFilePickerWritable>;
}

type ShowSaveFilePickerFn = (options?: {
  suggestedName?: string;
  types?: Array<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
}) => Promise<SaveFilePickerHandle>;

function getShowSaveFilePicker(): ShowSaveFilePickerFn | undefined {
  if (typeof window === "undefined") return undefined;
  const picker = (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker;
  return typeof picker === "function" ? (picker as ShowSaveFilePickerFn) : undefined;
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

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === "function") {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const chunkSize = 0x8000;
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIndex = result.indexOf(",");
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("读取文件内容失败"));
    reader.readAsDataURL(blob);
  });
}

function triggerBrowserDownload(filename: string, blob: Blob): SaveFileResult {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { status: "saved", filename, method: "download" };
}

export function dataUrlToBlob(dataUrl: string, fallbackMimeType = "application/octet-stream"): Blob {
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex < 0) {
    throw new Error("无效的图片数据");
  }
  const header = dataUrl.slice(0, commaIndex);
  const mimeMatch = header.match(/^data:([^;,]+)/i);
  const mimeType = mimeMatch?.[1] || fallbackMimeType;
  const binary = atob(dataUrl.slice(commaIndex + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function saveFileWithPicker(
  options: SaveFileOptions,
): Promise<SaveFileResult> {
  if (desktopContext) {
    const blob = await options.getBlob();
    const contentBase64 = await blobToBase64(blob);
    const saved = await desktopInvoke<DesktopSavedFile | null>("desktop_save_file", {
      name: options.suggestedName,
      title: options.title,
      filterName: options.fileType.description,
      extensions: normalizeBareExtensions(options.fileType.extensions),
      contentBase64,
    });
    if (!saved) {
      return { status: "cancelled" };
    }
    return {
      status: "saved",
      filename: saved.name || options.suggestedName,
      path: saved.path,
      method: "desktop",
    };
  }

  const showSaveFilePicker = getShowSaveFilePicker();
  if (showSaveFilePicker) {
    const dotExtensions = normalizeDotExtensions(options.fileType.extensions);
    let fileHandle: SaveFilePickerHandle;
    try {
      // 必须在进入首个 await 之前同步发起，保留浏览器瞬态用户激活
      fileHandle = await showSaveFilePicker({
        suggestedName: options.suggestedName,
        types: [
          {
            description: options.fileType.description,
            accept: { [options.fileType.mimeType]: dotExtensions },
          },
        ],
      });
    } catch (error) {
      if (isAbortError(error)) {
        return { status: "cancelled" };
      }
      console.warn(
        "[saveFile] showSaveFilePicker failed, fallback to browser download:",
        error,
      );
      return triggerBrowserDownload(options.suggestedName, await options.getBlob());
    }

    const blob = await options.getBlob();
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (error) {
      await writable.abort?.().catch(() => {});
      throw error;
    }

    return {
      status: "saved",
      filename: fileHandle.name || options.suggestedName,
      method: "picker",
    };
  }

  const blobOrPromise = options.getBlob();
  if (blobOrPromise instanceof Promise) {
    return triggerBrowserDownload(options.suggestedName, await blobOrPromise);
  }
  return triggerBrowserDownload(options.suggestedName, blobOrPromise);
}
