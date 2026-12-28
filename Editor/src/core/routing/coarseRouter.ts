import { sortedIndex, sortedLastIndex } from "lodash";
import { findCheapestPath, type Path } from "./gridSearch";
import type { ObstacleIndex } from "./obstacleIndex";
import { RouteGrid } from "./routeGrid";
import { SegmentStore, spansOf } from "./segmentStore";
import { CARD_MARGIN, CLEARANCE } from "./spacing";
import {
  AXES,
  boxAround,
  crosswise,
  directionOf,
  extentOf,
  outwardSign,
  type CoarseRoute,
  type Direction,
  type NettedRequest,
  type Point,
  type Side,
  type TrunkSide,
} from "./types";

/** 沿着同一主干走时的长度折扣，鼓励同源、同汇的线并在一起。 */
const SHARED_COST = 0.45;
/** 每跨过一条不相关的主干折算成的额外长度。 */
const CROSS_COST = 160;
/** 和别的线叠着走的那一截，长度再多算这么多遍。 */
const OVERLAP_COST = 1;
/** 出口段叠在同色线的入口段上（或反过来），看着就像两张卡片直接连着，要尽量避开。 */
const FALSE_LINK_COST = 6;
/** 叠得比这更短看不出来。 */
const MIN_OVERLAP = 12;
/** 寻路范围从起止点向外扩的距离，找不到路时逐级放大。 */
const SEARCH_MARGINS = [320, 1400, 6000];

/** 线的一头：端点，以及从端点笔直走到卡片外侧、可以开始拐弯的地方。 */
type Terminal = { point: Point; entry: Point; direction: Direction };

/**
 * 逐条找路：绕开卡片，少拐弯、少跨线，能并进已有主干就并进去。
 * 先排的线会影响后排的；这里只定大致走哪条通道，通道里的左右先后由 laneAssigner 决定。
 */
export class CoarseRouter {
  private readonly placed = new SegmentStore();
  private readonly index: ObstacleIndex;
  /** 每根主干一共有几条线。 */
  private readonly edgesPerNet: Readonly<Record<string, number>>;

  constructor(index: ObstacleIndex, edgesPerNet: Readonly<Record<string, number>>) {
    this.index = index;
    this.edgesPerNet = edgesPerNet;
  }

  route(request: NettedRequest): CoarseRoute {
    const start = this.terminal(request.source, request.sourceSide, request.sourceId);
    const end = this.terminal(request.target, request.targetSide, request.targetId);
    const trunk = this.trunkOf(request);
    // 刚导入、还没排版时卡片全叠在一起，逐条搜索既走不通又极慢。
    if (this.isCovered(start) || this.isCovered(end)) {
      return toRoute(request, trunk, fallbackPath(start, end), true);
    }
    const path =
      this.simplePath(request, trunk, start, end) ??
      this.searchPath(request, start, end) ??
      fallbackPath(start, end);
    const route = toRoute(request, trunk, path);
    this.placed.add(route);
    return route;
  }

  /** 拆掉一条已排好的线，以便在看得到其余所有线的情况下重排。 */
  remove(route: CoarseRoute) {
    this.placed.remove(route);
  }

  /** 并进线多的那一侧。 */
  private trunkOf({ sourceNet, targetNet }: NettedRequest): TrunkSide {
    const count = (net: string) => this.edgesPerNet[net] ?? 1;
    return count(sourceNet) >= count(targetNet) ? "source" : "target";
  }

  /** 端点先沿出线方向走到卡片外侧的走线位置，避免贴边或倒插。 */
  private terminal(point: Point, side: Side, nodeId: string): Terminal {
    const direction = directionOf(side);
    const axis = AXES[direction];
    const card = this.index.byId.get(nodeId);
    // 卡片还没量出尺寸时，按首选的距离算。
    const guide = card ? this.index.guidesOf(card)[side] : point[axis] + outwardSign(side) * CARD_MARGIN;
    return { point, direction, entry: { ...point, [axis]: guide } };
  }

