import { clamp, maxBy, minBy, sortBy } from "lodash";
import { LANE_GAP, TOUCHING } from "./spacing";
import type { CoarseRoute, Extent } from "./types";

/** 通道很宽时，线束停在离原位置不超过该距离的地方，不整体漂到中间。 */
const MAX_DRIFT = 60;
/** 通道太窄时最多缩小几轮间距，每轮缩到原来的四分之三。 */
const SQUEEZE_ROUNDS = 16;
const SQUEEZE_RATIO = 0.75;
/** 和不相干的线叠着走一处，抵得上多跨几条线。 */
const OVERLAP_COST = 3;
/** 先后已经定死的权重，比任何交叉数都大。 */
const DECIDED = 1000;

/** 通道里的一条主干线段。下面都按竖直通道说：position 是 x，from、to 是 y，先后就是左右；水平通道坐标互换。 */
export type Lane = Extent & {
  net: string;
  /** 可平移范围；固定在端点上的线段两者相等。 */
  low: number;
  high: number;
  /** 两侧接出去的线：side 为 -1 接左侧，1 接右侧；route、segment 指出接的是哪条线的哪一段。 */
  joints: { at: number; side: -1 | 1; route: CoarseRoute; segment: number }[];
  members: { route: CoarseRoute; segment: number }[];
  fixed: boolean;
};

/**
 * 一组线段两两之间的先后，用组内编号表示。leaning[i] 列出每条会和 i 互相挤占的 j：
 * 正数表示 j 应排在 i 右侧，值是排反后多出的交叉数；负数表示应在左侧，0 都可以。
 */
type Leaning = Map<number, number>[];

/** 沿通道方向有重叠、且活动范围相交，两条线段才会互相挤占。 */
export const interferes = (a: Lane, b: Lane) =>
  !(a.fixed && b.fixed) &&
  a.from < b.to + LANE_GAP / 2 &&
  b.from < a.to + LANE_GAP / 2 &&
  a.low - LANE_GAP < b.high &&
  b.low - LANE_GAP < a.high;

/**
 * 排好一组互相挤占的线段：先按交叉最少定左右先后，再分到各条车道，最后摆开。
 * 已经摆过一遍的（isPlaced）以现在的位置为准。
 */
export function placeGroup(group: Lane[], isPlaced: boolean) {
  const leaning: Leaning = group.map(() => new Map());
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      if (!interferes(group[i], group[j])) continue;
      const weight = preference(group[i], group[j]);
      leaning[i].set(j, weight);
      leaning[j].set(i, -weight);
    }
  }
  const tracks = assignTracks(resolveOrder(group, leaning), leaning);
  const positions = spread(group, leaning, tracks, isPlaced);
  moveApart(group, leaning, positions);
  group.forEach((lane, i) => (lane.position = positions[i]));
}

/** 从左数第几条车道：有先后要求的依次往右排，没有要求的找最靠左的空车道，车道总数最少。 */
function assignTracks(order: number[], leaning: Leaning): number[] {
  const tracks: number[] = [];
  for (const i of order) {
    const placed = [...leaning[i]].filter(([j]) => tracks[j] !== undefined);
    const taken = new Set(placed.map(([j]) => tracks[j]));
    let track = Math.max(0, ...placed.filter(([, weight]) => weight < 0).map(([j]) => tracks[j] + 1));
    while (taken.has(track)) track++;
    tracks[i] = track;
  }
  return tracks;
}

/** 按左右顺序摆开，相邻两条留足间距；一串线放不下时只压缩这一串，旁边宽敞的不受影响。 */
function spread(group: Lane[], leaning: Leaning, tracks: number[], isPlaced: boolean): number[] {
  // 每两条相邻的谁在左、谁在右。活动范围错开、怎么也排不成这个先后的，不互相推。
  const pairs = leaning.flatMap((beside, right) =>
    [...beside.keys()]
      .filter((left) => tracks[left] < tracks[right] && group[left].low <= group[right].high)
      .map((left) => [left, right] as const));
  const rightward = sortBy(pairs, ([, right]) => tracks[right]);
  const leftward = sortBy(pairs, ([left]) => -tracks[left]);

  const gaps = group.map(() => LANE_GAP);
  const gapOf = (i: number, j: number) => Math.min(gaps[i], gaps[j]);
  let low: number[] = [];
  let high: number[] = [];
  for (let round = 0; round < SQUEEZE_ROUNDS; round++) {
    // 每条线最左、最右能到哪里；最左的反而更靠右，就是放不下的那一串。
    low = group.map((lane) => lane.low);
    high = group.map((lane) => lane.high);
    for (const [left, right] of rightward) low[right] = Math.max(low[right], low[left] + gapOf(left, right));
    for (const [left, right] of leftward) high[left] = Math.min(high[left], high[right] - gapOf(left, right));
    const isCrowded = low.map((value, i) => value > high[i] + 0.01);
    if (!isCrowded.includes(true)) break;
    isCrowded.forEach((crowded, i) => crowded && (gaps[i] *= SQUEEZE_RATIO));
  }

  const positions = group.map((lane, i) => {
    if (lane.fixed) return lane.position;
    let wish = lane.position;
    if (!isPlaced) {
      // 按附近实际并排的数量，整束居中。通道很宽时只从原位置挪开有限距离。
      const lastTrack = Math.max(tracks[i], ...[...leaning[i].keys()].map((j) => tracks[j]));
      const gap = Math.min(gaps[i], (lane.high - lane.low) / (lastTrack + 1.5));
      const middle = clamp((lane.low + lane.high) / 2, wish - MAX_DRIFT, wish + MAX_DRIFT);
      wish = middle + (tracks[i] - lastTrack / 2) * gap;
    }
    return Math.min(lane.high, Math.max(low[i], Math.min(high[i], wish)));
  });
  // 从左往右推开：不比左边已经摆好的更近，也不越出自己的活动范围。
  for (const [left, right] of rightward) {
    if (group[right].fixed) continue;
    positions[right] = Math.max(positions[right], Math.min(group[right].high, positions[left] + gapOf(left, right)));
  }
  return positions;
}

