import type { NodeType, EdgeType } from "./types";
import { Position } from "@xyflow/react";
import { groupBy, sortBy, uniq, uniqBy } from "lodash";
import { edgeKindOf, handlePositionsOf, isErrorKind, type HandleDirection } from "../../components/flow/nodes/constants";
import { getNodeAbsoluteRect, type RectLike } from "../../stores/flow/utils/coordinateUtils";
import { pushTo } from "../collections";
import { isReference, ownerOf, replicaKeyOf } from "../splitReferences";

/** 每个来源的节点名 → 它连着第几份副本，从 0 数起；它的几条线连着不同的几份时，按写进文件的先后逐条列出。 */
export type ReplicaUsage = Record<string, number | number[]>;

/** 有好几份副本的引用，各有哪几份。 */
export const collectReplicas = (nodes: NodeType[]): Map<string, NodeType[]> =>
  new Map(Object.entries(groupBy(nodes.filter(isReference), replicaKeyOf)).filter(([, replicas]) => replicas.length > 1));

/** 哪个来源连着这几份里的第几份。存进文件，重新打开时照着连，不用猜；按 nodes 的先后写，反复存盘不变。 */
export function usageOf(replicas: NodeType[], nodes: NodeType[], edges: EdgeType[]): ReplicaUsage {
  const indexOf = new Map(replicas.map(({ id }, i) => [id, i]));
  const bySource = groupBy(edges.filter(({ target }) => indexOf.has(target)), "source");
  return Object.fromEntries(nodes.filter(({ id }) => bySource[id]).map(({ id, data }) => {
    // 先 next 后 on_error；写法完全一样的，存进文件只有一条（exporter.ts 按同样的规则去重）。
    const inOrder = sortBy(bySource[id], [(edge) => isErrorKind(edgeKindOf(edge)), "label"]);
    const written = uniqBy(inOrder, (edge) => `${edgeKindOf(edge)} ${Boolean(edge.attributes?.anchor)}`);
    const used = written.map(({ target }) => indexOf.get(target)!);
    return [data.label, uniq(used).length > 1 ? used : used[0]];
  }));
}

/**
 * 视觉副本就近匹配
 *
 * 同 label 的 External / Anchor 节点视为同一逻辑目标的视觉副本。
 * 导入阶段的 linkEdge 仅按 label 找到首个匹配作为目标，导致后续副本上没有任何边相连。
 * 本函数把每条线接到它该连的那份：文件里写明的（saved：依次是哪几张卡片、谁连着第几份）照着连；
 * 没写明的，例如别处来的文件、手写新增的去向，每个来源各配一份近的。
 */
export function rerouteEdgesToNearestReplica(
  nodes: NodeType[],
  edges: EdgeType[],
  saved: ReadonlyMap<string, { ids: string[]; usedBy?: ReplicaUsage }> = new Map(),
): EdgeType[] {
  const replicasOf = collectReplicas(nodes);
  if (!replicasOf.size) return edges;

  const lookup = new Map(nodes.map((node) => [node.id, node]));
  const linked = edges.filter(({ source, target }) => lookup.has(source) && lookup.has(target));
  const linksTo = groupBy(linked, ({ target }) => replicaKeyOf(lookup.get(target)!));
  const chosen = new Map<EdgeType, string>();
  for (const [key, replicas] of replicasOf) {
    const { ids, usedBy } = saved.get(key) ?? {};
    /** 每个来源指向这个名字的线已经数到第几条。 */
    const counts = new Map<string, number>();
    const unwritten: EdgeType[] = [];
    for (const edge of linksTo[key] ?? []) {
      const nth = counts.get(edge.source) ?? 0;
      counts.set(edge.source, nth + 1);
      const used: unknown[] = [usedBy?.[lookup.get(edge.source)!.data.label]].flat();
      const index = used[nth] ?? used[0];
      // 文件可能被手改过，不是数字的不认：当成下标去取会得到无效的目标，存盘时这条线就丢了。
      const written = typeof index === "number" ? ids?.[index] : undefined;
      if (written) chosen.set(edge, written);
      else unwritten.push(edge);
    }
    const nearest = matchReplicas(replicas, uniq(unwritten.map(({ source }) => source)), lookup);
    for (const edge of unwritten) chosen.set(edge, nearest.get(edge.source)!);
  }
  return edges.map((edge) => {
    const target = chosen.get(edge) ?? edge.target;
    return target === edge.target ? edge : { ...edge, target };
  });
}

