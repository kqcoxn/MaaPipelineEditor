import { act, render, waitFor } from "@testing-library/react";
import { ReactFlow, type Node } from "@xyflow/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LARGE_GRAPH_NODE_COUNT, RouteEngine } from "@/core/routing";
import { useConfigStore } from "@/stores/app/configStore";
import { useFlowStore } from "@/stores/flow";
import type { EdgeType } from "@/stores/flow/types";
import { edgeTypes } from "./edges";
import { EdgeRouteMonitor, EdgeRoutingContext } from "./edgeRouting";
import { SourceHandleTypeEnum, TargetHandleTypeEnum } from "./nodes/constants";

const WIDTH = 200;
const HEIGHT = 120;

/** 测试环境没有真实布局，直接提供尺寸和端点，等价于节点已测量完成。 */
function node(id: string, x: number, y: number): Node {
  const handle = (handleId: string, type: "source" | "target", ratio: number) => ({
    id: handleId,
    type,
    position: (type === "source" ? "right" : "left") as never,
    x: type === "source" ? WIDTH - 4 : -4,
    y: HEIGHT * ratio - 9,
    width: 8,
    height: 18,
  });
  return {
    id,
    position: { x, y },
    data: { label: id },
    measured: { width: WIDTH, height: HEIGHT },
    handles: [
      handle(SourceHandleTypeEnum.Next, "source", 1 / 3),
      handle(TargetHandleTypeEnum.Target, "target", 1 / 3),
    ],
  };
}

const edge = (source: string, target: string): EdgeType => ({
  id: `${source}-${target}`,
  source,
  sourceHandle: SourceHandleTypeEnum.Next,
  target,
  targetHandle: TargetHandleTypeEnum.Target,
  label: 1,
  type: "marked",
});

function Canvas({ nodes, edges, engine, revision }: { nodes: Node[]; edges: EdgeType[]; engine: RouteEngine; revision: number }) {
  return (
    <div style={{ width: 800, height: 600 }}>
      <EdgeRoutingContext.Provider value={engine}>
        <ReactFlow nodes={nodes} edges={edges} edgeTypes={edgeTypes}>
          <EdgeRouteMonitor enabled revision={String(revision)} />
        </ReactFlow>
      </EdgeRoutingContext.Provider>
    </div>
  );
}

const pathOf = (container: HTMLElement, id: string) =>
  container.querySelector(`path.react-flow__edge-path[id="${id}"]`)?.getAttribute("d") ?? "";

/** 路径里出现过的全部坐标点。 */
const pointsOf = (d: string) =>
  [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));

beforeAll(() => {
  globalThis.DOMMatrixReadOnly ??= class {
    m22 = 1;
  } as never;
});
beforeEach(() => useConfigStore.getState().setConfig("edgePathMode", "avoid"));
afterEach(() => useFlowStore.getState().replace([], [], { isFitView: false, skipHistory: true }));

