import { clamp, groupBy, sortBy } from "lodash";
import { connectedGroups, mergeTouching } from "../collections";
import { interferes, placeGroup, type Lane } from "./lanePlacement";
import type { ObstacleIndex } from "./obstacleIndex";
import { CHANNEL_REACH, LANE_GAP, TERMINAL_GAP } from "./spacing";
import { AXES, crosswise, directionOf, extentOf, outwardSign, type CoarseRoute, type Direction, type Point, type Side } from "./types";

/** 竖线排在哪里要看横线在什么高度，反过来也一样，所以各排两遍；第二遍只让开还叠着的，不再整体挪动。 */
const PASSES = 2;
/** 同一条线前后两段错开不超过这么多，就尽量排到一条直线上。 */
const MAX_STEP = LANE_GAP * 2;

/**
 * 把落在同一通道里的主干线段排成互不重叠的车道。
 * 先处理垂直线段，再处理水平线段；两端固定在端点上的线段不移动，只参与避让。
 * 每排完一组就让出一次，供大图分片执行。
 */
export function* assignLanes(routes: CoarseRoute[], index: ObstacleIndex): Generator<void, void> {
  for (let pass = 0; pass < PASSES; pass++) {
    for (const direction of [1, 0] as const) {
      const lanes = joinSteps(collectLanes(routes, index, direction));
      for (const group of groupByChannel(lanes)) {
        placeGroup(group, pass > 0);
        yield;
      }
      for (const { fixed, members, position } of lanes) {
        if (fixed) continue;
        for (const { route: { points }, segment } of members) {
          for (const point of [points[segment], points[segment + 1]]) point[AXES[crosswise(direction)]] = position;
        }
      }
    }
  }
}

/** 收集一个走向上的线段，同一主干、同一位置且首尾相接的合并成一条，并算出各自能挪多远。 */
function collectLanes(routes: CoarseRoute[], index: ObstacleIndex, direction: Direction): Lane[] {
  const segments = routes.flatMap((route) => route.nets.flatMap((_, i) => toLane(route, i, direction) ?? []));
  const byLine = groupBy(segments, ({ net, position }) => `${net}\u0000${position}`);
  const lanes = Object.values(byLine).flatMap((list) =>
    mergeTouching(list, (into, lane) => {
      into.joints.push(...lane.joints);
      into.members.push(...lane.members);
      into.fixed ||= lane.fixed;
    }),
  );
  for (const lane of lanes) {
    if (lane.fixed) continue;
    [lane.low, lane.high] = index.freeRange(lane, CHANNEL_REACH);
    keepTerminalGap(lane);
  }
  return lanes;
}

/** 一条线的第几段对应的车道；走向不对的不收。折线一横一竖交替，看隔了几段就知道走向。 */
function toLane(route: CoarseRoute, segment: number, direction: Direction): Lane | null {
  const { points, nets, request } = route;
  if ((directionOf(request.sourceSide) === direction) !== (segment % 2 === 0)) return null;
  const extent = extentOf(points[segment], points[segment + 1], direction);
  const { position } = extent;
  const fixed = segment === 0 || segment === nets.length - 1;
  // 前后两段已经在一条直线上，中间这截没有长度，不占车道。
  if (!fixed && extent.from === extent.to) return null;

  const [along, across] = [AXES[direction], AXES[crosswise(direction)]];
  const joints: Lane["joints"] = [];
  for (const [corner, step] of [[segment, -1], [segment + 1, 1]]) {
    const far = points[corner + step];
    if (!far || far[across] === position) continue;
    joints.push({ at: points[corner][along], side: far[across] < position ? -1 : 1, route, segment: segment + step });
  }
  return { ...extent, net: nets[segment], low: position, high: position, joints, members: [{ route, segment }], fixed };
}

/** 与端点相连的线段收窄活动范围，不贴着卡片边缘走；通道太窄时维持原范围。 */
function keepTerminalGap(lane: Lane) {
  let { low, high } = lane;
  const outward = crosswise(lane.direction);
  const keepAway = (point: Point, side: Side, gap: number) => {
    if (directionOf(side) !== outward) return;
    const limit = point[AXES[outward]] + outwardSign(side) * gap;
    if (outwardSign(side) > 0) low = Math.max(low, limit);
    else high = Math.min(high, limit);
  };
  for (const { route: { request, nets }, segment } of lane.members) {
    if (segment === 1) keepAway(request.source, request.sourceSide, TERMINAL_GAP.source);
    if (segment === nets.length - 2) keepAway(request.target, request.targetSide, TERMINAL_GAP.target);
  }
  if (low <= high) Object.assign(lane, { low, high, position: clamp(lane.position, low, high) });
}

/** 同一条线前后两段差得不多、又都挪得到同一条直线上时，当成一段来排，中间不拐小弯。 */
function joinSteps(lanes: Lane[]): Lane[] {
  /** 每条线的第几段在哪条车道里。 */
  const lanesOf = new Map<CoarseRoute, Lane[]>();
  for (const lane of lanes) {
    for (const { route, segment } of lane.members) {
      if (!lanesOf.has(route)) lanesOf.set(route, []);
      lanesOf.get(route)![segment] = lane;
    }
  }
  const absorbed = new Set<Lane>();
  for (const own of lanesOf.values()) {
    own.forEach((a, segment) => {
      const b = own[segment + 2];
      if (!b || a === b || !canJoin(a, b)) return;
      // 夹在 a、b 中间的那一小段会消失，不再算接出去的线。
      const isBetween = ({ route, segment: at }: Lane["joints"][number]) => {
        const sides = [lanesOf.get(route)![at - 1], lanesOf.get(route)![at + 1]];
        return sides.includes(a) && sides.includes(b);
      };
      const [low, high] = [Math.max(a.low, b.low), Math.min(a.high, b.high)];
      const longer = a.to - a.from >= b.to - b.from ? a : b;
      Object.assign(a, {
        low, high,
        position: clamp(longer.position, low, high),
        from: Math.min(a.from, b.from),
        to: Math.max(a.to, b.to),
        joints: [...a.joints, ...b.joints].filter((joint) => !isBetween(joint)),
        members: [...a.members, ...b.members],
      });
      for (const member of b.members) lanesOf.get(member.route)![member.segment] = a;
      absorbed.add(b);
    });
  }
  return lanes.filter((lane) => !absorbed.has(lane));
}

/** 都挪得动、挪得到同一位置、而且首尾相接才合并；有重叠说明各自还带着别的线，合起来会叠在一起。 */
const canJoin = (a: Lane, b: Lane) =>
  !a.fixed &&
  !b.fixed &&
  Math.abs(a.position - b.position) <= MAX_STEP &&
  Math.max(a.low, b.low) <= Math.min(a.high, b.high) &&
  Math.min(a.to, b.to) <= Math.max(a.from, b.from);

/** 直接或间接互相挤占的线段属于同一组，需要一起排；全都挪不动的组不用排。 */
function groupByChannel(lanes: Lane[]): Lane[][] {
  const sorted = sortBy(lanes, "from");
  const pairs: [Lane, Lane][] = [];
  // 按起点从前往后扫，只和还没结束的线段比较。
  let active: Lane[] = [];
  for (const lane of sorted) {
    active = active.filter(({ to }) => to + LANE_GAP / 2 > lane.from);
    for (const other of active) if (interferes(lane, other)) pairs.push([lane, other]);
    active.push(lane);
  }
  return connectedGroups(sorted, pairs).filter((group) => group.some(({ fixed }) => !fixed));
}
