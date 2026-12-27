import { groupBy, keyBy, sortBy, sortedIndex } from "lodash";
import { connectedGroups, mergeTouching } from "../collections";
import { AXES, crosswise, extentOf, maxSpanOf, ObstacleIndex, routeEdges, type Box, type Direction, type Extent, type RoutedEdge, type RouteRequest } from "../routing";
import { CHANNEL_REACH, CLEARANCE, LANE_GAP, TERMINAL_GAP } from "../routing/spacing";
import { portOf, type Card } from "./block";
import type { FlowLink } from "./structure";

/** 一束横线、竖线两侧到卡片的余量之和；竖线两旁是端点和箭头，要宽一些。 */
const CHANNEL_PADDING = [10, TERMINAL_GAP.source + TERMINAL_GAP.target];
/** 上下相邻的卡片原来隔得更开时，挪动后至少还隔这么多。 */
const MIN_ROW_GAP = 40;
/** 行与行互相牵连时最多推几轮，剩下的由走线压缩间距。 */
const PUSH_ROUNDS = 12;

/** 一段通道现在的左右（上下）边界，以及放下所有线需要的宽度。 */
type Channel = Extent & { low: number; high: number; width: number };

/**
 * 排版只按固定间距留空，和实际走线需要的车道数对不上。
 * 这里试走一遍线，把不够宽的通道撑开：先撑列与列之间，再撑上下卡片之间。
 */
export function openChannels(cards: Card[], links: FlowLink[]): Card[] {
  const routes = tryRoutes(cards, links);
  const wide = openColumns(cards, narrowChannels(cards, routes, 1));
  const widened = wide === cards ? routes : tryRoutes(wide, links);
  return openRows(wide, narrowChannels(wide, widened, 0), links);
}

/** 按画布上的走法试走一遍。 */
function tryRoutes(cards: Card[], links: FlowLink[]): RoutedEdge[] {
  const endOf = endFinder(cards);
  const requests = links.map(({ id, from, to, source, target, kind }): RouteRequest => {
    const [start, end] = [endOf(source, from, "right"), endOf(target, to, "left")];
    return {
      id, kind,
      sourceId: source,
      targetId: target,
      sourcePort: from,
      targetPort: to,
      source: { x: start.x, y: start.y },
      target: { x: end.x, y: end.y },
      sourceSide: start.side,
      targetSide: end.side,
    };
  });
  return [...routeEdges(cards.map(toObstacle), requests, maxSpanOf(cards.length)).values()];
}

/** 沿 direction 走的线，哪些通道放不下。 */
function narrowChannels(cards: Card[], routes: RoutedEdge[], direction: Direction): Channel[] {
  const index = new ObstacleIndex(cards.map(toObstacle));
  const runs = collectRuns(routes, direction);
  const positions = runs.map(({ position }) => position);
  const narrow: Channel[] = [];
  for (const run of runs) {
    const [low, high] = index.freeRange(run, CHANNEL_REACH);
    const beside: Extent[] = [];
    for (let i = sortedIndex(positions, low); positions[i] <= high; i++) {
      const [from, to] = [Math.max(runs[i].from, run.from), Math.min(runs[i].to, run.to)];
      if (from < to) beside.push({ ...run, from, to });
    }
    const count = countSideBySide(beside);
    const width = count * LANE_GAP + CHANNEL_PADDING[direction];
    // 单独一根横线从卡片之间穿过不用加高，两根以上才需要。
    if (width > high - low && (direction || count > 1)) narrow.push({ ...run, low, high, width });
  }
  return narrow;
}

/** 收集一个走向上的线段，按位置排序；同一位置上相接的是同一根主干，合成一条。 */
function collectRuns(routes: RoutedEdge[], direction: Direction): Extent[] {
  const across = AXES[crosswise(direction)];
  const runs = routes.flatMap(({ points }) => points.slice(1).flatMap((b, i) =>
    points[i][across] === b[across] ? [extentOf(points[i], b, direction)] : []));
  const byPosition = groupBy(runs.filter(({ from, to }) => from !== to), "position");
  return sortBy(Object.values(byPosition).flatMap((list) => mergeTouching(list)), "position");
}

