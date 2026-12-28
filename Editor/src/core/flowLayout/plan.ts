import { sortBy } from "lodash";
import { pushTo } from "../collections";
import type { Block } from "./block";
import { walkDepthFirst, type FlowLink } from "./structure";

/** 一起排的一块：一张卡片，或者已经排好、当成整体的几张。下面几项依次由 plan、columnDraft、placement 填上。 */
export type Seat = {
  /** 打头那张卡片的标识；几列分支合成的另起一个。 */
  id: string;
  block: Block;
  /** 旁支，排在主线下面。 */
  isSide: boolean;
  /** 从入口往后读，排第几。 */
  rank: number;
  column: number;
  /** 在从第一个入口沿主线走到底的路上。 */
  isOnLine: boolean;
  /** 从第一个入口走得到；走不到的是别的入口那一路。 */
  isReached: boolean;
  left: number;
  top: number;
};

export const toSeat = (id: string, block: Block, isSide: boolean): Seat =>
  ({ id, block, isSide, rank: 0, column: 0, isOnLine: false, isReached: false, left: 0, top: 0 });

/** 两块之间的一条连线；isPrimary 是来源那一步的主线。 */
export type SeatEdge = { link: FlowLink; source: Seat; target: Seat; isPrimary: boolean };

/** 定好每块排在第几列、按什么先后，以及主线经过哪些块。返回排好先后的各块，和往后走的线。 */
export function makePlan(seats: Seat[], edges: SeatEdge[], starts: Seat[]): { order: Seat[]; forward: SeatEdge[] } {
  const order = readingOrder(seats, edges, starts);
  order.forEach((seat, i) => (seat.rank = i));
  // 往回走的线只画，不参与排版，否则会为它在每一列都留出空当。
  const forward = sortBy(edges.filter(({ source, target }) => source.rank < target.rank), ["source.rank", "target.rank"]);
  order[0].isReached = true;
  for (const { source, target } of forward) if (source.isReached) target.isReached = true;
  const next = new Map(forward.filter(({ isPrimary }) => isPrimary).map(({ source, target }) => [source, target]));
  for (let seat: Seat | undefined = order[0]; seat; seat = next.get(seat)) seat.isOnLine = true;
  assignColumns(order, forward);
  return { order, forward };
}

/** 从入口往后的先后：同一块的去向，主线在前、旁支在后，各按识别先后连着排。 */
function readingOrder(seats: Seat[], edges: SeatEdge[], starts: Seat[]): Seat[] {
  const outgoing = new Map<Seat, SeatEdge[]>(seats.map((seat) => [seat, []]));
  for (const edge of sortBy(edges, [({ link }) => !link.main, "link.order"])) {
    const own = outgoing.get(edge.source)!;
    if (!own.some(({ target }) => target === edge.target)) own.push(edge);
  }
  const { backward } = walkDepthFirst([...starts, ...seats], (seat) => outgoing.get(seat)!);
  // 倒着走、再把走完的次序反过来，同一块的去向就保持原来的先后。
  const { finished } = walkDepthFirst([...[...starts].reverse(), ...seats], (seat) =>
    outgoing.get(seat)!.filter((edge) => !backward.has(edge)).reverse());
  return finished.reverse();
}

/** 每块排在第几列：从第一个入口走几步就在第几列；别的入口紧挨着它接入的地方。forward 里不能有往回走的线。 */
function assignColumns(order: Seat[], forward: SeatEdge[]) {
  const targetsOf = new Map<Seat, Seat[]>();
  const sourcesOf = new Map<Seat, Seat[]>();
  for (const { source, target } of forward) {
    pushTo(targetsOf, source, target);
    pushTo(sourcesOf, target, source);
  }
  const columns = new Map([[order[0], 0]]);
  const known = (seats: Seat[] = []) => seats.filter((seat) => columns.has(seat)).map((seat) => columns.get(seat)!);
  // 先从第一个入口往后定，再从已经定好的往前定，最后剩下的自己从头排。
  for (const seat of order.slice(1)) {
    const sources = known(sourcesOf.get(seat));
    if (sources.length) columns.set(seat, Math.max(...sources) + 1);
  }
  for (const seat of [...order].reverse()) {
    const targets = columns.has(seat) ? [] : known(targetsOf.get(seat));
    if (targets.length) columns.set(seat, Math.min(...targets) - 1);
  }
  for (const seat of order) {
    if (!columns.has(seat)) columns.set(seat, Math.max(-1, ...known(sourcesOf.get(seat))) + 1);
  }
  const first = Math.min(...columns.values());
  for (const [seat, column] of columns) seat.column = column - first;
}
