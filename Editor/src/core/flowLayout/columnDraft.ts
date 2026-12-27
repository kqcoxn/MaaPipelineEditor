import type { ElkNode, LayoutOptions } from "elkjs/lib/elk-api";
import { groupBy, maxBy, sortBy } from "lodash";
import { SourceHandleTypeEnum } from "../../components/flow/nodes/constants";
import { pushTo } from "../collections";
import type { Side } from "../routing";
import { GRID_HEAD, portOn, ROW_GAP, type Port } from "./block";
import { runElk } from "./elkClient";
import type { Seat, SeatEdge } from "./plan";
import { portId } from "./ports";

/** 穿过一列的长线之间的距离。 */
const LINE_GAP = 12;
/** 卡片上下各垫这么多，再加线距正好是卡片间距。 */
const CARD_PAD = (ROW_GAP - LINE_GAP) / 2;
/** 交给 ELK 分列用的坐标间隔，比任何一块都宽。 */
const COLUMN_STEP = 1e6;
/**
 * 哪些线更该拉直：整段的主线压过一切；每一步各自的主线压过这一步的所有旁支；
 * 旁支要贴着它的上一步。长线穿过各列的中间一段再乘上 through。
 */
const STRAIGHT = { line: 2000, primary: 200, branch: 6, other: 2, through: 8 };

/** 分列、每列上下的先后都由我们给定，ELK 只算高度位置。 */
const FINE_OPTIONS: LayoutOptions = {
  "elk.algorithm": "layered",
  "elk.direction": "RIGHT",
  "elk.edgeRouting": "POLYLINE",
  "elk.separateConnectedComponents": "false",
  "elk.layered.cycleBreaking.strategy": "INTERACTIVE",
  "elk.layered.layering.strategy": "INTERACTIVE",
  "elk.layered.crossingMinimization.strategy": "INTERACTIVE",
  "elk.layered.interactiveReferencePoint": "TOP_LEFT",
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
  "elk.layered.nodePlacement.favorStraightEdges": "true",
  "elk.spacing.nodeNode": String(LINE_GAP),
};
/** 位置超过该数就改用快速算法：精细算法在连线很密时要算几十秒。 */
const FINE_SLOT_LIMIT = 600;
const FAST_OPTIONS: LayoutOptions = {
  ...FINE_OPTIONS,
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.thoroughness": "1",
};

const ELK_SIDES: Record<Side, string> = { left: "WEST", right: "EAST", top: "NORTH", bottom: "SOUTH" };

/** 一列里的一个位置：一块，或者一条只是穿过这一列的长线。rank 是同一列里从上到下的先后。 */
type Slot = Pick<Seat, "id" | "column" | "rank" | "isOnLine" | "isSide" | "isReached"> & Partial<Pick<Seat, "block">>;

/** 交给 ELK 的草图：每一列从上到下有哪些位置，哪些端点之间要尽量拉直。 */
export class ColumnDraft {
  private readonly seats: Seat[];
  private readonly slots: Slot[] = [];
  /** 每个位置上用到的端点。 */
  private readonly ports = new Map<string, Map<string, Port>>();
  private readonly wires = new Map<string, { from: string; to: string; weight: number }>();

  constructor(seats: Seat[], forward: SeatEdge[]) {
    this.seats = seats;
    for (const seat of seats) this.addSlot({ ...seat, rank: rankInColumn(seat, seats, forward) });
    this.addTrunks(forward);
    this.extendMainLine();
  }

  /** 让 ELK 算出每块的上边位置。 */
  async solve() {
    const { children } = await runElk({
      id: "root",
      layoutOptions: this.slots.length <= FINE_SLOT_LIMIT ? FINE_OPTIONS : FAST_OPTIONS,
      children: inColumnOrder(this.slots).map((slot, i) => this.toElkNode(slot, i)),
      edges: [...this.wires].map(([id, { from, to, weight }]) => ({
        id,
        sources: [from],
        targets: [to],
        layoutOptions: { "elk.layered.priority.straightness": String(weight) },
      })),
    });
    const tops = new Map(children!.map(({ id, y }) => [id, y! + CARD_PAD]));
    for (const seat of this.seats) seat.top = tops.get(seat.id)!;
  }

  /** 同一出口的线合用一条主干往右走，到了哪一列就分给哪一列的去向。 */
  private addTrunks(forward: SeatEdge[]) {
    // 整块分支里出来的处理和出错线只画，不参与排版，否则会把这一块从它的上一步旁边拉走。
    const wired = forward.filter(({ link, source }) => link.main || source.id === link.source);
    const trunks = groupBy(wired, ({ link, source }) => `${source.id}\n${link.from}\n${link.main}`);
    for (const [key, trunk] of Object.entries(trunks)) {
      const { source, link } = trunk[0];
      let trunkEnd = this.addPort(source.id, `${link.from}\nright`, portOn(source.block, link.source, link.from, "right"));
      for (let column = source.column + 1, rest = trunk; ; column++) {
        for (const edge of rest.filter(({ target }) => target.column === column)) {
          this.connect(trunkEnd, this.entryOf(edge), weightOf(edge));
        }
        rest = rest.filter(({ target }) => target.column > column);
        if (!rest.length) break;
        const weight = Math.max(...rest.map(weightOf));
        trunkEnd = this.passThrough(trunkEnd, column === source.column + 1 ? weight : weight * STRAIGHT.through, {
          id: `${key}\n${column}`,
          column,
          rank: Math.min(...rest.map(({ target }) => target.rank)),
          isOnLine: rest.some(isLineEdge),
          isSide: rest.every(({ target }) => target.isSide),
          isReached: rest.some(({ target }) => target.isReached),
        });
      }
    }
  }

