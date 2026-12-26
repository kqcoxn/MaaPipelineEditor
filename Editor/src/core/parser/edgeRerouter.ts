import type { NodeType, EdgeType } from "./types";
import { NodeTypeEnum } from "../../components/flow/nodes";
import { getNodeAbsolutePosition } from "../../stores/flow/utils/coordinateUtils";

/**
 * 视觉副本就近匹配
 *
 * 同 label 的 External / Anchor 节点视为同一逻辑目标的视觉副本。
 * 导入阶段的 linkEdge 仅按 label 找到首个匹配作为目标，导致后续副本上没有任何边相连。
 * 本函数按距离由近到远给每个来源配一份副本，配过的不再给别的来源，
 * 自动布局给每个来源各放一份之后，保存再打开仍能对上。
 *
 * 局限：用户故意"放歪"副本（让一条边走远路）会被错位。属于已知限制。
 */
export function rerouteEdgesToNearestReplica(
  nodes: NodeType[],
  edges: EdgeType[],
): EdgeType[] {
  // 按 (type, label) 分桶收集副本
  const replicaBuckets = new Map<string, NodeType[]>();
  for (const node of nodes) {
    if (
      node.type !== NodeTypeEnum.External &&
      node.type !== NodeTypeEnum.Anchor
    ) {
      continue;
    }
    const key = `${node.type}::${node.data.label}`;
    let bucket = replicaBuckets.get(key);
    if (!bucket) {
      bucket = [];
      replicaBuckets.set(key, bucket);
    }
    bucket.push(node);
  }

  // 没有任何副本（每个 label 仅 1 个）→ 直接返回
  let hasReplica = false;
  for (const bucket of replicaBuckets.values()) {
    if (bucket.length > 1) {
      hasReplica = true;
      break;
    }
  }
  if (!hasReplica) return edges;

  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const sourcesByBucket = new Map<NodeType[], Set<string>>();
  const bucketOf = (edge: EdgeType): NodeType[] | undefined => {
    const target = nodeMap.get(edge.target);
    const bucket = target && replicaBuckets.get(`${target.type}::${target.data.label}`);
    return bucket && bucket.length > 1 && nodeMap.has(edge.source) ? bucket : undefined;
  };
  for (const edge of edges) {
    const bucket = bucketOf(edge);
    if (!bucket) continue;
    const sources = sourcesByBucket.get(bucket);
    if (sources) sources.add(edge.source);
    else sourcesByBucket.set(bucket, new Set([edge.source]));
  }
  const chosen = new Map([...sourcesByBucket].map(([bucket, sources]) => [bucket, matchReplicas(bucket, [...sources], nodes, nodeMap)]));

  return edges.map((edge) => {
    const bucket = bucketOf(edge);
    const target = bucket && chosen.get(bucket)!.get(edge.source)!;
    return !target || target === edge.target ? edge : { ...edge, target };
  });
}

/** 近的先配，每个来源先各占一份；副本不够时，剩下的来源用离自己最近的。 */
function matchReplicas(
  bucket: NodeType[],
  sources: string[],
  nodes: NodeType[],
  nodeMap: Map<string, NodeType>,
): Map<string, string> {
  const at = bucket.map((replica) => getNodeAbsolutePosition(replica, nodes));
  const pairs = sources.flatMap((source) => {
    const from = getNodeAbsolutePosition(nodeMap.get(source)!, nodes);
    return at.map(({ x, y }, i) => ({ source, id: bucket[i].id, distance: (x - from.x) ** 2 + (y - from.y) ** 2 }));
  }).sort((a, b) => a.distance - b.distance);
  const result = new Map<string, string>();
  const used = new Set<string>();
  for (const { source, id } of pairs) {
    if (result.has(source) || used.has(id)) continue;
    result.set(source, id);
    used.add(id);
  }
  for (const { source, id } of pairs) if (!result.has(source)) result.set(source, id);
  return result;
}
