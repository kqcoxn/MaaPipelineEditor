import type { ReactFlowInstance, Viewport } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeTypeEnum } from "../../../components/flow/nodes/constants";
import type { EdgeType, NodeType } from "../types";
import { resumeWholeFlow, showWholeFlow } from "./viewportUtils";

const card = (id: string, x: number, y: number) =>
  ({ id, type: NodeTypeEnum.Pipeline, position: { x, y }, measured: { width: 200, height: 200 } }) as NodeType;
const size = { width: 1600, height: 900 };

function show(nodes: NodeType[], links: [string, string][] = [], isCanvasLate = false) {
  let viewport: Viewport | undefined;
  const instance = {
    getNodesBounds: (list: NodeType[]) => {
      const left = Math.min(...list.map(({ position }) => position.x));
      const top = Math.min(...list.map(({ position }) => position.y));
      return {
        x: left, y: top,
        width: Math.max(...list.map(({ position }) => position.x)) + 200 - left,
        height: Math.max(...list.map(({ position }) => position.y)) + 200 - top,
      };
    },
    setViewport: (next: Viewport) => { viewport = next; return Promise.resolve(true); },
  } as unknown as ReactFlowInstance;
  const edges = links.map(([source, target]) => ({ id: `${source}-${target}`, source, target }) as EdgeType);
  const view = { instance, size: isCanvasLate ? { width: 0, height: 0 } : size, nodes, edges };
  showWholeFlow(() => view);
  vi.runAllTimers();
  if (isCanvasLate) {
    view.size = size;
    resumeWholeFlow(() => view);
    vi.runAllTimers();
  }
  const { x, y, zoom } = viewport!;
  const onScreen = ({ position }: NodeType) => ({
    left: position.x * zoom + x, right: (position.x + 200) * zoom + x,
    top: position.y * zoom + y, bottom: (position.y + 200) * zoom + y,
  });
  return { zoom, onScreen };
}

describe("排版后先看整张图", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("放得下就整图都在画面里，小图不放大", () => {
    const nodes = [card("a", -300, 40), card("b", 3000, 40), card("c", 1000, 1400)];
    const { zoom, onScreen } = show(nodes);
    expect(zoom).toBeLessThan(1);
    for (const { left, right, top, bottom } of nodes.map(onScreen)) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(size.width);
      expect(bottom).toBeLessThanOrEqual(size.height);
    }
    expect(show([card("a", 0, 0), card("b", 400, 0)]).zoom).toBe(1);
  });

  it("放不下时缩放停在看得清的程度，入口在画面左上方，和文件里的先后、有没有更靠左上的卡片无关", () => {
    const entry = card("entry", 0, 6000);
    const { zoom, onScreen } = show(
      [card("up", 0, 0), entry, card("far", 30000, 12000)],
      [["entry", "far"], ["far", "up"], ["entry", "entry"]],
    );
    expect(zoom).toBeGreaterThan(0.2);
    const { left, right, top, bottom } = onScreen(entry);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThan(size.width / 2);
    expect(bottom).toBeLessThan(size.height / 2 + 100);
  });

  it("画布还没有尺寸时先等着，有了尺寸再看", () => {
    const nodes = [card("a", 5000, 5000), card("b", 5400, 5000)];
    expect(show(nodes, [], true)).toMatchObject({ zoom: show(nodes).zoom });
  });

  it("窄容器或节点未测量时不会算出 NaN 或反向偏移", () => {
    const nodes = [card("entry", 1200, 800), card("next", 1600, 1200)];
    const edges = [{ id: "entry-next", source: "entry", target: "next" }] as EdgeType[];
    for (const [canvasSize, bounds] of [
      [{ width: 300, height: 200 }, { x: 1200, y: 800, width: 600, height: 600 }],
      [{ width: 110, height: 235 }, { x: 1200, y: 800, width: 0, height: 0 }],
    ] as const) {
      let viewport: Viewport | undefined;
      const instance = {
        getNodesBounds: (list: NodeType[]) =>
          list.length === 1 ? { x: list[0].position.x, y: list[0].position.y, width: 200, height: 200 } : bounds,
        setViewport: (next: Viewport) => { viewport = next; return Promise.resolve(true); },
      } as unknown as ReactFlowInstance;
      showWholeFlow(() => ({ instance, size: canvasSize, nodes, edges }));
      vi.runAllTimers();
      expect(viewport).toBeDefined();
      expect(Number.isFinite(viewport!.x)).toBe(true);
      expect(Number.isFinite(viewport!.y)).toBe(true);
      expect(Number.isFinite(viewport!.zoom)).toBe(true);
      expect(viewport!.zoom).toBeGreaterThanOrEqual(0.5);
      // 入口顶部应落在窄容器可见区域内，不反向推到顶栏外
      const entryTop = nodes[0].position.y * viewport!.zoom + viewport!.y;
      expect(entryTop).toBeGreaterThanOrEqual(0);
      expect(entryTop).toBeLessThan(canvasSize.height);
    }
  });
});
