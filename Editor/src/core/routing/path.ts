import { moveOut, type Point, type Side } from "./types";

/** 箭头指向卡片这一边时，要从向右转多少度。 */
export const ARROW_ROTATION: Record<Side, number> = { left: 0, top: 90, right: 180, bottom: 270 };

const EPSILON = 1e-6;
/** 半径为 r 的直角圆角（二次贝塞尔）长度约为 1.6232r，比折线短 0.3768r。 */
const CORNER_SAVING = 0.3768;

/** SVG 路径里一个点的写法。 */
export const xy = ({ x, y }: Point) => `${x} ${y}`;

/** 从一点朝另一点走一小段，最多走到中间。 */
export function stepTowards(from: Point, to: Point, distance: number): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const offset = Math.min(distance, length / 2);
  return { x: from.x + ((to.x - from.x) / length) * offset, y: from.y + ((to.y - from.y) / length) * offset };
}

/** 把折点连成带圆角的 SVG 路径，同时给出路径长度。 */
export function buildRoutePath(points: Point[], cornerRadius: number): { path: string; length: number } {
  let path = points.length ? `M ${xy(points[0])}` : "";
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const [previous, current, next] = [points[i - 1], points[i], points[i + 1]];
    const before = Math.hypot(current.x - previous.x, current.y - previous.y);
    const after = next ? Math.hypot(next.x - current.x, next.y - current.y) : 0;
    length += before;
    if (before < EPSILON || after < EPSILON) {
      path += ` L ${xy(current)}`;
      continue;
    }
    const radius = Math.min(cornerRadius, before / 2, after / 2);
    path += ` L ${xy(stepTowards(current, previous, radius))} Q ${xy(current)} ${xy(stepTowards(current, next, radius))}`;
    length -= CORNER_SAVING * radius;
  }
  return { path, length };
}

/** 收起的线：两端各画一小截逐渐断开的短桩，表示还有连线去往远处。 */
export function buildStubPath(source: Point, sourceSide: Side, target: Point, targetSide: Side): string {
  const stub = (point: Point, side: Side) => {
    const at = (distance: number) => xy(moveOut(point, side, distance));
    return `M ${at(0)} L ${at(14)} M ${at(18)} L ${at(22)} M ${at(26)} L ${at(28)}`;
  };
  return `${stub(source, sourceSide)} ${stub(target, targetSide)}`;
}
