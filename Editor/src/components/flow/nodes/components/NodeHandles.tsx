import { memo, useEffect } from "react";
import {
  Handle,
  Position,
  useStoreApi,
  useUpdateNodeInternals,
  useNodeId,
} from "@xyflow/react";
import classNames from "classnames";
import { upperFirst } from "lodash";

import style from "../../../../styles/flow/nodes.module.less";
import { handlePositionsOf, SourceHandleTypeEnum, TargetHandleTypeEnum } from "../constants";
import type { HandleDirection } from "../constants";

/**
 * 入口、出口各在哪一边；换到另一侧后通知 React Flow 重新量取位置。
 * 节点首次出现时由 React Flow 统一测量，不在这里处理：逐个通知会让大图每个节点都触发一次整图更新。
 */
function useHandlePositions(direction?: HandleDirection) {
  const { target, source } = handlePositionsOf(direction);
  const nodeId = useNodeId();
  const store = useStoreApi();
  const updateNodeInternals = useUpdateNodeInternals();

  useEffect(() => {
    if (!nodeId) return;
    // 与已量取的位置比较：节点移出视口期间换了方向，回来时也能发现。
    const measured = store.getState().nodeLookup.get(nodeId)?.internals.handleBounds?.target?.[0];
    if (!measured || measured.position === target) return;
    // 确保更新生效
    updateNodeInternals(nodeId);
    const timer1 = setTimeout(() => updateNodeInternals(nodeId), 0);
    const timer2 = setTimeout(() => updateNodeInternals(nodeId), 50);
    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [target, nodeId, store, updateNodeInternals]);

  return { target, source, isVertical: target === Position.Top || target === Position.Bottom };
}

/** 端点的样式：极简风格、上下方向各有一套，名字前面加 minimal、后面加 Vertical。 */
const styleOf = (name: string, isVertical: boolean, minimal = false) =>
  style[`${minimal ? `minimal${upperFirst(name)}` : name}${isVertical ? "Vertical" : ""}`];

const PIPELINE_HANDLES = [
  { id: TargetHandleTypeEnum.Target, type: "target", name: "target" },
  { id: TargetHandleTypeEnum.JumpBack, type: "target", name: "targetJumpback" },
  { id: SourceHandleTypeEnum.Next, type: "source", name: "next" },
  { id: SourceHandleTypeEnum.Error, type: "source", name: "error" },
] as const;

interface PipelineNodeHandlesProps {
  direction?: HandleDirection;
  /** 是否使用极简风格样式 */
  minimal?: boolean;
}

/**Pipeline 节点端点组件 */
export const PipelineNodeHandles = memo<PipelineNodeHandlesProps>(
  ({ direction, minimal = false }) => {
    const { target, source, isVertical } = useHandlePositions(direction);

    return PIPELINE_HANDLES.map(({ id, type, name }) => (
      <Handle
        key={id}
        id={id}
        className={classNames(styleOf("handle", isVertical, minimal), styleOf(name, isVertical, minimal))}
        type={type}
        position={type === "target" ? target : source}
      />
    ));
  },
);

PipelineNodeHandles.displayName = "PipelineNodeHandles";

/** External、Anchor 节点的端点：只有入口，两种节点只差颜色。 */
export const ReferenceNodeHandles = memo(
  ({ kind, direction }: { kind: "external" | "anchor"; direction?: HandleDirection }) => {
    const { target, isVertical } = useHandlePositions(direction);
    return (
      <>
        <Handle
          id={TargetHandleTypeEnum.Target}
          className={classNames(styleOf("handle", isVertical), style[kind])}
          type="target"
          position={target}
          style={isVertical ? { left: "30%" } : { top: "30%" }}
        />
        <Handle
          id={TargetHandleTypeEnum.JumpBack}
          className={classNames(styleOf("handle", isVertical), styleOf("targetJumpback", isVertical))}
          type="target"
          position={target}
        />
      </>
    );
  },
);

ReferenceNodeHandles.displayName = "ReferenceNodeHandles";