  private isCovered({ entry }: Terminal): boolean {
    return !this.index.isSegmentFree(entry, entry);
  }

  /** 相邻两列之间的绝大多数线只需要直线或一次错位，先试它们。 */
  private simplePath(request: NettedRequest, trunk: TrunkSide, start: Terminal, end: Terminal): Path | null {
    if (request.sourceSide !== "right" || request.targetSide !== "left" || start.entry.x > end.entry.x) return null;
    const { point: a } = start;
    const { point: b } = end;
    if (Math.abs(a.y - b.y) < 0.5 && this.index.isSegmentFree({ x: a.x + CLEARANCE, y: a.y }, { x: b.x - CLEARANCE, y: b.y })) {
      return { points: [a, b], mergePoint: null };
    }
    const net = trunk === "source" ? request.sourceNet : request.targetNet;
    const isClear = (from: Point, to: Point) => this.index.isSegmentFree(from, to) && !this.placed.isCrossed(from, to, net);
    for (const { x } of trunk === "source" ? [start.entry, end.entry] : [end.entry, start.entry]) {
      const [first, second] = [{ x, y: a.y }, { x, y: b.y }];
      if (
        isClear(first, second) && isClear(start.entry, first) && isClear(second, end.entry) &&
        !this.isOverlapped(request, a, first) && !this.isOverlapped(request, second, b)
      ) {
        return { points: [a, first, second, b], mergePoint: null };
      }
    }
    return null;
  }

  /** 从 a 往右走到 b，会不会和别的线连着端点的线段叠在一起。 */
  private isOverlapped(request: NettedRequest, a: Point, b: Point): boolean {
    return this.placed.endsAlong(0, a.y, request).some(({ from, to }) => Math.min(to, b.x) - Math.max(from, a.x) >= MIN_OVERLAP);
  }

  /** 在附近卡片四周的走线位置上找最省的路，找不到就扩大范围。 */
  private searchPath(request: NettedRequest, start: Terminal, end: Terminal): Path | null {
    for (const margin of SEARCH_MARGINS) {
      const grid = RouteGrid.build(this.index, boxAround(start.entry, end.entry, margin), [start.entry, end.entry]);
      if (!grid) continue;
      // 两端一横一竖时可能只拐一个弯，这个弯分车道时挪不开，寻路时就不能让它紧贴着端点。
      if (start.direction !== end.direction) {
        for (const { point, entry } of [start, end]) grid.closeOff(point, entry);
      }
      const lengths = grid.lengths();
      const [bySource, byTarget] = [request.sourceNet, request.targetNet].map((net) => this.costsFor(net, grid, lengths));
      const costs = [bySource.costs, byTarget.costs];
      this.avoidEnds(request, "source", start, grid, costs);
      this.avoidEnds(request, "target", end, grid, costs);
      const cheapest = bySource.hasTrunk || byTarget.hasTrunk ? SHARED_COST : 1;
      const path = findCheapestPath(grid, start, end, costs, cheapest);
      if (path) return { ...path, points: [start.point, ...path.points, end.point] };
    }
    return null;
  }

