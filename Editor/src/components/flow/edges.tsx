import style from "../../styles/flow/edges.module.less";


import { memo, useMemo, useState, useCallback, useRef, useEffect } from "react";
import {
  BaseEdge,
  type EdgeProps,
  useReactFlow,
  useStore,
  getSmoothStepPath,
  Position,
} from "@xyflow/react";
import { getRetryLoopPath, getSelfLoopPath } from "../../core/selfLoopPath";
import classNames from "classnames";
import { StableEdgeLabelRenderer } from "./StableEdgeLabelRenderer";

import { useConfigStore } from "@/stores/app/configStore";
import { useFlowStore } from "../../stores/flow";
import {
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
} from "./nodes";
import { useEdgeEmphasized, useEdgeFocusRelated } from "./focusSelectors";
import { useEdgeRoute } from "./edgeRouting";
import { buildRoutePath, buildStubPath } from "@/core/routing/path";
import type { Side } from "@/core/routing";
import { useCanvasMotionContext } from "./canvasMotionContext";
import { emitAchievementEvent } from "@/features/achievements/bus";

// 判断位置是否为水平方向
function isHorizontalPosition(position: string): boolean {
  return position === "right" || position === "left";
}

// 计算带控制点偏移的贝塞尔曲线路径
function getCustomBezierPath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  controlOffset,
}: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: string;
  targetPosition: string;
  controlOffset: { x: number; y: number };
}): [string, number, number] {
  // 计算源点到目标点的实际距离和方向
  const deltaX = targetX - sourceX;
  const deltaY = targetY - sourceY;
  const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

  // 计算真实中点
  const trueMidX = sourceX + deltaX / 2;
  const trueMidY = sourceY + deltaY / 2;

  // 拖拽点位置
  const dragX = trueMidX + controlOffset.x;
  const dragY = trueMidY + controlOffset.y;

  // 计算拖拽点到连线的垂直距离
  const perpDist =
    Math.abs((dragX - sourceX) * deltaY - (dragY - sourceY) * deltaX) /
    distance;

  // 根据距离动态调整控制点强度
  const curvature = 0.25;
  const baseTangentLen = distance * curvature;

  // 太远时减小切线长度
  const maxPerpDist = distance * 0.4;
  const tangentScale =
    perpDist > maxPerpDist
      ? Math.max(0.3, 1 - (perpDist - maxPerpDist) / distance)
      : 1;

  // 计算基础控制点方向
  let baseCP1x: number, baseCP1y: number, baseCP2x: number, baseCP2y: number;

  const sourceIsHorizontal = isHorizontalPosition(sourcePosition);
  const targetIsHorizontal = isHorizontalPosition(targetPosition);

  // 根据源节点方向计算第一个基础控制点
  if (sourceIsHorizontal) {
    const offset = Math.max(baseTangentLen, 30) * tangentScale;
    baseCP1x = sourcePosition === "right" ? sourceX + offset : sourceX - offset;
    baseCP1y = sourceY;
  } else {
    const offset = Math.max(baseTangentLen, 30) * tangentScale;
    baseCP1x = sourceX;
    baseCP1y =
      sourcePosition === "bottom" ? sourceY + offset : sourceY - offset;
  }

  // 根据目标节点方向计算第二个基础控制点
  if (targetIsHorizontal) {
    const offset = Math.max(baseTangentLen, 30) * tangentScale;
    baseCP2x = targetPosition === "left" ? targetX - offset : targetX + offset;
    baseCP2y = targetY;
  } else {
    const offset = Math.max(baseTangentLen, 30) * tangentScale;
    baseCP2x = targetX;
    baseCP2y = targetPosition === "top" ? targetY - offset : targetY + offset;
  }

  // 两段三次贝塞尔曲线
  // 从源点到拖拽点
  const cp1x = baseCP1x * 0.6 + dragX * 0.4;
  const cp1y = baseCP1y * 0.6 + dragY * 0.4;

  // 计算第一段的切线长度
  const dist1 = Math.sqrt(
    Math.pow(dragX - sourceX, 2) + Math.pow(dragY - sourceY, 2),
  );
  const tangentLen1 = Math.min(dist1 * 0.3, baseTangentLen) * tangentScale;
  const angle1 = Math.atan2(dragY - sourceY, dragX - sourceX);
  const cp2x = dragX - Math.cos(angle1) * tangentLen1;
  const cp2y = dragY - Math.sin(angle1) * tangentLen1;

  // 第二段的第一个控制点
  const cp3x = dragX + (dragX - cp2x);
  const cp3y = dragY + (dragY - cp2y);

  // 第二段的第二个控制点
  const cp4x = baseCP2x * 0.6 + dragX * 0.4;
  const cp4y = baseCP2y * 0.6 + dragY * 0.4;

  // 切线连续
  const path = `M ${sourceX} ${sourceY} C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${dragX} ${dragY} C ${cp3x} ${cp3y}, ${cp4x} ${cp4y}, ${targetX} ${targetY}`;

  return [path, dragX, dragY];
}

