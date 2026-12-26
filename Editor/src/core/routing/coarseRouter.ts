import { CLEARANCE, type ObstacleIndex } from "./obstacleIndex";
import { SegmentStore, spansOf } from "./segmentStore";
import {
  isHorizontalSide,
  outwardSign,
  type Box,
  type CoarseRoute,
  type NetKind,
  type Point,
  type RouteRequest,
  type Side,
} from "./types";

/** 每个拐弯折算成的额外长度，越大线越直。 */
const BEND_COST = 90;
/** 沿着同一主干走时的长度折扣，鼓励同源、同汇的线并在一起。 */
const SHARED_COST = 0.45;
/** 每跨过一条不相关的主干折算成的额外长度。 */
const CROSS_COST = 160;
/** 和别的线叠着走的那一截，长度再多算这么多遍。 */
const OVERLAP_COST = 1;
/** 叠得比这更短看不出来。 */
const MIN_OVERLAP = 12;
/** 寻路范围从起止点向外扩的距离，找不到路时逐级放大。 */
const SEARCH_MARGINS = [320, 1400, 6000];
/** 单条线寻路网格的上限，防止超大图里个别长线拖住整体。 */
const MAX_GRID = 400_000;

/** joint 是并入入口主干的拐点；没有并入时为 null。 */
type Found = { points: Point[]; joint: Point | null };

type Terminal = { point: Point; entry: Point; horizontal: boolean };

export class CoarseRouter {
  private readonly placed = new SegmentStore();
  private readonly index: ObstacleIndex;
  private readonly degreeBySource: ReadonlyMap<string, number>;
  private readonly degreeByTarget: ReadonlyMap<string, number>;

  constructor(
    index: ObstacleIndex,
    degreeBySource: ReadonlyMap<string, number>,
    degreeByTarget: ReadonlyMap<string, number>,
  ) {
    this.index = index;
    this.degreeBySource = degreeBySource;
    this.degreeByTarget = degreeByTarget;
  }

  route(request: RouteRequest): CoarseRoute {
    const start = this.terminal(request.source, request.sourceSide, request.sourceId);
    const end = this.terminal(request.target, request.targetSide, request.targetId);
    const trunk: NetKind =
      (this.degreeBySource.get(request.sourceKey) ?? 1) >=
      (this.degreeByTarget.get(request.targetKey) ?? 1)
        ? "source"
        : "target";

    // 刚导入、还没排版时卡片全叠在一起，逐条搜索既走不通又极慢。
    if (this.isCovered(start) || this.isCovered(end)) {
      return this.finish(request, this.fallbackRoute(start, end), trunk, true);
    }
    const direct = this.simpleRoute(request, start, end, trunk);
    const found = direct ? null : this.searchRoute(request, start, end);
    const route = found
      ? this.finish(request, found.points, trunk, false, found.joint)
      : this.finish(request, direct ?? this.fallbackRoute(start, end), trunk);
    this.placed.add(route, 1);
    return route;
  }

  /** 拆掉一条已排好的线，以便在看得到其余所有线的情况下重排。 */
  remove(route: CoarseRoute) {
    if (!route.blocked) this.placed.add(route, -1);
  }

  private isCovered({ entry }: Terminal): boolean {
    return !this.index.isSegmentFree(entry.x, entry.y, entry.x, entry.y);
  }

  /** 端点先沿出线方向走到卡片外侧的走线位置，避免贴边或倒插。 */
  private terminal(point: Point, side: Side, nodeId: string): Terminal {
    const lanes = this.index.lanes[this.index.indexById.get(nodeId) ?? -1];
    const horizontal = isHorizontalSide(side);
    if (!lanes) {
      const offset = outwardSign(side) * 18;
      return {
        point,
        horizontal,
        entry: horizontal
          ? { x: point.x + offset, y: point.y }
          : { x: point.x, y: point.y + offset },
      };
    }
    return {
      point,
      horizontal,
      entry: horizontal
        ? { x: lanes[side as "left" | "right"], y: point.y }
        : { x: point.x, y: lanes[side as "top" | "bottom"] },
    };
  }

