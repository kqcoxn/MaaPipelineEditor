import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EdgeChange } from "@xyflow/react";
import {
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
} from "@/components/flow/nodes";
import { createPipelineNode, useFlowStore } from "..";

describe("flow edge id allocation", () => {
  beforeEach(() => {
    const nodes = [
      createPipelineNode("source", { label: "Source" }),
      createPipelineNode("first-target", { label: "First target" }),
      createPipelineNode("second-target", { label: "Second target" }),
    ];
    useFlowStore.getState().replace(nodes, [], {
      isFitView: false,
      skipHistory: true,
    });
    useFlowStore.getState().resetEdgeCounter();
  });

  it("allocates stable ids and rejects duplicate topology", () => {
    const connection = {
      source: "source",
      sourceHandle: SourceHandleTypeEnum.Next,
      target: "first-target",
      targetHandle: TargetHandleTypeEnum.Target,
    };

    useFlowStore.getState().addEdge(connection);
    useFlowStore.getState().addEdge(connection);

    expect(useFlowStore.getState().edges).toHaveLength(1);
    expect(useFlowStore.getState().edges[0].id).toBe("edge_1");
    expect(useFlowStore.getState().edgeIdCounter).toBe(2);

    const edge = useFlowStore.getState().edges[0];
    useFlowStore.getState().updateEdges([
      {
        type: "replace",
        id: edge.id,
        item: { ...edge, target: "second-target" },
      } as EdgeChange,
    ]);

    expect(useFlowStore.getState().edges[0]).toMatchObject({
      id: "edge_1",
      target: "second-target",
    });
  });

  it("adds batch edges atomically, skips conflicting edges, and supports single-step undo", () => {
    vi.useFakeTimers();
    try {
      const nodes = [
        createPipelineNode("source-a", { label: "Source A" }),
        createPipelineNode("source-b", { label: "Source B" }),
        createPipelineNode("source-c", { label: "Source C" }),
        createPipelineNode("target", { label: "Target" }),
      ];
      useFlowStore.getState().replace(nodes, [], {
        isFitView: false,
        skipHistory: true,
      });
      useFlowStore.getState().resetEdgeCounter();
      useFlowStore.getState().clearHistory();
      useFlowStore.getState().initHistory(nodes, []);

      // 预先给 source-b 建一条 on_error -> target，后续批量 next 连接应自动跳过该冲突
      useFlowStore.getState().addEdge({
        source: "source-b",
        sourceHandle: SourceHandleTypeEnum.Error,
        target: "target",
        targetHandle: TargetHandleTypeEnum.Target,
      });
      vi.runAllTimers();
      const historyIndexAfterSetup = useFlowStore.getState().historyIndex;

      useFlowStore.getState().addEdges([
        {
          source: "source-a",
          sourceHandle: SourceHandleTypeEnum.Next,
          target: "target",
          targetHandle: TargetHandleTypeEnum.Target,
        },
        {
          source: "source-b",
          sourceHandle: SourceHandleTypeEnum.Next,
          target: "target",
          targetHandle: TargetHandleTypeEnum.Target,
        },
        {
          source: "source-c",
          sourceHandle: SourceHandleTypeEnum.Next,
          target: "target",
          targetHandle: TargetHandleTypeEnum.Target,
        },
        // 批内重复连接也应去重
        {
          source: "source-a",
          sourceHandle: SourceHandleTypeEnum.Next,
          target: "target",
          targetHandle: TargetHandleTypeEnum.Target,
        },
      ]);
      vi.runAllTimers();

      expect(useFlowStore.getState().edges).toHaveLength(3);
      expect(
        useFlowStore
          .getState()
          .edges.map((edge) => `${edge.id}:${edge.source}->${edge.target}:${edge.sourceHandle}`),
      ).toEqual([
        "edge_1:source-b->target:on_error",
        "edge_2:source-a->target:next",
        "edge_3:source-c->target:next",
      ]);
      expect(useFlowStore.getState().historyIndex).toBe(historyIndexAfterSetup + 1);

      // 再次重复添加全部已存在的边，不应写入空历史
      useFlowStore.getState().addEdges([
        {
          source: "source-a",
          sourceHandle: SourceHandleTypeEnum.Next,
          target: "target",
          targetHandle: TargetHandleTypeEnum.Target,
        },
      ]);
      vi.runAllTimers();
      expect(useFlowStore.getState().historyIndex).toBe(historyIndexAfterSetup + 1);

      // 单次撤销应一次性撤回整批新增连接
      expect(useFlowStore.getState().undo()).toBe(true);
      expect(useFlowStore.getState().edges).toHaveLength(1);
      expect(useFlowStore.getState().edges[0].id).toBe("edge_1");
    } finally {
      vi.useRealTimers();
    }
  });
});