/** 同一处最多并排了几根线。 */
function countSideBySide(runs: Extent[]): number {
  const events = runs.flatMap(({ from, to }) => [{ at: from, step: 1 }, { at: to, step: -1 }]);
  events.sort((a, b) => a.at - b.at || a.step - b.step);
  let count = 0;
  let most = 0;
  for (const { step } of events) most = Math.max(most, (count += step));
  return most;
}

/** 列与列之间不够宽时，右边的卡片一起右移，各列仍然对齐；都够宽时原样返回。 */
function openColumns(cards: Card[], channels: Channel[]): Card[] {
  // 从前往后处理，前面撑开的部分对后面同一通道里的线同样有效。
  channels.sort((a, b) => a.high - b.high);
  const cuts: { at: number; size: number }[] = [];
  for (const { low, high, width } of channels) {
    let opened = 0;
    for (let i = cuts.length - 1; i >= 0 && cuts[i].at > low; i--) opened += cuts[i].size;
    const need = width - (high - low);
    if (opened < need) cuts.push({ at: high, size: need - opened });
  }
  if (!cuts.length) return cards;
  return cards.map((card) => ({
    ...card,
    x: card.x + cuts.reduce((sum, { at, size }) => (at <= card.x ? sum + size : sum), 0),
  }));
}

/** 上下卡片之间不够宽时，只把下面挡着的卡片往下推；由直线连着的一行一起动，主线保持笔直。 */
function openRows(cards: Card[], channels: Channel[], links: FlowLink[]): Card[] {
  if (!channels.length) return cards;
  const boxes = cards.map((card) => ({ ...toObstacle(card), shift: 0 }));
  const boxOf = keyBy(boxes, "id");
  const constraints = rowConstraints(boxes, channels);
  const rows = connectedGroups(boxes, straightLinks(cards, links).map(({ source, target }) => [boxOf[source], boxOf[target]] as const));
  for (let round = 0; round < PUSH_ROUNDS; round++) {
    let moved = false;
    for (const { above, below, gap } of constraints) {
      const missing = above.maxY + above.shift + gap - below.minY - below.shift;
      if (missing < 0.5) continue;
      below.shift += missing;
      moved = true;
    }
    for (const row of rows) {
      const most = Math.max(...row.map(({ shift }) => shift));
      for (const box of row) box.shift = most;
    }
    if (!moved) break;
  }
  return cards.map((card, i) => ({ ...card, y: card.y + boxes[i].shift }));
}

/** 哪张卡片至少要比哪张低多少：原来的上下关系要保持，通道两边的要让出通道的宽度。 */
function rowConstraints<T extends Box>(boxes: T[], channels: Channel[]): { above: T; below: T; gap: number }[] {
  const fromTop = sortBy(boxes, "minY");
  const constraints = fromTop.flatMap((above, i) => fromTop.slice(i + 1).flatMap((below) => {
    const now = below.minY - above.maxY;
    if (now < 0 || above.minX >= below.maxX || below.minX >= above.maxX) return [];
    return [{ above, below, gap: Math.min(now, MIN_ROW_GAP) }];
  }));
  for (const { from, to, position, width } of channels) {
    const beside = fromTop.filter(({ minX, maxX }) => minX < to + CLEARANCE && maxX > from - CLEARANCE);
    const uppers = beside.filter(({ maxY }) => maxY <= position && maxY > position - CHANNEL_REACH);
    const lowers = beside.filter(({ minY }) => minY >= position && minY < position + CHANNEL_REACH);
    for (const above of uppers) for (const below of lowers) constraints.push({ above, below, gap: width + 2 * CLEARANCE });
  }
  return sortBy(constraints, "below.minY");
}

/** 已经排成直线的主线。 */
function straightLinks(cards: Card[], links: FlowLink[]): FlowLink[] {
  const endOf = endFinder(cards);
  return links.filter(({ main, source, from, target, to }) =>
    main && Math.abs(endOf(source, from, "right").y - endOf(target, to, "left").y) < 1);
}

const toObstacle = ({ id, x, y, width, height }: Card) =>
  ({ id, minX: x, minY: y, maxX: x + width, maxY: y + height });

/** 查端点在图上的位置和朝向。 */
function endFinder(cards: Card[]) {
  const byId = keyBy(cards, "id");
  return (cardId: string, end: string, fallback: "left" | "right") => {
    const card = byId[cardId];
    const { side, x, y } = portOf(card, end, fallback);
    return { side, x: card.x + x, y: card.y + y };
  };
}