  /** 相邻两列之间的绝大多数线只需要直线或一次错位，先试它们。 */
  private simpleRoute(
    request: RouteRequest,
    start: Terminal,
    end: Terminal,
    trunk: NetKind,
  ): Point[] | null {
    if (request.sourceSide !== "right" || request.targetSide !== "left") return null;
    if (start.entry.x > end.entry.x) return null;
    const { point: a } = start;
    const { point: b } = end;
    if (Math.abs(a.y - b.y) < 0.5 && this.index.isSegmentFree(a.x + CLEARANCE, a.y, b.x - CLEARANCE, b.y)) {
      return [a, b];
    }
    const candidates =
      trunk === "source" ? [start.entry.x, end.entry.x] : [end.entry.x, start.entry.x];
    const net = netKey(trunk, request);
    for (const x of candidates) {
      if (
        this.index.isSegmentFree(x, a.y, x, b.y) &&
        this.index.isSegmentFree(start.entry.x, a.y, x, a.y) &&
        this.index.isSegmentFree(x, b.y, end.entry.x, b.y) &&
        !this.placed.isCrossed(false, a.y, start.entry.x, x, net) &&
        !this.placed.isCrossed(true, x, a.y, b.y, net) &&
        !this.placed.isCrossed(false, b.y, x, end.entry.x, net) &&
        !this.isOverlapped(request, a.y, a.x, x) &&
        !this.isOverlapped(request, b.y, x, b.x)
      ) {
        return [a, { x, y: a.y }, { x, y: b.y }, b];
      }
    }
    return null;
  }

  /** 从左往右走这一段，会不会和别的线连着端点的线段叠在一起。 */
  private isOverlapped(request: RouteRequest, y: number, from: number, to: number): boolean {
    for (const { low, high } of this.placed.endsAlong(false, y, request)) {
      if (Math.min(high, to) - Math.max(low, from) >= MIN_OVERLAP) return true;
    }
    return false;
  }

  /** 在附近卡片四周的走线位置组成的稀疏网格上找最省的路。 */
  private searchRoute(
    request: RouteRequest,
    start: Terminal,
    end: Terminal,
  ): Found | null {
    const base: Box = {
      minX: Math.min(start.entry.x, end.entry.x),
      maxX: Math.max(start.entry.x, end.entry.x),
      minY: Math.min(start.entry.y, end.entry.y),
      maxY: Math.max(start.entry.y, end.entry.y),
    };
    for (const margin of SEARCH_MARGINS) {
      const found = this.search(request, start, end, {
        minX: base.minX - margin,
        maxX: base.maxX + margin,
        minY: base.minY - margin,
        maxY: base.maxY + margin,
      });
      if (found) return found;
    }
    return null;
  }