  /** 主线走完后虚着延长到最右一列，后面各列的分支就都排在它下面，不会往上铺。 */
  private extendMainLine() {
    const last = maxBy(this.seats.filter(({ isOnLine }) => isOnLine), "column")!;
    const lastColumn = Math.max(...this.seats.map(({ column }) => column));
    if (last.column === lastColumn) return;
    const exit = portId(last.id, SourceHandleTypeEnum.Next);
    let lineEnd = this.addPort(last.id, `${exit}\nright`, portOn(last.block, last.id, exit, "right"));
    for (let column = last.column + 1; column <= lastColumn; column++) {
      lineEnd = this.passThrough(lineEnd, STRAIGHT.line, {
        id: `${last.id}\nline\n${column}`,
        column,
        rank: last.rank + 0.5,
        isOnLine: true,
        isSide: false,
        isReached: true,
      });
    }
  }

  /** 连线进入一块的地方；进入几列分支的都从左上角进，再沿上方分到各列。 */
  private entryOf({ target, link }: SeatEdge): string {
    return target.block.isGrid
      ? this.addPort(target.id, "grid", { side: "left", x: 0, y: GRID_HEAD / 2 })
      : this.addPort(target.id, `${link.to}\nleft`, portOn(target.block, link.target, link.to, "left"));
  }

  /** 加一个只供长线穿过的位置，返回它的出口。 */
  private passThrough(from: string, weight: number, slot: Slot): string {
    this.addSlot(slot);
    this.connect(from, this.addPort(slot.id, "in", { side: "left", x: 0, y: 0 }), weight);
    return this.addPort(slot.id, "out", { side: "right", x: 1, y: 0 });
  }

  private addSlot(slot: Slot) {
    this.slots.push(slot);
    this.ports.set(slot.id, new Map());
  }

  /** 给一个位置加上端点，返回端点的标识；加过的不会重复。 */
  private addPort(slotId: string, key: string, port: Omit<Port, "id">): string {
    const id = `${slotId}\n${key}`;
    this.ports.get(slotId)!.set(id, { id, ...port });
    return id;
  }

  /** 同样两端的线只留一条，取最该拉直的。 */
  private connect(from: string, to: string, weight: number) {
    const key = `${from}\n${to}`;
    if ((this.wires.get(key)?.weight ?? 0) < weight) this.wires.set(key, { from, to, weight });
  }

  private toElkNode({ id, column, block }: Slot, i: number): ElkNode {
    const pad = block ? CARD_PAD : 0;
    return {
      id,
      width: block?.width ?? 1,
      height: block ? block.height + 2 * pad : 1,
      // ELK 按坐标认列和先后。
      x: column * COLUMN_STEP,
      y: i,
      ports: [...this.ports.get(id)!.values()].map(({ side, y, ...port }) => ({
        ...port, y: y + pad, width: 0, height: 0, layoutOptions: { "elk.port.side": ELK_SIDES[side] },
      })),
      layoutOptions: { "elk.portConstraints": "FIXED_POS" },
    };
  }
}

const isLineEdge = ({ isPrimary, source, target }: SeatEdge) => isPrimary && source.isOnLine && target.isOnLine;

function weightOf(edge: SeatEdge): number {
  if (isLineEdge(edge)) return STRAIGHT.line;
  if (edge.isPrimary) return STRAIGHT.primary;
  return edge.target.isSide ? STRAIGHT.branch : STRAIGHT.other;
}

/** 直接挂在某一步下面的旁支，紧跟着这一步的下一步排，不让往远处走的长线插到中间；其余照原来的先后。 */
function rankInColumn(seat: Seat, seats: Seat[], forward: SeatEdge[]): number {
  if (!seat.isSide) return seat.rank;
  const owner = forward.find(({ source, target }) => target === seat && source.column === seat.column - 1)?.source;
  if (!owner) return seat.rank;
  const nextSteps = forward.filter(({ link, source, target }) =>
    source === owner && link.main && !target.isSide && target.column === seat.column);
  const lastStep = Math.max(owner.rank, ...nextSteps.map(({ target }) => target.rank));
  return lastStep + (seat.rank + 1) / (seats.length + 1);
}

/** 每一列从上往下：比主线先识别的、主线、这一路的其余、别的入口那几路，各自按先后排。 */
function inColumnOrder(slots: Slot[]): Slot[] {
  const byColumn = new Map<number, Slot[]>();
  for (const slot of sortBy(slots, "rank")) pushTo(byColumn, slot.column, slot);
  return [...byColumn.values()].flatMap((column) => {
    const line = column.find(({ isOnLine }) => isOnLine);
    if (!line) return column;
    return sortBy(column, (slot) => {
      if (slot === line) return 1;
      if (!slot.isReached) return 3;
      return slot.isSide || slot.rank > line.rank ? 2 : 0;
    });
  });
}
