import { Position } from "@xyflow/react";

/**节点源句柄类型枚举 */
export enum SourceHandleTypeEnum {
  Next = "next",
  Error = "on_error",
}

/**节点目标句柄类型枚举 */
export enum TargetHandleTypeEnum {
  Target = "target",
  JumpBack = "jump_back",
}

/** 连线的种类：next 直接去、做完再回来，以及出错后的这两种。颜色、粗细和排版都按它分。 */
export type EdgeKind = "next" | "jumpback" | "error" | "error-jumpback";

export function edgeKindOf({ sourceHandle, targetHandle, attributes }: {
  sourceHandle?: string | null;
  targetHandle?: string | null;
  attributes?: { jump_back?: boolean };
}): EdgeKind {
  // 接在回跳端点上，或在连线面板里打开 JumpBack，导出时都是 [JumpBack]。
  const isJumpBack = targetHandle === TargetHandleTypeEnum.JumpBack || !!attributes?.jump_back;
  if (sourceHandle === SourceHandleTypeEnum.Error) return isJumpBack ? "error-jumpback" : "error";
  return isJumpBack ? "jumpback" : "next";
}

export const isErrorKind = (kind: EdgeKind) => kind === "error" || kind === "error-jumpback";
export const isJumpBackKind = (kind: EdgeKind) => kind === "jumpback" || kind === "error-jumpback";

/**节点类型枚举 */
export enum NodeTypeEnum {
  Pipeline = "pipeline",
  External = "external",
  Anchor = "anchor",
  Sticker = "sticker",
  Group = "group",
}

/**节点端点位置类型
 * - left-right: 左入右出（默认）
 * - right-left: 右入左出
 * - top-bottom: 上入下出
 * - bottom-top: 下入上出
 */
export type HandleDirection =
  | "left-right"
  | "right-left"
  | "top-bottom"
  | "bottom-top";

/**默认节点端点位置 */
export const DEFAULT_HANDLE_DIRECTION: HandleDirection = "left-right";

const HANDLE_POSITIONS: Record<HandleDirection, { target: Position; source: Position }> = {
  "left-right": { target: Position.Left, source: Position.Right },
  "right-left": { target: Position.Right, source: Position.Left },
  "top-bottom": { target: Position.Top, source: Position.Bottom },
  "bottom-top": { target: Position.Bottom, source: Position.Top },
};

/** 入口、出口各在卡片的哪一边；脚本里写了不认识的方向时按默认的算。 */
export const handlePositionsOf = (direction?: HandleDirection) =>
  HANDLE_POSITIONS[direction ?? DEFAULT_HANDLE_DIRECTION] ?? HANDLE_POSITIONS[DEFAULT_HANDLE_DIRECTION];

/**节点端点位置选项 */
export const HANDLE_DIRECTION_OPTIONS: {
  value: HandleDirection;
  label: string;
}[] = [
  { value: "left-right", label: "左右" },
  { value: "right-left", label: "右左" },
  { value: "top-bottom", label: "上下" },
  { value: "bottom-top", label: "下上" },
];
