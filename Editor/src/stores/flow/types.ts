import type {
  ReactFlowInstance,
  Viewport,
  NodeChange,
  EdgeChange,
  Connection,
} from "@xyflow/react";
import {
  NodeTypeEnum,
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
} from "../../components/flow/nodes";
import type { HandleDirection } from "../../components/flow/nodes/constants";

import type { OperationDescriptor } from "@/stores/flow/operationLogStore";

// 位置类型
export type PositionType = {
  x: number;
  y: number;
};

// 边属性类型
export type EdgeAttributesType = {
  jump_back?: boolean;
  anchor?: boolean;
};

// 边类型
export type EdgeType = {
  id: string;
  source: string;
  sourceHandle: SourceHandleTypeEnum;
  target: string;
  targetHandle: TargetHandleTypeEnum;
  label: number;
  type: "marked";
  selected?: boolean;
  attributes?: EdgeAttributesType;
};

// XYWH 坐标类型
type XYWH = [number, number, number, number];

// 识别参数类型
export type RecognitionParamType = {
  roi?: XYWH | string;
  roi_offset?: XYWH;
  template?: string[];
  threshold?: number | number[];
  order_by?: string;
  index?: number;
  method?: number;
  green_mask?: boolean;
  count?: number;
  detector?: string;
  ratio?: number;
  lower?: number[][];
  upper?: number[][];
  connected?: boolean;
  expected?: string | number | (string | number)[];
  replace?: [string, string][];
  only_rec?: boolean;
  model?: string;
  labels?: string[];
  custom_recognition?: string;
  custom_recognition_param?: any;
  [key: string]: any;
};

// 动作参数类型
export type ActionParamType = {
  target?: XYWH | boolean | string;
  target_offset?: XYWH;
  duration?: number;
  begin?: XYWH;
  begin_offset?: XYWH;
  end?: XYWH;
  end_offset?: XYWH;
  swipes?: any[];
  key?: number;
  input_text?: string;
  package?: string;
  exec?: string;
  args?: string[];
  detach?: boolean;
  custom_action?: string;
  custom_action_param?: any;
  [key: string]: any;
};

// 其他参数类型
export type OtherParamType = {
  rate_limit?: number;
  timeout?: number;
  inverse?: boolean;
  enabled?: boolean;
  pre_delay?: number;
  post_delay?: number;
  pre_wait_freezes?: any;
  postWaitFreezes?: any;
  focus?: any;
  [key: string]: any;
};

// 参数合并类型
export type ParamType = RecognitionParamType & ActionParamType & OtherParamType;

// Pipeline 节点数据类型
export type PipelineNodeDataType = {
  label: string;
  recognition: {
    type: string;
    param: RecognitionParamType;
  };
  action: {
    type: string;
    param: ActionParamType;
  };
  others: OtherParamType;
  extras?: any;
  type?: NodeTypeEnum;
  handleDirection?: HandleDirection;
};

// External 节点数据类型
export type ExternalNodeDataType = {
  label: string;
  handleDirection?: HandleDirection;
};

// Anchor 重定向节点数据类型
export type AnchorNodeDataType = {
  label: string;
  handleDirection?: HandleDirection;
};

// Sticker 便签节点颜色主题
export type StickerColorTheme = "yellow" | "green" | "blue" | "pink" | "purple";

// Sticker 便签节点数据类型
export type StickerNodeDataType = {
  label: string;
  content: string;
  color: StickerColorTheme;
};

// Group 分组节点颜色主题
export type GroupColorTheme = "blue" | "green" | "purple" | "orange" | "gray";

// Group 分组节点数据类型
export type GroupNodeDataType = {
  label: string;
  color: GroupColorTheme;
};

// Pipeline 节点类型
export interface PipelineNodeType {
  id: string;
  type: NodeTypeEnum;
  data: PipelineNodeDataType;
  position: PositionType;
  dragging?: boolean;
  selected?: boolean;
  measured?: {
    width: number;
    height: number;
  };
}

// External 节点类型
export interface ExternalNodeType {
  id: string;
  type: NodeTypeEnum;
  data: ExternalNodeDataType;
  position: PositionType;
  dragging?: boolean;
  selected?: boolean;
  measured?: {
    width: number;
    height: number;
  };
}