/**
 * 给每个来源配一份副本，返回来源对应的副本。
 * 自动布局时整个分组共用一份（splitReferences），所以同一分组里的来源算作一个。
 */
function matchReplicas(
  replicas: NodeType[],
  sources: string[],
  lookup: Map<string, NodeType>,
): Map<string, string> {
  const members = new Map<string, NodeType[]>();
  for (const id of sources) {
    const source = lookup.get(id)!;
    pushTo(members, ownerOf(source, replicas[0], lookup).id, source);
  }
  /** distances[i][j] 是第 i 个来源到第 j 份副本的距离。 */
  const distances = [...members].map(([owner, items]) =>
    replicas.map((replica) =>
      Math.min(...items.map((source) => distanceBetween(source, lookup.get(owner)!, replica, lookup)))));
  const choice = shortestMatch(distances);
  return new Map([...members.values()].flatMap((items, i) => items.map(({ id }) => [id, replicas[choice[i]].id] as const)));
}

/** 每个来源先各占一份，让总距离尽量短；副本不够时，剩下的来源用离自己最近的。 */
function shortestMatch(distances: number[][]): number[] {
  const choice: number[] = [];
  const isTaken: boolean[] = [];
  const pairs = distances.flatMap((row, i) => row.map((distance, j) => ({ i, j, distance })));
  for (const { i, j } of sortBy(pairs, "distance")) {
    if (choice[i] !== undefined || isTaken[j]) continue;
    choice[i] = j;
    isTaken[j] = true;
  }
  // 近的先配，会把上下叠着的一串来源依次错开一位；两两对换，直到不能更短。
  const matched = Object.keys(choice).map(Number);
  for (let improved = true; improved; ) {
    improved = false;
    for (const a of matched) {
      for (const b of matched) {
        const [now, swapped] = [distances[a][choice[a]] + distances[b][choice[b]], distances[a][choice[b]] + distances[b][choice[a]]];
        if (swapped < now - 1e-6) {
          [choice[a], choice[b]] = [choice[b], choice[a]];
          improved = true;
        }
      }
    }
  }
  return distances.map((row, i) => choice[i] ?? row.indexOf(Math.min(...row)));
}

const directionOf = (node: NodeType) => (node.data as { handleDirection?: HandleDirection }).handleDirection;

/** 不会是给这个来源的引用加上这么远，没有别的可选时才轮到；坐标写坏了的再远一倍。 */
const UNLIKELY = 1e6;

/**
 * 从来源的出口（在分组里时，从分组边框上同一高度处）到引用的入口有多远。
 * 按左上角量会把上一列的来源也算得很近，所以还要看引用在不在来源后面：
 * 自动布局总往右排；自己摆的图里，也可能在出口朝着的那一边。
 */
function distanceBetween(source: NodeType, owner: NodeType, replica: NodeType, lookup: Map<string, NodeType>): number {
  const exit = handlePositionsOf(directionOf(source)).source;
  const [frame, box] = [getNodeAbsoluteRect(owner, lookup), getNodeAbsoluteRect(replica, lookup)];
  const from = portAt(exit, frame, getNodeAbsoluteRect(source, lookup));
  const to = portAt(handlePositionsOf(directionOf(replica)).target, box, box);
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance)) return UNLIKELY * 2;
  const ahead = { [Position.Right]: dx, [Position.Left]: -dx, [Position.Bottom]: dy, [Position.Top]: -dy }[exit];
  return distance + (box.x >= frame.x + frame.width || ahead >= 0 ? 0 : UNLIKELY);
}

/** frame 的 side 那条边上，正对着 card 中间的点。 */
const portAt = (side: Position, frame: RectLike, card: RectLike) => ({
  x: side === Position.Left ? frame.x : side === Position.Right ? frame.x + frame.width : card.x + card.width / 2,
  y: side === Position.Top ? frame.y : side === Position.Bottom ? frame.y + frame.height : card.y + card.height / 2,
});
