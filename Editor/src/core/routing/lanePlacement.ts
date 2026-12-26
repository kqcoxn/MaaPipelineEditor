import { TOUCHING, type CoarseRoute } from "./types";

/** 相邻两条不相关的线之间的间距；通道太窄时按比例压缩。 */
export const LANE_GAP = 20;
/** 通道很宽时，线束停在离原位置不超过该距离的地方，不整体漂到中间。 */
const MAX_DRIFT = 60;
/** 通道太窄时最多缩小几轮间距，每轮缩到原来的四分之三。 */
const SQUEEZE_ROUNDS = 16;
const SQUEEZE_RATIO = 0.75;
/** 和不相干的线叠着走一处，抵得上多跨几条线。 */
const OVERLAP_COST = 3;

/** 垂直通道里的一条主干线段；水平通道同理，只是坐标互换。 */
export type Lane = {
  net: string;
  /** 通道内的位置（垂直线段的 x）。 */
  position: number;
  /** 线段沿通道方向的起止（垂直线段的 y）。 */
  from: number;
  to: number;
  /** 可平移范围；固定在端点上的线段两者相等。 */
  low: number;
  high: number;
  /** 两侧接出去的线：side 为 -1 接左侧，1 接右侧；route、segment 指出接的是哪条线的哪一段。 */
  joints: { at: number; side: -1 | 1; route: CoarseRoute; segment: number }[];
  members: { route: CoarseRoute; segment: number }[];
  fixed: boolean;
};

/** 沿通道方向有重叠、且活动范围相交，两条线段才会互相挤占。 */
export const interferes = (a: Lane, b: Lane) =>
  !(a.fixed && b.fixed) &&
  a.from < b.to + LANE_GAP / 2 &&
  b.from < a.to + LANE_GAP / 2 &&
  a.low - LANE_GAP < b.high &&
  b.low - LANE_GAP < a.high;

/** 排好一组互相挤占的线段：先按交叉最少定先后，再摆开。已经摆过一遍的（isPlaced）以现在的位置为准。 */
export function placeGroup(group: Lane[], isPlaced: boolean) {
  const size = group.length;
  if (size === 1) {
    const [lane] = group;
    if (!isPlaced) lane.position = settle(lane, (lane.low + lane.high) / 2);
    return;
  }

  // weights[i] 里的 j 应排在 i 右侧，权重是排反后多出的交叉数。
  const neighbours: number[][] = group.map(() => []);
  const weights: Map<number, number>[] = group.map(() => new Map());
  for (let i = 0; i < size; i++) {
    for (let j = i + 1; j < size; j++) {
      const a = group[i];
      const b = group[j];
      if (!interferes(a, b)) continue;
      neighbours[i].push(j);
      neighbours[j].push(i);
      const difference = preference(a, b);
      if (difference > 0) weights[i].set(j, difference);
      else if (difference < 0) weights[j].set(i, -difference);
    }
  }
  const order = resolveOrder(group, weights);
  const rank = new Int32Array(size);
  order.forEach((item, i) => (rank[item] = i));

  // 有先后要求的依次往右排，没有要求的找最靠左的空车道，车道总数最少。
  const lane = new Int32Array(size).fill(-1);
  for (const i of order) {
    let first = 0;
    const taken = new Set<number>();
    for (const j of neighbours[i]) {
      if (lane[j] < 0) continue;
      taken.add(lane[j]);
      if (weights[j].has(i)) first = Math.max(first, lane[j] + 1);
    }
    while (taken.has(first)) first++;
    lane[i] = first;
  }
  const byLane = [...group.keys()].sort((a, b) => lane[a] - lane[b] || rank[a] - rank[b]);

  const position = spread(group, neighbours, lane, byLane, isPlaced);
  moveApart(group, neighbours, position);
  group.forEach((item, i) => {
    if (!item.fixed) item.position = position[i];
  });
}

