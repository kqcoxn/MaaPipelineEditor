import type { ElkNode, ElkPort, LayoutOptions } from "elkjs/lib/elk-api";
import { runElk } from "./elkClient";
import type { FlowLink } from "./flowStructure";

export const COLUMN_GAP = 110;
export const ROW_GAP = 46;
/** 几列分支上方留给横线的空当。 */
export const GRID_HEAD = 40;
/** 穿过一列的长线之间的距离。 */
const LINE_GAP = 12;
/** 卡片上下各垫这么多，再加线距正好是卡片间距。 */
const CARD_PAD = (ROW_GAP - LINE_GAP) / 2;
/** 往左收紧时，和上下的块至少隔这么多才算不挡。 */
const ROW_MARGIN = 30;
/** 交给引擎分列用的坐标间隔，比任何一块都宽。 */
const COLUMN_STEP = 1e6;
/**
 * 哪些线更该拉直：整段的主线压过一切；每一步各自的主线压过这一步的所有旁支；
 * 旁支要贴着它的上一步。长线穿过各列的中间一段再乘上 through。
 */
const STRAIGHT = { line: 2000, primary: 200, branch: 6, other: 2, through: 8 };

/** 分列、每列上下的先后都由这里给定，引擎只算高度位置。 */
const options: LayoutOptions = {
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
const fastOptions: LayoutOptions = {
  ...options,
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.thoroughness": "1",
};

/** 已经排好的一块，卡片坐标从左上角算起；isGrid 是几列分支合成的一块。 */
export type Block = { width: number; height: number; cards: ElkNode[]; isGrid?: boolean };

export type Scope = {
  blocks: Map<string, Block>;
  /** 每张卡片在哪一块里 */
  blockOf: Map<string, string>;
  /** 其中哪些块是旁支 */
  sides: Set<string>;
  /** 每一步的主线连线 */
  primary: Set<string>;
};

type Edge = { link: FlowLink; source: string; target: string };

/** 一列里的一个位置：一块，或者一条只是穿过这一列的长线。 */
type Slot = { id: string; column: number; rank: number; onLine: boolean; isBelow: boolean; block?: Block };

/** 把几块按连线从左往右排开，合成一块。 */
export async function placeBlocks({ blocks, blockOf, sides, primary }: Scope, links: FlowLink[], starts: string[]): Promise<Block> {
  const edges = links.map((link) => ({ link, source: blockOf.get(link.source)!, target: blockOf.get(link.target)! }));
  const order = readingOrder([...blocks.keys()], edges, starts.map((id) => blockOf.get(id)!));
  const rank = new Map(order.map((id, i) => [id, i]));
  // 往回走的线只画，不参与排版，否则会为它在每一列都留出空当。
  const forward = edges.filter(({ source, target }) => rank.get(source)! < rank.get(target)!)
    .sort((a, b) => rank.get(a.source)! - rank.get(b.source)! || rank.get(a.target)! - rank.get(b.target)!);
  const columns = columnsOf(order, forward);
  const line = mainLine(order[0], forward, primary);
  const isOnLine = ({ link, source, target }: Edge) => primary.has(link.id) && line.has(source) && line.has(target);
  const weightOf = (edge: Edge) => {
    if (isOnLine(edge)) return STRAIGHT.line;
    if (primary.has(edge.link.id)) return STRAIGHT.primary;
    return sides.has(edge.target) ? STRAIGHT.branch : STRAIGHT.other;
  };

  // 旁支和别的入口那一路，都排在主线下面。
  const reached = new Set([order[0]]);
  for (const { source, target } of forward) if (reached.has(source)) reached.add(target);
  const isBelow = (id: string) => sides.has(id) || !reached.has(id);

  /** 直接挂在某一步下面的旁支，紧跟着这一步的下一步排，不让往远处走的长线插到中间。 */
  const seatOf = (id: string): number => {
    const column = columns.get(id)!;
    const owner = sides.has(id) && forward.find(({ source, target }) => target === id && columns.get(source) === column - 1)?.source;
    if (!owner) return rank.get(id)!;
    const steps = forward.filter(({ link, source, target }) => source === owner && link.main && !sides.has(target) && columns.get(target) === column);
    return Math.max(...[owner, ...steps.map(({ target }) => target)].map((step) => rank.get(step)!)) + (rank.get(id)! + 1) / (order.length + 1);
  };
  const slots: Slot[] = order.map((id) => ({
    id, column: columns.get(id)!, rank: seatOf(id), onLine: line.has(id), isBelow: isBelow(id), block: blocks.get(id)!,
  }));
  const ports = new Map<string, Map<string, ElkPort>>(order.map((id) => [id, new Map()]));
  const portAt = (block: string, end: string, side: "WEST" | "EAST"): ElkPort => {
    const own = ports.get(block)!;
    const key = `${end}\n${side}`;
    if (!own.has(key)) own.set(key, projectPort(`${block}\n${key}`, blocks.get(block)!, end, side));
    return own.get(key)!;
  };
  const wires = new Map<string, { from: string; to: string; weight: number }>();
  const connect = (from: string, to: string, weight: number) => {
    const key = `${from}\n${to}`;
    if ((wires.get(key)?.weight ?? 0) < weight) wires.set(key, { from, to, weight });
  };
  const addThrough = (id: string, from: string, weight: number, slot: Omit<Slot, "id">) => {
    slots.push({ id, ...slot });
    ports.set(id, new Map([
      ["in", { id: `${id}\nin`, x: 0, y: 0, layoutOptions: { "elk.port.side": "WEST" } }],
      ["out", { id: `${id}\nout`, x: 1, y: 0, layoutOptions: { "elk.port.side": "EAST" } }],
    ]));
    connect(from, `${id}\nin`, weight);
    return `${id}\nout`;
  };

  // 同一出口的线合用一条主干往右走，到了哪一列就分给哪一列的去向。
  const trunks = new Map<string, Edge[]>();
  for (const edge of forward) {
    // 整块分支里出来的处理和出错线只画，不参与排版，否则会把这一块从它的上一步旁边拉走。
    if (!edge.link.main && edge.source !== edge.link.source) continue;
    const key = `${edge.source}\n${edge.link.from}\n${edge.link.main}`;
    trunks.set(key, [...(trunks.get(key) ?? []), edge]);
  }
  for (const [key, trunk] of trunks) {
    const { source, link } = trunk[0];
    const start = columns.get(source)! + 1;
    let from = portAt(source, link.from, "EAST").id;
    for (let column = start, rest = trunk; rest.length; column++) {
      for (const edge of rest.filter(({ target }) => columns.get(target) === column)) {
        // 进入几列分支的线都从左上角进，再沿上方分到各列。
        connect(from, portAt(edge.target, blocks.get(edge.target)!.isGrid ? "" : edge.link.to, "WEST").id, weightOf(edge));
      }
      rest = rest.filter(({ target }) => columns.get(target)! > column);
      if (!rest.length) break;
      from = addThrough(`${key}\n${column}`, from, Math.max(...rest.map(weightOf)) * (column > start ? STRAIGHT.through : 1), {
        column,
        rank: Math.min(...rest.map(({ target }) => rank.get(target)!)),
        onLine: rest.some(isOnLine),
        isBelow: rest.every(({ target }) => isBelow(target)),
      });
    }
  }

  // 主线走完后虚着延长到最右一列，后面各列的分支就都排在它下面，不会往上铺。
  const last = [...line].pop()!;
  const end = Math.max(...columns.values());
  let from = "";
  for (let column = columns.get(last)! + 1; column <= end; column++) {
    from = addThrough(`${last}\nline\n${column}`, from || portAt(last, `${last}\u0000next`, "EAST").id, STRAIGHT.line, {
      column, rank: rank.get(last)! + 0.5, onLine: true, isBelow: false,
    });
  }

  const result = await runElk({
    id: "root",
    layoutOptions: slots.length <= FINE_SLOT_LIMIT ? options : fastOptions,
    children: inColumnOrder(slots).map(({ id, column, block }, i) => ({
      id,
      width: block?.width ?? 1,
      height: block ? block.height + 2 * CARD_PAD : 1,
      x: column * COLUMN_STEP,
      y: i,
      ports: [...ports.get(id)!.values()].map((port) => (block ? { ...port, y: port.y! + CARD_PAD } : port)),
      layoutOptions: { "elk.portConstraints": "FIXED_POS" },
    })),
    edges: [...wires].map(([id, wire]) => ({
      id,
      sources: [wire.from],
      targets: [wire.to],
      layoutOptions: { "elk.layered.priority.straightness": String(wire.weight) },
    })),
  });

  const tops = new Map(result.children!.filter(({ id }) => blocks.has(id)).map(({ id, y }) => [id, y! + CARD_PAD]));
  straighten(tops, blocks, columns, forward.filter(({ link }) => primary.has(link.id)).map((edge) => ({
    ...edge,
    offset: portAt(edge.source, edge.link.from, "EAST").y! - portAt(edge.target, edge.link.to, "WEST").y!,
  })));
  const lefts = pullLeft(tops, blocks, columns, forward);
  return toBlock(order.flatMap((id) =>
    blocks.get(id)!.cards.map((card) => ({ ...card, x: card.x! + lefts.get(id)!, y: card.y! + tops.get(id)! }))));
}

/** 从第一个入口沿主线一路走到底经过的块。 */
function mainLine(first: string, forward: Edge[], primary: Set<string>): Set<string> {
  const next = new Map(forward.filter(({ link }) => primary.has(link.id)).map(({ source, target }) => [source, target]));
  const line = new Set<string>();
  for (let id: string | undefined = first; id !== undefined; id = next.get(id)) line.add(id);
  return line;
}

/** 每一列从上往下按阅读先后排，只把排在主线前面的旁支和别的入口那一路挪到主线下面。 */
function inColumnOrder(slots: Slot[]): Slot[] {
  const byColumn = new Map<number, Slot[]>();
  for (const slot of [...slots].sort((a, b) => a.rank - b.rank)) {
    byColumn.set(slot.column, [...(byColumn.get(slot.column) ?? []), slot]);
  }
  return [...byColumn.values()].flatMap((column) => {
    const at = column.findIndex(({ onLine }) => onLine);
    if (at < 0) return column;
    const above = column.slice(0, at);
    return [...above.filter(({ isBelow }) => !isBelow), column[at], ...above.filter(({ isBelow }) => isBelow), ...column.slice(at + 1)];
  });
}

/** 主线上的下一步如果只差着空当，就挪到和上一步齐平。 */
function straighten(
  tops: Map<string, number>,
  blocks: Map<string, Block>,
  columns: Map<string, number>,
  steps: (Edge & { offset: number })[],
) {
  const moved = new Set<string>();
  for (const { source, target, offset } of steps.sort((a, b) => columns.get(a.target)! - columns.get(b.target)!)) {
    if (moved.has(target)) continue;
    moved.add(target);
    const now = tops.get(target)!;
    const wanted = tops.get(source)! + offset;
    const isClear = [...tops].every(([id, top]) =>
      id === target || columns.get(id) !== columns.get(target) ||
      top + blocks.get(id)!.height + ROW_MARGIN <= Math.min(wanted, now) ||
      top >= Math.max(wanted, now) + blocks.get(target)!.height + ROW_MARGIN);
    if (isClear) tops.set(target, wanted);
  }
}

/**
 * 每块尽量靠左：只要让开来源和左边挡着的块。几列宽的分支只顶开同一高度上的，
 * 主线走在它上方，不必跟着让；同一来源、都没被挡的去向收到同一位置，仍然对齐。
 */
function pullLeft(tops: Map<string, number>, blocks: Map<string, Block>, columns: Map<string, number>, forward: Edge[]): Map<string, number> {
  const sourcesOf = new Map<string, string[]>([...tops.keys()].map((id) => [id, []]));
  for (const { source, target } of forward) sourcesOf.get(target)!.push(source);
  const extent = (id: string) => {
    const { height, isGrid } = blocks.get(id)!;
    return { top: tops.get(id)! + (isGrid ? GRID_HEAD : 0), bottom: tops.get(id)! + height };
  };
  const lefts = new Map<string, number>();
  const rightOf = (id: string) => lefts.get(id)! + blocks.get(id)!.width;
  for (const id of [...tops.keys()].sort((a, b) => columns.get(a)! - columns.get(b)!)) {
    const { top, bottom } = extent(id);
    const blocking = [...lefts.keys()].filter((other) => {
      const box = extent(other);
      return columns.get(other)! < columns.get(id)! && box.top < bottom + ROW_MARGIN && box.bottom > top - ROW_MARGIN;
    });
    lefts.set(id, Math.max(0, ...[...sourcesOf.get(id)!, ...blocking].map((other) => rightOf(other) + COLUMN_GAP)));
  }
  return lefts;
}

/** 把块里某张卡片的端点投到整块的边上；没有指明端点时取卡片中间，出在右、进在左。 */
function projectPort(id: string, block: Block, end: string, fallback: "WEST" | "EAST"): ElkPort {
  const port = (side: string, x: number, y: number): ElkPort =>
    ({ id, x, y, width: 0, height: 0, layoutOptions: { "elk.port.side": side } });
  if (!end) return port("WEST", 0, GRID_HEAD / 2);
  const cardId = end.split("\u0000")[0];
  const card = block.cards.find((item) => item.id === cardId)!;
  const own = card.ports?.find((item) => item.id === end);
  const side = own?.layoutOptions?.["elk.port.side"] ?? fallback;
  const x = card.x! + (own?.x ?? 0);
  const y = card.y! + (own?.y ?? card.height! / 2);
  if (side === "NORTH") return port(side, x, 0);
  if (side === "SOUTH") return port(side, x, block.height);
  return port(side, side === "WEST" ? 0 : block.width, y);
}

/** 从入口往后的先后：同一节点的去向，主线在前、旁支在后，各按识别先后连着排。 */
function readingOrder(ids: string[], edges: Edge[], starts: string[]): string[] {
  const next = new Map<string, string[]>(ids.map((id) => [id, []]));
  const sorted = [...edges].sort((a, b) => Number(b.link.main) - Number(a.link.main) || a.link.order - b.link.order);
  for (const { source, target } of sorted) if (!next.get(source)!.includes(target)) next.get(source)!.push(target);
  const isBackward = findBackward(ids, next, starts);
  const finished: string[] = [];
  const seen = new Set<string>();
  // 倒着走、再把走完的次序反过来，同一节点的去向就保持原来的先后。
  for (const start of [...starts].reverse().concat(ids)) {
    if (seen.has(start)) continue;
    seen.add(start);
    const targetsOf = (id: string) => next.get(id)!.filter((target) => !isBackward(id, target)).reverse();
    const stack = [{ id: start, targets: targetsOf(start) }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const target = top.targets.shift();
      if (target === undefined) finished.push(stack.pop()!.id);
      else if (!seen.has(target)) {
        seen.add(target);
        stack.push({ id: target, targets: targetsOf(target) });
      }
    }
  }
  return finished.reverse();
}

function findBackward(ids: string[], next: Map<string, string[]>, starts: string[]) {
  const backward = new Set<string>();
  const state = new Map<string, "open" | "done">();
  for (const start of [...starts, ...ids]) {
    if (state.has(start)) continue;
    state.set(start, "open");
    const stack = [{ id: start, at: 0 }];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const target = next.get(top.id)![top.at++];
      if (target === undefined) state.set(stack.pop()!.id, "done");
      else if (state.get(target) === "open") backward.add(`${top.id}\n${target}`);
      else if (!state.has(target)) {
        state.set(target, "open");
        stack.push({ id: target, at: 0 });
      }
    }
  }
  return (source: string, target: string) => backward.has(`${source}\n${target}`);
}

