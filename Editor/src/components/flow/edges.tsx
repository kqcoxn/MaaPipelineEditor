import { memo, useCallback, useMemo, type CSSProperties } from "react";
import { BaseEdge, useStore, type EdgeProps } from "@xyflow/react";
import classNames from "classnames";

import { ARROW_ROTATION } from "@/core/routing";
import { useConfigStore } from "@/stores/app/configStore";
import { useFlowStore } from "@/stores/flow";
import style from "@/styles/flow/edges.module.less";
import { buildEdgeShape, sideOf } from "./edgePaths";
import { useEdgeRoute } from "./edgeRouting";
import { useEdgeEmphasized, useEdgeFocusRelated } from "./focusSelectors";
import { edgeKindOf } from "./nodes/constants";
import { StableEdgeLabelRenderer } from "./StableEdgeLabelRenderer";
import { useEdgeControlPoint } from "./useEdgeControlPoint";

/** 同一出口还有没有别的线；只有一个去向时，识别先后没有意义。 */
const useHasSiblings = (nodeId: string, handleId?: string | null) =>
  useFlowStore(
    useCallback(
      (state) => {
        let count = 0;
        for (const id of state.outgoingEdgeIdsByNodeId.get(nodeId) ?? []) {
          if (state.edgeById.get(id)?.sourceHandle === handleId && ++count > 1) return true;
        }
        return false;
      },
      [handleId, nodeId],
    ),
  );

/** 自环要绕过去的那张卡片；折叠、调整大小和分组移动后跟着变。 */
function useLoopBounds(nodeId: string, enabled: boolean) {
  const node = useStore(useCallback((state) => (enabled ? state.nodeLookup.get(nodeId) : undefined), [enabled, nodeId]));
  return useMemo(() => {
    if (!node) return undefined;
    const { x, y } = node.internals.positionAbsolute;
    const width = node.measured.width ?? node.width ?? 200;
    const height = node.measured.height ?? node.height ?? 100;
    return { minX: x, minY: y, maxX: x + width, maxY: y + height };
  }, [node]);
}

function MarkedEdge(props: EdgeProps) {
  const { id, source, target, selected = false, sourceHandleId } = props;
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = props;
  const showEdgeLabel = useConfigStore((state) => state.configs.showEdgeLabel);
  const focusOpacity = useConfigStore((state) => state.configs.focusOpacity);
  const showEdgeControlPoint = useConfigStore((state) => state.configs.showEdgeControlPoint);
  const enableEdgeAnimation = useConfigStore((state) => state.configs.enableEdgeAnimation);
  const mode = useConfigStore((state) => state.configs.edgePathMode);

  const attributes = useFlowStore((state) => state.edgeById.get(id)?.attributes);
  const kind = edgeKindOf({ sourceHandle: sourceHandleId, targetHandle: props.targetHandleId, attributes });
  const isSelfLoop = source === target;
  const isAvoid = mode === "avoid";
  const isEmphasized = useEdgeEmphasized(id, source, target, selected);
  const isRelated = useEdgeFocusRelated({ edgeId: id, sourceId: source, targetId: target, selected, focusOpacity });
  const hasSiblings = useHasSiblings(source, sourceHandleId);

  const route = useEdgeRoute(props, kind, isAvoid && !isSelfLoop, isEmphasized);
  // 大图里的远距离连线平时只画两端短桩，选中它或它的端点节点时再画完整。
  const isCollapsed = !!route?.collapsed && !isEmphasized;
  const loopBounds = useLoopBounds(source, isSelfLoop && !isAvoid);
  const { offset, isDragging, handleMouseDown, handleDoubleClick } = useEdgeControlPoint(id);

  const { path, label, dashPhase, arrow } = useMemo(
    () =>
      buildEdgeShape(
        { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition },
        { mode, kind, route, isCollapsed, isSelfLoop, loopBounds, offset },
      ),
    [sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, mode, kind, route, isCollapsed, isSelfLoop, loopBounds, offset],
  );

  const edgeClass = classNames(style.edge, style[selected ? "edge-selected" : `edge-${kind}`], {
    // 避让模式平时用实线，几条线并成一股时不会忽虚忽实；正在看的线才流动，指明方向。
    [style["edge-solid"]]: isAvoid && !isEmphasized,
    [style["edge-emphasized"]]: isEmphasized,
    [style["edge-animated"]]: enableEdgeAnimation && (!isAvoid || isEmphasized),
  });

  // 几个来源合用主干时，序号说不清是谁的，正在看这条线时再显示。
  const isLabelClear = !route?.isBundled;
  const isLabelVisible =
    showEdgeLabel && !isCollapsed && props.label != null &&
    // 避让模式的线汇成主干，序号要省着放：只有一个去向时先后没有意义，平时不显示。
    (hasSiblings || selected || !isAvoid) &&
    (isLabelClear || isEmphasized) &&
    // 就地折返的自环旁边放不下序号，卡片的去向列表里有。
    (!arrow || selected);
  const isControlVisible = showEdgeControlPoint && mode === "bezier";

  const opacity = isRelated ? undefined : focusOpacity;
  const isMoved = offset.x !== 0 || offset.y !== 0;
  const labelTransform = `translate(-50%, -50%) translate(${label.x}px,${label.y}px)`;

  return (
    <g style={{ opacity }}>
      <BaseEdge
        className={edgeClass}
        id={id}
        path={path}
        style={dashPhase ? ({ "--mpe-dash-phase": `${dashPhase}px` } as CSSProperties) : undefined}
      />
      {!isCollapsed && (
        <path
          className={classNames(edgeClass, style["edge-arrow"])}
          d="M -9 -6 L 0 0 L -9 6"
          transform={arrow
            ? `translate(${arrow.tip.x} ${arrow.tip.y}) rotate(${arrow.rotation}) scale(0.7)`
            : `translate(${targetX} ${targetY}) rotate(${ARROW_ROTATION[sideOf(targetPosition)]})`}
        />
      )}
      {(isControlVisible || isLabelVisible) && (
        <StableEdgeLabelRenderer>
          {isControlVisible && (
            <div
              data-edge-id={id}
              className={classNames(style["control-point"], {
                [style["control-point-dragging"]]: isDragging,
                [style["control-point-offset"]]: isMoved,
              })}
              style={{
                transform: labelTransform,
                cursor: isDragging ? "grabbing" : "grab",
                // 拖拽过的控制点平时也看得见。
                opacity: opacity ?? (isMoved && !isDragging ? 0.7 : undefined),
              }}
              onMouseDown={handleMouseDown}
              onDoubleClick={handleDoubleClick}
              title="拖拽调整路径，双击重置"
            />
          )}
          {isLabelVisible && (
            <div
              data-edge-id={id}
              className={classNames(style.label, style[`label-${kind}`], { [style["label-selected"]]: selected })}
              style={{ transform: labelTransform, opacity }}
            >
              {props.label}
            </div>
          )}
        </StableEdgeLabelRenderer>
      )}
    </g>
  );
}

export const edgeTypes = {
  marked: memo(MarkedEdge),
};
