import type { StateCreator } from "zustand";
import { emitAchievementEvent } from "@/features/achievements/bus";
import { recordEdgeOrderChange } from "@/features/achievements/graphEvents";
import {
  applyEdgeChanges,
  addEdge as addEdgeRF,
  type EdgeChange,
  type Connection,
} from "@xyflow/react";
import type { FlowStore, FlowEdgeState, EdgeType } from "../types";
import { SourceHandleTypeEnum } from "../../../components/flow/nodes";
import {
  calcuLinkOrder,
  getSelectedEdges,
  hasMatchingConnection,
} from "../utils/edgeUtils";
import {
  buildEdgeIndexes,
  bumpGraphRevisions,
  createEdgeIndexPatches,
  patchEdgeIndexes,
} from "../utils/graphIndex";
import {
  allocateEdgeId,
  getNextEdgeIdCounter,
} from "../utils/edgeId";

export const createEdgeSlice: StateCreator<FlowStore, [], [], FlowEdgeState> = (
  set,
  get,
) => ({
  // 初始状态
  edges: [],
  edgeIdCounter: 1,
  edgeControlResetKey: 0,
  edgeControlResetTargetIds: null,

  // 更新边
  updateEdges(changes: EdgeChange[]) {
    const removedIds = new Set(changes.flatMap((change) =>
      change.type === "remove" && get().edgeById.has(change.id) ? [change.id] : [],
    ));
    set((state) => {
      let edges = [...state.edges];

      // 更新前处理
      changes.forEach((change) => {
        if (change.type === "remove") {
          const removedEdge = state.edgeById.get(change.id);
          if (removedEdge) {
            edges = edges.map((edge) => {
              if (
                edge.source === removedEdge.source &&
                edge.sourceHandle === removedEdge.sourceHandle &&
                edge.label > removedEdge.label
              ) {
                return { ...edge, label: edge.label - 1 };
              }
              return edge;
            });
          }
        }
      });

      // 应用变更
      const updatedEdges = applyEdgeChanges(changes, edges);
      const newEdges = updatedEdges as EdgeType[];
      const selectedEdges = getSelectedEdges(updatedEdges as EdgeType[]);
      get().updateSelection(state.selectedNodes, selectedEdges);
      const patches = createEdgeIndexPatches(state.edges, newEdges);
      const hasTopologyChange = changes.some(
        (change) =>
          change.type === "add" ||
          change.type === "remove" ||
          change.type === "replace",
      );
      const hasSemanticChange = patches.some(
        (patch) =>
          patch.previous !== undefined &&
          patch.next !== undefined &&
          (patch.previous.label !== patch.next.label ||
            patch.previous.attributes !== patch.next.attributes),
      );
      return {
        edges: newEdges,
        ...patchEdgeIndexes(state, patches),
        ...bumpGraphRevisions(state, {
          topology: hasTopologyChange,
          semantic: hasSemanticChange,
        }),
      };
    });

    const deletedCount = [...removedIds].filter((id) => !get().edgeById.has(id)).length;
    if (deletedCount > 0) emitAchievementEvent("achievement:edge_deleted", { count: deletedCount });

    // 保存历史记录
    const hasRemove = changes.some((change) => change.type === "remove");
    const hasReplace = changes.some((change) => change.type === "replace");
    const hasAdd = changes.some((change) => change.type === "add");
    if (hasRemove) {
      get().saveHistory(0, {
        category: "edge",
        action: "delete",
        description: "删除连接",
      });
    } else if (hasReplace || hasAdd) {
      get().saveHistory(0, {
        category: "edge",
        action: hasAdd ? "add" : "update",
        description: hasAdd ? "添加连接" : "重连连接",
      });
    }
  },

  // 更新边数据
  setEdgeData(id: string, key: string, value: any) {
    set((state) => {
      const edgeIndex = state.edges.findIndex((e) => e.id === id);
      if (edgeIndex < 0) return {};

      const edges = [...state.edges];
      const targetEdge = {
        ...edges[edgeIndex],
        attributes: { ...edges[edgeIndex].attributes },
      };

      if (value === undefined || value === null || value === false) {
        // 删除属性
        delete targetEdge.attributes[key as keyof typeof targetEdge.attributes];
        // attributes为空
        if (Object.keys(targetEdge.attributes).length === 0) {
          delete targetEdge.attributes;
        }
      } else {
        // 设置属性
        (targetEdge.attributes as any)[key] = value;
      }

      edges[edgeIndex] = targetEdge;

      // 更新选中边列表
      const selectedEdges = getSelectedEdges(edges);
      get().updateSelection(state.selectedNodes, selectedEdges);

      return {
        edges,
        ...patchEdgeIndexes(state, [
          { previous: state.edges[edgeIndex], next: targetEdge },
        ]),
        // 打开或关掉 JumpBack 会换一种线，走线也要重排。
        ...bumpGraphRevisions(state, { semantic: true, topology: key === "jump_back" }),
      };
    });

    // 保存历史记录
    get().saveHistory(500, {
      category: "edge",
      action: "update",
      description: "修改连接属性",
      targetIds: [id],
    });
  },

  // 更新边顺序
  setEdgeLabel(id: string, newLabel: number) {
    const beforeEdges = get().edges;
    set((state) => {
      const edgeIndex = state.edges.findIndex((e) => e.id === id);
      if (edgeIndex < 0) return {};

      const edges = [...state.edges];
      const targetEdge = edges[edgeIndex];
      const oldLabel = targetEdge.label as number;

      if (newLabel === oldLabel) return {};

      // 更新其他同源同类型边的顺序
      edges.forEach((edge, index) => {
        if (index === edgeIndex) return;
        if (
          edge.source === targetEdge.source &&
          edge.sourceHandle === targetEdge.sourceHandle
        ) {
          const label = edge.label as number;
          if (newLabel < oldLabel) {
            // 向前移动
            if (label >= newLabel && label < oldLabel) {
              edges[index] = { ...edge, label: label + 1 };
            }
          } else {
            // 向后移动
            if (label > oldLabel && label <= newLabel) {
              edges[index] = { ...edge, label: label - 1 };
            }
          }
        }
      });

      // 更新目标边的顺序
      edges[edgeIndex] = { ...targetEdge, label: newLabel };

      // 更新选中边列表
      const selectedEdges = getSelectedEdges(edges);
      get().updateSelection(state.selectedNodes, selectedEdges);

      return {
        edges,
        ...patchEdgeIndexes(
          state,
          createEdgeIndexPatches(state.edges, edges),
        ),
        ...bumpGraphRevisions(state, { semantic: true }),
      };
    });

    recordEdgeOrderChange(beforeEdges, get().edges);
    // 保存历史记录
    get().saveHistory(500, {
      category: "edge",
      action: "update",
      description: "调整连接顺序",
      targetIds: [id],
    });
  },

  // 批量重排同源同类型边的顺序（一次拖拽一条历史）
  reorderEdges(
    source: string,
    sourceHandle: SourceHandleTypeEnum,
    orderedEdgeIds: string[],
  ) {
    const beforeEdges = get().edges;
    set((state) => {
      const edges = [...state.edges];

      // 按新顺序给同组边重排 label（1..N 连续）
      // 同组判定 = source + sourceHandle，与 setEdgeLabel 一致
      orderedEdgeIds.forEach((id, index) => {
        const edgeIndex = edges.findIndex((e) => e.id === id);
        if (
          edgeIndex >= 0 &&
          edges[edgeIndex].source === source &&
          edges[edgeIndex].sourceHandle === sourceHandle
        ) {
          edges[edgeIndex] = { ...edges[edgeIndex], label: index + 1 };
        }
      });

      const selectedEdges = getSelectedEdges(edges);
      get().updateSelection(state.selectedNodes, selectedEdges);
      return {
        edges,
        ...patchEdgeIndexes(
          state,
          createEdgeIndexPatches(state.edges, edges),
        ),
        ...bumpGraphRevisions(state, { semantic: true }),
      };
    });

    recordEdgeOrderChange(beforeEdges, get().edges);
    // 保存历史记录（拖拽结束是一次性动作，立即落盘）
    get().saveHistory(0, {
      category: "edge",
      action: "update",
      description: "批量调整连接顺序",
      targetIds: orderedEdgeIds,
    });
  },

  // 添加边
  addEdge(co: Connection, options) {
    get().addEdges([co], options);
  },

  // 批量添加边（原子更新并记录单条撤销历史）
  addEdges(connections: Connection[], options) {
    if (connections.length === 0) return;
    const { isCheck = true, userInitiated = false } = options || {};
    const beforeEdges = get().edges;
    let addedCount = 0;

    set((state) => {
      let currentEdges = state.edges;
      let edgeIdCounter = state.edgeIdCounter;
      const allocatedIds = new Set(state.edgeById.keys());

      for (const co of connections) {
        if (isCheck) {
          if (hasMatchingConnection(currentEdges, co)) continue;

          let crash = null;
          switch (co.sourceHandle) {
            case SourceHandleTypeEnum.Next:
              // next 和 on_error 不能同时指向同一个节点
              crash = currentEdges.find(
                (edge) =>
                  edge.source === co.source &&
                  edge.target === co.target &&
                  edge.sourceHandle === SourceHandleTypeEnum.Error,
              );
              break;
            case SourceHandleTypeEnum.Error:
              // on_error 和 next 不能同时指向同一个节点
              crash = currentEdges.find(
                (edge) =>
                  edge.source === co.source &&
                  edge.target === co.target &&
                  edge.sourceHandle === SourceHandleTypeEnum.Next,
              );
              break;
          }

          if (crash) continue;
        }

        // 计算链接次序
        const order = calcuLinkOrder(
          currentEdges,
          co.source,
          co.sourceHandle as SourceHandleTypeEnum,
        );

        const allocation = allocateEdgeId(
          (edgeId) => allocatedIds.has(edgeId),
          edgeIdCounter,
        );
        const newEdge = {
          id: allocation.id,
          type: "marked",
          label: order,
          ...co,
        } as EdgeType;

        const nextEdges = addEdgeRF(newEdge, currentEdges);
        if (nextEdges.length === currentEdges.length) continue;

        allocatedIds.add(newEdge.id);
        edgeIdCounter = getNextEdgeIdCounter([newEdge.id], edgeIdCounter);
        currentEdges = nextEdges;
        addedCount++;
      }

      if (addedCount === 0) return {};

      return {
        edges: currentEdges,
        edgeIdCounter,
        ...patchEdgeIndexes(
          state,
          createEdgeIndexPatches(state.edges, currentEdges),
        ),
        ...bumpGraphRevisions(state, { topology: true }),
      };
    });

    if (addedCount === 0) return;

    // 仅实际成功的手动连接参与编排探索；导入和程序修改不走此事件。
    const { nodes, edges } = get();
    if (userInitiated && edges.length > beforeEdges.length) {
      emitAchievementEvent("graph:manual-connected", { nodes, edges, beforeEdges });
    }
    get().saveHistory(0, {
      category: "edge",
      action: "add",
      description: addedCount > 1 ? "批量添加连接" : "添加连接",
    });
  },

  // 设置边列表
  setEdges(edges: EdgeType[]) {
    set((state) => ({
      edges,
      edgeIdCounter: getNextEdgeIdCounter(
        edges.map((edge) => edge.id),
        state.edgeIdCounter,
      ),
      ...buildEdgeIndexes(edges),
      ...bumpGraphRevisions(state, {
        topology: true,
        semantic: true,
      }),
    }));
  },

  resetEdgeCounter() {
    set({ edgeIdCounter: 1 });
  },

  // 重置所有边的控制点
  resetEdgeControls(targetEdgeIds?: string[]) {
    set((state) => ({
      edgeControlResetKey: state.edgeControlResetKey + 1,
      edgeControlResetTargetIds:
        targetEdgeIds && targetEdgeIds.length > 0 ? targetEdgeIds : null,
    }));
  },
});