// Anchor 重定向节点类型
export interface AnchorNodeType {
  id: string;
  type: NodeTypeEnum;
  data: AnchorNodeDataType;
  position: PositionType;
  dragging?: boolean;
  selected?: boolean;
  measured?: {
    width: number;
    height: number;
  };
}

// Sticker 便签节点类型
export interface StickerNodeType {
  id: string;
  type: NodeTypeEnum;
  data: StickerNodeDataType;
  position: PositionType;
  dragging?: boolean;
  selected?: boolean;
  measured?: {
    width: number;
    height: number;
  };
  style?: Record<string, any>;
}

// Group 分组节点类型
export interface GroupNodeType {
  id: string;
  type: NodeTypeEnum;
  data: GroupNodeDataType;
  position: PositionType;
  dragging?: boolean;
  selected?: boolean;
  measured?: {
    width: number;
    height: number;
  };
  style?: Record<string, any>;
}

// 节点联合类型
export type NodeType =
  | PipelineNodeType
  | ExternalNodeType
  | AnchorNodeType
  | StickerNodeType
  | GroupNodeType;

export type NodeSemanticSummary = {
  id: string;
  type: NodeTypeEnum;
  label: string;
};

// ========== Slice 状态类型定义 ==========

// 视口 Slice 状态
export interface FlowViewState {
  instance: ReactFlowInstance | null;
  viewport: Viewport;
  pendingViewport: Viewport | null;
  requestViewport: (viewport?: Viewport) => void;
  size: { width: number; height: number };
  renderAllNodes: boolean; // 大图临时关闭视口裁剪，见 core/renderAllNodes.ts
  updateInstance: (instance: ReactFlowInstance) => void;
  updateViewport: (viewport: Viewport) => void;
  updateSize: (width: number, height: number) => void;
}

// 选择 Slice 状态
export interface FlowSelectionState {
  selectedNodes: NodeType[];
  selectedEdges: EdgeType[];
  targetNode: NodeType | null;
  debouncedSelectedNodes: NodeType[];
  debouncedSelectedEdges: EdgeType[];
  debouncedTargetNode: NodeType | null;
  debounceTimeouts: Record<string, number>;
  updateSelection: (nodes: NodeType[], edges: EdgeType[]) => void;
  selectNodeIds: (
    nodeIds: readonly string[],
    options?: { edgeIds?: readonly string[] },
  ) => void;
  setTargetNode: (node: NodeType | null) => void;
  clearSelection: () => void;
}

// Graph indexes and independently invalidated revision counters.
export interface FlowGraphIndexState {
  nodeById: Map<string, NodeType>;
  nodeSemanticById: Map<string, NodeSemanticSummary>;
  edgeById: Map<string, EdgeType>;
  outgoingEdgeIdsByNodeId: Map<string, string[]>;
  incomingEdgeIdsByNodeId: Map<string, string[]>;
  nodeIdsByTypeAndLabel: Map<string, Set<string>>;
  anchorReferenceIndex: Map<string, Set<string>>;
  selectedNodeIds: Set<string>;
  selectedEdgeIds: Set<string>;
  selectedEdgeEndpointNodeIds: Set<string>;
  hasSelectedSticker: boolean;
  graphRevision: number;
  layoutRevision: number;
  topologyRevision: number;
  semanticRevision: number;
  selectionRevision: number;
}

export interface FlowHistoryEntityPatch<T> {
  id: string;
  before: T | null;
  after: T | null;
  beforeIndex: number;
  afterIndex: number;
  moved: boolean;
}

export interface FlowGraphHistoryPatch {
  nodes: FlowHistoryEntityPatch<NodeType>[];
  edges: FlowHistoryEntityPatch<EdgeType>[];
}

export type FlowHistoryEntry =
  | { kind: "baseline" }
  | { kind: "patch"; patch: FlowGraphHistoryPatch };

export interface FlowHistoryBaseline {
  nodes: NodeType[];
  edges: EdgeType[];
  graphRevision: number;
}

// 历史 Slice 状态
export interface FlowHistoryState {
  historyStack: FlowHistoryEntry[];
  historyIndex: number;
  historyBaseline: FlowHistoryBaseline;
  saveHistory: (delay?: number, opDescriptor?: OperationDescriptor) => void;
  undo: () => boolean;
  redo: () => boolean;
  initHistory: (nodes: NodeType[], edges: EdgeType[]) => void;
  importHistory: (nodes: NodeType[], edges: EdgeType[]) => void;
  clearHistory: () => void;
  trimHistory: (limit: number) => void;
  getHistoryState: () => { canUndo: boolean; canRedo: boolean; isPending: boolean };
}

