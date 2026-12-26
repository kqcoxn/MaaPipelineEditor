import type { Point } from "./routing";
import { buildPathString } from "./routing/path";

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/** 出口外侧折返的宽和高；比别的线离卡片的最近距离窄，不会和路过的竖线贴在一起。 */
const RETRY_LOOP = { width: 10, height: 26, radius: 5 };

/**
 * 避让模式的自环：从出口出来就地折回卡片边上，表示还停在这一步就再做一次。
 * tip 是箭头尖端，rotation 是它的朝向（0 为向右）。
 */
export function getRetryLoopPath({ source, sourcePosition, error = false, jumpBack = false }: {
  source: Point;
  sourcePosition: string;
  error?: boolean;
  jumpBack?: boolean;
}) {
  const horizontal = sourcePosition === "left" || sourcePosition === "right";
  const outward = sourcePosition === "left" || sourcePosition === "top" ? -1 : 1;
  // next 往前折、做完再回来往后折，出错相反，同一张卡片上的几个自环互相错开。
  const turn = (error === jumpBack ? -1 : 1) * RETRY_LOOP.height;
  const out = outward * RETRY_LOOP.width;
  const at = (along: number, across: number): Point =>
    horizontal ? { x: source.x + along, y: source.y + across } : { x: source.x + across, y: source.y + along };
  const tip = at(-outward * 3, turn);
  return {
    path: buildPathString([source, at(out, 0), at(out, turn), tip], RETRY_LOOP.radius),
    label: at(out, turn / 2),
    tip,
    rotation: { right: 180, left: 0, bottom: 270, top: 90 }[sourcePosition] ?? 180,
  };
}

/** 自环沿节点外侧绕行，标签固定在外侧横/竖段，避免被节点遮挡。 */
export function getSelfLoopPath({
  source, target, sourcePosition, bounds, error = false, jumpBack = false,
  radius = 8, offset = { x: 0, y: 0 },
}: {
  source: Point;
  target: Point;
  sourcePosition: string;
  bounds: Bounds;
  error?: boolean;
  jumpBack?: boolean;
  radius?: number;
  offset?: Point;
}) {
  const horizontal = sourcePosition === "left" || sourcePosition === "right";
  // next 与 on_error 分居两侧，JumpBack 再向外错开一条轨道。
  const margin = 20 + (jumpBack ? 20 : 0);
  const side = error ? 1 : -1;
  const displacement = horizontal ? offset.y : offset.x;
  const clearance = Math.max(18, margin + side * displacement);
  let points: Point[];
  let labelX: number;
  let labelY: number;

  if (horizontal) {
    const left = Math.min(bounds.minX, source.x, target.x) - margin;
    const right = Math.max(bounds.maxX, source.x, target.x) + margin;
    const sourceOuter = sourcePosition === "right" ? right : left;
    const targetOuter = sourcePosition === "right" ? left : right;
    labelY = error ? bounds.maxY + clearance : bounds.minY - clearance;
    labelX = Math.max(left + 16, Math.min(right - 16,
      (bounds.minX + bounds.maxX) / 2 + offset.x));
    points = [source, { x: sourceOuter, y: source.y },
      { x: sourceOuter, y: labelY }, { x: targetOuter, y: labelY },
      { x: targetOuter, y: target.y }, target];
  } else {
    const top = Math.min(bounds.minY, source.y, target.y) - margin;
    const bottom = Math.max(bounds.maxY, source.y, target.y) + margin;
    const sourceOuter = sourcePosition === "bottom" ? bottom : top;
    const targetOuter = sourcePosition === "bottom" ? top : bottom;
    labelX = error ? bounds.maxX + clearance : bounds.minX - clearance;
    labelY = Math.max(top + 16, Math.min(bottom - 16,
      (bounds.minY + bounds.maxY) / 2 + offset.y));
    points = [source, { x: source.x, y: sourceOuter },
      { x: labelX, y: sourceOuter }, { x: labelX, y: targetOuter },
      { x: target.x, y: targetOuter }, target];
  }

  return { path: buildPathString(points, radius), labelX, labelY, points };
}
