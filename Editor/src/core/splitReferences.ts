import { NodeTypeEnum } from "../components/flow/nodes/constants";
import { getNodeTypeLabelKey } from "../stores/flow/utils/graphIndex";
import { createNodeIdAllocator } from "../stores/flow/utils/nodeId";
import type { EdgeType, NodeType } from "../stores/flow/types";
import { parentId, selfAndAncestors } from "./layoutGeometry";

/** 外部、锚点引用：只写着一个名字，真正的节点在别处。 */
export const isReference = ({ type }: NodeType) => type === NodeTypeEnum.External || type === NodeTypeEnum.Anchor;

/** 同名的引用算同一个目标的几份视觉副本，这是它们共用的标识。 */
export const replicaKeyOf = ({ type, data }: NodeType) => getNodeTypeLabelKey(type, data.label);

/** 引用算是谁的：来源自己；来源所在的分组和引用同层时，整个分组共用一份。 */
export const ownerOf = (source: NodeType, reference: NodeType, lookup: ReadonlyMap<string, NodeType>): NodeType =>
  selfAndAncestors(source, lookup).find((item) => parentId(item) === parentId(reference)) ?? source;

/**
 * 几个节点都指向同一个外部或锚点引用时，在各自旁边放一份视觉副本。
 * 引用只是个名字，共用一张卡片会让长线横穿整张图，还把互不相干的流程连成一片；排完挨在一起的再合回一张（mergeReferences.ts）。
 * 放在分组里的引用不拆：分组存盘时只记组内卡片的名字，同名的几份再打开就只剩一份还在组里。
 */
export function splitReferences(nodes: NodeType[], edges: EdgeType[]): { nodes: NodeType[]; edges: EdgeType[] } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const allocator = createNodeIdAllocator(byId.keys());
  /** 每个来源用哪一份；第一个来源用原来那张，其余的各放一份新的。 */
  const replicas = new Map<string, string>();
  const placed = new Set<string>();
  const added: NodeType[] = [];
  const rewired = edges.map((edge) => {
    const reference = byId.get(edge.target);
    if (!reference || !isReference(reference) || parentId(reference)) return edge;
    const source = byId.get(edge.source);
    const key = `${reference.id}\n${source ? ownerOf(source, reference, byId).id : edge.source}`;
    if (!replicas.has(key)) {
      const id = placed.has(reference.id) ? allocator.allocate().id : reference.id;
      if (id !== reference.id) added.push({ ...reference, id, data: { ...reference.data }, selected: false } as NodeType);
      placed.add(reference.id);
      replicas.set(key, id);
    }
    const target = replicas.get(key)!;
    return target === edge.target ? edge : { ...edge, target };
  });
  return added.length ? { nodes: [...nodes, ...added], edges: rewired } : { nodes, edges };
}
