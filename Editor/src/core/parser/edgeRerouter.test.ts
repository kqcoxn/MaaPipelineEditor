import { describe, expect, it } from "vitest";
import {
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
} from "@/components/flow/nodes";
import {
  createExternalNode,
  createPipelineNode,
  type EdgeType,
} from "@/stores/flow";
import { rerouteEdgesToNearestReplica } from "./edgeRerouter";

describe("rerouteEdgesToNearestReplica", () => {
  it("keeps edge identity stable when changing the target replica", () => {
    const source = createPipelineNode("node_1", {
      label: "Source",
      position: { x: 900, y: 0 },
    });
    const firstReplica = createExternalNode("node_2", {
      label: "Shared",
      position: { x: 0, y: 0 },
    });
    const nearestReplica = createExternalNode("node_3", {
      label: "Shared",
      position: { x: 800, y: 0 },
    });
    const edge: EdgeType = {
      id: "edge_1",
      source: source.id,
      sourceHandle: SourceHandleTypeEnum.Next,
      target: firstReplica.id,
      targetHandle: TargetHandleTypeEnum.Target,
      label: 1,
      type: "marked",
    };

    const [rerouted] = rerouteEdgesToNearestReplica(
      [source, firstReplica, nearestReplica],
      [edge],
    );

    expect(rerouted).toMatchObject({
      id: "edge_1",
      target: "node_3",
    });
  });

  it("每个来源各配一份副本，离得再近也不和别的来源抢同一份", () => {
    const at = (x: number, y: number) => ({ position: { x, y } });
    const near = createPipelineNode("near", { label: "Near", ...at(0, 0) });
    const far = createPipelineNode("far", { label: "Far", ...at(0, 500) });
    // 两份副本都离 near 近，但 far 也要有自己的一份。
    const first = createExternalNode("first", { label: "Shared", ...at(300, 0) });
    const second = createExternalNode("second", { label: "Shared", ...at(300, 200) });
    const edges = [near, far].map(({ id }): EdgeType => ({
      id, source: id, sourceHandle: SourceHandleTypeEnum.Next,
      target: "first", targetHandle: TargetHandleTypeEnum.Target, label: 1, type: "marked",
    }));
    const result = rerouteEdgesToNearestReplica([near, far, first, second], edges);
    expect(result.map(({ source, target }) => [source, target])).toEqual([["near", "first"], ["far", "second"]]);
  });
});
