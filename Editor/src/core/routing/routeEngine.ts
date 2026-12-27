import { isEqual } from "lodash";
import { ObstacleIndex } from "./obstacleIndex";
import { collapsedRoute, edgeSpan, isConnecting, routeAlone, routeEdgesInSteps } from "./routeGraph";
import type { RoutedEdge, RouteObstacle, RouteRequest } from "./types";

/** 先一口气算这么久，多数图当场就算完、画面不闪；算不完的分片接着算，不卡住界面。 */
const FIRST_SLICE_MS = 40;
const SLICE_MS = 8;
/** 展开收起的线时，超过该跨度不再绕行：沿途早已不在同一屏内，寻路又很慢。 */
const EXPAND_MAX_SPAN = 8000;

type RouteEngineInput = {
  obstacles: RouteObstacle[];
  edges: RouteRequest[];
  /** 超过该跨度的线只画两端短桩。 */
  maxSpan?: number;
};

/**
 * 保存整图走线结果，并在变化时通知对应的边。
 *
 * 卡片或连线变化时由画布调 update 整图重排。拖动时只用 moveObstacles 更新卡片位置，
 * 端点对不上的线先用 routeLive 单独画，再由 markStale 请画布安排整图重排。
 */
export class RouteEngine {
  private routes = new Map<string, RoutedEdge>();
  private readonly listeners = new Set<() => void>();
  private staleHandler: (() => void) | null = null;
  private index = new ObstacleIndex([]);
  private maxSpan = Infinity;
  /** 正在算的那次整图重排；新的调用会取代它。 */
  private running: ReturnType<typeof routeEdgesInSteps> | null = null;
  /** 重排途中报上来的端点对不上的线，等结果出来再核对。 */
  private readonly reported = new Map<string, RouteRequest>();
  /** 每次整图重排加一，展开的线据此重新绕行。 */
  version = 0;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getRoute = (edgeId: string): RoutedEdge | undefined => this.routes.get(edgeId);

  /** 按当前画布重算全部走线。新的调用会取代未完成的旧计算。 */
  update({ obstacles, edges, maxSpan = Infinity }: RouteEngineInput) {
    this.maxSpan = maxSpan;
    this.index = new ObstacleIndex(obstacles);
    const steps = (this.running = routeEdgesInSteps(this.index, edges, maxSpan));
    const run = (budget: number) => {
      const deadline = performance.now() + budget;
      while (this.running === steps) {
        const { done, value } = steps.next();
        if (done) this.commit(value);
        else if (performance.now() >= deadline) {
          setTimeout(run, 0, SLICE_MS);
          return;
        }
      }
    };
    run(FIRST_SLICE_MS);
  }

  /** 某条线的端点与整图结果对不上时调用，由画布决定何时重排；正在重排时不打断。 */
  markStale(edge: RouteRequest) {
    if (this.running) this.reported.set(edge.id, edge);
    else this.staleHandler?.();
  }

  onStale(handler: () => void) {
    this.staleHandler = handler;
    return () => {
      if (this.staleHandler === handler) this.staleHandler = null;
    };
  }

  /** 和上次重排时相比，哪些卡片换了位置；isReplaced 表示过半卡片都换了，多半是切换了文件或重新排版。 */
  compare(obstacles: RouteObstacle[]): { moved: RouteObstacle[]; isReplaced: boolean } {
    const { byId, cards } = this.index;
    const known = obstacles.filter(({ id }) => byId.has(id));
    const moved = known.filter(({ id, minX, minY }) => byId.get(id)!.minX !== minX || byId.get(id)!.minY !== minY);
    return { moved, isReplaced: known.length - moved.length < cards.length / 2 };
  }

  /** 拖动过程中只更新被移动卡片的位置，整图走线等松手后再算。 */
  moveObstacles(moved: RouteObstacle[]) {
    this.cancel();
    const byId = new Map(moved.map((box) => [box.id, box]));
    this.index = new ObstacleIndex(this.index.cards.map((card) => byId.get(card.id) ?? card));
  }

  /** 单独为一条线找路，用于拖动中端点与整图结果对不上的线。 */
  routeLive(edge: RouteRequest): RoutedEdge {
    return edgeSpan(edge) > this.maxSpan ? collapsedRoute(edge) : routeAlone(this.index, edge);
  }

  /** 展开一条收起的线；跨度过大时返回 null。 */
  expand(edge: RouteRequest): RoutedEdge | null {
    return edgeSpan(edge) > EXPAND_MAX_SPAN ? null : routeAlone(this.index, edge);
  }

  clear() {
    this.cancel();
    this.index = new ObstacleIndex([]);
    if (!this.routes.size) return;
    this.routes = new Map();
    this.notify();
  }

  private cancel() {
    this.running = null;
    this.reported.clear();
  }

  private commit(next: Map<string, RoutedEdge>) {
    // 没变的线沿用旧对象，对应的边不会重渲染。
    for (const [id, route] of next) {
      const previous = this.routes.get(id);
      if (previous && isEqual(previous, route)) next.set(id, previous);
    }
    this.routes = next;
    this.version++;
    this.running = null;
    const reported = [...this.reported.values()];
    this.reported.clear();
    this.notify();
    // 途中又变了端点的线，新结果和旧的一样时不会重渲染，也就不会再报一次，所以在这里核对。
    const isStale = reported.some((edge) => {
      const route = this.routes.get(edge.id);
      return !route || !isConnecting(route, edge);
    });
    if (isStale) this.staleHandler?.();
  }

  private notify() {
    for (const listener of [...this.listeners]) listener();
  }
}