// 节点 Slice 状态
export interface FlowNodeState {
  nodes: NodeType[];
  nodeIdCounter: number;
  updateNodes: (changes: NodeChange[]) => void;
  addNode: (options?: {
    type?: NodeTypeEnum;
    data?: any;
    position?: PositionType;
    select?: boolean;
    link?: boolean;
    focus?: boolean;
  }) => string;
  setNodeData: (id: string, type: string, key: string, value: any) => void;
  batchSetNodeData: (
    id: string,
    updates: Array<{ type: string; key: string; value: any }>,
  ) => void;
  setNodes: (nodes: NodeType[]) => void;
  resetNodeCounter: () => void;
  groupSelectedNodes: () => void;
  ungroupNodes: (groupId: string) => void;
  attachNodeToGroup: (nodeId: string, groupId: string) => void;
  detachNodeFromGroup: (nodeId: string) => void;
}

// 边 Slice 状态
export interface FlowEdgeState {
  edges: EdgeType[];
  edgeIdCounter: number;
  edgeControlResetKey: number;
  edgeControlResetTargetIds: string[] | null;
  updateEdges: (changes: EdgeChange[]) => void;
  setEdgeData: (id: string, key: string, value: any) => void;
  setEdgeLabel: (id: string, newLabel: number) => void;
  reorderEdges: (
    source: string,
    sourceHandle: SourceHandleTypeEnum,
    orderedEdgeIds: string[],
  ) => void;
  addEdge: (co: Connection, options?: { isCheck?: boolean; userInitiated?: boolean }) => void;
  addEdges: (
    connections: Connection[],
    options?: { isCheck?: boolean; userInitiated?: boolean },
  ) => void;
  setEdges: (edges: EdgeType[]) => void;
  resetEdgeCounter: () => void;
  resetEdgeControls: (targetEdgeIds?: string[]) => void;
}

// 图数据 Slice 状态
export interface FlowGraphState {
  replace: (
    nodes: NodeType[],
    edges: EdgeType[],
    options?: {
      isFitView?: boolean;
      skipHistory?: boolean;
      preserveSelection?: boolean;
      skipSave?: boolean;
    },
  ) => void;
  paste: (
    nodes: NodeType[],
    edges: EdgeType[],
    position?: { x: number; y: number },
    skipProcessFeedback?: boolean,
  ) => Promise<NodeType[]>;
  shiftNodes: (
    direction: "horizontal" | "vertical",
    delta: number,
    targetNodeIds?: string[],
  ) => void;
}

// 路径 Slice 状态
export interface FlowPathState {
  pathMode: boolean; // 是否开启路径模式
  pathStartNodeId: string | null; // 起始节点ID
  pathEndNodeId: string | null; // 结束节点ID
  pathNodeIds: Set<string>; // 路径上的节点ID集合
  pathEdgeIds: Set<string>; // 路径上的边ID集合
  setPathMode: (enabled: boolean) => void;
  setPathStartNode: (nodeId: string | null) => void;
  setPathEndNode: (nodeId: string | null) => void;
  calculatePath: () => void; // 计算路径
  clearPath: () => void; // 清除路径
}

// Anchor 引用索引 Slice 状态
export interface FlowAnchorRefState {
  /** 当前高亮的 anchor 引用节点 ID 集合 */
  anchorRefHighlightedNodeIds: Set<string>;
  /** 当前选中的 anchor 节点名称 */
  selectedAnchorName: string | null;
  /** 设置选中的 anchor 名称（用于高亮引用节点） */
  setSelectedAnchorName: (anchorName: string | null) => void;
  /** 获取使用指定 anchor 的节点 ID 列表 */
  getNodesUsingAnchor: (anchorName: string) => string[];
}

// 合并的 Flow Store 类型
export type FlowStore = FlowViewState &
  FlowSelectionState &
  FlowGraphIndexState &
  FlowHistoryState &
  FlowNodeState &
  FlowEdgeState &
  FlowGraphState &
  FlowPathState &
  FlowAnchorRefState;
