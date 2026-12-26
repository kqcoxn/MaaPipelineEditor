/** 正交走线的公共类型。算法只依赖几何数据，不读取画布状态。 */

export type Point = { x: number; y: number };

export type Side = "left" | "right" | "top" | "bottom";

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export type RouteObstacle = Box & { id: string };

export type RouteRequest = {
  id: string;
  sourceId: string;
  targetId: string;
  /** 出口标识（节点 + 端点）。同一出口的线可以共用主干。 */
  sourceKey: string;
  /** 入口标识（节点 + 端点）。同一入口的线可以共用主干。 */
  targetKey: string;
  source: Point;
  target: Point;
  sourceSide: Side;
  targetSide: Side;
};

/** 线段归属：主干只允许同一出口或同一入口的线共用。 */
export type NetKind = "source" | "target";

export type RoutedEdge = {
  points: Point[];
  /** 序号标签放在主干分叉处，避免多条线的标签叠在一起。 */
  label: Point;
  /** 这条线主要并入哪一侧的主干。 */
  trunk: NetKind;
  /** 与去向相同的其他出口合用主干。 */
  shared: boolean;
  /** 没有别的线进同一个入口。 */
  isOnlyArrival: boolean;
  /** 跨度太大，平时只画两端短桩。 */
  collapsed: boolean;
};

export type CoarseRoute = {
  request: RouteRequest;
  points: Point[];
  /** 与 points 的线段一一对应。 */
  nets: string[];
  /** 从该线段起归属入口主干。 */
  handoff: number;
  trunk: NetKind;
  /** 端点被别的卡片盖住，没有路可走，只画一条示意线。 */
  blocked: boolean;
};

/** 两条线靠得比这更近，看上去就是同一条。 */
export const TOUCHING = 8;

export const isHorizontalSide = (side: Side) =>
  side === "left" || side === "right";

/** 从卡片这一侧往外走，坐标是增还是减。 */
export const outwardSign = (side: Side) => (side === "left" || side === "top" ? -1 : 1);
