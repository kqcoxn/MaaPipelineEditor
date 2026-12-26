import { TOUCHING, type CoarseRoute, type Point, type RouteRequest } from "./types";

const BUCKET = 256;

type Span = { low: number; high: number; count: number };

/** 某条主干落在同一位置上的全部线段。 */
type TrunkLine = {
  net: string;
  position: number;
  spans: Map<string, Span>;
  /** 合并后的区间；线段增减后重新计算。 */
  merged: [number, number][] | null;
};

/** 一条线直接连着端点的那一段，之后分车道时挪不开。 */
type EndSegment = { route: CoarseRoute; position: number; low: number; high: number };

/** 已排好的主干线段，用来判断能否共用主干，以及新线会跨过几条主干。 */
export class SegmentStore {
  private readonly lines = new Map<string, TrunkLine>();
  /** 按位置分桶：垂直线段按 x，水平线段按 y。 */
  private readonly vertical = new Map<number, TrunkLine[]>();
  private readonly horizontal = new Map<number, TrunkLine[]>();
  private readonly byNet = new Map<string, TrunkLine[]>();
  /** 每条线的第一段和最后一段，按位置分桶。 */
  private readonly ends = new Map<string, EndSegment[]>();

  add(route: CoarseRoute, delta: 1 | -1) {
    for (let i = 0; i < route.nets.length; i++) {
      const a = route.points[i];
      const b = route.points[i + 1];
      if (a.x === b.x && a.y === b.y) continue;
      const vertical = a.x === b.x;
      const net = route.nets[i];
      const position = vertical ? a.x : a.y;
      const low = vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x);
      const high = vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
      const orientation = vertical ? "v" : "h";
      const key = `${orientation}${position}\u0000${net}`;
      let line = this.lines.get(key);
      if (!line) {
        line = { net, position, spans: new Map(), merged: null };
        this.lines.set(key, line);
        push(vertical ? this.vertical : this.horizontal, Math.floor(position / BUCKET), line);
        push(this.byNet, `${orientation}${net}`, line);
      }
      const spanKey = `${low}|${high}`;
      const span = line.spans.get(spanKey);
      if (span) span.count += delta;
      else line.spans.set(spanKey, { low, high, count: delta });
      line.merged = null;
    }
    for (const index of new Set([0, route.points.length - 2])) this.addEnd(route, index, delta);
  }

  private addEnd(route: CoarseRoute, index: number, delta: 1 | -1) {
    const a = route.points[index];
    const b = route.points[index + 1];
    const vertical = a.x === b.x;
    const position = vertical ? a.x : a.y;
    const key = endKey(vertical, position);
    const list = this.ends.get(key) ?? [];
    if (delta < 0) {
      this.ends.set(key, list.filter((item) => item.route !== route));
      return;
    }
    const [from, to] = vertical ? [a.y, b.y] : [a.x, b.x];
    list.push({ route, position, low: Math.min(from, to), high: Math.max(from, to) });
    this.ends.set(key, list);
  }

  /** 这条直线上别的线连着端点的线段；同一个出口或入口的本来就该并在一起，不算。 */
  *endsAlong(vertical: boolean, position: number, { source, target }: RouteRequest): Generator<EndSegment> {
    for (const offset of [-TOUCHING, 0, TOUCHING]) {
      for (const item of this.ends.get(endKey(vertical, position + offset)) ?? []) {
        const { request } = item.route;
        if (Math.abs(item.position - position) >= TOUCHING) continue;
        if (!isSame(request.source, source) && !isSame(request.target, target)) yield item;
      }
    }
  }

  /** 某条主干在给定方向上的线段。 */
  ofNet(net: string, vertical: boolean): TrunkLine[] {
    return this.byNet.get(`${vertical ? "v" : "h"}${net}`) ?? [];
  }

  /** 位置在 (from, to] 之间的其他主干线段。 */
  *between(vertical: boolean, from: number, to: number, exceptNet: string): Generator<TrunkLine> {
    const buckets = vertical ? this.vertical : this.horizontal;
    for (let b = Math.floor(from / BUCKET); b <= Math.floor(to / BUCKET); b++) {
      for (const line of buckets.get(b) ?? []) {
        if (line.position > from && line.position <= to && line.net !== exceptNet) yield line;
      }
    }
  }

  /** 沿某条线走一段会不会跨过别的主干。 */
  isCrossed(vertical: boolean, position: number, from: number, to: number, net: string): boolean {
    for (const line of this.between(!vertical, Math.min(from, to), Math.max(from, to), net)) {
      if (spansOf(line).some(([low, high]) => low < position && high > position)) return true;
    }
    return false;
  }
}

/** 合并后互不重叠的区间，同一主干不会被重复计数。 */
export function spansOf(line: TrunkLine): [number, number][] {
  if (line.merged) return line.merged;
  const sorted = [...line.spans.values()].filter(({ count }) => count > 0).sort((a, b) => a.low - b.low);
  const merged: [number, number][] = [];
  for (const { low, high } of sorted) {
    const last = merged[merged.length - 1];
    if (last && low <= last[1]) last[1] = Math.max(last[1], high);
    else merged.push([low, high]);
  }
  return (line.merged = merged);
}

const endKey = (vertical: boolean, position: number) => `${vertical ? "v" : "h"}${Math.floor(position / TOUCHING)}`;
const isSame = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

function push<K>(map: Map<K, TrunkLine[]>, key: K, line: TrunkLine) {
  const list = map.get(key);
  if (list) list.push(line);
  else map.set(key, [line]);
}
