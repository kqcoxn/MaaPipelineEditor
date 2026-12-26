import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useStoreApi, type ReactFlowState } from "@xyflow/react";

import { maxSpanOf, type RouteRequest, type RoutedEdge, type RouteObstacle, type Side } from "@/core/routing";
import { RouteEngine } from "@/core/routing/routeEngine";
import { NodeTypeEnum } from "./nodes/constants";

/** 整图走线的最短间隔；上一次越慢，间隔越长，避免连续变化时占满主线程。 */
const MIN_INTERVAL_MS = 60;
const INTERVAL_PER_COST = 4;
/** 端点变化（例如切换端点方向）后重排整图的等待时间。 */
const REFRESH_DELAY_MS = 60;

export const EdgeRoutingContext = createContext<RouteEngine | null>(null);

type EdgeEnds = {
  id: string;
  source: string;
  target: string;
  sourceHandleId?: string | null;
  targetHandleId?: string | null;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: string;
  targetPosition: string;
};

/** 同一端点、同一颜色的线才共用主干，不同类型的线并在一起会看不清颜色。 */
const toRouteInput = (edge: EdgeEnds): RouteRequest => ({
  id: edge.id,
  sourceId: edge.source,
  targetId: edge.target,
  sourceKey: `${edge.source}\u0000${edge.sourceHandleId}\u0000${edge.targetHandleId}`,
  targetKey: `${edge.target}\u0000${edge.targetHandleId}\u0000${edge.sourceHandleId}`,
  source: { x: edge.sourceX, y: edge.sourceY },
  target: { x: edge.targetX, y: edge.targetY },
  sourceSide: edge.sourcePosition as Side,
  targetSide: edge.targetPosition as Side,
});

type InternalNode = ReturnType<ReactFlowState["nodeLookup"]["get"]>;

function toObstacle(node: NonNullable<InternalNode>): RouteObstacle | null {
  // 分组只是容器，便签只是注释，都不挡线。
  if (node.hidden || node.type === NodeTypeEnum.Group || node.type === NodeTypeEnum.Sticker) return null;
  const { width, height } = node.measured;
  if (!width || !height) return null;
  const { x, y } = node.internals.positionAbsolute;
  return { id: node.id, minX: x, minY: y, maxX: x + width, maxY: y + height };
}

/** 与 React Flow 计算边端点的方式一致：取端点外缘中点。 */
function handlePoint(node: InternalNode, type: "source" | "target", handleId?: string | null) {
  const handle = node?.internals.handleBounds?.[type]?.find((item) => item.id === handleId);
  if (!node || !handle) return null;
  const x = node.internals.positionAbsolute.x + handle.x;
  const y = node.internals.positionAbsolute.y + handle.y;
  switch (handle.position) {
    case "left":
      return { x, y: y + handle.height / 2, position: handle.position };
    case "right":
      return { x: x + handle.width, y: y + handle.height / 2, position: handle.position };
    case "top":
      return { x: x + handle.width / 2, y, position: handle.position };
    default:
      return { x: x + handle.width / 2, y: y + handle.height, position: handle.position };
  }
}

function collectEdges({ edges, nodeLookup }: ReactFlowState): RouteRequest[] {
  return edges.flatMap((edge) => {
    // 自环沿卡片外侧单独绘制。
    if (edge.hidden || edge.source === edge.target) return [];
    const source = handlePoint(nodeLookup.get(edge.source), "source", edge.sourceHandle);
    const target = handlePoint(nodeLookup.get(edge.target), "target", edge.targetHandle);
    if (!source || !target) return [];
    return [
      toRouteInput({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandleId: edge.sourceHandle,
        targetHandleId: edge.targetHandle,
        sourceX: source.x,
        sourceY: source.y,
        targetX: target.x,
        targetY: target.y,
        sourcePosition: source.position,
        targetPosition: target.position,
      }),
    ];
  });
}

/**
 * 挂在画布内部，跟随节点和连线变化重算走线。
 * 几何数据取自 React Flow 实际显示的节点，因此与画面始终一致。
 */