/** 还和不相干的线贴在一起的，旁边有空地方、又不会因此多跨很多条线，就挪过去。 */
function moveApart(group: Lane[], leaning: Leaning, positions: number[]) {
  const isTouching = (i: number, j: number, at: number) =>
    group[i].net !== group[j].net &&
    Math.abs(positions[j] - at) < TOUCHING &&
    Math.min(group[i].to, group[j].to) - Math.max(group[i].from, group[j].from) > TOUCHING;

  group.forEach((lane, i) => {
    const beside = [...leaning[i].keys()];
    if (lane.fixed || !beside.some((j) => isTouching(i, j, positions[i]))) return;
    const crossingsIf = beside.map((j) => ({ left: crossings(lane, group[j]), right: crossings(group[j], lane) }));
    const costAt = (at: number) => {
      // 代价相同时少挪一点。
      let cost = Math.abs(at - positions[i]) / 1000;
      beside.forEach((j, k) => {
        const isLeft = at < positions[j] || (at === positions[j] && i < j);
        cost += isLeft ? crossingsIf[k].left : crossingsIf[k].right;
        if (isTouching(i, j, at)) cost += OVERLAP_COST;
      });
      return cost;
    };
    const free = [LANE_GAP, LANE_GAP / 2].flatMap((gap) =>
      beside.flatMap((j) => [positions[j] - gap, positions[j] + gap]).filter((at) =>
        at >= lane.low && at <= lane.high && !beside.some((j) => Math.abs(positions[j] - at) < gap - 0.01)));
    positions[i] = minBy([positions[i], ...free], costAt)!;
  });
}

/** a 放在 b 左边会产生多少交叉；同高接线会叠在一起，按重罚处理。 */
function crossings(a: Lane, b: Lane): number {
  const rightward = a.joints.filter(({ side }) => side === 1);
  const leftward = b.joints.filter(({ side }) => side === -1);
  let count = rightward.filter(({ at }) => at > b.from + 0.5 && at < b.to - 0.5).length +
    leftward.filter(({ at }) => at > a.from + 0.5 && at < a.to - 0.5).length;
  for (const x of rightward) {
    for (const y of leftward) {
      // 同一条线拐两次弯，中间那一段接着自己的前后两段，不算叠在一起。
      const isOwn = x.route === y.route && x.segment === y.segment;
      if (!isOwn && Math.abs(x.at - y.at) < 4) count += 20;
    }
  }
  return count;
}

/** 正数表示 a 应在 b 左侧，绝对值越大越不能排反；0 表示都可以。 */
function preference(a: Lane, b: Lane): number {
  const difference = crossings(b, a) - crossings(a, b);
  // 本来就在对方够不到的一侧（例如隔着一列卡片），先后已经定了；只差一点、换过来又能少交叉时才换。
  const isLeftBy = Math.max(b.low - a.position, b.position - a.high);
  const isRightBy = Math.max(a.low - b.position, a.position - b.high);
  if (isLeftBy > 0 && (isLeftBy > MAX_DRIFT || difference > -1)) return DECIDED;
  if (isRightBy > 0 && (isRightBy > MAX_DRIFT || difference < 1)) return -DECIDED;
  if (difference || !(a.fixed || b.fixed)) return difference;
  // 其中一条固定在端点上时，另一条留在离自己原位置近的一侧。
  return a.position <= b.position ? 0.5 : -0.5;
}

/** 按两两之间的先后要求排出从左到右的顺序；要求互相矛盾时舍掉最轻的（Eades 反馈弧启发式）。 */
function resolveOrder(group: Lane[], leaning: Leaning): number[] {
  const total = (weights: number[]) => weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  /** 还没排的里面，该在它左边、右边的各有多重。 */
  const pull = leaning.map((beside) => {
    const weights = [...beside.values()];
    return { left: total(weights.map((weight) => -weight)), right: total(weights) };
  });
  const rest = new Set(sortBy([...group.keys()], [(i) => group[i].position, (i) => group[i].from]));
  const [left, right]: number[][] = [[], []];
  const pick = (i: number, side: number[]) => {
    side.push(i);
    rest.delete(i);
    for (const [j, weight] of leaning[i]) {
      if (weight > 0) pull[j].left -= weight;
      else pull[j].right += weight;
    }
  };
  while (rest.size) {
    const count = rest.size;
    // 没有谁必须在它左边的，依次放最左；没有谁必须在它右边的，依次放最右。
    for (const i of rest) if (!pull[i].left) pick(i, left);
    for (const i of [...rest].reverse()) if (!pull[i].right) pick(i, right);
    // 剩下的互相牵制：把最该靠左的那条放过去，打破循环。
    if (rest.size === count) pick(maxBy([...rest], (i) => pull[i].right - pull[i].left)!, left);
  }
  return [...left, ...right.reverse()];
}
