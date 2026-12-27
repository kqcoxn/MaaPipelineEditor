import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
} from "../constants";
import {
  createPipelineNode,
  useFlowStore,
  type EdgeType,
} from "../../../../stores/flow";
import { useNodeFlowItems } from "./useNodeFlowItems";

function createEdge(id: string, target: string, label: number): EdgeType {
  return {
    id,
    source: "source",
    sourceHandle: SourceHandleTypeEnum.Next,
    target,
    targetHandle: TargetHandleTypeEnum.Target,
    label,
    type: "marked",
  };
}

describe("useNodeFlowItems", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const source = createPipelineNode("source", { label: "Source" });
    const first = createPipelineNode("first", { label: "First" });
    const second = createPipelineNode("second", { label: "Second" });
    useFlowStore.getState().replace(
      [source, first, second],
      [createEdge("to-second", "second", 2), createEdge("to-first", "first", 1)],
      { isFitView: false, skipHistory: true },
    );
    useFlowStore.getState().clearHistory();
  });

  afterEach(() => {
    useFlowStore.getState().clearHistory();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("ignores layout changes and reacts to semantic edge or node changes", () => {
    const { result } = renderHook(() => useNodeFlowItems("source"));
    expect(result.current.nextItems).toEqual([
      { label: "First", variant: "normal", order: 1, isSelf: false },
      { label: "Second", variant: "normal", order: 2, isSelf: false },
    ]);
    const initialResult = result.current;

    act(() => {
      useFlowStore.getState().updateNodes([
        {
          type: "position",
          id: "first",
          position: { x: 200, y: 300 },
          dragging: true,
        },
      ]);
    });
    expect(result.current).toBe(initialResult);

    act(() => {
      useFlowStore.getState().setNodeData("first", "data", "label", "Renamed");
    });
    expect(result.current.nextItems[0]).toMatchObject({
      label: "Renamed",
      variant: "normal",
    });

    act(() => {
      useFlowStore.getState().setEdgeData("to-first", "anchor", true);
    });
    expect(result.current.nextItems[0]).toMatchObject({
      label: "Renamed",
      variant: "anchor",
    });
  });

  it("在连线面板里打开 JumpBack，和接在回跳端点上一样显示", () => {
    const { result } = renderHook(() => useNodeFlowItems("source"));
    act(() => useFlowStore.getState().setEdgeData("to-first", "jump_back", true));
    expect(result.current.nextItems[0].variant).toBe("jumpback");
  });

  it("指向自己才算重试本步；同名的 Anchor 运行时会指到别处，不算", () => {
    useFlowStore.getState().replace(
      [createPipelineNode("source", { label: "Source" })],
      [createEdge("retry", "source", 1), { ...createEdge("anchor", "source", 2), attributes: { anchor: true } }],
      { isFitView: false, skipHistory: true },
    );
    const { result } = renderHook(() => useNodeFlowItems("source"));
    expect(result.current.nextItems.map(({ isSelf }) => isSelf)).toEqual([true, false]);
  });

  it("pastes only internal edges and shows no empty next items after connecting", async () => {
    const state = useFlowStore.getState();
    // 选中节点时也可能选中了跨越复制范围的入边、出边。
    const copiedNodes = state.nodes.filter((node) => node.id !== "second");
    const copiedEdges = [
      ...state.edges,
      { ...createEdge("incoming", "source", 1), source: "second" },
    ];
    let pastedNodes: typeof copiedNodes = [];
    await act(async () => {
      pastedNodes = await state.paste(copiedNodes, copiedEdges);
    });
    const [source, first] = pastedNodes;
    const { result } = renderHook(() => useNodeFlowItems(source.id));
    act(() => {
      useFlowStore.getState().addEdge({
        source: source.id,
        sourceHandle: SourceHandleTypeEnum.Next,
        target: "second",
        targetHandle: TargetHandleTypeEnum.Target,
      });
    });
    expect(result.current.nextItems).toEqual([
      { label: first.data.label, variant: "normal", order: 1, isSelf: false },
      { label: "Second", variant: "normal", order: 2, isSelf: false },
    ]);
    expect(useFlowStore.getState().edges.every((edge) =>
      useFlowStore.getState().nodeById.has(edge.source) &&
      useFlowStore.getState().nodeById.has(edge.target),
    )).toBe(true);
    expect(copiedEdges.map((edge) => edge.target)).toEqual([
      "second", "first", "source",
    ]);
  });
});
