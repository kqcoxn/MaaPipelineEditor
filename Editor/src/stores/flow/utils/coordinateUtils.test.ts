import { describe, expect, it } from "vitest";
import { createGroupNode, createPipelineNode } from "../index";
import type { NodeType } from "../types";
import { normalizeImportedNodePosition } from "./coordinateUtils";

const placed = (position: unknown, parentId?: string) =>
  ({ ...createPipelineNode("a"), position, parentId }) as unknown as NodeType;

describe("导入的坐标", () => {
  it.each([null, {}, { x: 100 }, { x: "abc", y: 0 }, { x: 1e20, y: 0 }, { x: NaN, y: NaN }])("写坏的当作原点：%j", (position) => {
    expect(normalizeImportedNodePosition(placed(position), [], "absolute-v1").position).toEqual({ x: 0, y: 0 });
  });

  it("正常的坐标不变；分组的坐标写坏时，组内卡片仍在画布上原来的地方", () => {
    expect(normalizeImportedNodePosition(placed({ x: -300, y: 40.5 }), [], "absolute-v1").position).toEqual({ x: -300, y: 40.5 });
    const group = { ...createGroupNode("g"), position: { x: 1e20, y: 0 } } as unknown as NodeType;
    expect(normalizeImportedNodePosition(placed({ x: 500, y: 60 }, "g"), [group], "absolute-v1").position).toEqual({ x: 500, y: 60 });
  });
});
