import { remove, sortedIndex, sortedLastIndex } from "lodash";
import { mergeTouching } from "../collections";
import { TOUCHING } from "./spacing";
import { crosswise, extentOf, type CoarseRoute, type Direction, type Extent, type Point, type RouteRequest } from "./types";

/** 一条线的一段；头尾两段直接连着端点，之后分车道时挪不开。 */
type Segment = Extent & { route: CoarseRoute; isFirst: boolean; isLast: boolean };

type Span = { from: number; to: number };

/** 一根主干落在一条直线上的线段；merged 是合并后互不重叠的区间，线段增减后重新算。 */
type Trunk = { net: string; segments: Segment[]; merged: Span[] | null };

/** 画布上的一条直线：上面有哪些主干，以及哪些线的头尾。 */
type Line = { position: number; trunks: Trunk[]; ends: Segment[] };

/** 已排好的线段，用来判断能否共用主干，以及新线会跨过几根主干。 */
export class SegmentStore {
  /** 横线、竖线各一份，按位置从小到大排；positions 是各条的位置。 */
  private readonly byDirection = [0, 1].map(() => ({ positions: [] as number[], lines: [] as Line[] }));

  add(route: CoarseRoute) {
    for (const [segment, line, trunk] of this.locate(route)) {
      if (segment.from !== segment.to) trunk.segments.push(segment);
      if (segment.isFirst || segment.isLast) line.ends.push(segment);
    }
  }

  remove(route: CoarseRoute) {
    for (const [, line, trunk] of this.locate(route)) {
      remove(trunk.segments, (segment) => segment.route === route);
      remove(line.ends, (segment) => segment.route === route);
    }
  }

  /** 一条线的每一段落在哪条直线、哪根主干上。 */
  private locate(route: CoarseRoute) {
    return route.nets.map((net, i): [Segment, Line, Trunk] => {
      const extent = extentOf(route.points[i], route.points[i + 1]);
      const line = this.lineAt(extent);
      let trunk = line.trunks.find((item) => item.net === net);
      if (!trunk) line.trunks.push((trunk = { net, segments: [], merged: null }));
      trunk.merged = null;
      return [{ ...extent, route, isFirst: i === 0, isLast: i === route.nets.length - 1 }, line, trunk];
    });
  }

  private lineAt({ direction, position }: Extent): Line {
    const { positions, lines } = this.byDirection[direction];
    const i = sortedIndex(positions, position);
    if (positions[i] !== position) {
      positions.splice(i, 0, position);
      lines.splice(i, 0, { position, trunks: [], ends: [] });
    }
    return lines[i];
  }

  /** 位置从 from 到 to（含两头）的横线或竖线。 */
  linesWithin(direction: Direction, from: number, to: number): Line[] {
    const { positions, lines } = this.byDirection[direction];
    return lines.slice(sortedIndex(positions, from), sortedLastIndex(positions, to));
  }

  /** 这条直线上别的线连着端点的线段；同一个出口或入口的本来就该并在一起，不算。 */
  endsAlong(direction: Direction, position: number, { source, target }: RouteRequest): Segment[] {
    return this.linesWithin(direction, position - TOUCHING, position + TOUCHING)
      .filter((line) => Math.abs(line.position - position) < TOUCHING)
      .flatMap(({ ends }) => ends)
      .filter(({ route: { request } }) => !isSame(request.source, source) && !isSame(request.target, target));
  }

  /** 从 a 笔直走到 b，会不会跨过别的主干。 */
  isCrossed(a: Point, b: Point, net: string): boolean {
    const { direction, position, from, to } = extentOf(a, b);
    return this.linesWithin(crosswise(direction), from, to).some((line) =>
      line.position > from && line.trunks.some((trunk) =>
        trunk.net !== net && spansOf(trunk).some((span) => span.from < position && span.to > position)));
  }
}

/** 合并后互不重叠的区间，同一根主干不会被重复计数。 */
export const spansOf = (trunk: Trunk): Span[] =>
  (trunk.merged ??= mergeTouching(trunk.segments.map(({ from, to }) => ({ from, to }))));

const isSame = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
