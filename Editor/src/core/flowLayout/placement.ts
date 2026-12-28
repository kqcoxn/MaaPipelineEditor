import { sortBy, uniqBy } from "lodash";
import { COLUMN_GAP, GRID_HEAD, portOn, shift, toBlock, type Block } from "./block";
import { ColumnDraft } from "./columnDraft";
import { makePlan, type Seat, type SeatEdge } from "./plan";

/** 往左收紧、拉直主线时，和上下的块至少隔这么多才算不挡。 */
const ROW_MARGIN = 30;

/** 把几块按连线从左往右排开，合成一块：先定列和先后，再由 ELK 算高度，最后拉直主线、往左收紧。 */
export async function placeBlocks(seats: Seat[], edges: SeatEdge[], starts: Seat[]): Promise<Block> {
  const { order, forward } = makePlan(seats, edges, starts);
  await new ColumnDraft(order, forward).solve();
  straighten(order, forward);
  pullLeft(order, forward);
  return toBlock(order.flatMap(({ block, left, top }) => shift(block.cards, left, top)));
}

/** 主线上的下一步如果只差着空当，就挪到和上一步齐平。 */
function straighten(seats: Seat[], forward: SeatEdge[]) {
  const steps = sortBy(forward.filter(({ isPrimary }) => isPrimary), "target.column");
  for (const { link, source, target } of uniqBy(steps, "target")) {
    const outlet = portOn(source.block, link.source, link.from, "right");
    const inlet = portOn(target.block, link.target, link.to, "left");
    const wanted = source.top + (outlet.y - inlet.y);
    const highest = Math.min(wanted, target.top);
    const lowest = Math.max(wanted, target.top) + target.block.height;
    const isClear = seats.every((seat) =>
      seat === target || seat.column !== target.column ||
      seat.top + seat.block.height + ROW_MARGIN <= highest || seat.top >= lowest + ROW_MARGIN);
    if (isClear) target.top = wanted;
  }
}

/**
 * 每块尽量靠左：只要让开来源和左边挡着的块。几列宽的分支只顶开同一高度上的，
 * 主线走在它上方，不必跟着让；同一来源、都没被挡的去向收到同一位置，仍然对齐。
 */
function pullLeft(seats: Seat[], forward: SeatEdge[]) {
  const headOf = ({ top, block }: Seat) => top + (block.isGrid ? GRID_HEAD : 0);
  const bottomOf = ({ top, block }: Seat) => top + block.height;
  for (const seat of sortBy(seats, "column")) {
    const sources = forward.filter(({ target }) => target === seat).map(({ source }) => source);
    const blocking = seats.filter((other) =>
      other.column < seat.column &&
      headOf(other) < bottomOf(seat) + ROW_MARGIN && bottomOf(other) > headOf(seat) - ROW_MARGIN);
    seat.left = Math.max(0, ...[...sources, ...blocking].map(({ left, block }) => left + block.width + COLUMN_GAP));
  }
}