// 标准贝塞尔路径
function getStandardBezierPath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
}: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: string;
  targetPosition: string;
}): [string, number, number] {
  const curvature = 0.25;
  const deltaX = Math.abs(targetX - sourceX);
  const deltaY = Math.abs(targetY - sourceY);

  let cp1x: number, cp1y: number, cp2x: number, cp2y: number;

  const sourceIsHorizontal = isHorizontalPosition(sourcePosition);
  const targetIsHorizontal = isHorizontalPosition(targetPosition);

  // 根据源节点方向计算第一个控制点
  if (sourceIsHorizontal) {
    const offset = Math.max(deltaX * curvature, 30);
    cp1x = sourcePosition === "right" ? sourceX + offset : sourceX - offset;
    cp1y = sourceY;
  } else {
    const offset = Math.max(deltaY * curvature, 30);
    cp1x = sourceX;
    cp1y = sourcePosition === "bottom" ? sourceY + offset : sourceY - offset;
  }

  // 根据目标节点方向计算第二个控制点
  if (targetIsHorizontal) {
    const offset = Math.max(deltaX * curvature, 30);
    cp2x = targetPosition === "left" ? targetX - offset : targetX + offset;
    cp2y = targetY;
  } else {
    const offset = Math.max(deltaY * curvature, 30);
    cp2x = targetX;
    cp2y = targetPosition === "top" ? targetY - offset : targetY + offset;
  }

  const path = `M ${sourceX} ${sourceY} C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${targetX} ${targetY}`;

  // 计算贝塞尔曲线的实际中点 (t=0.5)
  const t = 0.5;
  const mt = 1 - t;
  const labelX =
    mt * mt * mt * sourceX +
    3 * mt * mt * t * cp1x +
    3 * mt * t * t * cp2x +
    t * t * t * targetX;
  const labelY =
    mt * mt * mt * sourceY +
    3 * mt * mt * t * cp1y +
    3 * mt * t * t * cp2y +
    t * t * t * targetY;

  return [path, labelX, labelY];
}

// 将位置字符串转换为 Position 枚举
function positionToEnum(position: string): Position {
  switch (position) {
    case "left":
      return Position.Left;
    case "right":
      return Position.Right;
    case "top":
      return Position.Top;
    case "bottom":
      return Position.Bottom;
    default:
      return Position.Right;
  }
}

// 直角阶梯路径
function getSmoothStepEdgePath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
}: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: string;
  targetPosition: string;
}): [string, number, number] {
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition: positionToEnum(sourcePosition),
    targetPosition: positionToEnum(targetPosition),
    borderRadius: 0,
  });

  return [path, labelX, labelY];
}

const AVOID_CORNER_RADIUS = 10;
/** 箭头尖端指向入口。 */
const ARROW_ROTATION: Record<string, number> = { left: 0, top: 90, right: 180, bottom: 270 };
/** 与 edges.module.less 中 stroke-dasharray 的一个周期一致。 */
const DASH_PERIOD = 35;

