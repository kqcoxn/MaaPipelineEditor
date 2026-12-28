import type { ReactFlowInstance, Viewport, XYPosition } from "@xyflow/react";
import { minBy, sortBy } from "lodash";
import { NodeTypeEnum } from "../../../components/flow/nodes/constants";
import type { EdgeType, FlowStore, NodeType } from "../types";
import { getNodeAbsoluteRect } from "./coordinateUtils";

let fitTimer: ReturnType<typeof setTimeout> | undefined;
/** 要看整张图，但画布还没有尺寸（页面刚打开，或停在项目首页）。 */
let isWaitingForCanvas = false;

export function cancelPendingFitView() {
  clearTimeout(fitTimer);
  fitTimer = undefined;
  isWaitingForCanvas = false;
}

export function validViewport(viewport: Viewport | undefined): Viewport | undefined {
  if (
    !viewport ||
    ![viewport.x, viewport.y, viewport.zoom].every(Number.isFinite) ||
    viewport.zoom <= 0
  ) return undefined;
  return { ...viewport, zoom: Math.min(2.5, Math.max(0.2, viewport.zoom)) };
}

/**
 * 规范化视口数据，将坐标取整，缩放值保留两位小数
 * @param viewport 原始视口数据
 * @returns 规范化后的视口数据，如果输入为 undefined 则返回 undefined
 */
export function normalizeViewport(
  viewport: { x: number; y: number; zoom: number } | undefined
): { x: number; y: number; zoom: number } | undefined {
  if (!viewport) return undefined;
  return {
    x: Math.round(viewport.x),
    y: Math.round(viewport.y),
    zoom: Math.round(viewport.zoom * 100) / 100,
  };
}

type CanvasSize = { width: number; height: number };

/** 离画面中心最近的卡片，分组框不算。 */
export function nodeNearCenter(nodes: NodeType[], { x, y, zoom }: Viewport, size: CanvasSize) {
  const lookup = new Map(nodes.map((node) => [node.id, node]));
  return minBy(nodes.filter(({ type }) => type !== NodeTypeEnum.Group), (node) => {
    const rect = getNodeAbsoluteRect(node, lookup);
    return Math.hypot(
      (rect.x + rect.width / 2) * zoom + x - size.width / 2,
      (rect.y + rect.height / 2) * zoom + y - size.height / 2,
    );
  });
}

/** 节点在画布上从 from 挪到 to 之后，画面跟着平移，让它留在屏幕上原来的地方。 */
export const followNode = ({ x, y, zoom }: Viewport, from: XYPosition, to: XYPosition): Viewport =>
  ({ x: x - (to.x - from.x) * zoom, y: y - (to.y - from.y) * zoom, zoom });

/** 画布四边被工具栏盖住的宽度。 */
const COVERED = { left: 80, top: 150, right: 30, bottom: 85 };
/** 再小连大字标题也看不清。 */
const READABLE_ZOOM = 0.28;

/** 打开文件或重新排版后先看整张图；放不下时停在还看得清节点名的缩放，从流程入口看起。 */
export function showWholeFlow(getView: () => Pick<FlowStore, "instance" | "size" | "nodes" | "edges">) {
  cancelPendingFitView();
  fitTimer = setTimeout(() => {
    fitTimer = undefined;
    const { instance, size, nodes, edges } = getView();
    isWaitingForCanvas = !instance || !size.width || !size.height;
    if (!instance || isWaitingForCanvas || !nodes.length) return;
    const bounds = instance.getNodesBounds(nodes);
    // 窄容器（如嵌入视图）下不再扣除完整工具栏边距，避免有效宽高变成 0 或负数。
    const padX = size.width > COVERED.left + COVERED.right ? COVERED.left : 0;
    const padY = size.height > COVERED.top + COVERED.bottom ? COVERED.top : 0;
    const width = padX ? size.width - COVERED.left - COVERED.right : size.width;
    const height = padY ? size.height - COVERED.top - COVERED.bottom : size.height;
    const zoom = Math.max(
      READABLE_ZOOM,
      Math.min(1, width / Math.max(1, bounds.width), height / Math.max(1, bounds.height)),
    );
    // 一个方向放得下就居中；放不下时横着从最左边、竖着从入口上方不远处看起。入口有几个时，取最左、最上面的。
    const [entry] = sortBy(entriesOf(nodes, edges).map((node) => instance.getNodesBounds([node])), ["x", "y"]);
    const spareX = Math.max(0, width - bounds.width * zoom) / 2;
    const spareY = (height - bounds.height * zoom) / 2;
    const top = spareY >= 0 || !entry ? bounds.y
      : Math.max(bounds.y, entry.y - (0.3 * height) / zoom);
    void instance.setViewport({
      x: padX + spareX - bounds.x * zoom,
      y: padY + Math.max(0, spareY) - top * zoom,
      zoom,
    }, { duration: 300 });
  }, 100);
}

/** 流程入口：去得了别处、又没有别的卡片指向它的；全都绕成环、找不到时，所有卡片都算。 */
function entriesOf(nodes: NodeType[], edges: EdgeType[]): NodeType[] {
  const links = edges.filter(({ source, target }) => source !== target);
  const [sources, targets] = [new Set(links.map(({ source }) => source)), new Set(links.map(({ target }) => target))];
  const cards = nodes.filter(({ type }) => type === NodeTypeEnum.Pipeline);
  const entries = cards.filter(({ id }) => sources.has(id) && !targets.has(id));
  return entries.length ? entries : cards;
}

/** 画布有了尺寸，补上之前没能看成的整张图。 */
export function resumeWholeFlow(getView: Parameters<typeof showWholeFlow>[0]) {
  if (isWaitingForCanvas) showWholeFlow(getView);
}

// 聚焦视图
export function fitFlowView(
  instance: ReactFlowInstance | null,
  viewport: Viewport,
  options?: {
    focusNodes?: NodeType[];
    interpolate?: "linear" | "smooth" | undefined;
    duration?: number;
    minZoom?: number;
    maxZoom?: number;
  }
) {
  cancelPendingFitView();
  fitTimer = setTimeout(() => {
    fitTimer = undefined;
    const fitView = instance?.fitView;
    if (!fitView) return;

    const {
      focusNodes,
      interpolate = "linear",
      duration = 500,
      minZoom = viewport.zoom,
      maxZoom = viewport.zoom,
    } = options || {};

    fitView({
      nodes: focusNodes,
      interpolate,
      duration,
      minZoom,
      maxZoom,
    });
  }, 100);
}