  /** 属于 net 的线走每一段的代价：长度加跨线代价；落在自己主干上的只收折扣长度。 */
  private costsFor(net: string, grid: RouteGrid, lengths: Float32Array): { costs: Float32Array; hasTrunk: boolean } {
    const costs = lengths.slice();
    let hasTrunk = false;
    for (const direction of [0, 1] as const) {
      const [along, across] = [grid.stops[direction], grid.stops[crosswise(direction)]];
      // 横着走会跨过竖着的主干，竖着走会跨过横着的。
      for (const { position, trunks } of this.placed.linesWithin(crosswise(direction), along[0], along[along.length - 1])) {
        const i = sortedIndex(along, position) - 1;
        if (i < 0) continue;
        for (const trunk of trunks) {
          if (trunk.net === net) continue;
          for (const { from, to } of spansOf(trunk)) {
            for (let k = sortedLastIndex(across, from); across[k] < to; k++) costs[grid.step(direction, i, k)] += CROSS_COST;
          }
        }
      }
      for (const { position, trunks } of this.placed.linesWithin(direction, across[0], across[across.length - 1])) {
        const own = trunks.find((trunk) => trunk.net === net);
        const k = sortedIndex(across, position);
        if (!own || across[k] !== position) continue;
        for (const { from, to } of spansOf(own)) {
          for (let i = sortedIndex(along, from); along[i + 1] <= to; i++) {
            costs[grid.step(direction, i, k)] = (along[i + 1] - along[i]) * SHARED_COST;
            hasTrunk = true;
          }
        }
      }
    }
    return { costs, hasTrunk };
  }

  /** 端点所在的那条直线上，线段分车道时挪不开；别的线也挪不开的地方加价，寻路时就让开。 */
  private avoidEnds(request: NettedRequest, side: TrunkSide, { entry, direction }: Terminal, grid: RouteGrid, costs: Float32Array[]) {
    const position = entry[AXES[crosswise(direction)]];
    const across = sortedIndex(grid.stops[crosswise(direction)], position);
    for (const { from, to, route, isFirst, isLast } of this.placed.endsAlong(direction, position, request)) {
      const isOppositeEnd = side === "source" ? isLast : isFirst;
      const cost = isOppositeEnd && route.request.kind === request.kind ? FALSE_LINK_COST : OVERLAP_COST;
      for (const [step, overlap] of grid.overlapping(direction, across, from, to)) {
        for (const item of costs) item[step] += overlap * cost;
      }
    }
  }
}

/** 端点被卡片完全围住等极端情况：保证有线可看，不保证绕开。 */
function fallbackPath(start: Terminal, end: Terminal): Path {
  const [a, b] = [start.entry, end.entry];
  const corner = start.direction ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  return { points: [start.point, a, corner, b, end.point], mergePoint: null };
}

/** 整理成一横一竖交替的折线，并定好每一段归哪根主干。 */
function toRoute(request: NettedRequest, trunk: TrunkSide, { points: raw, mergePoint }: Path, blocked = false): CoarseRoute {
  const points = simplify(raw, directionOf(request.sourceSide));
  const count = points.length - 1;
  const mergedAt = mergePoint
    ? points.findIndex(({ x, y }, i) => i > 0 && x === mergePoint.x && y === mergePoint.y)
    : -1;
  // 没有经过寻路的简单折线：拐弯算在线多的那根主干上，另一根只占一段。
  const handoff =
    mergedAt > 0 ? Math.min(mergedAt, count - 1) : trunk === "source" ? Math.max(count - 1, 1) : 1;
  const nets = Array.from({ length: count }, (_, i) => (i < handoff ? request.sourceNet : request.targetNet));
  return { request, points, nets, handoff, trunk, blocked };
}

/** 去掉重复点和共线点，并保证相邻线段一横一竖交替。折点之后会移动，所以不沿用传进来的对象。 */
function simplify(points: Point[], direction: Direction): Point[] {
  const result: Point[] = [];
  for (const { x, y } of points) {
    const point = { x, y };
    const last = result[result.length - 1];
    if (last && last.x === point.x && last.y === point.y) continue;
    const previous = result[result.length - 2];
    const isStraight =
      previous &&
      ((previous.x === last.x && last.x === point.x) || (previous.y === last.y && last.y === point.y));
    if (isStraight) result[result.length - 1] = point;
    else result.push(point);
  }
  if (result.length === 1) result.push({ ...result[0] });
  // 起点出线方向上没有位移时补一个零长线段，后续按固定奇偶判断横竖。
  if (result.length > 2 && extentOf(result[0], result[1]).direction !== direction) result.unshift({ ...result[0] });
  return result;
}
