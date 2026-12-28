import type { ReactFlowInstance, Viewport } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useFlowStore, type EdgeType, type NodeType } from "@/stores/flow";
import { fileSignature, hasUnsavedContent } from "@/stores/project/fileDirtyState";
import { useFileStore } from "@/stores/project/fileStore";
import { NodeTypeEnum } from "@/components/flow/nodes/constants";
import { layoutGraph } from "./groupLayout";
import { relayoutOnGrowth } from "./relayoutOnGrowth";

const node = (id: string) => ({
  id, type: NodeTypeEnum.Pipeline, data: { label: id }, position: { x: 0, y: 0 }, measured: { width: 220, height: 120 },
}) as unknown as NodeType;
const nodes = ["start", "a", "b", "c"].map(node);
const edges = ["a", "b", "c"].map((target, i) => ({
  id: `start-${target}`, source: "start", sourceHandle: "next", target, targetHandle: "target", label: i + 1,
})) as unknown as EdgeType[];

const show = (next: NodeType[]) => useFlowStore.getState().replace(next, edges, { skipHistory: true, isFitView: false });
/** 连上服务：每张卡片都多出一块模板图。 */
const connect = async () => {
  const done = relayoutOnGrowth(new AbortController().signal);
  useFlowStore.setState((state) => ({
    nodes: state.nodes.map((item) => ({ ...item, measured: { width: 220, height: 200 } }) as NodeType),
  }));
  await done;
};
const positions = () => useFlowStore.getState().nodes.map(({ position }) => position);
const covered = () => {
  const boxes = useFlowStore.getState().nodes.filter(({ type }) => type !== NodeTypeEnum.Group).map(({ position }) => position);
  return boxes.some((a, i) => boxes.some((b, j) => i !== j && Math.abs(a.x - b.x) < 220 && Math.abs(a.y - b.y) < 200));
};

describe("连上本地服务后卡片变高", () => {
  beforeEach(async () => {
    show(await layoutGraph(nodes, edges));
    useFlowStore.getState().initHistory([], []);
  });
  afterEach(() => useFlowStore.setState({ instance: null }));

  it("自动排好的图重新排一次，卡片不再压住", async () => {
    await connect();
    expect(covered()).toBe(false);
  });

  it("手动挪过的图保持原样", async () => {
    show(useFlowStore.getState().nodes.map((item) =>
      item.id === "b" ? { ...item, position: { x: item.position.x + 60, y: item.position.y } } : item));
    const placed = positions();
    await connect();
    expect(positions()).toEqual(placed);
  });

  it("刚打开、还没量过尺寸的图不动：分不清是变高了还是第一次量", async () => {
    // 按默认尺寸排出来恰好也是这个位置，仍要当成用户摆的。
    const bare = nodes.map(({ id }) => ({ ...node(id), measured: undefined }) as unknown as NodeType);
    show(await layoutGraph(bare, edges));
    const placed = positions();
    await connect();
    expect(positions()).toEqual(placed);
  });

  it("撤销过、还能重做时不动，免得重做不回来", async () => {
    const { setNodeData, undo, saveHistory } = useFlowStore.getState();
    setNodeData("a", "others", "timeout", 3000);
    saveHistory(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    undo();
    const placed = positions();
    await connect();
    expect(positions()).toEqual(placed);
    expect(useFlowStore.getState().getHistoryState().canRedo).toBe(true);
  });

  it("原本干净的已保存文件自动重排后不标成未保存；原本未保存的保持未保存", async () => {
    const { nodes: before, edges: currentEdges } = useFlowStore.getState();
    const baseFile = useFileStore.getState().currentFile;
    const cleanSig = fileSignature({ ...baseFile, nodes: before, edges: currentEdges });
    useFileStore.setState({
      currentFile: { ...baseFile, nodes: before, edges: currentEdges, config: { ...baseFile.config, savedContentSignature: cleanSig } },
    });
    await connect();
    expect(covered()).toBe(false);
    const afterClean = useFlowStore.getState();
    expect(hasUnsavedContent({ ...useFileStore.getState().currentFile, nodes: afterClean.nodes, edges: afterClean.edges })).toBe(false);

    // 重新准备一份已有未保存改动的图，重排后仍保持未保存。
    const fresh = await layoutGraph(nodes, edges);
    show(fresh);
    useFlowStore.getState().initHistory([], []);
    useFileStore.setState({
      currentFile: { ...baseFile, nodes: fresh, edges, config: { ...baseFile.config, savedContentSignature: "stale-sig" } },
    });
    await connect();
    const afterDirty = useFlowStore.getState();
    expect(hasUnsavedContent({ ...useFileStore.getState().currentFile, nodes: afterDirty.nodes, edges: afterDirty.edges })).toBe(true);
  });

  it("正在看分组里的卡片时，它留在屏幕上原来的地方", async () => {
    const group = { id: "g", type: NodeTypeEnum.Group, data: { label: "g" }, position: { x: 3000, y: 2400 }, measured: { width: 400, height: 300 } } as unknown as NodeType;
    show(await layoutGraph([group, ...nodes.map((item) => ({ ...item, parentId: "g" }) as unknown as NodeType)], edges));
    useFlowStore.getState().initHistory([], []);
    const placeOnScreen = ({ x, y, zoom }: Viewport, id: string) => {
      const { nodeById } = useFlowStore.getState();
      const [card, frame] = [nodeById.get(id)!, nodeById.get("g")!];
      return { x: (frame.position.x + card.position.x) * zoom + x, y: (frame.position.y + card.position.y) * zoom + y };
    };
    const size = { width: 1200, height: 800 };
    const start = placeOnScreen({ x: 0, y: 0, zoom: 1 }, "c");
    let view: Viewport = { x: size.width / 2 - start.x - 110, y: size.height / 2 - start.y - 60, zoom: 1 };
    const instance = { getViewport: () => view, setViewport: (next: Viewport) => { view = next; return Promise.resolve(true); } };
    useFlowStore.setState({ size, instance: instance as unknown as ReactFlowInstance });
    const seen = placeOnScreen(view, "c");
    await connect();
    expect(covered()).toBe(false);
    const { x, y } = placeOnScreen(view, "c");
    expect(x).toBeCloseTo(seen.x);
    expect(y).toBeCloseTo(seen.y);
  });
});
