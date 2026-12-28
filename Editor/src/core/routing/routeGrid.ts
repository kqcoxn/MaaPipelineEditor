import { sortedIndex, sortedLastIndex } from "lodash";
import type { ObstacleIndex } from "./obstacleIndex";
import { CLEARANCE } from "./spacing";
import { crosswise, extentOf, type Box, type Direction, type Point } from "./types";

/** 网格点的上限，防止超大图里个别长线拖住整体。 */
const MAX_POINTS = 400_000;

/**
 * 寻路用的稀疏网格：横竖各取附近卡片四周的走线位置，交点就是网格点。
 * 网格点按行编号，第 y 行第 x 列是 y * 列数 + x；每个点往右、往下各有一段，段的编号是 point * 2 + direction。
 */
export class RouteGrid {
  /** 沿每个走向依次有哪些位置：横向是各列的 x，竖向是各行的 y。 */
  readonly stops: readonly [xs: number[], ys: number[]];
  /** 沿每个走向前进一格，点的编号加多少。 */
  readonly strides: readonly [right: number, down: number];
  readonly size: number;
  /** 不能走的段：被卡片占住，或者已经到了网格边上。 */
  readonly blocked: Uint8Array;

  /** through 是一定要经过的点。范围里的网格点太多时返回 null。 */
  static build(index: ObstacleIndex, area: Box, through: Point[]): RouteGrid | null {
    const nearby = index.query(area);
    const xs = new Set(through.map(({ x }) => x));
    const ys = new Set(through.map(({ y }) => y));
    // 范围外的卡片没有载入，走线位置也不能越出范围。
    for (const card of nearby) {
      const { left, right, top, bottom } = index.guidesOf(card);
      for (const x of [left, right]) if (x > area.minX && x < area.maxX) xs.add(x);
      for (const y of [top, bottom]) if (y > area.minY && y < area.maxY) ys.add(y);
    }
    return xs.size * ys.size > MAX_POINTS ? null : new RouteGrid([ascending(xs), ascending(ys)], nearby);
  }

  private constructor(stops: [number[], number[]], boxes: Box[]) {
    this.stops = stops;
    this.strides = [1, stops[0].length];
    this.size = stops[0].length * stops[1].length;
    this.blocked = new Uint8Array(this.size * 2);
    for (const direction of [0, 1] as const) {
      const [along, across] = [stops[direction], stops[crosswise(direction)]];
      this.block(direction, [along.length - 1, along.length], [0, across.length]);
      for (const { minX, minY, maxX, maxY } of boxes) {
        const [columns, rows] = [inside(stops[0], minX, maxX), inside(stops[1], minY, maxY)];
        const [[first, last], lines] = direction ? [rows, columns] : [columns, rows];
        this.block(direction, [Math.max(0, first - 1), last], lines);
      }
    }
  }

  /** 端点所在的网格点。 */
  pointAt({ x, y }: Point): number {
    return sortedIndex(this.stops[1], y) * this.strides[1] + sortedIndex(this.stops[0], x);
  }

  /** 沿 direction 走的、第 across 条线上的第 along 段。 */
  step(direction: Direction, along: number, across: number): number {
    return (along * this.strides[direction] + across * this.strides[crosswise(direction)]) * 2 + direction;
  }

  /** 每一段的长度。 */
  lengths(): Float32Array {
    const [xs, ys] = this.stops;
    const lengths = new Float32Array(this.size * 2);
    let step = 0;
    for (let y = 0; y < ys.length; y++) {
      for (let x = 0; x < xs.length; x++) {
        lengths[step++] = xs[x + 1] - xs[x];
        lengths[step++] = ys[y + 1] - ys[y];
      }
    }
    return lengths;
  }

  /** 端点到走线位置 entry 之间只供直接进出，不让线走到这里再折返：拐弯会紧贴着端点，放不下箭头和序号。 */
  closeOff(point: Point, entry: Point) {
    const { direction, position, from, to } = extentOf(point, entry);
    const across = sortedIndex(this.stops[crosswise(direction)], position);
    for (const [step] of this.overlapping(direction, across, from, to)) this.blocked[step] = 1;
  }

  /** 第 across 条线上和 from、to 之间有重叠的各段，以及重叠多长。 */
  *overlapping(direction: Direction, across: number, from: number, to: number): Generator<[step: number, length: number]> {
    const stops = this.stops[direction];
    for (let i = Math.max(0, sortedLastIndex(stops, from) - 1); i + 1 < stops.length && stops[i] < to; i++) {
      yield [this.step(direction, i, across), Math.min(to, stops[i + 1]) - Math.max(from, stops[i])];
    }
  }

  private block(direction: Direction, [first, last]: Range, [top, bottom]: Range) {
    for (let across = top; across < bottom; across++) {
      for (let along = first; along < last; along++) this.blocked[this.step(direction, along, across)] = 1;
    }
  }
}

/** 从第几个到第几个，不含最后一个。 */
type Range = [first: number, last: number];

/** 离卡片不到 CLEARANCE 的位置。 */
const inside = (stops: number[], min: number, max: number): Range =>
  [sortedLastIndex(stops, min - CLEARANCE), sortedIndex(stops, max + CLEARANCE)];

const ascending = (values: Set<number>) => [...values].sort((a, b) => a - b);
