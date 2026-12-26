import { CoarseRouter } from "./coarseRouter";
import { bundleKeys } from "./bundles";
import { assignLanes } from "./laneAssigner";
import { ObstacleIndex } from "./obstacleIndex";
import type { CoarseRoute, Point, RoutedEdge, RouteObstacle, RouteRequest } from "./types";

export type { Point, RoutedEdge, RouteObstacle, RouteRequest, Side } from "./types";

/** 超过该节点数按大图处理：只渲染视口内的节点，远距离连线收成短桩。 */
export const LARGE_GRAPH_NODE_COUNT = 300;
/** 大图里超过该跨度（约一屏半）的连线平时只画两端短桩。 */
const LARGE_GRAPH_MAX_SPAN = 2500;

/** 标签离主干分叉处的距离。 */
const LABEL_OFFSET = 16;
/** 标签离箭头尖端的距离。 */
const ARRIVAL_OFFSET = 22;
/** 先排的线看不到后排的线，拆开重排的轮数。 */
const REROUTE_ROUNDS = 1;

/**
 * 整图正交走线：不穿过卡片，同一出口或同一入口的线共用主干，
 * 不相关的线分到不同车道，并按交叉最少排序。
 */
export function routeEdges(
  obstacles: RouteObstacle[],
  edges: RouteRequest[],
  maxSpan = Infinity,
): Map<string, RoutedEdge> {
  const steps = routeEdgesInSteps(
    new ObstacleIndex(obstacles),
    edges,
    (edge) => edgeSpan(edge) > maxSpan,
  );
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** 与 routeEdges 相同，但每排一条线就让出一次，供大图分片执行。 */
export function* routeEdgesInSteps(
  index: ObstacleIndex,
  edges: RouteRequest[],
  isCollapsed: (edge: RouteRequest) => boolean,
): Generator<void, Map<string, RoutedEdge>> {
  const result = new Map<string, RoutedEdge>();
  const bySource = new Map<string, number>();
  const byTarget = new Map<string, number>();
  /** 每个入口一共到了几条线，不分颜色 */
  const arrivals = new Map<string, number>();
  const visible: RouteRequest[] = [];
  const bundles = bundleKeys(edges);
  for (const request of edges) {
    arrivals.set(entranceOf(request), (arrivals.get(entranceOf(request)) ?? 0) + 1);
    if (isCollapsed(request)) {
      result.set(request.id, collapsedRoute(request));
      continue;
    }
    const edge = { ...request, sourceKey: bundles.get(request.id) ?? request.sourceKey };
    visible.push(edge);
    bySource.set(edge.sourceKey, (bySource.get(edge.sourceKey) ?? 0) + 1);
    byTarget.set(edge.targetKey, (byTarget.get(edge.targetKey) ?? 0) + 1);
  }

  const router = new CoarseRouter(index, bySource, byTarget);
  // 先排短线，长线随后沿已有主干走。
  visible.sort((a, b) => edgeSpan(a) - edgeSpan(b));
  const routes: CoarseRoute[] = [];
  for (const edge of visible) {
    routes.push(router.route(edge));
    yield;
  }
  for (let round = 0; round < REROUTE_ROUNDS; round++) {
    for (let i = 0; i < visible.length; i++) {
      const edge = visible[i];
      if (routes[i].blocked) continue;
      router.remove(routes[i]);
      routes[i] = router.route(edge);
      yield;
    }
  }
  assignLanes(routes.filter(({ blocked }) => !blocked), index);
  for (const route of routes) {
    const { id } = route.request;
    result.set(id, { ...toRoutedEdge(route, arrivals.get(entranceOf(route.request)) === 1), shared: bundles.has(id) });
  }
  return result;
}

/** 这么多张卡片的图里，多长的线平时会画完整。 */
export const maxSpanOf = (cardCount: number) => (cardCount > LARGE_GRAPH_NODE_COUNT ? LARGE_GRAPH_MAX_SPAN : Infinity);

const entranceOf = ({ target }: RouteRequest) => `${target.x}|${target.y}`;

export const edgeSpan = ({ source, target }: RouteRequest) =>
  Math.abs(source.x - target.x) + Math.abs(source.y - target.y);

export const collapsedRoute = ({ source, target }: RouteRequest): RoutedEdge => ({
  points: [source, target],
  label: source,
  trunk: "source",
  shared: false,
  isOnlyArrival: false,
  collapsed: true,
});

export const toRoutedEdge = (route: CoarseRoute, isOnlyArrival: boolean): RoutedEdge => ({
  points: route.points,
  label: isOnlyArrival ? arrivalPoint(route) : labelPoint(route),
  trunk: route.trunk,
  shared: false,
  isOnlyArrival,
  collapsed: false,
});

/** 序号贴着箭头放，挨着它说明的那张卡片，不用顺着线找。 */
function arrivalPoint({ points }: CoarseRoute): Point {
  const [from, to] = [points[points.length - 2], points[points.length - 1]];
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const offset = Math.min(ARRIVAL_OFFSET, length / 2);
  return { x: to.x - ((to.x - from.x) / length) * offset, y: to.y - ((to.y - from.y) / length) * offset };
}

/** 标签放在这条线独有的一段上：汇入主干之前，或离开主干之后。 */
function labelPoint({ points, handoff, trunk }: CoarseRoute): Point {
  if (points.length <= 2) {
    const [a, b] = [points[0], points[points.length - 1]];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  const corner = points[handoff];
  const towards = trunk === "source" ? points[handoff + 1] : points[handoff - 1];
  const dx = towards.x - corner.x;
  const dy = towards.y - corner.y;
  const length = Math.hypot(dx, dy) || 1;
  const offset = Math.min(LABEL_OFFSET, length / 2);
  return { x: corner.x + (dx / length) * offset, y: corner.y + (dy / length) * offset };
}
