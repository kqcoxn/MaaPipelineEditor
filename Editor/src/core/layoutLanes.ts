import type { ElkNode } from "elkjs/lib/elk-api";
import type { FlowLink } from "./flowStructure";
import { routeEdges, type Point, type RouteRequest, type Side } from "./routing";
import { LANE_GAP } from "./routing/lanePlacement";
import { CLEARANCE, ObstacleIndex } from "./routing/obstacleIndex";

/** 一束线两侧到卡片的余量之和；竖线旁边是端点和箭头，要宽一些。 */
const LANE_PADDING = { x: 60, y: 10 };
/** 沿通道两侧查找卡片的最远距离。 */
const REACH = 400;
/** 上下相邻的卡片原来隔得更开时，挪动后至少还隔这么多。 */
const MIN_ROW_GAP = 40;
/** 行与行互相牵连时最多推几轮，剩下的由走线压缩间距。 */
const PUSH_ROUNDS = 12;

const SIDES: Record<string, Side> = { EAST: "right", WEST: "left", NORTH: "top", SOUTH: "bottom" };

/** 竖线的 position 是 x、起止是 y；横线相反。 */
type Lane = { position: number; from: number; to: number };
/** 一段通道现在的上下（左右）边界，以及放下所有线需要的宽度。 */
type Channel = Lane & { low: number; high: number; width: number };

/**
 * ELK 按自己的走线方式留空，和实际走线需要的车道数对不上。
 * 这里试走一遍线，把不够宽的通道撑开：先撑列与列之间，再撑上下卡片之间。
 */
export function openChannels(nodes: ElkNode[], links: FlowLink[], maxSpan: number): ElkNode[] {
  const wide = openColumns(nodes, narrowChannels(nodes, links, maxSpan, "x"));
  return openRows(wide, narrowChannels(wide, links, maxSpan, "y"), links);
}

function narrowChannels(nodes: ElkNode[], links: FlowLink[], maxSpan: number, axis: "x" | "y"): Channel[] {
  const obstacles = toObstacles(nodes);
  const index = new ObstacleIndex(obstacles);
  const lanes = collectLanes(routeEdges(obstacles, toRequests(nodes, links), maxSpan).values(), axis);
  const narrow: Channel[] = [];
  for (const lane of lanes) {
    const [low, high] = index.freeRange(axis === "x", lane.position, lane.from, lane.to, REACH);
    const beside: Lane[] = [];
    for (let i = firstAtLeast(lanes, low); i < lanes.length && lanes[i].position <= high; i++) {
      const from = Math.max(lanes[i].from, lane.from);
      const to = Math.min(lanes[i].to, lane.to);
      if (from < to) beside.push({ position: lanes[i].position, from, to });
    }
    const count = countLanes(beside);
    const width = count * LANE_GAP + LANE_PADDING[axis];
    // 单独一根横线从卡片之间穿过不用加高，两根以上才需要。
    if (width > high - low && (axis === "x" || count > 1)) narrow.push({ ...lane, low, high, width });
  }
  return narrow;
}

/** 列与列之间不够宽时，右边的卡片一起右移，各列仍然对齐。 */
function openColumns(nodes: ElkNode[], channels: Channel[]): ElkNode[] {
  // 从前往后处理，前面撑开的部分对后面同一通道里的线同样有效。
  channels.sort((a, b) => a.high - b.high);
  const cuts: { at: number; size: number }[] = [];
  for (const { low, high, width } of channels) {
    let opened = 0;
    for (let i = cuts.length - 1; i >= 0 && cuts[i].at > low; i--) opened += cuts[i].size;
    const need = width - (high - low);
    if (opened < need) cuts.push({ at: high, size: need - opened });
  }
  if (!cuts.length) return nodes;
  return nodes.map((node) => ({
    ...node,
    x: node.x! + cuts.reduce((sum, { at, size }) => (at <= node.x! ? sum + size : sum), 0),
  }));
}

/** 上下卡片之间不够宽时，只把下面挡着的卡片往下推；由直线连着的一行一起动，主线保持笔直。 */
function openRows(nodes: ElkNode[], channels: Channel[], links: FlowLink[]): ElkNode[] {
  if (!channels.length) return nodes;
  const order = nodes.map((_, i) => i).sort((a, b) => nodes[a].y! - nodes[b].y!);
  const box = nodes.map(({ x, y, width, height }) => ({ left: x!, right: x! + width!, top: y!, bottom: y! + height! }));
  // 每条约束：下面那张至少要比上面那张低这么多。
  const gaps: { above: number; below: number; gap: number }[] = [];
  for (const [i, above] of order.entries()) {
    for (const below of order.slice(i + 1)) {
      const now = box[below].top - box[above].bottom;
      if (now < 0 || box[above].left >= box[below].right || box[below].left >= box[above].right) continue;
      gaps.push({ above, below, gap: Math.min(now, MIN_ROW_GAP) });
    }
  }
  for (const { from, to, position, width } of channels) {
    const beside = order.filter((i) => box[i].left < to + CLEARANCE && box[i].right > from - CLEARANCE);
    const above = beside.filter((i) => box[i].bottom <= position && box[i].bottom > position - REACH);
    const below = beside.filter((i) => box[i].top >= position && box[i].top < position + REACH);
    const gap = width + 2 * CLEARANCE;
    for (const a of above) for (const b of below) gaps.push({ above: a, below: b, gap });
  }
  gaps.sort((a, b) => box[a.below].top - box[b.below].top);
  const shift = new Float64Array(nodes.length);
  const rows = straightRows(nodes, links);
  for (let round = 0; round < PUSH_ROUNDS; round++) {
    let moved = false;
    for (const { above, below, gap } of gaps) {
      const missing = box[above].bottom + shift[above] + gap - box[below].top - shift[below];
      if (missing < 0.5) continue;
      shift[below] += missing;
      moved = true;
    }
    for (const row of rows) {
      const most = Math.max(...row.map((i) => shift[i]));
      for (const i of row) shift[i] = most;
    }
    if (!moved) break;
  }
  return nodes.map((node, i) => (shift[i] ? { ...node, y: node.y! + shift[i] } : node));
}

