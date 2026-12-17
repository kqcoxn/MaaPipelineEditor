import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  desktopContext: undefined as object | undefined,
  desktopInvoke: vi.fn(),
}));
vi.mock("@/features/desktop/host", () => host);

import { saveFileWithPicker } from "./saveFile";

describe("saveFileWithPicker", () => {
  beforeEach(() => {
    host.desktopContext = undefined;
    host.desktopInvoke.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("在生成文件 Blob 之前先同步触发 showSaveFilePicker，保留用户手势激活", async () => {
    const order: string[] = [];
    const write = vi.fn(async () => {
      order.push("write");
    });
    const close = vi.fn(async () => {
      order.push("close");
    });
    vi.stubGlobal("showSaveFilePicker", () => {
      order.push("picker");
      return Promise.resolve({
        name: "picked.png",
        createWritable: async () => ({ write, close }),
      });
    });

    const result = await saveFileWithPicker({
      suggestedName: "template.png",
      fileType: {
        description: "PNG 图片",
        mimeType: "image/png",
        extensions: [".png"],
      },
      getBlob: async () => {
        order.push("getBlob");
        return new Blob(["png-data"], { type: "image/png" });
      },
    });

    expect(order).toEqual(["picker", "getBlob", "write", "close"]);
    expect(result).toEqual({
      status: "saved",
      filename: "picked.png",
      method: "picker",
    });
  });

  it("用户取消 showSaveFilePicker 时不生成 Blob 也不降级下载", async () => {
    const abort = new DOMException("The user aborted a request.", "AbortError");
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockRejectedValue(abort));
    const getBlob = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const result = await saveFileWithPicker({
      suggestedName: "template.png",
      fileType: { description: "PNG 图片", mimeType: "image/png", extensions: [".png"] },
      getBlob,
    });

    expect(result).toEqual({ status: "cancelled" });
    expect(getBlob).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it("showSaveFilePicker 报非取消错误（如 User activation required）时自动降级为浏览器下载", async () => {
    vi.useFakeTimers();
    const securityError = new DOMException(
      "Failed to execute 'showSaveFilePicker' on 'Window': User activation required.",
      "SecurityError",
    );
    vi.stubGlobal("showSaveFilePicker", vi.fn().mockRejectedValue(securityError));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fallback");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const blob = new Blob(["fallback-png"], { type: "image/png" });
    const result = await saveFileWithPicker({
      suggestedName: "template_1.png",
      fileType: { description: "PNG 图片", mimeType: "image/png", extensions: [".png"] },
      getBlob: async () => blob,
    });

    expect(result).toEqual({
      status: "saved",
      filename: "template_1.png",
      method: "download",
    });
    expect(create).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:fallback");
  });

  it("句柄写入失败时中止写入并抛出错误，不降级为下载", async () => {
    const abort = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("showSaveFilePicker", async () => ({
      name: "picked.png",
      createWritable: async () => ({
        write: async () => {
          throw new Error("磁盘空间不足");
        },
        close: async () => {},
        abort,
      }),
    }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    await expect(
      saveFileWithPicker({
        suggestedName: "template.png",
        fileType: { description: "PNG 图片", mimeType: "image/png", extensions: [".png"] },
        getBlob: async () => new Blob(["png"]),
      }),
    ).rejects.toThrow("磁盘空间不足");

    expect(abort).toHaveBeenCalledOnce();
    expect(click).not.toHaveBeenCalled();
  });

  it("桌面端优先走 Tauri 原生保存命令，取消时不降级下载", async () => {
    host.desktopContext = { root: "/project" };
    const picker = vi.fn();
    vi.stubGlobal("showSaveFilePicker", picker);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    host.desktopInvoke.mockResolvedValueOnce({
      path: "/project/image/hero.png",
      name: "hero.png",
    });
    const saved = await saveFileWithPicker({
      suggestedName: "template.png",
      title: "保存模板图片",
      fileType: { description: "PNG 图片", mimeType: "image/png", extensions: [".png"] },
      getBlob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
    });

    expect(picker).not.toHaveBeenCalled();
    expect(host.desktopInvoke).toHaveBeenCalledWith("desktop_save_file", {
      name: "template.png",
      title: "保存模板图片",
      filterName: "PNG 图片",
      extensions: ["png"],
      contentBase64: "AQID",
    });
    expect(saved).toEqual({
      status: "saved",
      filename: "hero.png",
      path: "/project/image/hero.png",
      method: "desktop",
    });

    host.desktopInvoke.mockResolvedValueOnce(null);
    const cancelled = await saveFileWithPicker({
      suggestedName: "template.png",
      fileType: { description: "PNG 图片", mimeType: "image/png", extensions: [".png"] },
      getBlob: async () => new Blob(["png"]),
    });
    expect(cancelled).toEqual({ status: "cancelled" });
    expect(click).not.toHaveBeenCalled();
  });
});
