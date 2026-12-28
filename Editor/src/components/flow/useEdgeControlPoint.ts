import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useReactFlow } from "@xyflow/react";

import { emitAchievementEvent } from "@/features/achievements/bus";
import { useFlowStore } from "@/stores/flow";
import { useCanvasMotionContext } from "./canvasMotionContext";

/** 曲线模式下可以拖拽的控制点；offset 是相对默认位置拖开的距离，双击恢复。 */
export function useEdgeControlPoint(edgeId: string) {
  const { screenToFlowPosition } = useReactFlow();
  const { beginCanvasMotionPause, endCanvasMotionPause } = useCanvasMotionContext();
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  /** 开始拖拽时的鼠标位置和已有偏移。 */
  const dragStart = useRef({ mouse: { x: 0, y: 0 }, offset });

  const resetKey = useFlowStore((state) => state.edgeControlResetKey);
  const resetTargetIds = useFlowStore((state) => state.edgeControlResetTargetIds);
  useEffect(() => {
    if (resetKey > 0 && (!resetTargetIds || resetTargetIds.includes(edgeId))) setOffset({ x: 0, y: 0 });
  }, [edgeId, resetKey, resetTargetIds]);

  const handleMouseDown = useCallback(
    (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      beginCanvasMotionPause("edge-control");
      dragStart.current = { mouse: { x: event.clientX, y: event.clientY }, offset };
      setIsDragging(true);
    },
    [beginCanvasMotionPause, offset],
  );

  useEffect(() => {
    if (!isDragging) return;
    let hasMoved = false;
    const handleMouseMove = (event: MouseEvent) => {
      const from = screenToFlowPosition(dragStart.current.mouse);
      const to = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      hasMoved = to.x !== from.x || to.y !== from.y;
      setOffset({
        x: dragStart.current.offset.x + to.x - from.x,
        y: dragStart.current.offset.y + to.y - from.y,
      });
    };
    const handleMouseUp = () => {
      if (hasMoved) emitAchievementEvent("achievement:edge_control_moved");
      setIsDragging(false);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      endCanvasMotionPause("edge-control");
    };
  }, [endCanvasMotionPause, isDragging, screenToFlowPosition]);

  const handleDoubleClick = useCallback((event: ReactMouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    setOffset({ x: 0, y: 0 });
  }, []);

  return { offset, isDragging, handleMouseDown, handleDoubleClick };
}
