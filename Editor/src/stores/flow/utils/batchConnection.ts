import type { Connection } from "@xyflow/react";
import { NodeTypeEnum } from "../../../components/flow/nodes/constants";
import type { NodeType } from "../types";

function hasSourceHandle(node: NodeType): boolean {
  return node.type === NodeTypeEnum.Pipeline;
}

function hasTargetHandle(node: NodeType): boolean {
  return (
    node.type === NodeTypeEnum.Pipeline ||
    node.type === NodeTypeEnum.External ||
    node.type === NodeTypeEnum.Anchor
  );
}

/**
 * 多选节点时拖动端点，将单次连线展开为批量连线：
 * - 多源 -> 单目标：拖出的源节点处于多选中，将所有选中 Pipeline 节点的同名源端点连向同一目标端点
 * - 单源 -> 多目标：源节点不在选区中而目标节点处于多选中，将源端点连向所有带目标端点的选中节点
 */
export function expandBatchConnections(
  connection: Connection,
  selectedNodes: NodeType[],
): Connection[] {
  if (selectedNodes.length <= 1) {
    return [connection];
  }

  const selectedIds = new Set(selectedNodes.map((node) => node.id));

  if (selectedIds.has(connection.source) && connection.sourceHandle) {
    const result: Connection[] = [connection];
    for (const node of selectedNodes) {
      if (
        node.id === connection.source ||
        node.id === connection.target ||
        !hasSourceHandle(node)
      ) {
        continue;
      }
      result.push({
        source: node.id,
        sourceHandle: connection.sourceHandle,
        target: connection.target,
        targetHandle: connection.targetHandle,
      });
    }
    return result;
  }

  if (selectedIds.has(connection.target)) {
    const result: Connection[] = [connection];
    for (const node of selectedNodes) {
      if (
        node.id === connection.target ||
        node.id === connection.source ||
        !hasTargetHandle(node)
      ) {
        continue;
      }
      result.push({
        source: connection.source,
        sourceHandle: connection.sourceHandle,
        target: node.id,
        targetHandle: connection.targetHandle,
      });
    }
    return result;
  }

  return [connection];
}

/**
 * 拖线到空白处快速建节点时，解析本次应自动连接的全部源节点。
 */
export function resolveQuickCreateSources(
  sourceNodeId: string,
  selectedNodes: NodeType[],
): string[] {
  if (
    selectedNodes.length <= 1 ||
    !selectedNodes.some((node) => node.id === sourceNodeId)
  ) {
    return [sourceNodeId];
  }

  const sources = [sourceNodeId];
  for (const node of selectedNodes) {
    if (node.id !== sourceNodeId && hasSourceHandle(node)) {
      sources.push(node.id);
    }
  }
  return sources;
}