  private search(
    request: RouteRequest,
    start: Terminal,
    end: Terminal,
    area: Box,
  ): Found | null {
    const near = this.index.query(area);
    const xSet = new Set<number>([start.entry.x, end.entry.x]);
    const ySet = new Set<number>([start.entry.y, end.entry.y]);
    // 范围外的卡片没有载入，走线位置也不能越出范围。
    for (const i of near) {
      const lanes = this.index.lanes[i];
      for (const x of [lanes.left, lanes.right]) if (x > area.minX && x < area.maxX) xSet.add(x);
      for (const y of [lanes.top, lanes.bottom]) if (y > area.minY && y < area.maxY) ySet.add(y);
    }
    const xs = [...xSet].sort((a, b) => a - b);
    const ys = [...ySet].sort((a, b) => a - b);
    const nx = xs.length;
    const ny = ys.length;
    if (nx * ny > MAX_GRID) return null;

    // 第 i 段指从第 i 条走线位置到下一条；被卡片占住的段不可通行。
    const blockedH = new Uint8Array(nx * ny);
    const blockedV = new Uint8Array(nx * ny);
    for (const i of near) {
      const box = this.index.boxes[i];
      const x0 = upperBound(xs, box.minX - CLEARANCE);
      const x1 = lowerBound(xs, box.maxX + CLEARANCE);
      const y0 = upperBound(ys, box.minY - CLEARANCE);
      const y1 = lowerBound(ys, box.maxY + CLEARANCE);
      for (let y = y0; y < y1; y++) {
        for (let x = Math.max(0, x0 - 1); x < x1; x++) blockedH[y * nx + x] = 1;
      }
      for (let y = Math.max(0, y0 - 1); y < y1; y++) {
        for (let x = x0; x < x1; x++) blockedV[y * nx + x] = 1;
      }
    }

    const sx = xs.indexOf(start.entry.x);
    const sy = ys.indexOf(start.entry.y);
    const tx = xs.indexOf(end.entry.x);
    const ty = ys.indexOf(end.entry.y);
    // 状态 = 网格点 × 走向（0 水平，1 垂直）× 归属（0 出口主干，1 入口主干）。
    // 先沿出口主干走，在某个拐弯处并入入口主干，两头都尽量与别的线共用。
    const cost = new Float64Array(nx * ny * 4).fill(Infinity);
    const from = new Int32Array(nx * ny * 4).fill(-1);
    const startState = (sy * nx + sx) * 4 + (start.horizontal ? 0 : 1);
    const endOrientation = end.horizontal ? 0 : 1;
    const endPoint = ty * nx + tx;
    const steps = [
      this.stepCosts(xs, ys, netKey("source", request)),
      this.stepCosts(xs, ys, netKey("target", request)),
    ];
    for (const terminal of [start, end]) this.avoidEnds(request, terminal, xs, ys, steps);
    const scale = steps[0].shared || steps[1].shared ? SHARED_COST : 1;
    // 剩余代价的下限：直线距离，加上至少还要拐的弯。
    const estimate = (x: number, y: number, orientation: number) => {
      const distance = Math.abs(xs[x] - xs[tx]) + Math.abs(ys[y] - ys[ty]);
      const aligned = endOrientation === 0 ? y === ty : x === tx;
      const bends = orientation !== endOrientation ? 1 : aligned ? 0 : 2;
      return distance * scale + bends * BEND_COST;
    };

    const heap = new MinHeap();
    cost[startState] = 0;
    heap.push(startState, estimate(sx, sy, startState & 1));
    let goal = -1;
    while (heap.size) {
      const [state, priority] = heap.pop();
      const point = state >> 2;
      const orientation = state & 1;
      const phase = (state >> 1) & 1;
      const x = point % nx;
      const y = (point - x) / nx;
      const current = cost[state];
      if (priority > current + estimate(x, y, orientation) + 1e-6) continue;
      if (point === endPoint && orientation === endOrientation) {
        goal = state;
        break;
      }
      const relax = (next: number, value: number, nextX: number, nextY: number) => {
        if (value >= cost[next] - 1e-9) return;
        cost[next] = value;
        from[next] = state;
        heap.push(next, value + estimate(nextX, nextY, next & 1));
      };
      const { costH, costV } = steps[phase];
      const same = orientation + phase * 2;
      const turned = 1 - orientation;
      relax(point * 4 + turned + phase * 2, current + BEND_COST, x, y);
      if (!phase) relax(point * 4 + turned + 2, current + BEND_COST, x, y);
      if (orientation === 0) {
        if (x + 1 < nx && !blockedH[point]) {
          relax((point + 1) * 4 + same, current + costH[point], x + 1, y);
        }
        if (x > 0 && !blockedH[point - 1]) {
          relax((point - 1) * 4 + same, current + costH[point - 1], x - 1, y);
        }
      } else {
        if (y + 1 < ny && !blockedV[point]) {
          relax((point + nx) * 4 + same, current + costV[point], x, y + 1);
        }
        if (y > 0 && !blockedV[point - nx]) {
          relax((point - nx) * 4 + same, current + costV[point - nx], x, y - 1);
        }
      }
    }
    if (goal < 0) return null;

    const points: Point[] = [end.point];
    let joint: Point | null = null;
    for (let state = goal; state >= 0; state = from[state]) {
      const point = state >> 2;
      const at = { x: xs[point % nx], y: ys[Math.floor(point / nx)] };
      points.push(at);
      if ((state >> 1) & 1) joint = at;
    }
    points.push(start.point);
    return { points: points.reverse(), joint };
  }

