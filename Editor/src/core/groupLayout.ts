import type { ElkNode, ElkPort } from "elkjs/lib/elk-api";
import {
  DEFAULT_HANDLE_DIRECTION,
  NodeTypeEnum,
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
  type HandleDirection,
} from "../components/flow/nodes/constants";
import type { EdgeType, NodeType } from "../stores/flow/types";
import { layoutFlow } from "./flowLayout";
import type { FlowLink } from "./flowStructure";
import { dimensions, fitGroup, GROUP_HEADER, GROUP_PADDING, growAncestors, isGroup, layoutRoots, parentId, requireSameParent } from "./layoutGeometry";

const PORT_SIDES: Record<HandleDirection, { target: string; source: string }> = {
  "left-right": { target: "WEST", source: "EAST" },
  "right-left": { target: "EAST", source: "WEST" },
  "top-bottom": { target: "NORTH", source: "SOUTH" },
  "bottom-top": { target: "SOUTH", source: "NORTH" },
};

/** 把卡片四个端点的大致位置告诉 ELK，排序和对齐才会按出入口计算。 */
function createPorts(node: NodeType): ElkPort[] {
  const { width, height } = dimensions(node);
  const direction =
    (node.data as { handleDirection?: HandleDirection }).handleDirection ??
    DEFAULT_HANDLE_DIRECTION;
  const sides = PORT_SIDES[direction];
  const { upper, lower } = HANDLE_RATIO[node.type === NodeTypeEnum.External || node.type === NodeTypeEnum.Anchor ? "reference" : "card"];
  const port = (handle: string, side: string, ratio: number): ElkPort => ({
    id: portId(node.id, handle),
    width: 0,
    height: 0,
    x: side === "EAST" ? width : side === "WEST" ? 0 : width * ratio,
    y: side === "SOUTH" ? height : side === "NORTH" ? 0 : height * ratio,
    layoutOptions: { "elk.port.side": side },
  });
  return [
    port(TargetHandleTypeEnum.Target, sides.target, upper),
    port(TargetHandleTypeEnum.JumpBack, sides.target, lower),
    port(SourceHandleTypeEnum.Next, sides.source, upper),
    port(SourceHandleTypeEnum.Error, sides.source, lower),
  ];
}

const portId = (nodeId: string, handle: string) => `${nodeId}\u0000${handle}`;
/** 分组里的卡片连到外面时，端点投到分组边框上。 */
const innerPortId = (groupId: string, port: string) => `${groupId}\u0000${port}`;

/** 分组的端点就是组内每张卡片的端点，投到外框同一高度，主线进出分组才能对齐。 */
function createGroupPorts(group: NodeType, nodes: NodeType[]): ElkPort[] {
  const { width, height } = dimensions(group);
  const collect = (parent: string, dx: number, dy: number, visiting: Set<string>): ElkPort[] =>
    nodes.filter((node) => parentId(node) === parent).flatMap((node) => {
      const [x, y] = [dx + node.position.x, dy + node.position.y];
      if (isGroup(node)) return visiting.has(node.id) ? [] : collect(node.id, x, y, new Set(visiting).add(node.id));
      return createPorts(node).map((port) => {
        const side = port.layoutOptions!["elk.port.side"];
        return {
          ...port,
          id: innerPortId(group.id, port.id),
          x: side === "WEST" ? 0 : side === "EAST" ? width : x + port.x!,
          y: side === "NORTH" ? 0 : side === "SOUTH" ? height : y + port.y!,
        };
      });
    });
  return collect(group.id, 0, 0, new Set([group.id]));
}

/** 端点在卡片边上的位置，和 nodes.module.less、NodeHandles.tsx 里的一致，直线才真的是直的。 */
const HANDLE_RATIO = {
  card: { upper: 0.333, lower: 0.667 },
  reference: { upper: 0.3, lower: 0.667 },
};

