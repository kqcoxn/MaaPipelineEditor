import { rectAround } from "../../stores/flow/utils/coordinateUtils";
import { ontoEdge, type Side } from "../routing";

/** 相邻两列之间的距离。 */
export const COLUMN_GAP = 110;
/** 上下两张卡片之间的距离。 */
export const ROW_GAP = 46;
/** 几列分支上方留给横线的空当。 */
export const GRID_HEAD = 40;

/** 参与排版的一张卡片，或者当成整体的一个分组。 */
export type Card = { id: string; x: number; y: number; width: number; height: number; ports: Port[] };
/** 卡片边上的端点，坐标从卡片左上角算起。 */
export type Port = { id: string; side: Side; x: number; y: number };

/** 已经排好的一块，卡片坐标从左上角算起；isGrid 是几列分支合成的一块。 */
export type Block = { width: number; height: number; cards: Card[]; isGrid?: boolean };

/** 把摆好位置的卡片收成一块。 */
export function toBlock(cards: Card[]): Block {
  const { x, y, width, height } = rectAround(cards);
  return { width, height, cards: shift(cards, -x, -y) };
}

export const shift = (cards: Card[], dx: number, dy: number): Card[] =>
  cards.map((card) => ({ ...card, x: card.x + dx, y: card.y + dy }));

/** 卡片的 end 端点在哪；没有指明端点时取 fallback 那一边的中点。 */
export const portOf = ({ ports, width, height }: Card, end: string, fallback: "left" | "right"): Omit<Port, "id"> =>
  ports.find(({ id }) => id === end) ?? { side: fallback, ...ontoEdge({ width, height }, fallback, 0, height / 2) };

/** 把块里某张卡片的端点投到整块的边上。 */
export function portOn(block: Block, cardId: string, end: string, fallback: "left" | "right"): Omit<Port, "id"> {
  const card = block.cards.find(({ id }) => id === cardId)!;
  const { side, x, y } = portOf(card, end, fallback);
  return { side, ...ontoEdge(block, side, card.x + x, card.y + y) };
}

/** 从上到下摞在一起有多高。 */
export const stackHeight = (items: { height: number }[]) =>
  items.reduce((sum, { height }) => sum + height + ROW_GAP, -ROW_GAP);
