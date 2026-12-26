import type { ReactFlowInstance, Viewport } from "@xyflow/react";
import { NodeTypeEnum } from "../../../components/flow/nodes/constants";
import type { NodeType } from "../types";

let fitTimer: ReturnType<typeof setTimeout> | undefined;

export function cancelPendingFitView() {
  clearTimeout(fitTimer);
  fitTimer = undefined;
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

/** 画布四边被工具栏盖住的宽度。 */
const COVERED = { left: 80, top: 150, right: 30, bottom: 85 };
/** 再小就看不清卡片上的字。 */
const READABLE_ZOOM = 0.5;

/** 打开文件或重新排版后先看整张图；放不下时停在还看得清的缩放，从流程入口看起。 */
export function showWholeFlow(
  instance: ReactFlowInstance | null,
  size: { width: number; height: number },
  nodes: NodeType[],
  entry = nodes.find(({ type }) => type === NodeTypeEnum.Pipeline),
) {
  cancelPendingFitView();
  fitTimer = setTimeout(() => {
    fitTimer = undefined;
    if (!instance || !size.width || !size.height || !nodes.length) return;
    const bounds = instance.getNodesBounds(nodes);
    const width = size.width - COVERED.left - COVERED.right;
    const height = size.height - COVERED.top - COVERED.bottom;
    const zoom = Math.max(READABLE_ZOOM, Math.min(1, width / bounds.width, height / bounds.height));
    // 一个方向放得下就居中；放不下时横着从最左边、竖着从入口上方不远处看起。
    const spareX = Math.max(0, width - bounds.width * zoom) / 2;
    const spareY = (height - bounds.height * zoom) / 2;
    const top = spareY >= 0 || !entry ? bounds.y
      : Math.max(bounds.y, instance.getNodesBounds([entry]).y - (0.3 * height) / zoom);
    void instance.setViewport({
      x: COVERED.left + spareX - bounds.x * zoom,
      y: COVERED.top + Math.max(0, spareY) - top * zoom,
      zoom,
    }, { duration: 300 });
  }, 100);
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
