import { isHorizontalSide, outwardSign, type Point, type Side } from "./types";

const EPSILON = 1e-6;
/** 半径为 r 的直角圆角（二次贝塞尔）长度约为 1.6232r，比折线短 0.3768r。 */
const CORNER_SAVING = 0.3768;

/** 把折点连成带圆角的 SVG 路径，同时给出路径长度。 */
export function buildRoutePath(points: Point[], cornerRadius: number): { path: string; length: number } {
  if (points.length === 0) return { path: "", length: 0 };
  let path = `M ${points[0].x} ${points[0].y}`;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const current = points[i];
    const next = points[i + 1];
    const before = Math.hypot(current.x - previous.x, current.y - previous.y);
    length += before;
    const after = next ? Math.hypot(next.x - current.x, next.y - current.y) : 0;
    if (!next || before < EPSILON || after < EPSILON) {
      path += ` L ${current.x} ${current.y}`;
      continue;
    }
    const r = Math.min(cornerRadius, before / 2, after / 2);
    const startX = current.x - ((current.x - previous.x) / before) * r;
    const startY = current.y - ((current.y - previous.y) / before) * r;
    const endX = current.x + ((next.x - current.x) / after) * r;
    const endY = current.y + ((next.y - current.y) / after) * r;
    path += ` L ${startX} ${startY} Q ${current.x} ${current.y} ${endX} ${endY}`;
    length -= CORNER_SAVING * r;
  }
  return { path, length };
}

export const buildPathString = (points: Point[], cornerRadius: number): string =>
  buildRoutePath(points, cornerRadius).path;

/** 收起的线：两端各画一小截逐渐断开的短桩，表示还有连线去往远处。 */
export function buildStubPath(source: Point, sourceSide: Side, target: Point, targetSide: Side): string {
  const stub = ({ x, y }: Point, side: Side) => {
    const horizontal = isHorizontalSide(side);
    const sign = outwardSign(side);
    const at = (distance: number) =>
      horizontal ? `${x + sign * distance} ${y}` : `${x} ${y + sign * distance}`;
    return `M ${at(0)} L ${at(14)} M ${at(18)} L ${at(22)} M ${at(26)} L ${at(28)}`;
  };
  return `${stub(source, sourceSide)} ${stub(target, targetSide)}`;
}