/** 按左右顺序摆开，相邻两条留足间距；一串线放不下时只压缩这一串，旁边宽敞的不受影响。 */
function spread(group: Lane[], neighbours: number[][], lane: Int32Array, byLane: number[], isPlaced: boolean): Float64Array {
  const size = group.length;
  const gaps = new Float64Array(size).fill(LANE_GAP);
  const gapOf = (i: number, j: number) => Math.min(gaps[i], gaps[j]);
  // 活动范围错开、怎么也排不成这个先后的，不互相推。
  const leftOf = neighbours.map((list, i) => list.filter((j) => lane[j] < lane[i] && group[j].low <= group[i].high));
  const rightOf = neighbours.map((list, i) => list.filter((j) => lane[j] > lane[i] && group[i].low <= group[j].high));
  const backwards = [...byLane].reverse();
  const low = new Float64Array(size);
  const high = new Float64Array(size);
  for (let round = 0; round < SQUEEZE_ROUNDS; round++) {
    // 每条线最左、最右能到哪里；最左的反而更靠右，就是放不下的那一串。
    for (const i of byLane) low[i] = Math.max(group[i].low, ...leftOf[i].map((j) => low[j] + gapOf(i, j)));
    for (const i of backwards) high[i] = Math.min(group[i].high, ...rightOf[i].map((j) => high[j] - gapOf(i, j)));
    const crowded = byLane.filter((i) => low[i] > high[i] + 0.01);
    if (!crowded.length) break;
    for (const i of crowded) gaps[i] *= SQUEEZE_RATIO;
  }

  const position = new Float64Array(size);
  for (const i of byLane) {
    const item = group[i];
    if (item.fixed) {
      position[i] = item.position;
      continue;
    }
    // 按附近实际并排的数量居中，再从左往右推开。
    const count = Math.max(lane[i], ...neighbours[i].map((j) => lane[j]));
    const gap = Math.min(gaps[i], (item.high - item.low) / (count + 1.5));
    const wish = isPlaced ? item.position : settle(item, (item.low + item.high) / 2) + (lane[i] - count / 2) * gap;
    const pushed = leftOf[i].map((j) => position[j] + gapOf(i, j));
    position[i] = Math.min(item.high, Math.max(low[i], Math.min(high[i], wish), ...pushed));
  }
  return position;
}

/** 还和不相干的线贴在一起的，旁边有空地方、又不会因此多跨很多条线，就挪过去。 */
function moveApart(group: Lane[], neighbours: number[][], position: Float64Array) {
  const isTouching = (i: number, j: number, at: number) =>
    group[i].net !== group[j].net &&
    Math.abs(position[j] - at) < TOUCHING &&
    Math.min(group[i].to, group[j].to) - Math.max(group[i].from, group[j].from) > TOUCHING;
  group.forEach((item, i) => {
    if (item.fixed || !neighbours[i].some((j) => isTouching(i, j, position[i]))) return;
    const costAt = (at: number) => {
      // 代价相同时少挪一点。
      let cost = Math.abs(at - position[i]) / 1000;
      for (const j of neighbours[i]) {
        const isLeft = at < position[j] || (at === position[j] && i < j);
        cost += isLeft ? crossings(item, group[j]) : crossings(group[j], item);
        if (isTouching(i, j, at)) cost += OVERLAP_COST;
      }
      return cost;
    };
    let best = position[i];
    let least = costAt(best);
    for (const gap of [LANE_GAP, LANE_GAP / 2]) {
      for (const at of neighbours[i].flatMap((j) => [position[j] - gap, position[j] + gap])) {
        if (at < item.low || at > item.high) continue;
        if (neighbours[i].some((j) => Math.abs(position[j] - at) < gap - 0.01)) continue;
        const cost = costAt(at);
        if (cost >= least) continue;
        least = cost;
        best = at;
      }
    }
    position[i] = best;
  });
}

