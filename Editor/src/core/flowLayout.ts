import type { ElkNode } from "elkjs/lib/elk-api";
import { COLUMN_GAP, GRID_HEAD, placeBlocks, ROW_GAP, toBlock, type Block } from "./flowPlacement";
import { FlowStructure, ROOT, splitByEntry, type FlowLink } from "./flowStructure";
import { openChannels } from "./layoutLanes";
import { maxSpanOf } from "./routing";

/** 分支摞起来超过该高度就排成几列。 */
const STACK_LIMIT = 640;
const GRID_ASPECT = 1.6;
/** 屏幕是横的，整图往这个宽高比靠。 */
const PAGE_ASPECT = 2;
const MIN_PAGE_WIDTH = 1600;
/** 排出来比宽还高时，依次把一行放宽到这么多倍再试。 */
const WIDER_PAGES = [1.5, 2, 3];
const BLOCK_GAP = { x: 160, y: 120 };
const SINGLE_GAP = 70;

/**
 * 把一组卡片从左往右排开：主线走直，「做完再回来」和出错的分支按先后挂在下面；
 * 每个入口各成一段，没有连线的卡片放在最后。
 */
export async function layoutFlow(cards: ElkNode[], links: FlowLink[]): Promise<ElkNode[]> {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const { flows, singles } = splitFlows(cards, links);
  const blocks: Block[] = [];
  for (const flow of flows) {
    for (const { ids, entries } of splitByEntry(flow.ids, flow.links)) {
      const inside = new Set(ids);
      const own = flow.links.filter(({ source, target }) => inside.has(source) && inside.has(target));
      blocks.push(await layoutPart(byId, new FlowStructure(ids, own, entries), own));
    }
  }
  return openChannels(
    pack(blocks, singles.map((id) => byId.get(id)!)),
    links,
    maxSpanOf(cards.length),
  );
}

