import { countBy, minBy } from "lodash";
import { pushTo } from "../collections";
import { findBundles } from "./bundles";
import { CoarseRouter } from "./coarseRouter";
import { assignLanes } from "./laneAssigner";
import { ObstacleIndex } from "./obstacleIndex";
import { stepTowards } from "./path";
import { boxAround, type CoarseRoute, type NettedRequest, type Point, type RoutedEdge, type RouteObstacle, type RouteRequest } from "./types";

/** 序号离主干分叉处的距离。 */
const LABEL_OFFSET = 16;
/** 序号离箭头尖端的距离。 */
const ARRIVAL_OFFSET = 22;
/** 序号圆圈的半径。 */
const LABEL_RADIUS = 8;

/**
 * 整图正交走线：不穿过卡片，同一出口或同一入口的线共用主干，
 * 不相关的线分到不同车道，并按交叉最少排序。
 */
export function routeEdges(
  obstacles: RouteObstacle[],
  edges: RouteRequest[],
  maxSpan = Infinity,
): Map<string, RoutedEdge> {
  const steps = routeEdgesInSteps(new ObstacleIndex(obstacles), edges, maxSpan);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** 与 routeEdges 相同，但算一小步就让出一次，供大图分片执行。 */
export function* routeEdgesInSteps(
  index: ObstacleIndex,
  edges: RouteRequest[],
  maxSpan: number,
): Generator<void, Map<string, RoutedEdge>> {
  const result = new Map<string, RoutedEdge>();
  const active: RouteRequest[] = [];
  for (const edge of edges) {
    if (edgeSpan(edge) > maxSpan) result.set(edge.id, collapsedRoute(edge));
    else active.push(edge);
  }
  // 只对实际画完整线路的边算共用主干，避免其余来源收起后剩余单条边误隐藏序号。
  const bundles = findBundles(active);
  const visible: NettedRequest[] = active.map((edge) => withNets(edge, bundles.get(edge.id)));
  // 先排短线，长线随后沿已有主干走。
  visible.sort((a, b) => edgeSpan(a) - edgeSpan(b));

  const router = new CoarseRouter(index, countBy(visible.flatMap((edge) => [edge.sourceNet, edge.targetNet])));
  const routes: CoarseRoute[] = [];
  for (const edge of visible) {
    routes.push(router.route(edge));
    yield;
  }
  // 先排的线看不到后排的线，全部排完后逐条拆开重排一遍。
  for (let i = 0; i < routes.length; i++) {
    if (routes[i].blocked) continue;
    router.remove(routes[i]);
    routes[i] = router.route(visible[i]);
    yield;
  }
  yield* assignLanes(routes.filter(({ blocked }) => !blocked), index);

  const arrivals = countBy(edges, entranceOf);
  // 出口或入口相同的线才会叠着走。
  const byEnd = new Map<string, CoarseRoute[]>();
  for (const route of routes) for (const end of endsOf(route.request)) pushTo(byEnd, end, route);
  for (const route of routes) {
    const { request } = route;
    const label = arrivals[entranceOf(request)] === 1
      ? arrivalPoint(route)
      : branchPoint(route, endsOf(request).flatMap((end) => byEnd.get(end) ?? []), index);
    result.set(request.id, toRoutedEdge(route, label, bundles.has(request.id)));
  }
  return result;
}

/** 不管别的线，单独为一条线找路。 */
export function routeAlone(index: ObstacleIndex, edge: RouteRequest): RoutedEdge {
  const route = new CoarseRouter(index, {}).route(withNets(edge));
  return toRoutedEdge(route, arrivalPoint(route), false);
}

/** 收起的线：只记两端。 */
export const collapsedRoute = ({ source, target }: RouteRequest): RoutedEdge => ({
  points: [source, target],
  label: source,
  trunk: "source",
  isBundled: false,
  collapsed: true,
});

/** 这条走线是不是从现在的出口到现在的入口；拖动中、端点换了方向时会对不上。 */
export function isConnecting({ points }: RoutedEdge, { source, target }: RouteRequest): boolean {
  const isNear = (a: Point, b: Point) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
  return isNear(points[0], source) && isNear(points[points.length - 1], target);
}

export const edgeSpan = ({ source, target }: RouteRequest) =>
  Math.abs(source.x - target.x) + Math.abs(source.y - target.y);

/** 同一端点、同一种类的线归一根主干；与别的出口合用时用合用的那根。 */
const withNets = (edge: RouteRequest, bundle?: string): NettedRequest => ({
  ...edge,
  sourceNet: `from\n${bundle ?? `${edge.sourcePort}\n${edge.kind}`}`,
  targetNet: `to\n${edge.targetPort}\n${edge.kind}`,
});

/** 不分种类，到同一处的都算进同一个入口；出口也一样。 */
const entranceOf = ({ target }: RouteRequest) => `to ${target.x}|${target.y}`;
const endsOf = (request: RouteRequest) => [`from ${request.source.x}|${request.source.y}`, entranceOf(request)];

const toRoutedEdge = (route: CoarseRoute, label: Point, isBundled: boolean): RoutedEdge => ({
  points: route.points,
  label,
  trunk: route.trunk,
  isBundled,
  collapsed: false,
});

/** 序号贴着箭头放，挨着它说明的那张卡片，不用顺着线找。 */
const arrivalPoint = ({ points }: CoarseRoute) =>
  stepTowards(points[points.length - 1], points[points.length - 2], ARRIVAL_OFFSET);

/**
 * 序号放在分叉处旁边：汇入主干之前，或离开主干之后。
 * 这一边叠着别的颜色的线时，看着像在给那条线标号，另一边更清楚就放到另一边。
 */
function branchPoint({ points, handoff, trunk, request }: CoarseRoute, neighbors: CoarseRoute[], index: ObstacleIndex): Point {
  if (points.length <= 2) {
    const [a, b] = [points[0], points[points.length - 1]];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  /** 自己独有 0，只叠着同色的 1，叠着别的颜色 2，碰到卡片 3。 */
  const confusion = (point: Point) => {
    if (index.query(boxAround(point, point, LABEL_RADIUS)).length) return 3;
    const kinds = neighbors.filter((route) => route.request !== request && isOnRoute(point, route)).map((route) => route.request.kind);
    if (!kinds.length) return 0;
    return kinds.every((kind) => kind === request.kind) ? 1 : 2;
  };
  const [before, after] = [handoff - 1, handoff + 1].map((i) => stepTowards(points[handoff], points[i], LABEL_OFFSET));
  return minBy(trunk === "source" ? [after, before] : [before, after], confusion)!;
}

const isOnRoute = ({ x, y }: Point, { points }: CoarseRoute) =>
  points.some((a, i) => {
    const b = points[i + 1];
    return b && x > Math.min(a.x, b.x) - 1 && x < Math.max(a.x, b.x) + 1 && y > Math.min(a.y, b.y) - 1 && y < Math.max(a.y, b.y) + 1;
  });
