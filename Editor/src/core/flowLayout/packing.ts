import { minBy } from "lodash";
import { rectAround } from "../../stores/flow/utils/coordinateUtils";
import { COLUMN_GAP, GRID_HEAD, ROW_GAP, shift, stackHeight, toBlock, type Block, type Card } from "./block";

/** 几列分支合起来，往这个宽高比靠。 */
const GRID_ASPECT = 1.6;
/** 屏幕是横的，整图往这个宽高比靠。 */
const PAGE_ASPECT = 2;
const MIN_PAGE_WIDTH = 1600;
/** 排出来比宽还高时，依次把一行放宽到这么多倍再试。 */
const WIDER_PAGES = [1.5, 2, 3];
const BLOCK_GAP = { x: 160, y: 120 };
const SINGLE_GAP = 70;

/** 一批分支按先后从上到下、再从左到右排成几列，合成一块。 */
export function toColumns(blocks: Block[]): Block {
  const widthOf = (column: Block[]) => Math.max(...column.map(({ width }) => width));
  const candidates = blocks.map((_, i) => {
    const columns = splitColumns(blocks, i + 1);
    const width = columns.reduce((sum, column) => sum + widthOf(column) + COLUMN_GAP, -COLUMN_GAP);
    const height = Math.max(...columns.map(stackHeight));
    return { columns, height, skew: Math.abs(Math.log(width / height / GRID_ASPECT)) };
  });
  const { columns, height } = minBy(candidates, "skew")!;
  const cards: Card[] = [];
  let x = 0;
  for (const column of columns) {
    let y = GRID_HEAD;
    for (const block of column) {
      cards.push(...shift(block.cards, x, y));
      y += block.height + ROW_GAP;
    }
    x += widthOf(column) + COLUMN_GAP;
  }
  return { width: x - COLUMN_GAP, height: height + GRID_HEAD, cards, isGrid: true };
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
  let high = stackHeight(blocks) + ROW_GAP;
  while (high - low > 1) {
    const middle = (low + high) / 2;
    if (fill(middle).length <= count) high = middle;
    else low = middle;
  }
  return fill(high);
}

/** 拼成整张图：各段从左到右、放不下就换行；没有连线的卡片排在最下面，整图比宽还高时接到各段右边。 */
export function toPage(blocks: Block[], singles: Card[]): Card[] {
  const cards = singles.map((card) => toBlock([card]));
  const area = [...blocks, ...cards].reduce((sum, { width, height }) => sum + (width + SINGLE_GAP) * (height + SINGLE_GAP), 0);
  const pageWidth = Math.max(MIN_PAGE_WIDTH, Math.sqrt(area * PAGE_ASPECT), ...blocks.map(({ width }) => width));
  const stacked = shelve([[blocks, BLOCK_GAP], [cards, { x: SINGLE_GAP, y: SINGLE_GAP }]], pageWidth);
  if (isWide(stacked)) return stacked;
  for (const times of WIDER_PAGES) {
    const wider = shelve([[[...blocks, ...cards], BLOCK_GAP]], pageWidth * times);
    if (isWide(wider)) return wider;
  }
  return stacked;
}

function isWide(cards: Card[]): boolean {
  const { width, height } = rectAround(cards);
  return width >= height;
}

/** 每一批从左到右放，一行放不下就换行；下一批另起一行。 */
function shelve(batches: [Block[], gap: { x: number; y: number }][], pageWidth: number): Card[] {
  const result: Card[] = [];
  let y = 0;
  for (const [blocks, gap] of batches) {
    let x = 0;
    let rowHeight = 0;
    for (const { cards, width, height } of blocks) {
      if (x && x + width > pageWidth) {
        x = 0;
        y += rowHeight + gap.y;
        rowHeight = 0;
      }
      result.push(...shift(cards, x, y));
      x += width + gap.x;
      rowHeight = Math.max(rowHeight, height);
    }
    if (blocks.length) y += rowHeight + BLOCK_GAP.y;
  }
  return result;
}
