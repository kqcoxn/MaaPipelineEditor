import { memoize, sortBy, sortedIndex } from "lodash";
import { CARD_MARGIN, CLEARANCE } from "./spacing";
import { boxAround, type Box, type Extent, type Point, type RouteObstacle, type Side } from "./types";

/** 图上挡线的卡片，按左边排好序；所有查询只看附近的。 */
export class ObstacleIndex {
  readonly cards: RouteObstacle[];
  readonly byId: ReadonlyMap<string, RouteObstacle>;
  private readonly lefts: number[];
  /** 最宽的一张有多宽：左边比查询区域还靠左这么多的，够不到这块区域。 */
  private readonly widest: number;

  constructor(boxes: RouteObstacle[]) {
    this.cards = sortBy(boxes, "minX");
    this.byId = new Map(this.cards.map((card) => [card.id, card]));
    this.lefts = this.cards.map(({ minX }) => minX);
    this.widest = this.cards.reduce((most, { minX, maxX }) => Math.max(most, maxX - minX), 0);
  }

  /** 和这块区域有重叠的卡片。 */
  query(area: Box): RouteObstacle[] {
    const found: RouteObstacle[] = [];
    for (let i = sortedIndex(this.lefts, area.minX - this.widest); this.lefts[i] < area.maxX; i++) {
      const card = this.cards[i];
      if (card.maxX > area.minX && card.minY < area.maxY && card.maxY > area.minY) found.push(card);
    }
    return found;
  }

  /** 水平或垂直线段是否不碰任何卡片。 */
  isSegmentFree(a: Point, b: Point): boolean {
    return !this.query(boxAround(a, b, CLEARANCE)).length;
  }

  /** 线段平移时能活动的范围；reach 之外不再查找。 */
  freeRange({ direction, position, from, to }: Extent, reach: number): [low: number, high: number] {
    let [low, high] = [position - reach, position + reach];
    const [first, last] = [from - CLEARANCE, to + CLEARANCE];
    const area = direction
      ? { minX: low, maxX: high, minY: first, maxY: last }
      : { minX: first, maxX: last, minY: low, maxY: high };
    for (const card of this.query(area)) {
      const [min, max] = direction ? [card.minX, card.maxX] : [card.minY, card.maxY];
      if (max <= position) low = Math.max(low, max + CLEARANCE);
      else if (min >= position) high = Math.min(high, min - CLEARANCE);
      else return [position, position];
    }
    return [Math.min(low, position), Math.max(high, position)];
  }

  /** 卡片四周各一条可以走线的位置，用到才算。首选离卡片 CARD_MARGIN；旁边另有卡片、放不下时取两张中间。 */
  readonly guidesOf = memoize(({ minX, minY, maxX, maxY }: Box): Record<Side, number> => {
    const offsets = { left: CARD_MARGIN, right: CARD_MARGIN, top: CARD_MARGIN, bottom: CARD_MARGIN };
    for (const other of this.query(boxAround({ x: minX, y: minY }, { x: maxX, y: maxY }, CARD_MARGIN * 2))) {
      const gaps = { left: minX - other.maxX, right: other.minX - maxX, top: minY - other.maxY, bottom: other.minY - maxY };
      // 只隔着一边的才是正对着的；隔着两边的在斜对角，一边都不隔的是自己，或者叠着的。
      const facing = SIDES.filter((side) => gaps[side] >= 0);
      if (facing.length === 1) offsets[facing[0]] = halfway(offsets[facing[0]], gaps[facing[0]]);
    }
    return {
      left: snap(minX, -offsets.left),
      right: snap(maxX, offsets.right),
      top: snap(minY, -offsets.top),
      bottom: snap(maxY, offsets.bottom),
    };
  });
}

const SIDES: Side[] = ["left", "right", "top", "bottom"];

/** 和旁边那张之间空着 gap 时，线走多远：取中间。窄到走不了线的不管，否则整条边都跟着贴住卡片，明明空着的地方也出不去。 */
const halfway = (now: number, gap: number) => (gap / 2 < CLEARANCE + 0.1 ? now : Math.min(now, gap / 2));

/** 离卡片边 offset 的位置。取整后同一列的线才对得齐；缝很窄时不取整，免得离哪边近过 CLEARANCE。 */
const snap = (edge: number, offset: number) =>
  Math.abs(offset) < CLEARANCE + 0.5 ? edge + offset : Math.round(edge + offset);
