import { NodeTypeEnum } from "../components/flow/nodes/constants";
import { createNodeIdAllocator } from "../stores/flow/utils/nodeId";
import type { EdgeType, NodeType } from "../stores/flow/types";
import { parentId } from "./layoutGeometry";

/**
 * 几个节点都指向同一个外部或锚点引用时，在各自旁边放一份视觉副本。
 * 引用只是个名字，共用一张卡片会让长线横穿整张图，还把互不相干的流程连成一片。
 */
export function splitReferences(nodes: NodeType[], edges: EdgeType[]): { nodes: NodeType[]; edges: EdgeType[] } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  /** 来源所在的分组和引用同层时，整个分组共用一份。 */
  const ownerOf = (source: string, reference: NodeType): string => {
    const scope = parentId(reference);
    const visited = new Set<string>();
    for (let node = byId.get(source); node && !visited.has(node.id); node = byId.get(parentId(node) ?? "")) {
      if (parentId(node) === scope) return node.id;
      visited.add(node.id);
    }
    return source;
  };
  const allocator = createNodeIdAllocator(byId.keys());
  const replicas = new Map<string, Map<string, NodeType>>();
  const added: NodeType[] = [];
  const rewired = edges.map((edge) => {
    const reference = byId.get(edge.target);
    if (reference?.type !== NodeTypeEnum.External && reference?.type !== NodeTypeEnum.Anchor) return edge;
    let byOwner = replicas.get(reference.id);
    if (!byOwner) replicas.set(reference.id, (byOwner = new Map()));
    const owner = ownerOf(edge.source, reference);
    let replica = byOwner.get(owner);
    if (!replica) {
      replica = byOwner.size
        ? ({ ...reference, id: allocator.allocate().id, data: { ...reference.data }, selected: false } as NodeType)
        : reference;
      if (replica !== reference) added.push(replica);
      byOwner.set(owner, replica);
    }
    return replica === reference ? edge : { ...edge, target: replica.id };
  });
  return added.length ? { nodes: [...nodes, ...added], edges: rewired } : { nodes, edges };
}