function MarkedEdge(props: EdgeProps) {
  const { screenToFlowPosition } = useReactFlow();
  const showEdgeLabel = useConfigStore((state) => state.configs.showEdgeLabel);
  const focusOpacity = useConfigStore((state) => state.configs.focusOpacity);
  const showEdgeControlPoint = useConfigStore(
    (state) => state.configs.showEdgeControlPoint,
  );
  const enableEdgeAnimation = useConfigStore(
    (state) => state.configs.enableEdgeAnimation,
  );
  const edgePathMode = useConfigStore((state) => state.configs.edgePathMode);
  const { beginCanvasMotionPause, endCanvasMotionPause } =
    useCanvasMotionContext();

  const isSelfLoop = props.source === props.target;
  const isAvoid = edgePathMode === "avoid";
  const isEmphasized = useEdgeEmphasized(
    props.id,
    props.source,
    props.target,
    props.selected ?? false,
  );
  const route = useEdgeRoute(props, isAvoid && !isSelfLoop, isEmphasized);
  // 大图里的远距离连线平时只画两端短桩，选中它或它的端点节点时再画完整。
  const isCollapsed = !!route?.collapsed && !isEmphasized;
  // 仅绕卡片一圈的自环订阅自身节点尺寸，确保折叠、调整大小和分组移动后仍绕过卡片。
  const loopNode = useStore(useCallback(
    (state) => isSelfLoop && !isAvoid ? state.nodeLookup.get(props.source) : undefined,
    [isAvoid, isSelfLoop, props.source],
  ));

  const actualSourcePosition = props.sourcePosition.toLowerCase();
  const actualTargetPosition = props.targetPosition.toLowerCase();

  // 控制点拖拽状态
  const [controlOffset, setControlOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const initialOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // 监听重置键
  const edgeControlResetKey = useFlowStore(
    (state) => state.edgeControlResetKey,
  );
  const edgeControlResetTargetIds = useFlowStore(
    (state) => state.edgeControlResetTargetIds,
  );
  useEffect(() => {
    const shouldReset =
      edgeControlResetKey > 0 &&
      (!edgeControlResetTargetIds ||
        edgeControlResetTargetIds.includes(props.id));

    if (shouldReset) {
      setControlOffset({ x: 0, y: 0 });
    }
  }, [edgeControlResetKey, edgeControlResetTargetIds, props.id]);

  const isError = props.sourceHandleId === SourceHandleTypeEnum.Error;
  const isJumpBack = props.targetHandleId === TargetHandleTypeEnum.JumpBack;
  const retryLoop = useMemo(
    () => isSelfLoop && isAvoid
      ? getRetryLoopPath({
          source: { x: props.sourceX, y: props.sourceY },
          sourcePosition: actualSourcePosition,
          error: isError,
          jumpBack: isJumpBack,
        })
      : null,
    [actualSourcePosition, isAvoid, isError, isJumpBack, isSelfLoop, props.sourceX, props.sourceY],
  );

  // 计算边的路径
  const [edgePath, labelX, labelY, dashPhase = 0] = useMemo((): [string, number, number, number?] => {
    if (retryLoop) return [retryLoop.path, retryLoop.label.x, retryLoop.label.y];
    if (isSelfLoop && loopNode) {
      const { x, y } = loopNode.internals.positionAbsolute;
      const result = getSelfLoopPath({
        source: { x: props.sourceX, y: props.sourceY },
        target: { x: props.targetX, y: props.targetY },
        sourcePosition: actualSourcePosition,
        bounds: {
          minX: x, minY: y,
          maxX: x + (loopNode.measured.width ?? loopNode.width ?? 200),
          maxY: y + (loopNode.measured.height ?? loopNode.height ?? 100),
        },
        error: isError,
        jumpBack: isJumpBack,
        radius: edgePathMode === "smoothstep" ? 0 : 8,
        offset: edgePathMode === "bezier" ? controlOffset : undefined,
      });
      return [result.path, result.labelX, result.labelY];
    }

    if (route && !route.collapsed) {
      const { path, length } = buildRoutePath(route.points, AVOID_CORNER_RADIUS);
      // 汇入同一主干的线从终点对齐虚线，叠在一起时流动才一致。
      return [path, route.label.x, route.label.y, route.trunk === "target" ? -length : 0];
    }
    if (isCollapsed) {
      return [
        buildStubPath(
          { x: props.sourceX, y: props.sourceY },
          actualSourcePosition as Side,
          { x: props.targetX, y: props.targetY },
          actualTargetPosition as Side,
        ),
        props.sourceX,
        props.sourceY,
      ];
    }

    // 直角模式：直接使用直角路径
    if (edgePathMode === "smoothstep") {
      return getSmoothStepEdgePath({
        sourceX: props.sourceX,
        sourceY: props.sourceY,
        targetX: props.targetX,
        targetY: props.targetY,
        sourcePosition: actualSourcePosition,
        targetPosition: actualTargetPosition,
      });
    }

    // 贝塞尔模式：支持控制点拖拽
    const hasOffset = controlOffset.x !== 0 || controlOffset.y !== 0;

    if (hasOffset) {
      return getCustomBezierPath({
        sourceX: props.sourceX,
        sourceY: props.sourceY,
        targetX: props.targetX,
        targetY: props.targetY,
        sourcePosition: actualSourcePosition,
        targetPosition: actualTargetPosition,
        controlOffset,
      });
    }

    return getStandardBezierPath({
      sourceX: props.sourceX,
      sourceY: props.sourceY,
      targetX: props.targetX,
      targetY: props.targetY,
      sourcePosition: actualSourcePosition,
      targetPosition: actualTargetPosition,
    });
  }, [
    retryLoop,
    isSelfLoop,
    loopNode,
    isError,
    isJumpBack,
    props.sourceX,
    props.sourceY,
    props.targetX,
    props.targetY,
    actualSourcePosition,
    actualTargetPosition,
    controlOffset,
    edgePathMode,
    route,
    isCollapsed,
  ]);

  // 处理拖拽开始
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      beginCanvasMotionPause("edge-control");
      setIsDragging(true);
      dragStartRef.current = { x: e.clientX, y: e.clientY };
      initialOffsetRef.current = { ...controlOffset };
    },
    [beginCanvasMotionPause, controlOffset],
  );

  // 处理拖拽移动
  useEffect(() => {
    if (!isDragging) return;
    let positionChanged = false;

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStartRef.current) return;

      // 将屏幕坐标转换为 flow 坐标差值
      // 获取起始点和当前点的 flow 坐标
      const startFlow = screenToFlowPosition({
        x: dragStartRef.current.x,
        y: dragStartRef.current.y,
      });
      const currentFlow = screenToFlowPosition({
        x: e.clientX,
        y: e.clientY,
      });

      const deltaX = currentFlow.x - startFlow.x;
      const deltaY = currentFlow.y - startFlow.y;
      positionChanged = deltaX !== 0 || deltaY !== 0;

      setControlOffset({
        x: initialOffsetRef.current.x + deltaX,
        y: initialOffsetRef.current.y + deltaY,
      });
    };

    const handleMouseUp = () => {
      if (positionChanged) {
        emitAchievementEvent("achievement:edge_control_moved");
      }
      endCanvasMotionPause("edge-control");
      setIsDragging(false);
      dragStartRef.current = null;
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      endCanvasMotionPause("edge-control");
    };
  }, [endCanvasMotionPause, isDragging, screenToFlowPosition]);

  // 双击重置控制点
  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setControlOffset({ x: 0, y: 0 });
  }, []);

  const isRelated = useEdgeFocusRelated({
    edgeId: props.id,
    sourceId: props.source,
    targetId: props.target,
    selected: props.selected ?? false,
    focusOpacity,
  });

  const kindClass = isError
    ? isJumpBack ? "error-jumpback" : "error"
    : isJumpBack ? "jumpback" : "next";
  const edgeClass = classNames(
    style.edge,
    props.selected ? style["edge-selected"] : style[`edge-${kindClass}`],
    {
      // 避让模式平时用实线，几条线并成一股时不会忽虚忽实；正在看的线才流动，指明方向。
      [style["edge-solid"]]: isAvoid && !isEmphasized,
      [style["edge-emphasized"]]: isEmphasized,
      [style["edge-animated"]]: enableEdgeAnimation && !isCollapsed && (!isAvoid || isEmphasized),
      [style["edge-collapsed"]]: isCollapsed,
    },
  );

  // 序号表示识别的先后，只有一个去向时没有意义。
  const hasSiblings = useFlowStore(
    useCallback(
      (state) => {
        let count = 0;
        for (const id of state.outgoingEdgeIdsByNodeId.get(props.source) ?? []) {
          if (state.edgeById.get(id)?.sourceHandle === props.sourceHandleId && ++count > 1) return true;
        }
        return false;
      },
      [props.source, props.sourceHandleId],
    ),
  );
  // 几个来源合用主干，或几条处理、出错的线进同一个入口时，序号说不清是谁的，正在看这条线时再显示。
  const isLabelClear = !route || (!route.shared && (route.isOnlyArrival || kindClass === "next"));
  const showLabel =
    showEdgeLabel && !isCollapsed && props.label != null && (hasSiblings || props.selected) &&
    // 就地折返的自环旁边放不下序号，卡片的去向列表里有。
    (!retryLoop || props.selected) &&
    (isLabelClear || isEmphasized);

  const labelClass = classNames(style.label, style[`label-${kindClass}`], {
    [style["label-selected"]]: props.selected,
  });
  const labelStyle = useMemo(() => {
    const baseStyle: React.CSSProperties = {
      transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
    };
    // 应用透明度
    if (!isRelated && focusOpacity !== 1) {
      baseStyle.opacity = focusOpacity;
    }
    return baseStyle;
  }, [labelX, labelY, isRelated, focusOpacity]);

  // 计算透明度样式
  const opacityStyle = useMemo(() => {
    if (isRelated || focusOpacity === 1) return undefined;
    return { opacity: focusOpacity };
  }, [isRelated, focusOpacity]);

  // 是否有偏移
  const hasOffset = controlOffset.x !== 0 || controlOffset.y !== 0;

  // 控制点样式
  const controlPointStyle = useMemo(() => {
    const baseStyle: React.CSSProperties = {
      transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
      cursor: isDragging ? "grabbing" : "grab",
    };
    // 拖拽过的控制点需要显示
    if (hasOffset && !isDragging) {
      baseStyle.opacity = 0.7;
    }
    // 应用聚焦透明度
    if (!isRelated && focusOpacity !== 1) {
      baseStyle.opacity = focusOpacity;
    }
    return baseStyle;
  }, [labelX, labelY, isDragging, hasOffset, isRelated, focusOpacity]);

  return (
    <g style={opacityStyle}>
      <BaseEdge
        className={edgeClass}
        id={props.id}
        path={edgePath}
        style={dashPhase ? ({ "--mpe-dash-phase": `${dashPhase % DASH_PERIOD}px` } as React.CSSProperties) : undefined}
      />
      {!isCollapsed && (
        <path
          className={classNames(edgeClass, style["edge-arrow"])}
          d="M -9 -6 L 0 0 L -9 6"
          transform={retryLoop
            ? `translate(${retryLoop.tip.x} ${retryLoop.tip.y}) rotate(${retryLoop.rotation}) scale(0.7)`
            : `translate(${props.targetX} ${props.targetY}) rotate(${ARROW_ROTATION[actualTargetPosition] ?? 0})`}
        />
      )}
      <StableEdgeLabelRenderer>
        {/* 可拖拽的控制点 */}
        {showEdgeControlPoint && edgePathMode === "bezier" && (
          <div
            className={classNames(style["control-point"], {
              [style["control-point-dragging"]]: isDragging,
              [style["control-point-offset"]]:
                controlOffset.x !== 0 || controlOffset.y !== 0,
            })}
            style={controlPointStyle}
            onMouseDown={handleMouseDown}
            onDoubleClick={handleDoubleClick}
            title="拖拽调整路径，双击重置"
          />
        )}
        {/* 标签 */}
        {showLabel ? (
          <div className={labelClass} style={labelStyle}>
            {props.label}
          </div>
        ) : null}
      </StableEdgeLabelRenderer>
    </g>
  );
}

export const edgeTypes = {
  marked: memo(MarkedEdge),
};