/** 由连线相连的卡片为一个流程，按文件中的先后排列。 */
function splitFlows(cards: ElkNode[], links: FlowLink[]) {
  const parent = new Map(cards.map(({ id }) => [id, id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const { source, target } of links) parent.set(find(source), find(target));
  const flows = new Map<string, { ids: string[]; links: FlowLink[] }>();
  for (const { id } of cards) {
    const root = find(id);
    const flow = flows.get(root);
    if (flow) flow.ids.push(id);
    else flows.set(root, { ids: [id], links: [] });
  }
  for (const link of links) flows.get(find(link.source))!.links.push(link);
  const all = [...flows.values()];
  return {
    flows: all.filter(({ ids }) => ids.length > 1),
    singles: all.filter(({ ids }) => ids.length === 1).flatMap(({ ids }) => ids),
  };
}

async function layoutPart(cards: Map<string, ElkNode>, flow: FlowStructure, links: FlowLink[]): Promise<Block> {
  /** 主线上的下一步：往后还能走最远的那个去向。 */
  const primaryOf = (id: string): FlowLink | undefined => {
    let best: FlowLink | undefined;
    for (const link of flow.outgoing.get(id) ?? []) {
      if (!link.main || flow.isBackward(link)) continue;
      if (!best || flow.mainDepth(link.target) > flow.mainDepth(best.target)) best = link;
    }
    return best;
  };

  /** 排好 root 和只有经过它才能到的卡片：分支先各自排好，再当成一整块参与排版。 */
  const arrange = async (root: string): Promise<Block> => {
    const blocks = new Map<string, Block>();
    const blockOf = new Map<string, string>();
    const sides = new Set<string>();
    const addBlock = (id: string, block: Block, isSide = false) => {
      blocks.set(id, block);
      for (const card of block.cards) blockOf.set(card.id, id);
      if (isSide) sides.add(id);
    };
    const addBranches = async (heads: string[], isSide: boolean) => {
      const branches: Block[] = [];
      for (const head of heads) branches.push(await arrange(head));
      const stacked = branches.reduce((sum, { height }) => sum + height + ROW_GAP, -ROW_GAP);
      if (heads.length > 2 && stacked > STACK_LIMIT) addBlock(`grid\u0000${heads[0]}`, toGrid(branches), isSide);
      else heads.forEach((head, i) => addBlock(head, branches[i], isSide));
    };
    const visit = async (owner: string) => {
      if (owner !== ROOT) addBlock(owner, toBlock([{ ...cards.get(owner)!, x: 0, y: 0 }]));
      const primary = primaryOf(owner)?.target;
      const byOrder = inCallingOrder(flow, owner);
      const side = byOrder.filter((id) => flow.isSideBranch(id));
      const rest = byOrder.filter((id) => !flow.isSideBranch(id));
      const closed = rest.filter((id) => id !== primary && !flow.entries.includes(id) && flow.isClosedBranch(id));
      const tooMany = closed.length > 3 &&
        closed.reduce((sum, id) => sum + cards.get(id)!.height! + ROW_GAP, 0) > STACK_LIMIT;
      for (const id of rest) if (!tooMany || !closed.includes(id)) await visit(id);
      if (tooMany) await addBranches(closed, false);
      if (side.length) await addBranches(side, true);
    };
    await visit(root);
    if (blocks.size === 1) return [...blocks.values()][0];
    const inner = links.filter(({ source, target }) =>
      blockOf.has(source) && blockOf.has(target) && blockOf.get(source) !== blockOf.get(target));
    const starts = root === ROOT ? flow.entries : [root];
    const primary = new Set([...blocks.keys()].flatMap((id) => primaryOf(id)?.id ?? []));
    return placeBlocks({ blocks, blockOf, sides, primary }, inner, starts);
  };
  return arrange(ROOT);
}

/** 归 owner 管的节点，按它识别的先后；它自己不直接去的排在后面。 */
function inCallingOrder(flow: FlowStructure, owner: string): string[] {
  const order = new Map(
    owner === ROOT
      ? flow.entries.map((id, i) => [id, i] as const)
      : flow.outgoing.get(owner)!.map(({ target }, i) => [target, i] as const),
  );
  return flow.ownedBy(owner)
    .map((id, i) => ({ id, rank: order.get(id) ?? order.size + i }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ id }) => id);
}

/** 一批分支按先后从上到下、再从左到右排成几列。 */
function toGrid(blocks: Block[]): Block {
  const heightOf = (column: Block[]) => column.reduce((sum, { height }) => sum + height + ROW_GAP, -ROW_GAP);
  const widthOf = (column: Block[]) => Math.max(...column.map(({ width }) => width));
  const candidates = blocks.map((_, i) => {
    const columns = splitColumns(blocks, i + 1);
    const width = columns.reduce((sum, column) => sum + widthOf(column) + COLUMN_GAP, -COLUMN_GAP);
    return { columns, skew: Math.abs(Math.log(width / Math.max(...columns.map(heightOf)) / GRID_ASPECT)) };
  });
  const { columns } = candidates.reduce((best, item) => (item.skew < best.skew ? item : best));
  const cards: ElkNode[] = [];
  let x = 0;
  for (const column of columns) {
    let y = GRID_HEAD;
    for (const block of column) {
      for (const card of block.cards) cards.push({ ...card, x: card.x! + x, y: card.y! + y });
      y += block.height + ROW_GAP;
    }
    x += widthOf(column) + COLUMN_GAP;
  }
  return {
    width: x - COLUMN_GAP,
    height: Math.max(...columns.map(heightOf)) + GRID_HEAD,
    cards,
    isGrid: true,
  };
}

/** 按先后分成最多 count 列，让最高的一列尽量矮。 */
function splitColumns(blocks: Block[], count: number): Block[][] {
  const fill = (limit: number) => {
    const columns: Block[][] = [[]];
    let used = 0;
    for (const block of blocks) {
      if (used && used + block.height > limit) {
        columns.push([]);
        used = 0;
      }
      columns[columns.length - 1].push(block);
      used += block.height + ROW_GAP;
    }
    return columns;
  };
  let low = Math.max(...blocks.map(({ height }) => height));
  let high = blocks.reduce((sum, { height }) => sum + height + ROW_GAP, 0);
  while (high - low > 1) {
    const middle = (low + high) / 2;
    if (fill(middle).length <= count) high = middle;
    else low = middle;
  }
  return fill(high);
}

/** 各段从左到右、放不下就换行；没有连线的卡片排在最下面，整图比宽还高时接到各段右边。 */
function pack(blocks: Block[], singles: ElkNode[]): ElkNode[] {
  const cards = singles.map((card) => toBlock([{ ...card, x: 0, y: 0 }]));
  const area = [...blocks, ...cards].reduce((sum, { width, height }) => sum + (width + SINGLE_GAP) * (height + SINGLE_GAP), 0);
  const pageWidth = Math.max(MIN_PAGE_WIDTH, Math.sqrt(area * PAGE_ASPECT), ...blocks.map(({ width }) => width));
  const stacked = shelveAll([[blocks, BLOCK_GAP], [cards, { x: SINGLE_GAP, y: SINGLE_GAP }]], pageWidth);
  if (isWide(stacked)) return stacked;
  for (const times of WIDER_PAGES) {
    const wider = shelveAll([[[...blocks, ...cards], BLOCK_GAP]], pageWidth * times);
    if (isWide(wider)) return wider;
  }
  return stacked;
}

function isWide(cards: ElkNode[]): boolean {
  if (!cards.length) return true;
  const { width, height } = toBlock(cards);
  return width >= height;
}

/** 每一批从左到右放，一行放不下就换行；下一批另起一行。 */
function shelveAll(batches: [Block[], { x: number; y: number }][], pageWidth: number): ElkNode[] {
  const result: ElkNode[] = [];
  let y = 0;
  for (const [items, gap] of batches) {
    let x = 0;
    let rowHeight = 0;
    for (const { cards, width, height } of items) {
      if (x && x + width > pageWidth) {
        x = 0;
        y += rowHeight + gap.y;
        rowHeight = 0;
      }
      for (const card of cards) result.push({ ...card, x: card.x! + x, y: card.y! + y });
      x += width + gap.x;
      rowHeight = Math.max(rowHeight, height);
    }
    if (items.length) y += rowHeight + BLOCK_GAP.y;
  }
  return result;
}
