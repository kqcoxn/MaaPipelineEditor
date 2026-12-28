import { useMemo } from "react";

import { nameText } from "../../../../core/fieldDisplay";
import { useFlowStore } from "../../../../stores/flow";
import {
  edgeKindOf,
  isJumpBackKind,
  NodeTypeEnum,
  SourceHandleTypeEnum,
} from "../constants";
import type { EdgeType } from "../../../../stores/flow";

export type NodeFlowItem = {
  label: string;
  variant: "normal" | "jumpback" | "anchor";
  /** 识别的先后，与连线上的序号一致 */
  order: number;
  /** 指向自己：没有变化就再做一次。Anchor 运行时会指到别处，不算 */
  isSelf: boolean;
};

const EMPTY_EDGE_IDS: string[] = [];

export function useNodeFlowItems(nodeId: string) {
  const graphRevision = useFlowStore(
    (state) => `${state.semanticRevision}:${state.topologyRevision}`,
  );

  return useMemo(() => {
    // The revision is the invalidation key; read the matching snapshot below.
    void graphRevision;
    const state = useFlowStore.getState();
    const outEdges = (state.outgoingEdgeIdsByNodeId.get(nodeId) ?? EMPTY_EDGE_IDS)
      .map((edgeId) => state.edgeById.get(edgeId))
      .filter((edge): edge is EdgeType => edge !== undefined);
    const nextItems: NodeFlowItem[] = [];
    const errorItems: NodeFlowItem[] = [];

    const sortedEdges = outEdges
      .map((edge) => ({
        edge,
        targetNode: state.nodeSemanticById.get(edge.target),
      }))
      .sort((left, right) => left.edge.label - right.edge.label);
    for (const { edge, targetNode } of sortedEdges) {
      const label = nameText(targetNode?.label ?? edge.target);
      const isJumpBack = isJumpBackKind(edgeKindOf(edge));
      const isAnchor =
        targetNode?.type === NodeTypeEnum.Anchor || !!edge.attributes?.anchor;
      const variant = isJumpBack ? "jumpback" : isAnchor ? "anchor" : "normal";

      const item = { label, variant, order: edge.label, isSelf: edge.target === nodeId && !edge.attributes?.anchor } as const;
      if (edge.sourceHandle === SourceHandleTypeEnum.Next) {
        nextItems.push(item);
      } else if (edge.sourceHandle === SourceHandleTypeEnum.Error) {
        errorItems.push(item);
      }
    }

    return { nextItems, errorItems };
  }, [graphRevision, nodeId]);
}