/** 每块排在第几列：从第一个入口走几步就在第几列；别的入口紧挨着它接入的地方。 */
function columnsOf(order: string[], forward: Edge[]): Map<string, number> {
  const next = new Map<string, string[]>(order.map((id) => [id, []]));
  const previous = new Map<string, string[]>(order.map((id) => [id, []]));
  for (const { source, target } of forward) {
    next.get(source)!.push(target);
    previous.get(target)!.push(source);
  }
  const columns = new Map([[order[0], 0]]);
  const known = (ids: string[]) => ids.filter((id) => columns.has(id)).map((id) => columns.get(id)!);
  for (const id of order.slice(1)) {
    const sources = known(previous.get(id)!);
    if (sources.length) columns.set(id, Math.max(...sources) + 1);
  }
  for (const id of [...order].reverse()) {
    const targets = columns.has(id) ? [] : known(next.get(id)!);
    if (targets.length) columns.set(id, Math.min(...targets) - 1);
  }
  for (const id of order) {
    if (!columns.has(id)) columns.set(id, Math.max(-1, ...known(previous.get(id)!)) + 1);
  }
  const first = Math.min(...columns.values());
  return new Map([...columns].map(([id, column]) => [id, column - first]));
}

export function toBlock(cards: ElkNode[]): Block {
  const left = Math.min(...cards.map(({ x }) => x!));
  const top = Math.min(...cards.map(({ y }) => y!));
  return {
    width: Math.max(...cards.map(({ x, width }) => x! + width!)) - left,
    height: Math.max(...cards.map(({ y, height }) => y! + height!)) - top,
    cards: cards.map((card) => ({ ...card, x: card.x! - left, y: card.y! - top })),
  };
}
