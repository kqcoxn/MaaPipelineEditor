import { interferes, LANE_GAP, placeGroup, type Lane } from "./lanePlacement";
import type { ObstacleIndex } from "./obstacleIndex";
import type { CoarseRoute, Point } from "./types";

/** 线段最多允许平移的距离。 */
const REACH = 400;
/** 拐弯处离卡片端点的最小距离：出口外要放得下就地折返的自环，入口前要放得下序号和箭头。 */
const TERMINAL_GAP = { source: 24, target: 36 };
/** 竖线排在哪里要看横线在什么高度，反过来也一样，所以各排两遍；第二遍只让开还叠着的，不再整体挪动。 */
const PASSES = 2;
/** 同一条线前后两段错开不超过这么多，就尽量排到一条直线上。 */
const MAX_STEP = LANE_GAP * 2;

/**
 * 把落在同一通道里的主干线段排成互不重叠的车道。
 * 先处理垂直线段，再处理水平线段；两端固定在端点上的线段不移动，只参与避让。
 */
export function assignLanes(routes: CoarseRoute[], index: ObstacleIndex): void {
  for (let pass = 0; pass < PASSES; pass++) {
    for (const vertical of [true, false]) assignOrientation(routes, index, vertical, pass > 0);
  }
}

function assignOrientation(routes: CoarseRoute[], index: ObstacleIndex, vertical: boolean, isPlaced: boolean) {
  const lanes = joinSteps(collectLanes(routes, index, vertical));
  for (const group of groupByChannel(lanes)) placeGroup(group, isPlaced);
  for (const lane of lanes) {
    if (lane.fixed) continue;
    for (const { route, segment } of lane.members) {
      const key = vertical ? "x" : "y";
      route.points[segment][key] = lane.position;
      route.points[segment + 1][key] = lane.position;
    }
  }
}

const along = (point: Point, vertical: boolean) => (vertical ? point.y : point.x);
const across = (point: Point, vertical: boolean) => (vertical ? point.x : point.y);

/** 收集线段，同一主干、同一位置且首尾相接的合并成一条。 */
function collectLanes(routes: CoarseRoute[], index: ObstacleIndex, vertical: boolean): Lane[] {
  const byNet = new Map<string, Lane[]>();
  for (const route of routes) {
    const startsVertical =
      route.request.sourceSide === "top" || route.request.sourceSide === "bottom";
    const last = route.points.length - 2;
    for (let segment = 0; segment <= last; segment++) {
      const segmentVertical = (segment % 2 === 0) === startsVertical;
      if (segmentVertical !== vertical) continue;
      const a = route.points[segment];
      const b = route.points[segment + 1];
      const isEnd = segment === 0 || segment === last;
      // 前后两段已经在一条直线上，中间这截没有长度，不占车道。
      if (!isEnd && along(a, vertical) === along(b, vertical)) continue;
      const position = across(a, vertical);
      const lane: Lane = {
        net: route.nets[segment],
        position,
        from: Math.min(along(a, vertical), along(b, vertical)),
        to: Math.max(along(a, vertical), along(b, vertical)),
        low: position,
        high: position,
        joints: [],
        members: [{ route, segment }],
        fixed: isEnd,
      };
      const previous = route.points[segment - 1];
      const next = route.points[segment + 2];
      if (previous && across(previous, vertical) !== position) {
        lane.joints.push({
          at: along(a, vertical),
          side: across(previous, vertical) < position ? -1 : 1,
          route,
          segment: segment - 1,
        });
      }
      if (next && across(next, vertical) !== position) {
        lane.joints.push({
          at: along(b, vertical),
          side: across(next, vertical) < position ? -1 : 1,
          route,
          segment: segment + 1,
        });
      }
      const key = `${lane.net}\u0000${position}`;
      const list = byNet.get(key);
      if (list) list.push(lane);
      else byNet.set(key, [lane]);
    }
  }

  const merged: Lane[] = [];
  for (const list of byNet.values()) {
    list.sort((a, b) => a.from - b.from);
    let current = list[0];
    for (let i = 1; i < list.length; i++) {
      const lane = list[i];
      if (lane.from <= current.to) {
        current.to = Math.max(current.to, lane.to);
        current.joints.push(...lane.joints);
        current.members.push(...lane.members);
        current.fixed ||= lane.fixed;
      } else {
        merged.push(current);
        current = lane;
      }
    }
    merged.push(current);
  }
  for (const lane of merged) {
    if (lane.fixed) continue;
    [lane.low, lane.high] = index.freeRange(vertical, lane.position, lane.from, lane.to, REACH);
    keepTerminalGap(lane, vertical);
  }
  return merged;
}

