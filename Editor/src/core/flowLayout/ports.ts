import {
  handlePositionsOf,
  NodeTypeEnum,
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
  type HandleDirection,
} from "../../components/flow/nodes/constants";
import type { NodeType } from "../../stores/flow/types";
import { dimensions, isGroup, parentId } from "../layoutGeometry";
import { ontoEdge, type Side } from "../routing";
import type { Port } from "./block";

/**
 * 端点在卡片边上的位置，和 nodes.module.less（.target、.next 等）、NodeHandles.tsx 里的一致，
 * 直线才真的是直的。只对现代、经典风格成立，极简风格的端点更靠上。
 */
const HANDLE_RATIO = {
  card: { upper: 0.333, lower: 0.667 },
  reference: { upper: 0.3, lower: 0.667 },
};

export const portId = (cardId: string, handle: string) => `${cardId}\u0000${handle}`;
/** 组内卡片的端点投到分组边框上之后的标识。 */
const projectedPortId = (groupId: string, port: string) => `${groupId}\u0000${port}`;

/** 连线一头接在排版里的哪个端点上：rootId 是参与排版的卡片或分组，nodeId 是实际连着的卡片。 */
export function endpointOf(rootId: string, nodeId: string, handle?: string | null): string {
  if (!handle) return rootId;
  const port = portId(nodeId, handle);
  return rootId === nodeId ? port : projectedPortId(rootId, port);
}

/** 卡片的四个端点。 */
function cardPorts(node: NodeType): Port[] {
  const { width, height } = dimensions(node);
  const sides = handlePositionsOf((node.data as { handleDirection?: HandleDirection }).handleDirection);
  const isReference = node.type === NodeTypeEnum.External || node.type === NodeTypeEnum.Anchor;
  const { upper, lower } = HANDLE_RATIO[isReference ? "reference" : "card"];
  const port = (handle: string, side: Side, ratio: number): Port => ({
    id: portId(node.id, handle),
    side,
    ...ontoEdge({ width, height }, side, width * ratio, height * ratio),
  });
  return [
    port(TargetHandleTypeEnum.Target, `${sides.target}`, upper),
    port(TargetHandleTypeEnum.JumpBack, `${sides.target}`, lower),
    port(SourceHandleTypeEnum.Next, `${sides.source}`, upper),
    port(SourceHandleTypeEnum.Error, `${sides.source}`, lower),
  ];
}

/** 分组的端点就是组内每张卡片的端点，投到外框同一高度，主线进出分组才能对齐。 */
function groupPorts(group: NodeType, nodes: NodeType[]): Port[] {
  const size = dimensions(group);
  const collect = (parent: string, dx: number, dy: number, visiting: Set<string>): Port[] =>
    nodes.filter((node) => parentId(node) === parent).flatMap((node) => {
      const [x, y] = [dx + node.position.x, dy + node.position.y];
      if (isGroup(node)) return visiting.has(node.id) ? [] : collect(node.id, x, y, new Set(visiting).add(node.id));
      return cardPorts(node).map((port) => ({
        id: projectedPortId(group.id, port.id),
        side: port.side,
        ...ontoEdge(size, port.side, x + port.x, y + port.y),
      }));
    });
  return collect(group.id, 0, 0, new Set([group.id]));
}

export const portsOf = (node: NodeType, nodes: NodeType[]): Port[] =>
  isGroup(node) ? groupPorts(node, nodes) : cardPorts(node);