/** a 放在 b 左边会产生多少交叉；同高接线会叠在一起，按重罚处理。 */
function crossings(a: Lane, b: Lane): number {
  let count = 0;
  for (const { at, side } of a.joints) {
    if (side === 1 && at > b.from + 0.5 && at < b.to - 0.5) count += 1;
  }
  for (const { at, side } of b.joints) {
    if (side === -1 && at > a.from + 0.5 && at < a.to - 0.5) count += 1;
  }
  for (const x of a.joints) {
    if (x.side !== 1) continue;
    for (const y of b.joints) {
      // 同一条线拐两次弯，中间那一段接着自己的前后两段，不算叠在一起。
      const isOwn = x.route === y.route && x.segment === y.segment;
      if (y.side === -1 && !isOwn && Math.abs(x.at - y.at) < 4) count += 20;
    }
  }
  return count;
}

/** 正数表示 a 应在 b 左侧，绝对值越大越不能排反；0 表示都可以。 */
function preference(a: Lane, b: Lane): number {
  const difference = crossings(b, a) - crossings(a, b);
  // 本来就在对方够不到的一侧（例如隔着一列卡片），先后已经定了；只差一点、换过来又能少交叉时才换。
  const slack = Math.max(b.low - a.position, b.position - a.high);
  const reverse = Math.max(a.low - b.position, a.position - b.high);
  if (slack > 0 && (slack > MAX_DRIFT || difference > -1)) return 1000;
  if (reverse > 0 && (reverse > MAX_DRIFT || difference < 1)) return -1000;
  if (difference || !(a.fixed || b.fixed)) return difference;
  // 其中一条固定在端点上时，另一条留在离自己原位置近的一侧。
  return a.position <= b.position ? 0.5 : -0.5;
}

/** 通道不宽时居中；很宽时只从原位置挪开有限距离。 */
function settle(lane: Lane, middle: number): number {
  return Math.max(
    lane.position - MAX_DRIFT,
    Math.min(lane.position + MAX_DRIFT, middle),
  );
}

/** 贪心打破先后循环（Eades 反馈弧启发式），返回从左到右的顺序。 */
function resolveOrder(group: Lane[], weights: Map<number, number>[]): number[] {
  const size = group.length;
  const incoming: Map<number, number>[] = group.map(() => new Map());
  const outWeight = new Float64Array(size);
  const inWeight = new Float64Array(size);
  weights.forEach((targets, i) => {
    for (const [j, weight] of targets) {
      incoming[j].set(i, weight);
      outWeight[i] += weight;
      inWeight[j] += weight;
    }
  });
  const removed = new Uint8Array(size);
  const byPosition = [...group.keys()].sort(
    (a, b) => group[a].position - group[b].position || group[a].from - group[b].from,
  );
  const left: number[] = [];
  const right: number[] = [];
  const remove = (i: number) => {
    removed[i] = 1;
    for (const [j, weight] of weights[i]) inWeight[j] -= weight;
    for (const [j, weight] of incoming[i]) outWeight[j] -= weight;
  };
  let remaining = byPosition;
  while (remaining.length) {
    let progressed = false;
    for (const i of remaining) {
      if (!removed[i] && inWeight[i] < 1e-6) {
        left.push(i);
        remove(i);
        progressed = true;
      }
    }
    for (let k = remaining.length - 1; k >= 0; k--) {
      const i = remaining[k];
      if (!removed[i] && outWeight[i] < 1e-6) {
        right.push(i);
        remove(i);
        progressed = true;
      }
    }
    if (!progressed) {
      let best = remaining[0];
      for (const i of remaining) {
        if (outWeight[i] - inWeight[i] > outWeight[best] - inWeight[best]) best = i;
      }
      left.push(best);
      remove(best);
    }
    remaining = remaining.filter((i) => !removed[i]);
  }
  return [...left, ...right.reverse()];
}
