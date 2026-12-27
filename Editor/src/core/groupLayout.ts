import { edgeKindOf, isErrorKind } from "../components/flow/nodes/constants";
import type { EdgeType, NodeType } from "../stores/flow/types";
import { endpointOf, layoutFlow, portsOf, type Card, type FlowLink } from "./flowLayout";
import { dimensions, fitGroup, GROUP_HEADER, GROUP_PADDING, growAncestors, isGroup, layoutRoots, parentId, requireSameParent, selfAndAncestors } from "./layoutGeometry";
import { mergeReferences } from "./mergeReferences";
import { splitReferences } from "./splitReferences";

/** 仅供布局使用的连线投影，不更改业务连线端点。 */
export function projectLayoutEdges(nodes: NodeType[], edges: EdgeType[], roots: NodeType[]): FlowLink[] {
  const lookup = new Map(nodes.map((node) => [node.id, node]));
  const rootIds = new Set(roots.map(({ id }) => id));
  /** 参与这次排版的是节点自己，还是它外面的哪一层分组。 */
  const rootOf = (id: string) => {
    const node = lookup.get(id);
    return node && selfAndAncestors(node, lookup).find((item) => rootIds.has(item.id))?.id;
  };
  const seen = new Set<string>();
  return edges.flatMap((edge) => {
    const [source, target] = [rootOf(edge.source), rootOf(edge.target)];
    if (!source || !target || source === target) return [];
    const from = endpointOf(source, edge.source, edge.sourceHandle);
    const to = endpointOf(target, edge.target, edge.targetHandle);
    const key = JSON.stringify([from, to]);
    if (seen.has(key)) return [];
    seen.add(key);
    const kind = edgeKindOf(edge);
    return [{
      id: edge.id, source, target, from, to, kind,
      // 出错分支排在正常去向后面。
      order: (edge.label ?? 0) + (isErrorKind(kind) ? 1e6 : 0),
      main: kind === "next",
    }];
  });
}

/** ids 只排选中的；drawnEdges 是图上要画的全部连线，有的只画不参与排时才给。 */
export interface LayoutRequest { ids?: string[]; drawnEdges?: EdgeType[] }

/** 重排整张图：引用在每个来源旁边各放一份，排出来挨在一起的合成一张，再排一次。 */
export async function layoutWhole(original: NodeType[], originalEdges: EdgeType[]): Promise<{ nodes: NodeType[]; edges: EdgeType[] }> {
  const split = splitReferences(original, originalEdges);
  const nodes = await layoutGraph(split.nodes, split.edges);
  const merged = mergeReferences(nodes, split.edges);
  if (!merged) return { nodes, edges: split.edges };
  return { nodes: await layoutGraph(merged.nodes, merged.ownEdges, { drawnEdges: merged.edges }), edges: merged.edges };
}

/** 只挪位置，不增减卡片。 */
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
    const targetCards = targets.map((node): Card => {
      const { width, height } = dimensions(node);
      return { id: node.id, x: 0, y: 0, width, height, ports: portsOf(node, nodes) };
    });
    const { cards, width, height } = await layoutFlow(
      targetCards,
      projectLayoutEdges(nodes, edges, targets),
      projectLayoutEdges(nodes, request.drawnEdges ?? edges, targets),
    );
    const originX = insideGroup ? GROUP_PADDING : Math.max(scope ? GROUP_PADDING : -Infinity, Math.min(...targets.map((node) => node.position.x)));
    let originY = insideGroup ? GROUP_PADDING + GROUP_HEADER : Math.max(scope ? GROUP_PADDING + GROUP_HEADER : -Infinity, Math.min(...targets.map((node) => node.position.y)));

    // 局部结果作为整体避让未选中的同层节点，不移动未选节点。
    const obstacles = nodes.filter((node) => parentId(node) === scope && !selected.has(node.id));
    for (let i = 0; i <= obstacles.length; i++) {
      const collisions = obstacles.filter((node) => {
        const size = dimensions(node);
        return originX < node.position.x + size.width + 40 && originX + width + 40 > node.position.x &&
          originY < node.position.y + size.height + 40 && originY + height + 40 > node.position.y;
      });
      if (!collisions.length) break;
      originY = Math.max(...collisions.map((node) => node.position.y + dimensions(node).height + 40));
    }
    const positions = new Map(cards.map(({ id, x, y }) => [id, { x: x + originX, y: y + originY }]));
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
