import type { ComponentProps } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, beforeEach, expect, it } from "vitest";

import { useConfigStore } from "@/stores/app/configStore";
import { createExternalNode, useFlowStore } from "@/stores/flow";
import { useLocalFileStore, type LocalFileInfo } from "@/stores/project/localFileStore";
import { ExternalNode } from "./ExternalNode";

const file = (name: string, labels: string[], bundle = "base"): LocalFileInfo => ({
  file_path: `/${bundle}/${name}`, file_name: name, relative_path: `${bundle}/${name}`, bundle_name: bundle, prefix: "",
  nodes: labels.map((label) => ({ label, prefix: "", anchors: [], field_values: [] })),
});
const show = (label: string) => {
  const node = createExternalNode("external", { label });
  useFlowStore.getState().replace([node], [], { isFitView: false, skipHistory: true });
  const props = { id: node.id, data: node.data, selected: false } as ComponentProps<typeof ExternalNode>;
  render(<ReactFlowProvider><ExternalNode {...props} /></ReactFlowProvider>);
};

beforeEach(() => useLocalFileStore.getState().setFileList("/base", [], []));
afterEach(() => {
  cleanup();
  useLocalFileStore.getState().clear();
});

it("外部卡片写明节点定义在哪个文件，文件列表变化后跟着更新", () => {
  show("ReturnMain");
  expect(screen.queryByText("startup.json")).toBeNull();
  act(() => useLocalFileStore.getState().setFileList("/base", [file("general.json", ["Confirm"]), file("startup.json", ["StartUp", "ReturnMain"])], []));
  expect(screen.getByText("startup.json").title).toBe("base/startup.json");
  act(() => useLocalFileStore.getState().setFileList("/base", [file("general.json", ["ReturnMain"])], []));
  expect(screen.getByText("general.json")).toBeTruthy();
});

it("几个文件都有同名节点时全部列出来，不替作者选；按文件夹过滤掉的不算", () => {
  show("ReturnMain");
  act(() => useLocalFileStore.getState().setFileList("/", [
    file("startup.json", ["ReturnMain"]), file("startup.json", ["ReturnMain"], "en"), file("home.json", ["ReturnMain"], "en"),
  ], []));
  expect(screen.getByText("startup.json 等 3 处").title).toBe("base/startup.json\nen/startup.json\nen/home.json");
  act(() => useConfigStore.getState().setConfig("crossFileSearchFolderFilter", "base"));
  expect(screen.getByText("startup.json").title).toBe("base/startup.json");
  act(() => useConfigStore.getState().setConfig("crossFileSearchFolderFilter", ""));
});

it("脚本里名字没写成文字时照样显示，不会让页面崩掉", () => {
  show(123 as unknown as string);
  expect(screen.getAllByText("123").length).toBeGreaterThan(0);
});

it("远景标题按卡片实际宽高算字号，极窄宽度下回退最小字号", () => {
  const node = createExternalNode("external", { label: "ReturnMain" });
  useFlowStore.getState().replace([node], [], { isFitView: false, skipHistory: true });
  const baseProps = { id: node.id, data: node.data, selected: false } as ComponentProps<typeof ExternalNode>;

  const { container: tall } = render(<ReactFlowProvider><ExternalNode {...baseProps} width={280} height={140} /></ReactFlowProvider>);
  const tallSize = Number.parseFloat((tall.querySelector("[data-far-title]") as HTMLElement).style.fontSize);

  const { container: tiny } = render(<ReactFlowProvider><ExternalNode {...baseProps} width={4} height={60} /></ReactFlowProvider>);
  const tinySize = Number.parseFloat((tiny.querySelector("[data-far-title]") as HTMLElement).style.fontSize);

  expect(tallSize).toBeGreaterThan(28);
  expect(tinySize).toBe(16);
});
