/**
 * 正交走线：整张图的连线一起排，绕开卡片，互不相关的不叠在一起。
 *
 * 一次排线分四步（routeGraph.ts）：
 *   1. bundles       几个出口都去往同一批入口时，归为一根合用的主干
 *   2. coarseRouter  逐条找路，短线先排；全部排完后再拆开重排一遍。决定每条线走哪条通道
 *                    （segmentStore 记着已经排好的线，routeGrid、gridSearch 负责在网格上找最省的路）
 *   3. laneAssigner  把落在同一通道里的线段收到一起，由 lanePlacement 定左右先后和间距
 *   4. 算出序号放在哪
 *
 * 几个词：
 *   net（主干）      同一出口或同一入口、同一种类的线合用的那段线，名字相同就是同一根
 *   lane（车道）     通道里的一条线段，可能由好几条线合用
 *   channel（通道）  卡片之间可以走线的空当
 *   direction（走向）  0 横 1 竖；两种线共用一份代码，按走向取坐标
 *
 * 画布通过 RouteEngine 使用；自动排版用 routeEdges 试走一遍，看通道够不够宽。
 */
export { AXES, crosswise, directionOf, extentOf, moveOut, ontoEdge, outwardSign } from "./types";
export type { Box, Direction, Extent, Point, RoutedEdge, RouteObstacle, RouteRequest, Side } from "./types";
export { ObstacleIndex } from "./obstacleIndex";
export { ARROW_ROTATION, buildRoutePath, buildStubPath, xy } from "./path";
export { RouteEngine } from "./routeEngine";
export { isConnecting, routeEdges } from "./routeGraph";

/** 超过该节点数按大图处理：只渲染视口内的节点，远距离连线收成短桩。 */
export const LARGE_GRAPH_NODE_COUNT = 300;
/** 大图里超过该跨度（约一屏半）的连线平时只画两端短桩。 */
const LARGE_GRAPH_MAX_SPAN = 2500;

/** 这么多张卡片的图里，多长的线平时会画完整。 */
export const maxSpanOf = (cardCount: number) => (cardCount > LARGE_GRAPH_NODE_COUNT ? LARGE_GRAPH_MAX_SPAN : Infinity);
