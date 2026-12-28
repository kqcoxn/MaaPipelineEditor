import { useCallback } from "react";

import { useFlowStore } from "@/stores/flow";
import type { FlowStore } from "@/stores/flow/types";

// 每个节点和边只订阅自己的结果（一个数字或布尔值），
// 选中状态变化时只有结果改变的那些才会重渲染。

interface NodeFocusOptions {
  nodeId: string;
  selected: boolean;
  focusOpacity: number;
  includeAnchorReference?: boolean;
}

export function useNodeFocusState({
  nodeId,
  selected,
  focusOpacity,
  includeAnchorReference = false,
}: NodeFocusOptions): {
  isRelated: boolean;
  isAnchorRefHighlighted: boolean;
} {
  const flags = useFlowStore(
    useCallback(
      (state: FlowStore) => {
        const highlighted =
          includeAnchorReference && state.anchorRefHighlightedNodeIds.has(nodeId);
        const related =
          focusOpacity === 1 || selected || isNodeRelated(state, nodeId, highlighted);
        return (related ? 1 : 0) + (highlighted ? 2 : 0);
      },
      [focusOpacity, includeAnchorReference, nodeId, selected],
    ),
  );
  return { isRelated: (flags & 1) !== 0, isAnchorRefHighlighted: (flags & 2) !== 0 };
}

function isNodeRelated(state: FlowStore, nodeId: string, highlighted: boolean): boolean {
  if (state.pathMode && state.pathNodeIds.size > 0) return state.pathNodeIds.has(nodeId);
  if (highlighted) return true;
  const { selectedNodeIds } = state;
  if (selectedNodeIds.size === 0 && state.selectedEdgeIds.size === 0) return true;
  if (state.hasSelectedSticker) return true;

  const parentId = (state.nodeById.get(nodeId) as { parentId?: string } | undefined)?.parentId;
  if (parentId && selectedNodeIds.has(parentId)) return true;
  if (state.selectedEdgeEndpointNodeIds.has(nodeId)) return true;
  if (selectedNodeIds.size === 0) return false;

  const touchesSelection = (edgeIds: Iterable<string> | undefined, end: "source" | "target") => {
    for (const edgeId of edgeIds ?? []) {
      const other = state.edgeById.get(edgeId)?.[end];
      if (other && selectedNodeIds.has(other)) return true;
    }
    return false;
  };
  return (
    touchesSelection(state.outgoingEdgeIdsByNodeId.get(nodeId), "target") ||
    touchesSelection(state.incomingEdgeIdsByNodeId.get(nodeId), "source")
  );
}

interface EdgeFocusOptions {
  edgeId: string;
  sourceId: string;
  targetId: string;
  selected: boolean;
  focusOpacity: number;
}

export function useEdgeFocusRelated({
  edgeId,
  sourceId,
  targetId,
  selected,
  focusOpacity,
}: EdgeFocusOptions): boolean {
  return useFlowStore(
    useCallback(
      (state: FlowStore) => {
        if (focusOpacity === 1) return true;
        if (state.pathMode && state.pathEdgeIds.size > 0) return state.pathEdgeIds.has(edgeId);
        if (state.selectedNodeIds.size === 0 && state.selectedEdgeIds.size === 0) return true;
        if (selected || state.hasSelectedSticker) return true;
        return state.selectedNodeIds.has(sourceId) || state.selectedNodeIds.has(targetId);
      },
      [edgeId, focusOpacity, selected, sourceId, targetId],
    ),
  );
}

/** 用户当前关注的连线：选中了它、它的端点节点，或它在高亮路径上。 */
export function useEdgeEmphasized(
  edgeId: string,
  sourceId: string,
  targetId: string,
  selected: boolean,
): boolean {
  return useFlowStore(
    useCallback(
      (state: FlowStore) =>
        selected ||
        state.selectedNodeIds.has(sourceId) ||
        state.selectedNodeIds.has(targetId) ||
        (state.pathMode && state.pathEdgeIds.has(edgeId)),
      [edgeId, selected, sourceId, targetId],
    ),
  );
}
