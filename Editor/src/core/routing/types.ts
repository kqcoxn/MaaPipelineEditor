/** 正交走线的公共类型。算法只依赖几何数据，不读取画布状态。 */

export type Point = { x: number; y: number };

export type Side = "left" | "right" | "top" | "bottom";

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export type RouteObstacle = Box & { id: string };

export type RouteRequest = {
  id: string;
  sourceId: string;
  targetId: string;
  /** 出口、入口的标识（节点加端点）。 */
  sourcePort: string;
  targetPort: string;
  /** 线的种类，决定颜色。只有同一种类的线才共用主干，并在一起时才看得清。 */
  kind: string;
  source: Point;
  target: Point;
  sourceSide: Side;
  targetSide: Side;
};

/** 主干从哪一侧长出来：同一出口的线合用出口主干，同一入口的线合用入口主干。 */
export type TrunkSide = "source" | "target";

/** 定好归属的连线：sourceNet、targetNet 相同的线共用出口主干、入口主干。 */
export type NettedRequest = RouteRequest & { sourceNet: string; targetNet: string };

/** 画布上一条线最后的样子。 */
export type RoutedEdge = {
  points: Point[];
  /** 序号标签放在主干分叉处，避免多条线的标签叠在一起。 */
  label: Point;
  /** 这条线主要并入哪一侧的主干。 */
  trunk: TrunkSide;
  /** 与去向相同的其他出口合用主干。 */
  isBundled: boolean;
  /** 跨度太大，平时只画两端短桩。 */
  collapsed: boolean;
};

/** 寻路的结果，分车道时会移动其中的线段。 */
export type CoarseRoute = {
  request: NettedRequest;
  /** 相邻两段一横一竖交替。 */
  points: Point[];
  /** 每一段属于哪根主干，与 points 的线段一一对应。 */
  nets: string[];
  /** 从第几段起归属入口主干。 */
  handoff: number;
  trunk: TrunkSide;
  /** 端点被别的卡片盖住，没有路可走，只画一条示意线。 */
  blocked: boolean;
};

/** 线段的走向，0 横 1 竖。横竖两种线算法相同、只是坐标轴互换，所以都按走向取坐标，不各写一遍。 */
export type Direction = 0 | 1;
export const AXES = ["x", "y"] as const;
export const crosswise = (direction: Direction): Direction => (direction ? 0 : 1);
export const directionOf = (side: Side): Direction => (side === "left" || side === "right" ? 0 : 1);

/** 从卡片这一侧往外走，坐标是增还是减。 */
export const outwardSign = (side: Side) => (side === "left" || side === "top" ? -1 : 1);

/** 从端点出发、垂直于卡片这一侧往外走 distance 远的地方。 */
export function moveOut({ x, y }: Point, side: Side, distance: number): Point {
  const offset = outwardSign(side) * distance;
  return directionOf(side) ? { x, y: y + offset } : { x: x + offset, y };
}

/** 卡片 side 那条边上的一点：垂直于边的坐标取边上的，另一个照 x、y。 */
export function ontoEdge({ width, height }: { width: number; height: number }, side: Side, x: number, y: number): Point {
  if (side === "left") return { x: 0, y };
  if (side === "right") return { x: width, y };
  return { x, y: side === "top" ? 0 : height };
}

/** 一段线：position 是它在另一根轴上的位置，from、to 是沿走向从哪到哪。 */
export type Extent = { direction: Direction; position: number; from: number; to: number };

export function extentOf(a: Point, b: Point, direction: Direction = a.x === b.x ? 1 : 0): Extent {
  const [along, across] = [AXES[direction], AXES[crosswise(direction)]];
  return { direction, position: a[across], from: Math.min(a[along], b[along]), to: Math.max(a[along], b[along]) };
}

/** 把两个点围在里面、四周再各留 margin 的范围。 */
export const boxAround = (a: Point, b: Point, margin: number): Box => ({
  minX: Math.min(a.x, b.x) - margin,
  minY: Math.min(a.y, b.y) - margin,
  maxX: Math.max(a.x, b.x) + margin,
  maxY: Math.max(a.y, b.y) + margin,
});
