import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  desktopContext: undefined as object | undefined,
  desktopInvoke: vi.fn(),
}));
vi.mock("@/features/desktop/host", () => host);

import { openFileWithPicker } from "./openFile";

describe("openFileWithPicker", () => {
  beforeEach(() => {
    host.desktopContext = undefined;
    host.desktopInvoke.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("桌面端优先调用 Tauri 原生打开文件命令并正确解码 UTF-8 与 dataUrl", async () => {
    host.desktopContext = { root: "/project" };
    const picker = vi.fn();
    vi.stubGlobal("showOpenFilePicker", picker);

    const bytes = new TextEncoder().encode('{"名称":"测试"}');
    const base64 = btoa(String.fromCharCode(...bytes));
    host.desktopInvoke.mockResolvedValueOnce({
      path: "/project/pipeline.json",
      name: "pipeline.json",
      mimeType: "application/json",
      contentBase64: base64,
    });

    const result = await openFileWithPicker({
      title: "选择 Pipeline 文件",
      filterName: "JSON 文件",
      extensions: [".json", ".jsonc"],
      preferNativePicker: true,
    });

    expect(picker).not.toHaveBeenCalled();
    expect(host.desktopInvoke).toHaveBeenCalledWith("desktop_open_file", {
      title: "选择 Pipeline 文件",
      filterName: "JSON 文件",
      extensions: ["json", "jsonc"],
    });
    expect(result.status).toBe("selected");
    if (result.status === "selected") {
      expect(result.method).toBe("desktop");
      expect(result.file.name).toBe("pipeline.json");
      expect(await result.file.text()).toBe('{"名称":"测试"}');
      expect(await result.file.dataUrl()).toBe(`data:application/json;base64,${base64}`);
    }

    host.desktopInvoke.mockResolvedValueOnce(null);
    const cancelled = await openFileWithPicker({
      filterName: "JSON 文件",
      extensions: [".json"],
    });
    expect(cancelled).toEqual({ status: "cancelled" });
  });

  it("浏览器 showOpenFilePicker 取消时直接返回 cancelled，不降级触发 input", async () => {
    const abort = new DOMException("User aborted", "AbortError");
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockRejectedValue(abort));
    const inputClick = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});

    const result = await openFileWithPicker({
      filterName: "JSON 文件",
      mimeType: "application/json",
      extensions: [".json"],
      preferNativePicker: true,
    });

    expect(result).toEqual({ status: "cancelled" });
    expect(inputClick).not.toHaveBeenCalled();
  });

  it("浏览器 showOpenFilePicker 报错时自动降级到 file input", async () => {
    const securityError = new DOMException("User activation required.", "SecurityError");
    vi.stubGlobal("showOpenFilePicker", vi.fn().mockRejectedValue(securityError));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = new File(['{"ok":true}'], "demo.json", { type: "application/json" });
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
      this: HTMLInputElement,
    ) {
      Object.defineProperty(this, "files", { value: [file], configurable: true });
      this.dispatchEvent(new Event("change"));
    });

    const result = await openFileWithPicker({
      filterName: "JSON 文件",
      mimeType: "application/json",
      extensions: [".json"],
      preferNativePicker: true,
    });

    expect(result.status).toBe("selected");
    if (result.status === "selected") {
      expect(result.method).toBe("input");
      expect(result.file.name).toBe("demo.json");
      expect(await result.file.text()).toBe('{"ok":true}');
    }
  });
});
