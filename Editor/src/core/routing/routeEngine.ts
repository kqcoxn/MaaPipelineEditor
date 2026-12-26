import { CoarseRouter } from "./coarseRouter";
import {
  collapsedRoute,
  edgeSpan,
  routeEdgesInSteps,
  toRoutedEdge,
  type RouteRequest,
} from "./index";
import { ObstacleIndex } from "./obstacleIndex";
import type { RoutedEdge, RouteObstacle } from "./types";

/** 不超过该数量时一次算完，超过则分片计算，不卡住界面。 */
const SYNC_EDGE_LIMIT = 400;
const SLICE_MS = 8;
/** 展开收起的线时，超过该跨度不再绕行：沿途早已不在同一屏内，寻路又很慢。 */
const EXPAND_MAX_SPAN = 8000;

type RouteEngineInput = {
  obstacles: RouteObstacle[];
  edges: RouteRequest[];
  /** 超过该跨度的线只画两端短桩。 */
  maxSpan?: number;
};

/** 保存整图走线结果，并在变化时通知对应的边。 */
export class RouteEngine {
  private routes = new Map<string, RoutedEdge>();
  private readonly listeners = new Set<() => void>();
  private staleHandler: (() => void) | null = null;
  private busy = false;
  private index: ObstacleIndex | null = null;
  private job = 0;
  /** 每次整图重排加一，展开的线据此重新绕行。 */
  version = 0;
  private isCollapsed: (edge: RouteRequest) => boolean = () => false;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getRoute = (edgeId: string): RoutedEdge | undefined => this.routes.get(edgeId);

  /** 按当前画布重算全部走线。新的调用会取代未完成的旧计算。 */
  update({ obstacles, edges, maxSpan = Infinity }: RouteEngineInput) {
    const job = ++this.job;
    this.isCollapsed = (edge) => edgeSpan(edge) > maxSpan;
    this.index = new ObstacleIndex(obstacles);
    const steps = routeEdgesInSteps(this.index, edges, this.isCollapsed);
    this.busy = true;
    if (edges.length <= SYNC_EDGE_LIMIT) {
      let step = steps.next();
      while (!step.done) step = steps.next();
      this.commit(step.value);
      return;
    }
    const run = () => {
      if (job !== this.job) return;
      const deadline = performance.now() + SLICE_MS;
      do {
        const step = steps.next();
        if (step.done) {
          this.commit(step.value);
          return;
        }
      } while (performance.now() < deadline);
      setTimeout(run);
    };
    run();
  }

  /** 某条线的端点与整图结果对不上时调用，由画布决定何时重排。 */
  markStale() {
    // 正在重排时不打断，结果出来后对不上的线会再次报告。
    if (!this.busy) this.staleHandler?.();
  }

  onStale(handler: () => void) {
    this.staleHandler = handler;
    return () => {
      if (this.staleHandler === handler) this.staleHandler = null;
    };
  }

  /** 拖动过程中只更新被移动卡片的位置，整图走线等松手后再算。 */
  moveObstacles(moved: RouteObstacle[]) {
    this.job++;
    this.busy = false;
    for (const box of moved) this.index?.move(box);
  }

  get obstacleCount(): number {
    return this.index?.boxes.length ?? 0;
  }

  getObstacle(id: string): RouteObstacle | undefined {
    const position = this.index?.indexById.get(id);
    return position === undefined ? undefined : this.index?.boxes[position];
  }

  /** 单独为一条线找路，用于拖动中端点与整图结果对不上的线。 */
  routeLive(edge: RouteRequest): RoutedEdge {
    return this.isCollapsed(edge) ? collapsedRoute(edge) : this.routeAlone(edge);
  }

  /** 展开一条收起的线；跨度过大时返回 null。 */
  expand(edge: RouteRequest): RoutedEdge | null {
    return edgeSpan(edge) > EXPAND_MAX_SPAN ? null : this.routeAlone(edge);
  }

  private routeAlone(edge: RouteRequest): RoutedEdge {
    const router = new CoarseRouter(this.index ?? new ObstacleIndex([]), new Map(), new Map());
    return toRoutedEdge(router.route(edge), true);
  }

  clear() {
    this.job++;
    this.busy = false;
    this.index = null;
    if (!this.routes.size) return;
    this.routes = new Map();
    this.notify();
  }

  private commit(next: Map<string, RoutedEdge>) {
    // 没变的线沿用旧对象，对应的边不会重渲染。
    for (const [id, route] of next) {
      const previous = this.routes.get(id);
      if (previous && isSameRoute(previous, route)) next.set(id, previous);
    }
    this.routes = next;
    this.version++;
    this.busy = false;
    this.notify();
  }

  private notify() {
    for (const listener of [...this.listeners]) listener();
  }
}

function isSameRoute(a: RoutedEdge, b: RoutedEdge): boolean {
  return (
    a.collapsed === b.collapsed &&
    a.shared === b.shared &&
    a.isOnlyArrival === b.isOnlyArrival &&
    a.trunk === b.trunk &&
    a.points.length === b.points.length &&
    a.points.every((point, i) => point.x === b.points[i].x && point.y === b.points[i].y)
  );
}
