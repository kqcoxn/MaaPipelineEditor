import { describe, expect, it } from "vitest";
import { SourceHandleTypeEnum, TargetHandleTypeEnum } from "../components/flow/nodes/constants";
import { createExternalNode, createGroupNode, createPipelineNode, type EdgeType, type NodeType } from "../stores/flow";
import { splitReferences } from "./splitReferences";

const link = (source: string, target: string): EdgeType => ({
  id: `${source}-${target}`, source, target, label: 1, type: "marked",
  sourceHandle: SourceHandleTypeEnum.Next, targetHandle: TargetHandleTypeEnum.Target,
});
const labels = ({ nodes, edges }: { nodes: NodeType[]; edges: EdgeType[] }) =>
  edges.map(({ source, target }) => [source, nodes.find(({ id }) => id === target)!.data.label]);

describe("外部引用按来源各放一份", () => {
  it("每个来源旁边一份，连线内容不变；普通节点不复制", () => {
    const nodes = [
      createPipelineNode("a", { label: "A" }), createPipelineNode("b", { label: "B" }),
      createPipelineNode("c", { label: "C" }), createExternalNode("home", { label: "Home" }),
    ];
    const edges = [link("a", "home"), link("b", "home"), link("a", "c"), link("b", "c")];
    const result = splitReferences(nodes, edges);
    expect(result.nodes.filter(({ data }) => data.label === "Home")).toHaveLength(2);
    expect(new Set(result.nodes.map(({ id }) => id)).size).toBe(result.nodes.length);
    expect(new Set(result.edges.slice(0, 2).map(({ target }) => target)).size).toBe(2);
    expect(labels(result)).toEqual([["a", "Home"], ["b", "Home"], ["a", "C"], ["b", "C"]]);
    // 已经分开的不再复制，反复排版不会越来越多。
    expect(splitReferences(result.nodes, result.edges).nodes).toHaveLength(result.nodes.length);
  });

  it("同一来源的几条线、同一分组里的几个来源共用一份", () => {
    const inGroup = (node: NodeType) => ({ ...node, parentId: "g" }) as unknown as NodeType;
    const nodes = [
      createGroupNode("g"), inGroup(createPipelineNode("a", { label: "A" })), inGroup(createPipelineNode("b", { label: "B" })),
      createExternalNode("home", { label: "Home" }),
    ];
    const edges = [link("a", "home"), { ...link("a", "home"), id: "again", targetHandle: TargetHandleTypeEnum.JumpBack }, link("b", "home")];
    const result = splitReferences(nodes, edges);
    expect(result.nodes).toBe(nodes);
    expect(result.edges.every(({ target }) => target === "home")).toBe(true);
  });

  it("引用自己就在分组里时不拆：分组存盘只记名字，同名的几份再打开会丢一份", () => {
    const inGroup = (node: NodeType) => ({ ...node, parentId: "g" }) as unknown as NodeType;
    const nodes = [
      createGroupNode("g"), inGroup(createPipelineNode("a", { label: "A" })), inGroup(createPipelineNode("b", { label: "B" })),
      inGroup(createExternalNode("home", { label: "Home" })),
    ];
    expect(splitReferences(nodes, [link("a", "home"), link("b", "home")]).nodes).toBe(nodes);
  });
});
