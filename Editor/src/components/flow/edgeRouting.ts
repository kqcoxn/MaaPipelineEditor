import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useStoreApi, type Edge, type EdgeProps, type Position, type ReactFlowState } from "@xyflow/react";

import { isConnecting, maxSpanOf, ontoEdge, type Point, type RoutedEdge, type RouteEngine, type RouteObstacle, type RouteRequest } from "@/core/routing";
import { isSaneCoordinate } from "@/stores/flow/utils/coordinateUtils";
import { sideOf } from "./edgePaths";
import { edgeKindOf, NodeTypeEnum, type EdgeKind } from "./nodes/constants";

/** 整图走线的最短间隔；上一次越慢，间隔越长，避免连续变化时占满主线程。 */
const MIN_INTERVAL_MS = 60;
const INTERVAL_PER_COST = 4;
/** 端点变化（例如切换端点方向）后重排整图的等待时间。 */
const REFRESH_DELAY_MS = 60;

export const EdgeRoutingContext = createContext<RouteEngine | null>(null);

/** 坐标坏了的卡片和它的线不参与避让：导入时会改正，但以前存下的缓存里可能还有。 */
const isOutOfRange = ({ x, y }: Point) => !isSaneCoordinate(x) || !isSaneCoordinate(y);

/** 端点的坐标和朝向。 */
type EdgeEnd = Point & { position: Position };

const toRouteRequest = (
  edge: Pick<Edge, "id" | "source" | "target" | "sourceHandle" | "targetHandle">,
  kind: EdgeKind,
  from: EdgeEnd,
  to: EdgeEnd,
): RouteRequest => ({
  id: edge.id,
  sourceId: edge.source,
  targetId: edge.target,
  sourcePort: `${edge.source}|${edge.sourceHandle}`,
  targetPort: `${edge.target}|${edge.targetHandle}`,
  kind,
  source: { x: from.x, y: from.y },
  target: { x: to.x, y: to.y },
  sourceSide: sideOf(from.position),
  targetSide: sideOf(to.position),
});

type InternalNode = ReturnType<ReactFlowState["nodeLookup"]["get"]>;

function toObstacle(node: NonNullable<InternalNode>): RouteObstacle | null {
  // 分组只是容器，便签只是注释，都不挡线。
  if (node.hidden || node.type === NodeTypeEnum.Group || node.type === NodeTypeEnum.Sticker) return null;
  const { width, height } = node.measured;
  if (!width || !height || isOutOfRange(node.internals.positionAbsolute)) return null;
  const { x, y } = node.internals.positionAbsolute;
  return { id: node.id, minX: x, minY: y, maxX: x + width, maxY: y + height };
}

/** 画布上挡线的卡片，以及有没有卡片正在被拖动。 */
function readObstacles({ nodeLookup }: ReactFlowState) {
  const obstacles: RouteObstacle[] = [];
  let isDragging = false;
  for (const node of nodeLookup.values()) {
    isDragging ||= !!node.dragging;
    const obstacle = toObstacle(node);
    if (obstacle) obstacles.push(obstacle);
  }
  return { obstacles, isDragging };
}

/** 与 React Flow 计算边端点的方式一致：取端点外缘中点。 */
function handleEnd(node: InternalNode, type: "source" | "target", handleId?: string | null): EdgeEnd | null {
  const handle = node?.internals.handleBounds?.[type]?.find((item) => item.id === handleId);
  if (!node || !handle) return null;
  const { position } = handle;
  const { x, y } = ontoEdge(handle, sideOf(position), handle.width / 2, handle.height / 2);
  return { x: node.internals.positionAbsolute.x + handle.x + x, y: node.internals.positionAbsolute.y + handle.y + y, position };
}

function readRequests({ edges, nodeLookup }: ReactFlowState): RouteRequest[] {
  return edges.flatMap((edge) => {
    // 自环沿卡片外侧单独绘制。
    if (edge.hidden || edge.source === edge.target) return [];
    const from = handleEnd(nodeLookup.get(edge.source), "source", edge.sourceHandle);
    const to = handleEnd(nodeLookup.get(edge.target), "target", edge.targetHandle);
    return from && to && !isOutOfRange(from) && !isOutOfRange(to) ? [toRouteRequest(edge, edgeKindOf(edge), from, to)] : [];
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
    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(update, delay);
    };
    const update = () => {
      const startedAt = performance.now();
      const state = store.getState();
      const { obstacles, isDragging } = readObstacles(state);
      const { moved, isReplaced } = engine.compare(obstacles);
      if (isDragging) {
        engine.moveObstacles(moved);
        return;
      }
      // 卡片大多换了位置时，按旧位置算出的线全是错的，不能等。
      if (startedAt < nextUpdateAt.current && !isReplaced) {
        schedule(nextUpdateAt.current - startedAt);
        return;
      }
      engine.update({ obstacles, edges: readRequests(state), maxSpan: maxSpanOf(state.nodes.length) });
      const finishedAt = performance.now();
      nextUpdateAt.current = finishedAt + Math.max(MIN_INTERVAL_MS, (finishedAt - startedAt) * INTERVAL_PER_COST);
    };
    update();
    const release = engine.onStale(() => schedule(REFRESH_DELAY_MS));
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
  edge: EdgeProps,
  kind: EdgeKind,
  enabled: boolean,
  /** 平时收起的线，此时需要画完整。 */
  expanded: boolean,
): RoutedEdge | null {
  const { id, source, target, sourceHandleId, targetHandleId } = edge;
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = edge;
  const engine = useContext(EdgeRoutingContext);
  const isRoutable = !isOutOfRange({ x: sourceX, y: sourceY }) && !isOutOfRange({ x: targetX, y: targetY });
  const active = enabled && isRoutable ? engine : null;
  const route = useSyncExternalStore(active?.subscribe ?? NEVER, () => active?.getRoute(id));

  const request = useMemo(
    () =>
      toRouteRequest(
        { id, source, target, sourceHandle: sourceHandleId, targetHandle: targetHandleId },
        kind,
        { x: sourceX, y: sourceY, position: sourcePosition },
        { x: targetX, y: targetY, position: targetPosition },
      ),
    [id, source, target, sourceHandleId, targetHandleId, kind, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition],
  );
  const matches = !!route && isConnecting(route, request);
  const live = useMemo(
    () => (active && !matches ? active.routeLive(request) : null),
    [active, matches, request],
  );
  useEffect(() => {
    if (active && !matches) active.markStale(request);
  }, [active, matches, request, route]);

  const current = matches ? route : live;
  // 收起的线只记两端，整图重排后内容不变；展开时要另外跟着重排，否则会留在旧位置穿过卡片。
  const expander = expanded && current?.collapsed ? active : null;
  const version = useSyncExternalStore(expander?.subscribe ?? NEVER, () => expander?.version);
  const full = useMemo(
    () => (expander && version !== undefined ? expander.expand(request) : null),
    [expander, request, version],
  );
  return full ?? current;
}