/** 同一条线前后两段差得不多、又都挪得到同一条直线上时，当成一段来排，中间不拐小弯。 */
function joinSteps(lanes: Lane[]): Lane[] {
  /** 每条线的第几段在哪条车道里。 */
  const lanesOf = new Map<CoarseRoute, Lane[]>();
  for (const lane of lanes) {
    for (const { route, segment } of lane.members) {
      const own = lanesOf.get(route) ?? [];
      own[segment] = lane;
      lanesOf.set(route, own);
    }
  }
  const joined = new Set<Lane>();
  for (const own of lanesOf.values()) {
    for (let segment = 0; segment + 2 < own.length; segment++) {
      const [a, b] = [own[segment], own[segment + 2]];
      if (!a || !b || a === b || a.fixed || b.fixed || Math.abs(a.position - b.position) > MAX_STEP) continue;
      const low = Math.max(a.low, b.low);
      const high = Math.min(a.high, b.high);
      // 两段首尾相接才合并；有重叠说明各自还带着别的线，合起来会叠在一起。
      if (low > high || Math.min(a.to, b.to) > Math.max(a.from, b.from)) continue;
      const isBetween = ({ route, segment: at }: Lane["joints"][number]) => {
        const sides = [lanesOf.get(route)![at - 1], lanesOf.get(route)![at + 1]];
        return sides.includes(a) && sides.includes(b);
      };
      const { position } = a.to - a.from >= b.to - b.from ? a : b;
      a.joints = [...a.joints, ...b.joints].filter((joint) => !isBetween(joint));
      Object.assign(a, { low, high, position: Math.min(high, Math.max(low, position)), from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) });
      a.members.push(...b.members);
      for (const member of b.members) lanesOf.get(member.route)![member.segment] = a;
      joined.add(b);
    }
  }
  return lanes.filter((lane) => !joined.has(lane));
}

/** 与端点相连的线段收窄活动范围，不贴着卡片边缘走；通道太窄时维持原范围。 */
function keepTerminalGap(lane: Lane, vertical: boolean) {
  let { low, high } = lane;
  for (const { route, segment } of lane.members) {
    const { request, points } = route;
    const last = points.length - 2;
    const ends = [
      ...(segment === 1 ? [{ point: request.source, side: request.sourceSide, gap: TERMINAL_GAP.source }] : []),
      ...(segment === last - 1 ? [{ point: request.target, side: request.targetSide, gap: TERMINAL_GAP.target }] : []),
    ];
    for (const { point, side, gap } of ends) {
      const edge = across(point, vertical);
      if (side === (vertical ? "right" : "bottom")) low = Math.max(low, edge + gap);
      if (side === (vertical ? "left" : "top")) high = Math.min(high, edge - gap);
    }
  }
  if (low > high) return;
  lane.low = low;
  lane.high = high;
  lane.position = Math.min(high, Math.max(low, lane.position));
}

/** 直接或间接互相挤占的线段属于同一组，需要一起排。 */
function groupByChannel(lanes: Lane[]): Lane[][] {
  const sorted = [...lanes].sort((a, b) => a.from - b.from);
  const parent = sorted.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  let active: number[] = [];
  sorted.forEach((lane, i) => {
    active = active.filter((j) => sorted[j].to + LANE_GAP / 2 > lane.from);
    for (const j of active) {
      if (interferes(lane, sorted[j])) parent[find(i)] = find(j);
    }
    active.push(i);
  });
  const groups = new Map<number, Lane[]>();
  sorted.forEach((lane, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(lane);
    else groups.set(root, [lane]);
  });
  return [...groups.values()].filter((group) => group.some((lane) => !lane.fixed));
}
