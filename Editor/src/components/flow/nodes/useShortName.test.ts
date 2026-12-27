import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { createPipelineNode, useFlowStore } from "@/stores/flow";
import { commonNamePrefix, useShortName } from "./useShortName";

const show = (labels: string[]) =>
  useFlowStore.getState().replace(labels.map((label, i) => createPipelineNode(`n${i}`, { label })), [], { isFitView: false, skipHistory: true });

describe("缩短节点名", () => {
  beforeEach(() => show(["Task_Start", "Task_Town", "Task_End", "Other"]));

  it("省去共有的前缀", () => {
    const { result } = renderHook(() => useShortName());
    expect(["Task_Town", "Other"].map(result.current)).toEqual(["Town", "Other"]);
  });

  it("多数名称共有的前缀才算公共前缀", () => {
    expect(commonNamePrefix(["A_x", "A_y", "A_z", "B"])).toBe("A_");
    expect(commonNamePrefix(["A_x", "B_y", "C_z"])).toBe("");
    expect(commonNamePrefix(["Start_Game_Entry"])).toBe("");
    // 后面接着驼峰，说明这一段是词的一部分，切掉会变成 codeMain。
    expect(commonNamePrefix(["redeem_codeMain", "redeem_codeInput", "redeem_codeDone"])).toBe("");
  });

  it("省去后会和另一个节点重名的不省", () => {
    show(["Task_Start", "Task_Town", "Task_End", "Town"]);
    const { result } = renderHook(() => useShortName());
    expect(["Task_Start", "Task_Town", "Town"].map(result.current)).toEqual(["Start", "Task_Town", "Town"]);
  });

  it("改名后换一份；只改字段时沿用，卡片不用跟着重渲染", () => {
    const { result } = renderHook(() => useShortName());
    const initial = result.current;
    act(() => useFlowStore.getState().setNodeData("n0", "others", "timeout", 3000));
    expect(result.current).toBe(initial);
    act(() => useFlowStore.getState().setNodeData("n3", "data", "label", "Town"));
    expect(result.current("Task_Town")).toBe("Task_Town");
  });
});
