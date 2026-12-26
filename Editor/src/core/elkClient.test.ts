import { afterEach, describe, expect, it, vi } from "vitest";

const graph = {
  id: "root",
  layoutOptions: { "elk.algorithm": "layered", "elk.direction": "RIGHT" },
  children: [{ id: "a", width: 100, height: 50 }, { id: "b", width: 100, height: 50 }],
  edges: [{ id: "e", sources: ["a"], targets: ["b"] }],
};

async function layoutWith(WorkerStub: unknown) {
  vi.resetModules();
  vi.stubGlobal("Worker", WorkerStub);
  const { runElk } = await import("./elkClient");
  const { children = [] } = await runElk(graph);
  return children.map(({ x }) => x!);
}

afterEach(() => vi.unstubAllGlobals());

describe("后台布局不可用时退回当前线程", () => {
  it("创建后台线程被拦截", async () => {
    const [a, b] = await layoutWith(class { constructor() { throw new Error("blocked"); } });
    expect(b).toBeGreaterThan(a);
  });

  it("后台脚本加载失败，不会一直等待", async () => {
    const [a, b] = await layoutWith(
      class extends EventTarget {
        constructor() {
          super();
          setTimeout(() => this.dispatchEvent(new Event("error")), 10);
        }
        postMessage() {}
      },
    );
    expect(b).toBeGreaterThan(a);
  });
});