describe("画布走线", () => {
  it("连线绕开中间的卡片，卡片移开后恢复直线", async () => {
    const engine = new RouteEngine();
    const edges = [edge("a", "b")];
    const at = (y: number) => [node("a", 0, 0), node("block", 400, y), node("b", 800, 0)];
    const view = render(<Canvas nodes={at(-20)} edges={edges} engine={engine} revision={1} />);

    const around = pointsOf(pathOf(view.container, "a-b"));
    expect(around[0]).toEqual({ x: 204, y: 40 });
    expect(around.at(-1)).toEqual({ x: 796, y: 40 });
    expect(around.some(({ y }) => y < -20 || y > 100)).toBe(true);

    view.rerender(<Canvas nodes={at(900)} edges={edges} engine={engine} revision={2} />);
    await waitFor(() => expect(pathOf(view.container, "a-b")).toBe("M 204 40 L 796 40"));
  });

  it("短时间内多次变化合并重排", async () => {
    const engine = new RouteEngine();
    const update = vi.spyOn(engine, "update");
    const edges = [edge("a", "b")];
    const at = (x: number) => [node("a", 0, 0), node("b", x, 0)];
    const view = render(<Canvas nodes={at(800)} edges={edges} engine={engine} revision={0} />);
    for (let i = 1; i <= 20; i++) {
      view.rerender(<Canvas nodes={at(800 + i)} edges={edges} engine={engine} revision={i} />);
    }
    await waitFor(() => expect(engine.getRoute("a-b")?.points.at(-1)?.x).toBe(816));
    expect(update.mock.calls.length).toBeLessThan(5);
  });

  it("切换文件后立刻按新的卡片位置重排，不等重排间隔", () => {
    const engine = new RouteEngine();
    const edges = [edge("a", "b")];
    const first = [node("a", 0, 0), node("block", 400, 900), node("b", 800, 0)];
    // 不同文件的节点编号会重复，只是位置不同。
    const second = [node("a", 0, 2000), node("block", 400, 1980), node("b", 800, 2000)];
    const view = render(<Canvas nodes={first} edges={edges} engine={engine} revision={1} />);
    view.rerender(<Canvas nodes={second} edges={edges} engine={engine} revision={2} />);
    const around = pointsOf(pathOf(view.container, "a-b"));
    expect(around[0]).toEqual({ x: 204, y: 2040 });
    expect(around.some(({ y }) => y < 1980 || y > 2100)).toBe(true);
  });

  it("拖动中连线立即跟随端点，不等整图重排", () => {
    const engine = new RouteEngine();
    const edges = [edge("a", "b")];
    const view = render(<Canvas nodes={[node("a", 0, 0), node("b", 800, 0)]} edges={edges} engine={engine} revision={1} />);
    const settled = engine.getRoute("a-b");
    view.rerender(
      <Canvas nodes={[node("a", 0, 0), { ...node("b", 800, 500), dragging: true }]} edges={edges} engine={engine} revision={2} />,
    );
    expect(pointsOf(pathOf(view.container, "a-b")).at(-1)).toEqual({ x: 796, y: 540 });
    expect(engine.getRoute("a-b")).toBe(settled);
  });

  it("大图里的远距离连线收成短桩，选中端点节点后画完整", () => {
    const engine = new RouteEngine();
    const nodes = Array.from({ length: LARGE_GRAPH_NODE_COUNT + 2 }, (_, i) => node(`n${i}`, i * 400, 0));
    const edges = [edge("n0", "n1"), edge("n0", "n20")];
    const view = render(<Canvas nodes={nodes} edges={edges} engine={engine} revision={1} />);
    expect(pathOf(view.container, "n0-n1")).toBe("M 204 40 L 396 40");
    // 分成几小截，都挨着两端，没有哪一截跨过中间。
    const pieces = pathOf(view.container, "n0-n20").split(/(?=M )/).map(pointsOf);
    expect(pieces[0][0]).toEqual({ x: 204, y: 40 });
    const isNearSource = (piece: { x: number }[]) => piece.every(({ x }) => x < 300);
    const isNearTarget = (piece: { x: number }[]) => piece.every(({ x }) => x > 7900);
    expect(pieces.some(isNearTarget)).toBe(true);
    expect(pieces.every((piece) => isNearSource(piece) || isNearTarget(piece))).toBe(true);

    act(() => useFlowStore.setState({ selectedNodeIds: new Set(["n0"]) }));
    const full = pathOf(view.container, "n0-n20");
    expect(full.match(/M /g)).toHaveLength(1);
    expect(pointsOf(full).at(-1)).toEqual({ x: 7996, y: 40 });
  });

  it("脚本里写坏的坐标不会让页面卡死，别的线照常避让", () => {
    const nodes = [node("a", 0, 0), node("block", 400, -20), node("b", 800, 0), node("broken", 1e20, 0)];
    const view = render(<Canvas nodes={nodes} edges={[edge("a", "b"), edge("a", "broken")]} engine={new RouteEngine()} revision={1} />);
    expect(pointsOf(pathOf(view.container, "a-b")).some(({ y }) => y < -20 || y > 100)).toBe(true);
    expect(pathOf(view.container, "a-broken")).not.toBe("");
  });

  it("展开的线在其他卡片移动后重新绕行", async () => {
    const engine = new RouteEngine();
    const nodes = Array.from({ length: LARGE_GRAPH_NODE_COUNT + 2 }, (_, i) => node(`n${i}`, i * 400, i === 0 || i === 10 ? 0 : 5000));
    const edges = [edge("n0", "n10")];
    act(() => useFlowStore.setState({ selectedNodeIds: new Set(["n0"]) }));
    const view = render(<Canvas nodes={nodes} edges={edges} engine={engine} revision={1} />);
    expect(pathOf(view.container, "n0-n10")).toBe("M 204 40 L 3996 40");
    const moved = nodes.map((item) => (item.id === "n5" ? { ...item, position: { x: 2000, y: -20 } } : item));
    view.rerender(<Canvas nodes={moved} edges={edges} engine={engine} revision={2} />);
    await waitFor(() => expect(pointsOf(pathOf(view.container, "n0-n10")).some(({ y }) => y < -20 || y > 100)).toBe(true));
  });
});
