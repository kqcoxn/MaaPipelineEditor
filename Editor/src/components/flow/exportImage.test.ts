import { beforeEach, expect, it, vi } from "vitest";

import { useFlowStore } from "@/stores/flow";
import { useFileStore } from "@/stores/project/fileStore";
import { saveNodesToImage } from "@/utils/ui/snapper";
import { exportCanvasImage } from "./exportImage";

vi.mock("@/utils/ui/snapper", () => ({ saveNodesToImage: vi.fn() }));
const save = vi.mocked(saveNodesToImage);
const fileName = () => useFileStore.getState().currentFile.fileName;

let canvas: HTMLElement;
beforeEach(() => {
  save.mockReset();
  document.body.innerHTML = `<div data-far-view="true"></div>`;
  canvas = document.body.firstElementChild as HTMLElement;
});

it("还没存完时再点不重复导出；期间放大过，导完按放大后的样子显示", async () => {
  let finish!: () => void;
  save.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const first = exportCanvasImage([], fileName());
  await exportCanvasImage([], fileName());
  await vi.waitFor(() => expect(save).toHaveBeenCalled());
  expect(canvas.hasAttribute("data-exporting")).toBe(true);
  expect(useFlowStore.getState().renderAllNodes).toBe(true);
  canvas.dataset.farView = "false";
  finish();
  await first;
  expect(save).toHaveBeenCalledTimes(1);
  expect(canvas.outerHTML).toBe(`<div data-far-view="false"></div>`);
  expect(useFlowStore.getState().renderAllNodes).toBe(false);
});

it("画布换成了别的文件就不导出，免得名字和内容对不上", async () => {
  await exportCanvasImage([], `${fileName()}-old`);
  expect(save).not.toHaveBeenCalled();
});

it("导出出错后画布也恢复原样", async () => {
  save.mockRejectedValue(new Error("failed"));
  await expect(exportCanvasImage([], fileName())).rejects.toThrow("failed");
  expect(canvas.hasAttribute("data-exporting")).toBe(false);
  expect(useFlowStore.getState().renderAllNodes).toBe(false);
});
