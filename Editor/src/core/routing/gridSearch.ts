import { MinHeap } from "./minHeap";
import type { RouteGrid } from "./routeGrid";
import type { Direction, Point } from "./types";

/** 每个拐弯折算成的额外长度，越大线越直。 */
const BEND_COST = 90;

/** 一条路经过的点；mergePoint 是并入入口主干的拐点，没有并入时为 null。 */
export type Path = { points: Point[]; mergePoint: Point | null };

/** 路的一头：从哪个点、沿哪个走向进出。 */
type GridEnd = { entry: Point; direction: Direction };

/**
 * 用 A* 在网格上找最省的路。
 *
 * 先沿出口主干走，在某个拐弯处并入入口主干，两头都尽量与别的线共用，所以代价有两份：
 * costs[0] 是还在出口主干上时每一段的代价，costs[1] 是并入之后的。
 * 一个状态 = 在哪个网格点、朝哪个走向、并入没有（phase：0 没有 1 并入了），
 * 压成一个整数：point * 4 + phase * 2 + direction。
 *
 * cheapest 是每单位长度的最低代价，用来估计剩下的路至少要花多少。
 */
export function findCheapestPath(
  grid: RouteGrid,
  start: GridEnd,
  end: GridEnd,
  costs: Float32Array[],
  cheapest: number,
): Path | null {
  const { stops: [xs, ys], strides, blocked } = grid;
  const columns = xs.length;
  const goalPoint = grid.pointAt(end.entry);
  const goalX = goalPoint % columns;
  const goalY = (goalPoint - goalX) / columns;

  /** 剩余代价的下限：直线距离，加上至少还要拐的弯。 */
  const estimate = (point: number, direction: number) => {
    const x = point % columns;
    const y = (point - x) / columns;
    const distance = Math.abs(xs[x] - xs[goalX]) + Math.abs(ys[y] - ys[goalY]);
    const isAligned = end.direction ? x === goalX : y === goalY;
    const bends = direction !== end.direction ? 1 : isAligned ? 0 : 2;
    return distance * cheapest + bends * BEND_COST;
  };

  const spent = new Float64Array(grid.size * 4).fill(Infinity);
  const cameFrom = new Int32Array(grid.size * 4).fill(-1);
  const heap = new MinHeap();
  const visit = (state: number, from: number, cost: number) => {
    // 写成“不更省就不走”，坐标坏了算出 NaN 时也会停。
    if (!(cost < spent[state] - 1e-9)) return;
    spent[state] = cost;
    cameFrom[state] = from;
    heap.push(state, cost + estimate(state >> 2, state & 1));
  };
  visit(grid.pointAt(start.entry) * 4 + start.direction, -1, 0);

  while (heap.size) {
    const [state, priority] = heap.pop();
    const point = state >> 2;
    const phase = (state >> 1) & 1;
    const direction = state & 1;
    const cost = spent[state];
    // 后来又找到了更省的走法，这条记录已经过时。
    if (priority > cost + estimate(point, direction) + 1e-6) continue;
    if (point === goalPoint && direction === end.direction) return trace(grid, cameFrom, state);

    // 原地拐弯；还在出口主干上的，可以趁拐弯并入入口主干。
    const turned = point * 4 + (1 - direction);
    visit(turned + phase * 2, state, cost + BEND_COST);
    if (!phase) visit(turned + 2, state, cost + BEND_COST);
    // 沿当前走向往前、往后各走一段，走向和归属不变。
    const stride = strides[direction];
    const ahead = point * 2 + direction;
    const behind = ahead - stride * 2;
    if (!blocked[ahead]) visit(state + stride * 4, state, cost + costs[phase][ahead]);
    if (behind >= 0 && !blocked[behind]) visit(state - stride * 4, state, cost + costs[phase][behind]);
  }
  return null;
}

/** 从终点往回走，列出经过的点。 */
function trace({ stops: [xs, ys] }: RouteGrid, cameFrom: Int32Array, goal: number): Path {
  const points: Point[] = [];
  let mergePoint: Point | null = null;
  for (let state = goal; state >= 0; state = cameFrom[state]) {
    const point = state >> 2;
    const at = { x: xs[point % xs.length], y: ys[Math.floor(point / xs.length)] };
    points.push(at);
    if ((state >> 1) & 1) mergePoint = at;
  }
  return { points: points.reverse(), mergePoint };
}