/** 仅供布局使用的连线投影，不更改业务连线端点。 */
export function projectLayoutEdges(nodes: NodeType[], edges: EdgeType[], roots: NodeType[]): FlowLink[] {
  const lookup = new Map(nodes.map((node) => [node.id, node]));
  const ids = new Set(roots.map((node) => node.id));
  const owner = (id: string): string | undefined => {
    const visited = new Set<string>();
    while (!visited.has(id)) {
      if (ids.has(id)) return id;
      visited.add(id);
      const node = lookup.get(id);
      const parent = node && parentId(node);
      if (!parent) return;
      id = parent;
    }
  };
  const seen = new Set<string>();
  return edges.flatMap((edge) => {
    const source = owner(edge.source);
    const target = owner(edge.target);
    if (!source || !target || source === target) return [];
    const endOf = (root: string, id: string, handle?: string | null) => {
      if (!handle) return root;
      return root === id ? portId(id, handle) : innerPortId(root, portId(id, handle));
    };
    const from = endOf(source, edge.source, edge.sourceHandle);
    const to = endOf(target, edge.target, edge.targetHandle);
    const key = JSON.stringify([from, to]);
    if (seen.has(key)) return [];
    seen.add(key);
    const isError = edge.sourceHandle === SourceHandleTypeEnum.Error;
    return [{
      id: edge.id, from, to, source, target,
      // 出错分支排在正常去向后面。
      order: (edge.label ?? 0) + (isError ? 1e6 : 0),
      main: !isError && edge.targetHandle !== TargetHandleTypeEnum.JumpBack,
    }];
  });
}

export interface LayoutRequest { ids?: string[] }

export async function layoutGraph(original: NodeType[], edges: EdgeType[], request: LayoutRequest = {}): Promise<NodeType[]> {
  let nodes = original;
  const roots = layoutRoots(nodes, request.ids);
  requireSameParent(roots);
  if (!roots.length) return nodes;
  if (request.ids && roots.length === 1 && !isGroup(roots[0])) return nodes;

  const arrange = async (ids: string[], insideGroup?: string) => {
    const selected = new Set(ids);
    const targets = nodes.filter((node) => selected.has(node.id));
    if (!targets.length) return;
    const scope = parentId(targets[0]);
    const links = projectLayoutEdges(nodes, edges, targets);
    const children = targets.map((node): ElkNode => {
      const { width, height } = dimensions(node);
      return { id: node.id, width, height, ports: isGroup(node) ? createGroupPorts(node, nodes) : createPorts(node) };
    });
    const placed = await layoutFlow(children, links);
    const minX = Math.min(...placed.map((node) => node.x ?? 0));
    const minY = Math.min(...placed.map((node) => node.y ?? 0));
    const originX = insideGroup ? GROUP_PADDING : Math.max(scope ? GROUP_PADDING : -Infinity, Math.min(...targets.map((node) => node.position.x)));
    let originY = insideGroup ? GROUP_PADDING + GROUP_HEADER : Math.max(scope ? GROUP_PADDING + GROUP_HEADER : -Infinity, Math.min(...targets.map((node) => node.position.y)));

    // 局部结果作为整体避让未选中的同层节点，不移动未选节点。
    const obstacles = nodes.filter((node) => parentId(node) === scope && !selected.has(node.id));
    const width = Math.max(...placed.map((node) => node.x! + node.width!)) - minX;
    const height = Math.max(...placed.map((node) => node.y! + node.height!)) - minY;
    for (let i = 0; i <= obstacles.length; i++) {
      const collisions = obstacles.filter((node) => {
        const size = dimensions(node);
        return originX < node.position.x + size.width + 40 && originX + width + 40 > node.position.x &&
          originY < node.position.y + size.height + 40 && originY + height + 40 > node.position.y;
      });
      if (!collisions.length) break;
      originY = Math.max(...collisions.map((node) => node.position.y + dimensions(node).height + 40));
    }
    const positions = new Map(placed.map((node) => [node.id, { x: (node.x ?? 0) - minX + originX, y: (node.y ?? 0) - minY + originY }]));
    nodes = nodes.map((node) => positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node);
    if (insideGroup) nodes = fitGroup(nodes, insideGroup);
    nodes = growAncestors(nodes, ids);
  };

  const visit = async (node: NodeType, visiting = new Set<string>()) => {
    if (!isGroup(node)) return;
    if (visiting.has(node.id)) throw new Error("分组层级存在循环，无法自动布局");
    const next = new Set(visiting).add(node.id);
    const children = nodes.filter((child) => parentId(child) === node.id);
    for (const child of children) await visit(child, next);
    await arrange(children.map((child) => child.id), node.id);
  };
  for (const root of roots) await visit(root);
  // 单组选中时仅重排组内，保留该分组在外层的位置。
  if (!(request.ids && roots.length === 1 && isGroup(roots[0]))) {
    await arrange(roots.map((node) => node.id));
  }
  return nodes;
}
