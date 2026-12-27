import type { ReactFlowInstance } from "@xyflow/react";
import type { NodeType, PositionType } from "../types";

export type CoordinateMode = "relative-legacy" | "absolute-v1";

export interface RectLike {
  x: number;
  y: number;
  width: number;
  height: number;
}
const DEFAULT_NODE_WIDTH = 200;
const DEFAULT_NODE_HEIGHT = 100;

type NodeWithParent = NodeType & { parentId?: string };
export type NodeLookup = NodeType[] | ReadonlyMap<string, NodeType>;
type NodeWithLayout = {
  measured?: {
    width?: number;
    height?: number;
  };
  width?: number;
  height?: number;
  style?: {
    width?: number;
    height?: number;
  };
};

function getParentId(node: NodeType): string | undefined {
  return (node as NodeWithParent).parentId;
}

function findNodeById(nodes: NodeLookup, id: string): NodeType | undefined {
  return Array.isArray(nodes)
    ? nodes.find((node) => node.id === id)
    : (nodes as ReadonlyMap<string, NodeType>).get(id);
}

function resolveRectDimensions(
  ...sources: Array<NodeWithLayout | undefined>
): { width: number; height: number } {
  const width =
    sources.find((source) => source?.measured?.width != null)?.measured?.width ??
    sources.find((source) => source?.width != null)?.width ??
    sources.find((source) => source?.style?.width != null)?.style?.width ??
    DEFAULT_NODE_WIDTH;
  const height =
    sources.find((source) => source?.measured?.height != null)?.measured?.height ??
    sources.find((source) => source?.height != null)?.height ??
    sources.find((source) => source?.style?.height != null)?.style?.height ??
    DEFAULT_NODE_HEIGHT;

  return { width, height };
}

export function toRelativePositionFromParentAbsolute(
  absolutePosition: PositionType,
  parentAbsolutePosition: PositionType,
): PositionType {
  return {
    x: absolutePosition.x - parentAbsolutePosition.x,
    y: absolutePosition.y - parentAbsolutePosition.y,
  };
}

export function resolveParentChain(
  node: NodeType,
  allNodes: NodeLookup,
): NodeType[] {
  const chain: NodeType[] = [];
  const visited = new Set<string>();
  let currentParentId = getParentId(node);

  while (currentParentId && !visited.has(currentParentId)) {
    visited.add(currentParentId);
    const parentNode = findNodeById(allNodes, currentParentId);
    if (!parentNode) {
      break;
    }
    chain.unshift(parentNode);
    currentParentId = getParentId(parentNode);
  }

  return chain;
}

export function getNodeAbsolutePosition(
  node: NodeType,
  allNodes: NodeLookup,
): PositionType {
  const absolutePosition = { ...node.position };
  const parentChain = resolveParentChain(node, allNodes);

  parentChain.forEach((parentNode) => {
    absolutePosition.x += parentNode.position.x;
    absolutePosition.y += parentNode.position.y;
  });

  return absolutePosition;
}

export function getNodeAbsoluteRect(
  node: NodeType,
  allNodes: NodeLookup,
): RectLike {
  const absolutePosition = getNodeAbsolutePosition(node, allNodes);
  const { width, height } = resolveRectDimensions(node as NodeWithLayout);

  return {
    x: absolutePosition.x,
    y: absolutePosition.y,
    width,
    height,
  };
}

export function getRuntimeNodeAbsoluteRect(
  instance: ReactFlowInstance | null,
  nodeId: string,
  fallbackNode?: NodeType,
  allNodes?: NodeLookup,
): RectLike | undefined {
  const runtimeNode = instance?.getInternalNode(nodeId);
  const runtimePosition = runtimeNode?.internals?.positionAbsolute;

  if (runtimePosition) {
    const { width, height } = resolveRectDimensions(
      runtimeNode as NodeWithLayout,
      runtimeNode?.internals?.userNode as NodeWithLayout | undefined,
      fallbackNode as NodeWithLayout | undefined,
    );

    return {
      x: runtimePosition.x,
      y: runtimePosition.y,
      width,
      height,
    };
  }

  if (!fallbackNode || !allNodes) {
    return undefined;
  }

  return getNodeAbsoluteRect(fallbackNode, allNodes);
}

export function toRelativePosition(
  absolutePosition: PositionType,
  parentNode: NodeType,
  allNodes?: NodeLookup,
): PositionType {
  const parentAbsolute = allNodes
    ? getNodeAbsolutePosition(parentNode, allNodes)
    : parentNode.position;

  return toRelativePositionFromParentAbsolute(
    absolutePosition,
    parentAbsolute,
  );
}

/** 把几个方框都包进去的范围。 */
export function rectAround(rects: RectLike[]): RectLike {
  const [x, y] = [Math.min(...rects.map((rect) => rect.x)), Math.min(...rects.map((rect) => rect.y))];
  return {
    x, y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
  };
}

/** 坐标超过它就是脚本里写坏了，没有图会排得这么远。 */
const MAX_COORDINATE = 1e6;
export const isSaneCoordinate = (value: number) => Math.abs(value) < MAX_COORDINATE;

/** 坐标缺了、不是数字或远得离谱时当作原点。留着的话排版会跟着算坏，整张图都找不到，走线还会卡死页面。 */
function sanePosition(position: unknown): PositionType {
  const { x, y } = (position ?? {}) as Partial<PositionType>;
  const [left, top] = [Number(x), Number(y)];
  return isSaneCoordinate(left) && isSaneCoordinate(top) ? { x: left, y: top } : { x: 0, y: 0 };
}

export function normalizeImportedNodePosition(
  imported: NodeType,
  allNodes: NodeLookup,
  coordinateMode: CoordinateMode,
): NodeType {
  const node: NodeType = { ...imported, position: sanePosition(imported.position) };
  const parentId = getParentId(node);
  if (!parentId) {
    return node;
  }

  const parentNode = findNodeById(allNodes, parentId);
  if (!parentNode) {
    const normalizedNode = {
      ...(node as NodeWithParent),
      parentId: undefined,
    };
    return normalizedNode as unknown as NodeType;
  }

  if (coordinateMode !== "absolute-v1") {
    return node;
  }

  return {
    ...node,
    position: toRelativePositionFromParentAbsolute(
      node.position,
      sanePosition(parentNode.position),
    ),
  };
}

export function serializeNodePosition(
  node: NodeType,
  allNodes: NodeLookup,
): PositionType {
  return getNodeAbsolutePosition(node, allNodes);
}
