import { groupBy, isEqual, minBy, sortBy } from "lodash";
import type { EdgeType, NodeType } from "../stores/flow/types";
import { connectedGroups } from "./collections";
import { dimensions, parentId } from "./layoutGeometry";
import { isReference, ownerOf, replicaKeyOf } from "./splitReferences";

/** 上下隔不到这么远就算挨着；各在自己那一行的，隔的是来源卡片的高度，大多在 200 以上。 */
const CLOSE_GAP = 150;

const isClose = (upper: NodeType, lower: NodeType) =>
  lower.position.y - upper.position.y - dimensions(upper).height < CLOSE_GAP;

/** ownEdges 不含改接过来的线：按它再排一次，合成的那张仍算最上面那个来源的，会留在它旁边。 */
type Merged = { nodes: NodeType[]; edges: EdgeType[]; ownEdges: EdgeType[] };

/**
 * 各放一份的引用（splitReferences.ts）排好后，左边对齐、上下挨着的同名几份合成一张，线都接过去；没有要合的返回空。
 * 各在自己那一行、隔得开的不合：离自己的来源本来就近，合了反而绕远。
 */
export function mergeReferences(nodes: NodeType[], edges: EdgeType[]): Merged | undefined {
  const pairs = closePairs(nodes, edges);
  if (!pairs.length) return undefined;
  const groups = connectedGroups(nodes, pairs);
  // 用几份里最早的标识，下次重排时标识不变。
  const keptOf = new Map(groups.flatMap((group) => group.map(({ id }) => [id, group[0].id] as const)));
  const uppermost = new Set(groups.map((group) => minBy(group, "position.y")!.id));
  const rewired = edges.map((edge) => {
    const target = keptOf.get(edge.target) ?? edge.target;
    return target === edge.target ? edge : { ...edge, target };
  });
  return {
    nodes: nodes.filter(({ id }) => keptOf.get(id) === id),
    edges: rewired,
    ownEdges: rewired.filter((_, i) => uppermost.has(edges[i].target)),
  };
}

/**
 * 从上到下依次有哪两份该合。同一步要去的、挨着的几份算一组：
 * 相邻两组完全一样时整组合用，否则只看上一组的最后一份和下一组的第一份。中间隔着别的卡片就不算挨着。
 */
function closePairs(nodes: NodeType[], edges: EdgeType[]): [upper: NodeType, lower: NodeType][] {
  const lookup = new Map(nodes.map((node) => [node.id, node]));
  /** 每份引用是给谁放的。 */
  const ownerIds = new Map<string, string>();
  for (const { source, target } of edges) {
    const [from, to] = [lookup.get(source), lookup.get(target)];
    if (from && to && isReference(to) && !parentId(to)) ownerIds.set(target, ownerOf(from, to, lookup).id);
  }
  const references = nodes.filter(({ id }) => ownerIds.has(id));
  const columns = groupBy(sortBy(references, "position.y"), ({ position }) => Math.round(position.x));
  return Object.values(columns).flatMap((column) => {
    const pairs: [NodeType, NodeType][] = [];
    let above: NodeType[] = [];
    for (let start = 0, end = 0; start < column.length; start = end) {
      const owner = ownerIds.get(column[start].id);
      do end++; while (end < column.length && ownerIds.get(column[end].id) === owner && isClose(column[end - 1], column[end]));
      const group = column.slice(start, end);
      const last = above[above.length - 1];
      if (last && isClose(last, group[0])) {
        if (isEqual(above.map(replicaKeyOf), group.map(replicaKeyOf))) pairs.push(...above.map((node, i) => [node, group[i]] as [NodeType, NodeType]));
        else if (replicaKeyOf(last) === replicaKeyOf(group[0])) pairs.push([last, group[0]]);
      }
      above = group;
    }
    return pairs;
  });
}