/** 主线已经是直线的卡片各为一行。 */
function straightRows(nodes: ElkNode[], links: FlowLink[]): number[][] {
  const at = new Map(nodes.map(({ id }, i) => [id, i]));
  const ends = endsOf(nodes);
  const row = nodes.map((_, i) => i);
  const find = (i: number): number => (row[i] === i ? i : (row[i] = find(row[i])));
  for (const { main, from, to, source, target } of links) {
    const [a, b] = [ends(from), ends(to)];
    if (main && a && b && Math.abs(a.y - b.y) < 1) row[find(at.get(source)!)] = find(at.get(target)!);
  }
  const rows = new Map<number, number[]>();
  nodes.forEach((_, i) => {
    const root = find(i);
    const list = rows.get(root);
    if (list) list.push(i);
    else rows.set(root, [i]);
  });
  return [...rows.values()].filter(({ length }) => length > 1);
}

/** 收集一个方向上的线段，按位置排序；同一位置上相接的是同一根主干，合成一条。 */
function collectLanes(routes: Iterable<{ points: Point[] }>, axis: "x" | "y"): Lane[] {
  const along = axis === "x" ? "y" : "x";
  const byPosition = new Map<number, Lane[]>();
  for (const { points } of routes) {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      if (a[axis] !== b[axis] || a[along] === b[along]) continue;
      const lane = { position: a[axis], from: Math.min(a[along], b[along]), to: Math.max(a[along], b[along]) };
      const list = byPosition.get(lane.position);
      if (list) list.push(lane);
      else byPosition.set(lane.position, [lane]);
    }
  }
  const lanes: Lane[] = [];
  for (const list of byPosition.values()) {
    list.sort((a, b) => a.from - b.from);
    let current = list[0];
    for (const lane of list) {
      if (lane.from <= current.to) current.to = Math.max(current.to, lane.to);
      else {
        lanes.push(current);
        current = lane;
      }
    }
    lanes.push(current);
  }
  return lanes.sort((a, b) => a.position - b.position);
}

function firstAtLeast(lanes: Lane[], position: number): number {
  let low = 0;
  let high = lanes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lanes[middle].position < position) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** 同一处最多并排了几条车道。 */
function countLanes(lanes: Lane[]): number {
  const events = lanes.flatMap(({ from, to }) => [{ at: from, step: 1 }, { at: to, step: -1 }]);
  events.sort((a, b) => a.at - b.at || a.step - b.step);
  let count = 0;
  let most = 0;
  for (const { step } of events) most = Math.max(most, (count += step));
  return most;
}

const toObstacles = (nodes: ElkNode[]) =>
  nodes.map(({ id, x, y, width, height }) => ({
    id,
    minX: x!,
    minY: y!,
    maxX: x! + width!,
    maxY: y! + height!,
  }));

/** 查端点的实际坐标；连线没有指明端点时，按右边中点出、左边中点进。 */
function endsOf(nodes: ElkNode[]) {
  const ends = new Map<string, Point & { side?: Side }>();
  for (const { id, x, y, width, height, ports } of nodes) {
    ends.set(`${id}\u0000in`, { x: x!, y: y! + height! / 2, side: "left" });
    ends.set(`${id}\u0000out`, { x: x! + width!, y: y! + height! / 2, side: "right" });
    for (const port of ports ?? []) {
      ends.set(port.id, { x: x! + port.x!, y: y! + port.y!, side: SIDES[port.layoutOptions?.["elk.port.side"] ?? ""] });
    }
  }
  return (end: string, side?: "in" | "out") => ends.get(end) ?? ends.get(`${end}\u0000${side ?? "out"}`);
}

/** 端点标识的最后一段是端点类型；没有指明端点时为空。 */
const handleOf = (end: string) => end.split("\u0000").slice(1).pop() ?? "";

function toRequests(nodes: ElkNode[], links: FlowLink[]): RouteRequest[] {
  const ends = endsOf(nodes);
  return links.flatMap(({ id, from, to, source, target }) => {
    const [start, end] = [ends(from, "out"), ends(to, "in")];
    if (!start || !end) return [];
    return [{
      id,
      sourceId: source,
      targetId: target,
      // 入口端点决定颜色，和走线一样只有同色的线合用主干。
      sourceKey: `${from}\u0000${handleOf(to)}`,
      targetKey: `${to}\u0000${handleOf(from)}`,
      source: { x: start.x, y: start.y },
      target: { x: end.x, y: end.y },
      sourceSide: start.side ?? "right",
      targetSide: end.side ?? "left",
    }];
  });
}
