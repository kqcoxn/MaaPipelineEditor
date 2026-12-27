import type { ComponentProps } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import { afterEach, expect, it, vi } from "vitest";

import { localServer } from "@/services/server";
import { createAnchorNode, createPipelineNode, useFlowStore } from "@/stores/flow";
import { useWSStore } from "@/stores/connection/wsStore";
import { useFileStore } from "@/stores/project/fileStore";
import { useLocalFileStore, type LocalFileInfo } from "@/stores/project/localFileStore";
import { AnchorNode } from "./AnchorNode";

const original = useFileStore.getState();
afterEach(() => {
  cleanup();
  useFileStore.setState({ files: original.files, currentFile: original.currentFile });
  useLocalFileStore.setState({ files: [] });
  useWSStore.setState({ connected: false });
  vi.restoreAllMocks();
});

const definer = (label: string, anchor: unknown) => {
  const node = createPipelineNode(label, { label });
  node.data.others = { anchor } as typeof node.data.others;
  return node;
};
const showAnchor = (...others: ReturnType<typeof definer>[]) => {
  const anchor = createAnchorNode("anchor", { label: "Home" });
  useFlowStore.getState().replace([anchor, ...others], [], { isFitView: false, skipHistory: true });
  const props = { id: anchor.id, data: anchor.data, selected: false } as ComponentProps<typeof AnchorNode>;
  render(<ReactFlowProvider><AnchorNode {...props} /></ReactFlowProvider>);
};

it("重定向卡片写明会跳去的节点，别的文件关掉后跟着去掉", () => {
  const other = { ...original.currentFile, fileName: "other", nodes: [definer("Self", ["Home", "Else"])], edges: [] };
  useFileStore.setState({ files: [original.currentFile, other] });
  showAnchor(definer("Enter", { Home: "GoHome" }), definer("GoHome", { Home: "" }));
  expect(screen.getByText("→ GoHome / Self")).toBeTruthy();
  act(() => void useFileStore.getState().removeFile("other"));
  expect(screen.getByText("→ GoHome")).toBeTruthy();
  act(() => useFlowStore.getState().replace([definer("Enter", { Home: "" })], [], { isFitView: false, skipHistory: true }));
  expect(screen.queryByText(/→/)).toBeNull();
});

it("没打开的文件里也有节点设置它时，只写读得到的，末尾加“等”", () => {
  const closed = { file_path: "/far.json", nodes: [{ label: "Far", anchors: ["Home"] }] };
  useLocalFileStore.setState({ files: [closed as unknown as LocalFileInfo] });
  useWSStore.setState({ connected: true });
  vi.spyOn(localServer, "isConnected").mockReturnValue(true);
  showAnchor(definer("Enter", { Home: "GoHome" }));
  expect(screen.getByText("→ GoHome 等")).toBeTruthy();
});
