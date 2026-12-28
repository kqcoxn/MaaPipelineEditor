import { clamp } from "lodash";
import { ARROW_ROTATION, AXES, buildRoutePath, crosswise, directionOf, outwardSign, type Box, type Point, type Side } from "./routing";

/** 出口外侧折返的宽和高；比别的线离卡片的最近距离（routing/spacing.ts 的 CARD_MARGIN）窄，不会和路过的竖线贴在一起。 */
const RETRY_LOOP = { width: 10, height: 26, radius: 5 };

type Loop = { source: Point; sourcePosition: Side; error?: boolean; jumpBack?: boolean };

/** 按出口的朝向取坐标：along 顺着出口往外，across 垂直于它。 */
const pointBy = (side: Side, along: number, across: number): Point =>
  directionOf(side) ? { x: across, y: along } : { x: along, y: across };

/** 避让模式的自环：从出口出来就地折回卡片边上，表示还停在这一步就再做一次。 */
export function getRetryLoopPath({ source, sourcePosition, error = false, jumpBack = false }: Loop) {
  const outward = outwardSign(sourcePosition);
  // next 往前折、做完再回来往后折，出错相反，同一张卡片上的几个自环互相错开。
  const turn = (error === jumpBack ? -1 : 1) * RETRY_LOOP.height;
  const at = (along: number, across: number): Point => {
    const { x, y } = pointBy(sourcePosition, outward * along, across);
    return { x: source.x + x, y: source.y + y };
  };
  const tip = at(-3, turn);
  return {
    path: buildRoutePath([source, at(RETRY_LOOP.width, 0), at(RETRY_LOOP.width, turn), tip], RETRY_LOOP.radius).path,
    label: at(RETRY_LOOP.width, turn / 2),
    arrow: { tip, rotation: ARROW_ROTATION[sourcePosition] },
  };
}

/** 自环沿节点外侧绕行，标签固定在外侧横/竖段，避免被节点遮挡。 */
export function getSelfLoopPath({
  source, target, sourcePosition, bounds, error = false, jumpBack = false,
  radius = 8, offset = { x: 0, y: 0 },
}: Loop & { target: Point; bounds: Box; radius?: number; offset?: Point }) {
  const direction = directionOf(sourcePosition);
  const [along, across] = [AXES[direction], AXES[crosswise(direction)]];
  const [min, max] = [{ x: bounds.minX, y: bounds.minY }, { x: bounds.maxX, y: bounds.maxY }];
  const at = (a: number, b: number) => pointBy(sourcePosition, a, b);
  // next 与 on_error 分居两侧，JumpBack 再向外错开一条轨道。
  const margin = 20 + (jumpBack ? 20 : 0);
  const clearance = Math.max(18, margin + (error ? 1 : -1) * offset[across]);
  const outer = error ? max[across] + clearance : min[across] - clearance;
  const low = Math.min(min[along], source[along], target[along]) - margin;
  const high = Math.max(max[along], source[along], target[along]) + margin;
  const [start, end] = outwardSign(sourcePosition) > 0 ? [high, low] : [low, high];
  const label = at(clamp((min[along] + max[along]) / 2 + offset[along], low + 16, high - 16), outer);
  const points = [source, at(start, source[across]), at(start, outer), at(end, outer), at(end, target[across]), target];
  return { path: buildRoutePath(points, radius).path, labelX: label.x, labelY: label.y, points };
}
