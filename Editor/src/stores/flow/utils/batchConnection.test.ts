import { describe, expect, it } from "vitest";
import {
  SourceHandleTypeEnum,
  TargetHandleTypeEnum,
} from "@/components/flow/nodes";
import {
  createAnchorNode,
  createExternalNode,
  createGroupNode,
  createPipelineNode,
  createStickerNode,
} from "..";
import {
  expandBatchConnections,
  resolveQuickCreateSources,
} from "./batchConnection";

describe("batchConnection", () => {
  it("expands multi-source connections to the same target and filters unsupported nodes", () => {
    const p1 = createPipelineNode("p1", { label: "P1" });
    const p2 = createPipelineNode("p2", { label: "P2" });
    const ext = createExternalNode("ext", { label: "Ext" });
    const anchor = createAnchorNode("anchor", { label: "Anchor" });
    const sticker = createStickerNode("sticker", { label: "Note" });
    const group = createGroupNode("group", { label: "Group" });
    const target = createPipelineNode("target", { label: "Target" });

    const expanded = expandBatchConnections(
      {
        source: p1.id,
        sourceHandle: SourceHandleTypeEnum.Error,
        target: target.id,
        targetHandle: TargetHandleTypeEnum.JumpBack,
      },
      [p1, p2, ext, anchor, sticker, group, target],
    );

    expect(expanded).toEqual([
      {
        source: "p1",
        sourceHandle: SourceHandleTypeEnum.Error,
        target: "target",
        targetHandle: TargetHandleTypeEnum.JumpBack,
      },
      {
        source: "p2",
        sourceHandle: SourceHandleTypeEnum.Error,
        target: "target",
        targetHandle: TargetHandleTypeEnum.JumpBack,
      },
    ]);
  });

  it("expands single-source to multi-target when dragging into selected nodes", () => {
    const source = createPipelineNode("source", { label: "Source" });
    const p1 = createPipelineNode("p1", { label: "P1" });
    const ext = createExternalNode("ext", { label: "Ext" });
    const anchor = createAnchorNode("anchor", { label: "Anchor" });
    const sticker = createStickerNode("sticker", { label: "Note" });

    const expanded = expandBatchConnections(
      {
        source: source.id,
        sourceHandle: SourceHandleTypeEnum.Next,
        target: p1.id,
        targetHandle: TargetHandleTypeEnum.Target,
      },
      [p1, ext, anchor, sticker],
    );

    expect(expanded).toEqual([
      {
        source: "source",
        sourceHandle: SourceHandleTypeEnum.Next,
        target: "p1",
        targetHandle: TargetHandleTypeEnum.Target,
      },
      {
        source: "source",
        sourceHandle: SourceHandleTypeEnum.Next,
        target: "ext",
        targetHandle: TargetHandleTypeEnum.Target,
      },
      {
        source: "source",
        sourceHandle: SourceHandleTypeEnum.Next,
        target: "anchor",
        targetHandle: TargetHandleTypeEnum.Target,
      },
    ]);
  });

  it("does not batch-expand when dragging from an unselected node and preserves explicit self-loop", () => {
    const p1 = createPipelineNode("p1", { label: "P1" });
    const p2 = createPipelineNode("p2", { label: "P2" });
    const other = createPipelineNode("other", { label: "Other" });

    const fromUnselected = expandBatchConnections(
      {
        source: other.id,
        sourceHandle: SourceHandleTypeEnum.Next,
        target: "dest",
        targetHandle: TargetHandleTypeEnum.Target,
      },
      [p1, p2],
    );
    expect(fromUnselected).toHaveLength(1);
    expect(fromUnselected[0].source).toBe("other");

    const selfLoop = expandBatchConnections(
      {
        source: p1.id,
        sourceHandle: SourceHandleTypeEnum.Next,
        target: p1.id,
        targetHandle: TargetHandleTypeEnum.Target,
      },
      [p1],
    );
    expect(selfLoop).toEqual([
      {
        source: "p1",
        sourceHandle: SourceHandleTypeEnum.Next,
        target: "p1",
        targetHandle: TargetHandleTypeEnum.Target,
      },
    ]);
  });

  it("resolves quick-create sources only when dragged handle belongs to multi-selection", () => {
    const p1 = createPipelineNode("p1", { label: "P1" });
    const p2 = createPipelineNode("p2", { label: "P2" });
    const ext = createExternalNode("ext", { label: "Ext" });

    expect(resolveQuickCreateSources("p2", [p1, p2, ext])).toEqual(["p2", "p1"]);
    expect(resolveQuickCreateSources("other", [p1, p2])).toEqual(["other"]);
  });
});