  /** 每一小段的代价：长度加跨线代价；落在自己主干上的只收折扣长度。 */
  private stepCosts(xs: number[], ys: number[], net: string) {
    const nx = xs.length;
    const ny = ys.length;
    const costH = new Float32Array(nx * ny);
    const costV = new Float32Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const point = y * nx + x;
        if (x + 1 < nx) costH[point] = xs[x + 1] - xs[x];
        if (y + 1 < ny) costV[point] = ys[y + 1] - ys[y];
      }
    }
    for (const line of this.placed.between(true, xs[0], xs[nx - 1], net)) {
      const x = lowerBound(xs, line.position) - 1;
      for (const [low, high] of spansOf(line)) {
        for (let y = upperBound(ys, low); y < ny && ys[y] < high; y++) costH[y * nx + x] += CROSS_COST;
      }
    }
    for (const line of this.placed.between(false, ys[0], ys[ny - 1], net)) {
      const y = lowerBound(ys, line.position) - 1;
      for (const [low, high] of spansOf(line)) {
        for (let x = upperBound(xs, low); x < nx && xs[x] < high; x++) costV[y * nx + x] += CROSS_COST;
      }
    }

    let shared = false;
    for (const line of this.placed.ofNet(net, false)) {
      const y = lowerBound(ys, line.position);
      if (ys[y] !== line.position) continue;
      for (const [low, high] of spansOf(line)) {
        for (let x = lowerBound(xs, low); x + 1 < nx && xs[x + 1] <= high; x++) {
          costH[y * nx + x] = (xs[x + 1] - xs[x]) * SHARED_COST;
          shared = true;
        }
      }
    }
    for (const line of this.placed.ofNet(net, true)) {
      const x = lowerBound(xs, line.position);
      if (xs[x] !== line.position) continue;
      for (const [low, high] of spansOf(line)) {
        for (let y = lowerBound(ys, low); y + 1 < ny && ys[y + 1] <= high; y++) {
          costV[y * nx + x] = (ys[y + 1] - ys[y]) * SHARED_COST;
          shared = true;
        }
      }
    }
    return { costH, costV, shared };
  }

  /** 端点所在的那条直线上，线段分车道时挪不开；别的线也挪不开的地方加价，寻路时就让开。 */
  private avoidEnds(
    request: RouteRequest,
    { entry, horizontal }: Terminal,
    xs: number[],
    ys: number[],
    steps: { costH: Float32Array; costV: Float32Array }[],
  ) {
    const nx = xs.length;
    const stops = horizontal ? xs : ys;
    const at = horizontal ? ys.indexOf(entry.y) : xs.indexOf(entry.x);
    for (const { low, high } of this.placed.endsAlong(!horizontal, horizontal ? entry.y : entry.x, request)) {
      for (let i = Math.max(0, upperBound(stops, low) - 1); i + 1 < stops.length && stops[i] < high; i++) {
        const overlap = Math.min(high, stops[i + 1]) - Math.max(low, stops[i]);
        for (const { costH, costV } of steps) {
          if (horizontal) costH[at * nx + i] += overlap * OVERLAP_COST;
          else costV[i * nx + at] += overlap * OVERLAP_COST;
        }
      }
    }
  }

  /** 端点被卡片完全围住等极端情况：保证有线可看，不保证绕开。 */
  private fallbackRoute(start: Terminal, end: Terminal): Point[] {
    const a = start.entry;
    const b = end.entry;
    const middle = start.horizontal ? { x: a.x, y: b.y } : { x: b.x, y: a.y };
    return [start.point, a, middle, b, end.point];
  }

  private finish(
    request: RouteRequest,
    raw: Point[],
    trunk: NetKind,
    blocked = false,
    joint: Point | null = null,
  ): CoarseRoute {
    const points = simplify(raw, isHorizontalSide(request.sourceSide));
    const segments = points.length - 1;
    const joined = joint ? points.findIndex(({ x, y }, i) => i > 0 && x === joint.x && y === joint.y) : -1;
    // 没有经过寻路的简单折线：转折归主主干，另一侧只占最后一段。
    const handoff =
      joined > 0
        ? Math.min(joined, segments - 1)
        : trunk === "source"
          ? Math.max(segments - 1, 1)
          : 1;
    const nets: string[] = [];
    for (let i = 0; i < segments; i++) {
      nets.push(netKey(i < handoff ? "source" : "target", request));
    }
    return { request, points, nets, handoff, trunk, blocked };
  }
}

const netKey = (kind: NetKind, request: RouteRequest) =>
  kind === "source" ? `s\u0000${request.sourceKey}` : `t\u0000${request.targetKey}`;

/** 去掉重复点和共线点，并保证相邻线段一横一竖交替。 */
function simplify(points: Point[], startsHorizontal: boolean): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (last && last.x === point.x && last.y === point.y) continue;
    const before = result[result.length - 2];
    if (
      last &&
      before &&
      ((before.x === last.x && last.x === point.x) ||
        (before.y === last.y && last.y === point.y))
    ) {
      result[result.length - 1] = point;
      continue;
    }
    result.push(point);
  }
  if (result.length === 1) result.push({ ...result[0] });
  // 起点出线方向上没有位移时补一个零长线段，后续按固定奇偶判断横竖。
  if (result.length > 2) {
    const firstHorizontal = result[0].y === result[1].y;
    if (firstHorizontal !== startsHorizontal) result.unshift({ ...result[0] });
  }
  return result;
}

function lowerBound(values: number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function upperBound(values: number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

class MinHeap {
  private readonly items: number[] = [];
  private readonly priorities: number[] = [];

  get size() {
    return this.items.length;
  }

  push(item: number, priority: number) {
    let i = this.items.length;
    this.items.push(item);
    this.priorities.push(priority);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.priorities[parent] <= priority) break;
      this.items[i] = this.items[parent];
      this.priorities[i] = this.priorities[parent];
      i = parent;
    }
    this.items[i] = item;
    this.priorities[i] = priority;
  }

  pop(): [number, number] {
    const item = this.items[0];
    const priority = this.priorities[0];
    const lastItem = this.items.pop()!;
    const lastPriority = this.priorities.pop()!;
    const size = this.items.length;
    if (size) {
      let i = 0;
      while (true) {
        let child = i * 2 + 1;
        if (child >= size) break;
        if (child + 1 < size && this.priorities[child + 1] < this.priorities[child]) child++;
        if (this.priorities[child] >= lastPriority) break;
        this.items[i] = this.items[child];
        this.priorities[i] = this.priorities[child];
        i = child;
      }
      this.items[i] = lastItem;
      this.priorities[i] = lastPriority;
    }
    return [item, priority];
  }
}
