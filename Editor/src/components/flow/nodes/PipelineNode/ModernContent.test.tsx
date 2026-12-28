import { cleanup, render, screen } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { afterEach, expect, it } from "vitest";

import { createPipelineNode } from "@/stores/flow";
import { ModernContent } from "./ModernContent";

const show = (others: Record<string, unknown>) => {
  const { id, data } = createPipelineNode("start", { label: "Start" });
  render(<ReactFlowProvider><ModernContent data={{ ...data, others }} props={{ id } as NodeProps} /></ReactFlowProvider>);
};
afterEach(cleanup);

it("focus 里写什么键都能显示，不会让页面崩掉", () => {
  show({ focus: { constructor: "abc", replace: [{ toString: "abc" }], "Node.Recognition.Succeeded": "找到了" } });
  expect(screen.getByText("constructor")).toBeTruthy();
  expect(screen.getByText("（toString: abc）")).toBeTruthy();
  expect(screen.getByText("找到了")).toBeTruthy();
});

it("max_hit 没写成数字、focus 写成 false 时照样显示", () => {
  show({ max_hit: { toString: "abc" }, focus: false });
  expect(screen.getByText("toString: abc")).toBeTruthy();
  expect(screen.getByText("focus").parentElement?.textContent).toBe("focusfalse");
});
