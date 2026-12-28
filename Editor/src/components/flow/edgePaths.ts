import { getSmoothStepPath, type EdgeProps, type Position } from "@xyflow/react";

import { AXES, buildRoutePath, buildStubPath, directionOf, moveOut, xy, type Box, type Point, type RoutedEdge, type Side } from "@/core/routing";
import { getRetryLoopPath, getSelfLoopPath } from "@/core/selfLoopPath";
import type { EdgePathMode } from "@/stores/app/configStore";
import { isErrorKind, isJumpBackKind, type EdgeKind } from "./nodes/constants";

/** 避让走线拐弯处的圆角。 */
const CORNER_RADIUS = 10;
/** 曲线顺着端点的朝向伸出去多远：两端距离的 ratio 倍，至少 min。 */
const CURVE_REACH = { ratio: 0.25, min: 30 };

/** 连线两头的坐标和朝向。 */
type EdgeEnds = Pick<
  EdgeProps,
  "sourceX" | "sourceY" | "targetX" | "targetY" | "sourcePosition" | "targetPosition"
>;

/** 一条线画成什么样。 */
type EdgeShape = {
  path: string;
  /** 序号（曲线模式下还有控制点）放在哪。 */
  label: Point;
  /** 虚线从哪里数起。汇入同一主干的线对齐了，叠在一起时流动才一致。 */
  dashPhase?: number;
  /** 就地折返的小回环自带箭头位置，其余的线箭头都在终点。 */
  arrow?: { tip: Point; rotation: number };
};

export const sideOf = (position: Position): Side => `${position}`;

export function buildEdgeShape(
  ends: EdgeEnds,
  { mode, kind, route, isCollapsed, isSelfLoop, loopBounds, offset }: {
    mode: EdgePathMode;
    kind: EdgeKind;
    /** 避让模式的走线结果。 */
    route: RoutedEdge | null;
    /** 平时只画两端短桩。 */
    isCollapsed: boolean;
    isSelfLoop: boolean;
    /** 曲线、直角模式的自环要绕过去的卡片。 */
    loopBounds?: Box;
    /** 曲线模式下控制点拖开了多远。 */
    offset: Point;
  },
): EdgeShape {
  const source = { x: ends.sourceX, y: ends.sourceY };
  const target = { x: ends.targetX, y: ends.targetY };
  const [sourceSide, targetSide] = [sideOf(ends.sourcePosition), sideOf(ends.targetPosition)];

  const loop = { source, sourcePosition: sourceSide, error: isErrorKind(kind), jumpBack: isJumpBackKind(kind) };
  if (isSelfLoop && mode === "avoid") return getRetryLoopPath(loop);
  if (loopBounds) {
    const { path, labelX, labelY } = getSelfLoopPath({
      ...loop, target, bounds: loopBounds,
      radius: mode === "smoothstep" ? 0 : 8,
      offset: mode === "bezier" ? offset : undefined,
    });
    return { path, label: { x: labelX, y: labelY } };
  }
  if (isCollapsed) return { path: buildStubPath(source, sourceSide, target, targetSide), label: source };
  if (route && !route.collapsed) {
    const { path, length } = buildRoutePath(route.points, CORNER_RADIUS);
    return { path, label: route.label, dashPhase: route.trunk === "target" ? -length : 0 };
  }
  if (mode === "smoothstep") {
    const [path, x, y] = getSmoothStepPath({ ...ends, borderRadius: 0 });
    return { path, label: { x, y } };
  }
  // 曲线模式；避让模式里跨度太大、展开不了的线也这样画。
  const [start, end] = [{ point: source, side: sourceSide }, { point: target, side: targetSide }];
  return offset.x || offset.y ? draggedCurve(start, end, offset) : plainCurve(start, end);
}

type CurveEnd = { point: Point; side: Side };
const distanceOf = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);

/** 两头顺着端点的朝向伸出去的曲线，序号放在中点。 */
function plainCurve(start: CurveEnd, end: CurveEnd): EdgeShape {
  const reach = ({ point, side }: CurveEnd) => {
    const axis = AXES[directionOf(side)];
    return moveOut(point, side, Math.max(Math.abs(end.point[axis] - start.point[axis]) * CURVE_REACH.ratio, CURVE_REACH.min));
  };
  const [a, b, c, d] = [start.point, reach(start), reach(end), end.point];
  const middle = (axis: "x" | "y") => 0.125 * a[axis] + 0.375 * b[axis] + 0.375 * c[axis] + 0.125 * d[axis];
  return { path: `M ${xy(a)} C ${xy(b)}, ${xy(c)}, ${xy(d)}`, label: { x: middle("x"), y: middle("y") } };
}

/** 经过控制点的两段曲线，在控制点处相切；控制点离两端的连线太远时，伸出去的部分收短。 */
function draggedCurve(start: CurveEnd, end: CurveEnd, offset: Point): EdgeShape {
  const [source, target] = [start.point, end.point];
  const [dx, dy] = [target.x - source.x, target.y - source.y];
  const distance = distanceOf(dx, dy);
  const drag = { x: source.x + dx / 2 + offset.x, y: source.y + dy / 2 + offset.y };
  const away = Math.abs((drag.x - source.x) * dy - (drag.y - source.y) * dx) / distance;
  const scale = away > distance * 0.4 ? Math.max(0.3, 1 - (away - distance * 0.4) / distance) : 1;

  const reach = ({ point, side }: CurveEnd) => {
    const { x, y } = moveOut(point, side, Math.max(distance * CURVE_REACH.ratio, CURVE_REACH.min) * scale);
    return { x: x * 0.6 + drag.x * 0.4, y: y * 0.6 + drag.y * 0.4 };
  };
  const angle = Math.atan2(drag.y - source.y, drag.x - source.x);
  const tangent = Math.min(distanceOf(drag.x - source.x, drag.y - source.y) * 0.3, distance * CURVE_REACH.ratio) * scale;
  const before = { x: drag.x - Math.cos(angle) * tangent, y: drag.y - Math.sin(angle) * tangent };
  const after = { x: drag.x + (drag.x - before.x), y: drag.y + (drag.y - before.y) };
  return {
    path: `M ${xy(source)} C ${xy(reach(start))}, ${xy(before)}, ${xy(drag)} C ${xy(after)}, ${xy(reach(end))}, ${xy(target)}`,
    label: drag,
  };
}