export function EdgeRouteMonitor({
  enabled,
  revision,
}: {
  enabled: boolean;
  /** 节点位置、尺寸或连线变化时改变。 */
  revision: string;
}) {
  const engine = useContext(EdgeRoutingContext);
  const store = useStoreApi();
  const nextUpdateAt = useRef(0);

  useEffect(() => {
    if (!engine) return;
    if (!enabled) {
      engine.clear();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const startedAt = performance.now();
      const state = store.getState();
      const obstacles: RouteObstacle[] = [];
      const moved: RouteObstacle[] = [];
      let dragging = false;
      let kept = 0;
      for (const node of state.nodeLookup.values()) {
        dragging ||= !!node.dragging;
        const obstacle = toObstacle(node);
        if (!obstacle) continue;
        obstacles.push(obstacle);
        const known = engine.getObstacle(node.id);
        if (!known) continue;
        if (known.minX === obstacle.minX && known.minY === obstacle.minY) kept++;
        else moved.push(obstacle);
      }
      if (dragging) {
        engine.moveObstacles(moved);
        return;
      }
      // 过半卡片换了位置，说明切换了文件或重新排版，旧位置算出的线全是错的，不能等。
      const replaced = kept < engine.obstacleCount / 2;
      if (startedAt < nextUpdateAt.current && !replaced) {
        clearTimeout(timer);
        timer = setTimeout(update, nextUpdateAt.current - startedAt);
        return;
      }
      engine.update({
        obstacles,
        edges: collectEdges(state),
        maxSpan: maxSpanOf(obstacles.length),
      });
      const finishedAt = performance.now();
      nextUpdateAt.current =
        finishedAt + Math.max(MIN_INTERVAL_MS, (finishedAt - startedAt) * INTERVAL_PER_COST);
    };
    update();
    const release = engine.onStale(() => {
      clearTimeout(timer);
      timer = setTimeout(update, REFRESH_DELAY_MS);
    });
    return () => {
      release();
      clearTimeout(timer);
    };
  }, [enabled, engine, revision, store]);

  return null;
}

const NEVER = () => () => undefined;

/** 取一条线的走线；端点与整图结果对不上时（拖动中、端点换方向）临时单独计算。 */
export function useEdgeRoute(
  edge: EdgeEnds,
  enabled: boolean,
  /** 平时收起的线，此时需要画完整。 */
  expanded: boolean,
): RoutedEdge | null {
  const engine = useContext(EdgeRoutingContext);
  const active = enabled ? engine : null;
  const route = useSyncExternalStore(active?.subscribe ?? NEVER, () => active?.getRoute(edge.id));

  const { id, source, target, sourceHandleId, targetHandleId } = edge;
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = edge;
  const input = useMemo(
    () =>
      toRouteInput({
        id, source, target, sourceHandleId, targetHandleId,
        sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
      }),
    [id, source, target, sourceHandleId, targetHandleId, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition],
  );
  const matches = !!route && startsAndEndsAt(route, input);
  const live = useMemo(
    () => (active && !matches ? active.routeLive(input) : null),
    [active, input, matches],
  );
  useEffect(() => {
    if (active && !matches) active.markStale();
  }, [active, matches, input, route]);

  const current = matches ? route : live;
  // 收起的线只记两端，整图重排后内容不变；展开时要另外跟着重排，否则会留在旧位置穿过卡片。
  const version = useSyncExternalStore(active?.subscribe ?? NEVER, () => (expanded ? active?.version : undefined));
  const full = useMemo(
    () => (active && version !== undefined && current?.collapsed ? active.expand(input) : null),
    [active, current, input, version],
  );
  return full ?? current;
}

function startsAndEndsAt({ points }: RoutedEdge, { source, target }: RouteRequest): boolean {
  const first = points[0];
  const last = points[points.length - 1];
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  return (
    near(first.x, source.x) && near(first.y, source.y) &&
    near(last.x, target.x) && near(last.y, target.y)
  );
}
