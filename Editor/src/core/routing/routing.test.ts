import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { findBundles } from "./bundles";
import { RouteEngine, routeEdges, type Point, type RouteObstacle, type RouteRequest, type Side } from "./index";

const box = (id: string, x: number, y: number, width = 200, height = 120): RouteObstacle => ({
  id, minX: x, minY: y, maxX: x + width, maxY: y + height,
});

/** 端点冻住：走线改动传进来的坐标就会报错。 */
function edge(from: RouteObstacle, to: RouteObstacle, handles = "next>target"): RouteRequest {
  const [out, into] = handles.split(">");
  const height = (item: RouteObstacle, ratio: number) => item.minY + (item.maxY - item.minY) * ratio;
  return {
    id: `${from.id}-${handles}-${to.id}`,
    sourceId: from.id,
    targetId: to.id,
    sourcePort: `${from.id}|${out}`,
    targetPort: `${to.id}|${into}`,
    kind: handles,
    source: Object.freeze({ x: from.maxX + 4, y: height(from, out === "next" ? 1 / 3 : 2 / 3) }),
    target: Object.freeze({ x: to.minX - 4, y: height(to, into === "target" ? 1 / 3 : 2 / 3) }),
    sourceSide: "right",
    targetSide: "left",
  };
}

/** 从指定的边出去、进来的线，端点都在边的三分之一处。 */
function edgeVia(from: RouteObstacle, sourceSide: Side, to: RouteObstacle, targetSide: Side): RouteRequest {
  const port = ({ minX, minY, maxX, maxY }: RouteObstacle, side: Side) => ({
    x: side === "left" ? minX - 4 : side === "right" ? maxX + 4 : minX + (maxX - minX) / 3,
    y: side === "top" ? minY - 4 : side === "bottom" ? maxY + 4 : minY + (maxY - minY) / 3,
  });
  return { ...edge(from, to), source: port(from, sourceSide), target: port(to, targetSide), sourceSide, targetSide };
}

const segments = (points: Point[]) => points.slice(1).map((b, i) => [points[i], b] as const);

function touchedBoxes(points: Point[], boxes: RouteObstacle[]): string[] {
  return boxes
    .filter((item) =>
      segments(points).some(
        ([a, b]) =>
          Math.max(a.x, b.x) > item.minX && Math.min(a.x, b.x) < item.maxX &&
          Math.max(a.y, b.y) > item.minY && Math.min(a.y, b.y) < item.maxY,
      ),
    )
    .map(({ id }) => id);
}

/** 两条线重合（间距小于 1）的总长度。 */
function sharedLength(first: Point[], second: Point[]): number {
  let total = 0;
  for (const [a, b] of segments(first)) {
    for (const [c, d] of segments(second)) {
      for (const [across, along] of [["x", "y"], ["y", "x"]] as const) {
        if (a[across] !== b[across] || c[across] !== d[across]) continue;
        if (Math.abs(a[across] - c[across]) >= 1) continue;
        total += Math.max(
          0,
          Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) -
            Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along])),
        );
      }
    }
  }
  return total;
}

/** 可重复的伪随机卡片网格：大小、位置和连线都不规则。 */
function randomGraph(seed: number, columns: number, rows: number, edgeCount: number) {
  let state = seed;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 0x100000000;
  const boxes: RouteObstacle[] = [];
  for (let column = 0; column < columns; column++) {
    let y = random() * 200;
    for (let row = 0; row < rows; row++) {
      const height = 60 + random() * 300;
      boxes.push(box(`${column}-${row}`, column * 340 + random() * 40, y, 180 + random() * 60, height));
      y += height + 24 + random() * 60;
    }
  }
  const edges = new Map<string, RouteRequest>();
  while (edges.size < edgeCount) {
    const from = boxes[Math.floor(random() * boxes.length)];
    const to = boxes[Math.floor(random() * boxes.length)];
    if (from === to) continue;
    const item = edge(from, to, `${random() < 0.7 ? "next" : "error"}>${random() < 0.7 ? "target" : "jump"}`);
    edges.set(item.id, item);
  }
  return { boxes, edges: [...edges.values()] };
}

describe("整图正交走线", () => {
  it.each([1, 2, 3, 4])("任何方向的线都不穿过卡片，且端点不变（随机图 %i）", (seed) => {
    const { boxes, edges } = randomGraph(seed, 7, 7, 120);
    const routes = routeEdges(boxes, edges);
    expect(routes.size).toBe(edges.length);
    for (const item of edges) {
      const { points } = routes.get(item.id)!;
      expect(points[0]).toEqual(item.source);
      expect(points[points.length - 1]).toEqual(item.target);
      expect(touchedBoxes(points, boxes)).toEqual([]);
      for (const [a, b] of segments(points)) {
        expect(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeLessThan(0.5);
      }
    }
  });

  it("指向同一入口的线汇成一根主干", () => {
    const sources = [0, 200, 400, 600].map((y, i) => box(`s${i}`, 0, y));
    const target = box("t", 500, 300);
    const routes = routeEdges([...sources, target], sources.map((from) => edge(from, target)));
    const trunks = new Set(
      [...routes.values()].flatMap(({ points }) =>
        segments(points).filter(([a, b]) => a.x === b.x && a.y !== b.y).map(([a]) => a.x),
      ),
    );
    expect(trunks.size).toBe(1);
  });

  it("去向相同的几个出口合用一根主干，各自独有的去向和不同颜色不合并", () => {
    const link = (source: string, target: string, kind = "next") =>
      ({ id: `${source}-${kind}-${target}`, sourcePort: `${source}|${kind}`, targetPort: target, kind });
    const shared = ["a", "b", "c"].flatMap((source) => ["x", "y", "z"].map((target) => link(source, target)));
    const own = [link("a", "w"), ...["x", "y", "z"].map((target) => link("a", target, "error"))];
    const bundles = findBundles([...shared, ...own]);
    expect(new Set(shared.map(({ id }) => bundles.get(id))).size).toBe(1);
    expect(bundles.size).toBe(shared.length);
  });

  it("不相关的线不重合，能避免的交叉不出现", () => {
    // 两两错位相连：a1→b2、a2→b3、a3→b4，竖线区间互相重叠。
    const left = [0, 200, 400].map((y, i) => box(`a${i}`, 0, y));
    const right = [200, 400, 600].map((y, i) => box(`b${i}`, 400, y));
    const edges = left.map((from, i) => edge(from, right[i]));
    const routes = [...routeEdges([...left, ...right], edges).values()].map(({ points }) => points);
    for (let i = 0; i < routes.length; i++) {
      for (let j = i + 1; j < routes.length; j++) {
        expect(sharedLength(routes[i], routes[j])).toBe(0);
        const crossed = segments(routes[i]).some(([a, b]) =>
          segments(routes[j]).some(
            ([c, d]) =>
              Math.max(a.x, b.x) > Math.min(c.x, d.x) && Math.min(a.x, b.x) < Math.max(c.x, d.x) &&
              Math.max(a.y, b.y) > Math.min(c.y, d.y) && Math.min(a.y, b.y) < Math.max(c.y, d.y),
          ),
        );
        expect(crossed).toBe(false);
      }
    }
  });

  /** 卡片都是 200×120，只给出左上角；连线写成“起点>终点”。 */
  const routeAll = (cards: Record<string, [number, number]>, links: string[]) => {
    const boxes = Object.entries(cards).map(([id, [x, y]]) => box(id, x, y));
    const find = (id: string) => boxes.find((item) => item.id === id)!;
    const edges = links.map((link) => edge(find(link.split(">")[0]), find(link.split(">")[1])));
    const routes = routeEdges(boxes, edges);
    return edges.map(({ id }) => routes.get(id)!.points);
  };

  it.each<{ name: string; cards: Record<string, [number, number]>; links: string[] }>([
    {
      name: "一条从卡片出去，一条进到正对面的卡片",
      cards: { a: [0, 0], b: [400, 0], c: [400, 200], d: [1200, 200] },
      links: ["a>d", "c>b"],
    },
    {
      name: "两张卡片正对着，中间隔得很远",
      cards: { a: [0, 0], b: [0, 200], c: [400, 200], d: [1200, 200], e: [1600, 0] },
      links: ["b>e", "a>d"],
    },
  ])("不相关的线不叠着走：$name", ({ cards, links }) => {
    const [first, second] = routeAll(cards, links);
    expect(sharedLength(first, second)).toBe(0);
  });

  it("同一条线能排在一条直线上时，中间不多拐小弯", () => {
    const cards: Record<string, [number, number]> = { a: [0, 0], b: [0, 200], c: [400, 0], d: [400, 200], e: [800, 0], f: [800, 200] };
    const [, points] = routeAll(cards, ["a>b", "e>b", "e>d"]);
    // 从 e 出来、绕回 b：出口、入口各一段，中间只走一条横线。
    const rows = new Set(segments(points).filter(([a, b]) => a.y === b.y && a.x !== b.x).map(([a]) => a.y));
    expect(rows.size).toBe(3);
  });

  it("另一张卡片只贴住出口那张的一角时，仍从空着的出口出去", () => {
    const boxes = [box("a", 0, 0), box("b", 800, 0), box("block", 450, -20), box("corner", 204, 100)];
    const { points } = routeEdges(boxes, [edge(boxes[0], boxes[1])]).get("a-next>target-b")!;
    expect(touchedBoxes(points, boxes)).toEqual([]);
  });

  it("前面贴得很近、但还走得下线的窄缝，从缝里绕出去", () => {
    const boxes = [box("a", 0, 0), box("b", 800, 0), box("near", 207, 0)];
    const { points } = routeEdges(boxes, [edge(boxes[0], boxes[1])]).get("a-next>target-b")!;
    expect(touchedBoxes(points, boxes)).toEqual([]);
  });

  it("很大的分组、离得极远的卡片也很快算完", () => {
    const huge = box("huge", 0, 0, 1e7, 1e7);
    const far = [box("a", 9e5, 9e5), ...Array.from({ length: 8 }, (_, i) => box(`t${i}`, -9e5, -9e5 + i * 200))];
    const started = performance.now();
    routeEdges([huge, ...far], far.slice(1).map((target) => edge(far[0], target)));
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("两条同色线不接成一条：一条的出口段不叠在另一条的入口段上", () => {
    const [a, b, c, d] = [box("a", 0, 0), box("b", 1000, 0), box("c", 300, 200), box("d", 460, 600)];
    const links = [edgeVia(a, "right", d, "top"), edgeVia(c, "top", b, "left")];
    const [first, second] = [...routeEdges([a, b, c, d], links).values()].map(({ points }) => points);
    expect(sharedLength(first, second)).toBe(0);
  });

  it.each<{ into: Side; from: RouteObstacle; out: Side; to: RouteObstacle }>([
    { into: "left", from: box("a", 0, 0), out: "bottom", to: box("b", 72, 400) },
    { into: "right", from: box("a", 137, 0), out: "bottom", to: box("b", 0, 400) },
    { into: "bottom", from: box("a", 0, 84), out: "right", to: box("b", 400, 0) },
    { into: "top", from: box("a", 0, 0), out: "right", to: box("b", 400, 45) },
  ])("进卡片前留出放箭头和序号的一段，不在端点跟前折返（$into 入）", ({ into, from, out, to }) => {
    const { points, label } = [...routeEdges([from, to], [edgeVia(from, out, to, into)]).values()][0];
    const [corner, end] = points.slice(-2);
    const distance = (point: Point) => Math.abs(end.x - point.x) + Math.abs(end.y - point.y);
    expect(distance(corner)).toBeGreaterThan(18);
    expect(distance(label)).toBeGreaterThan(18);
  });

  it("汇合前只剩和主线叠着的一小截时，序号放到拐弯之后", () => {
    const [a, b, main, handler] = [box("a", 0, 0), box("b", 0, 400), box("main", 400, 0), box("handler", 400, 900)];
    const handled = edge(a, handler, "next>jump");
    const routes = routeEdges([a, b, main, handler], [edge(a, main), handled, edge(b, handler, "next>jump")]);
    const { label, points } = routes.get(handled.id)!;
    expect(label).toEqual({ x: points[1].x, y: handled.source.y + 16 });
  });

  it("支持上下方向的端点", () => {
    const top = box("top", 0, 0);
    const middle = box("middle", 0, 220);
    const bottom = box("bottom", 0, 440);
    const vertical = edgeVia(top, "bottom", bottom, "top");
    const { points } = routeEdges([top, middle, bottom], [vertical]).get(vertical.id)!;
    expect(touchedBoxes(points, [top, middle, bottom])).toEqual([]);
    expect(points[1].x).toBe(points[0].x);
  });

  it("超过跨度上限的线标记为收起，不参与走线", () => {
    const boxes = [box("a", 0, 0), box("b", 400, 0), box("far", 9000, 0)];
    const routes = routeEdges(boxes, [edge(boxes[0], boxes[1]), edge(boxes[0], boxes[2])], 2500);
    expect(routes.get("a-next>target-b")?.collapsed).toBe(false);
    expect(routes.get("a-next>target-far")?.collapsed).toBe(true);
  });
});

describe("走线引擎", () => {
  it("只有走线变了的边会拿到新结果", () => {
    const boxes = [box("a", 0, 0), box("b", 400, 0), box("c", 0, 2000), box("d", 400, 2000)];
    const engine = new RouteEngine();
    const update = () => engine.update({ obstacles: boxes, edges: [edge(boxes[0], boxes[1]), edge(boxes[2], boxes[3])] });
    update();
    const untouched = engine.getRoute("a-next>target-b");
    const changed = engine.getRoute("c-next>target-d");
    boxes[3] = box("d", 400, 2300);
    update();
    expect(engine.getRoute("a-next>target-b")).toBe(untouched);
    expect(engine.getRoute("c-next>target-d")).not.toBe(changed);
  });

  it("入口只有一条线时序号贴着箭头，再来一条就退回各自的线上", () => {
    const boxes = [box("a", 0, 0), box("b", 500, 0), box("c", 0, 300)];
    const engine = new RouteEngine();
    const direct = edge(boxes[0], boxes[1]);
    engine.update({ obstacles: boxes, edges: [direct] });
    const alone = engine.getRoute(direct.id)!;
    expect(direct.target.x - alone.label.x).toBeLessThan(40);
    engine.update({ obstacles: boxes, edges: [direct, edge(boxes[2], boxes[1])] });
    const joined = engine.getRoute(direct.id)!;
    expect(joined.points).toEqual(alone.points);
    expect(direct.target.x - joined.label.x).toBeGreaterThan(40);
  });

  it("拖动中的卡片按新位置避让", () => {
    const boxes = [box("a", 0, 0), box("b", 800, 0), box("moved", 400, 1000)];
    const item = edge(boxes[0], boxes[1]);
    const engine = new RouteEngine();
    engine.update({ obstacles: boxes, edges: [item] });
    const blocking = box("moved", 400, -20);
    engine.moveObstacles([blocking]);
    expect(touchedBoxes(engine.routeLive(item).points, [boxes[0], boxes[1], blocking])).toEqual([]);
  });

  it("拖到别的卡片旁边时，线从两张之间的窄缝走，和松手后一样", () => {
    const [a, b] = [box("a", 0, 0), box("b", 520, 0)];
    const engine = new RouteEngine();
    engine.update({ obstacles: [a, b], edges: [edge(a, b)] });
    const close = box("b", 212, -20);
    engine.moveObstacles([close]);
    const live = engine.routeLive(edge(a, close)).points;
    engine.update({ obstacles: [a, close], edges: [edge(a, close)] });
    expect(live).toEqual(engine.getRoute(edge(a, close).id)!.points);
  });

  it("收起的线展开时同样绕开卡片，跨度过大时放弃绕行", () => {
    const boxes = [box("a", 0, 0), box("block", 400, -20), box("b", 800, 0), box("far", 20000, 0)];
    const near = edge(boxes[0], boxes[2]);
    const far = edge(boxes[0], boxes[3]);
    const engine = new RouteEngine();
    engine.update({ obstacles: boxes, edges: [near, far], maxSpan: 100 });
    expect(engine.getRoute(near.id)?.collapsed).toBe(true);
    expect(touchedBoxes(engine.expand(near)!.points, boxes)).toEqual([]);
    expect(engine.expand(far)).toBeNull();
  });

  it("同组共用主干里其余来源超跨度收起后，仅剩的可见来源不标为共用主干", () => {
    const near = box("near", 0, 200);
    const far1 = box("far1", 4000, 0);
    const far2 = box("far2", 4400, 400);
    const targets = [box("t1", 400, 0), box("t2", 400, 200), box("t3", 400, 400)];
    const nearEdges = targets.map((target) => edge(near, target));
    const farEdges = [far1, far2].flatMap((source) => targets.map((target) => edge(source, target)));
    const routes = routeEdges([near, far1, far2, ...targets], [...nearEdges, ...farEdges], 2500);
    for (const item of nearEdges) {
      expect(routes.get(item.id)?.collapsed).toBe(false);
      expect(routes.get(item.id)?.isBundled).toBe(false);
    }
    for (const item of farEdges) {
      expect(routes.get(item.id)?.collapsed).toBe(true);
    }
  });

  describe("一次算不完的图", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      // 每次取时间都前进 1 毫秒，让计算按时间片中断。
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => (now += 1));
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    /** 21×21 的网格，每张卡片连向右边一张。 */
    const grid = (offset: number) => {
      const boxes = Array.from({ length: 21 * 21 }, (_, i) =>
        box(`g${i}`, (i % 21) * 400 + offset, Math.floor(i / 21) * 200));
      const edges = boxes.flatMap((from, i) => (i % 21 < 20 ? [edge(from, boxes[i + 1])] : []));
      return { boxes, edges };
    };
    it("分片计算，新的调用取代旧的", async () => {
      const [first, second] = [grid(0), grid(50)];
      const engine = new RouteEngine();
      const notified = vi.fn();
      engine.subscribe(notified);
      engine.update({ obstacles: first.boxes, edges: first.edges });
      engine.update({ obstacles: second.boxes, edges: second.edges });
      expect(notified).not.toHaveBeenCalled();
      await vi.runAllTimersAsync();
      expect(notified).toHaveBeenCalledTimes(1);
      for (const { id, source, target } of second.edges) {
        const { points } = engine.getRoute(id)!;
        expect([points[0], points[points.length - 1]]).toEqual([source, target]);
      }
    });

    it("重排途中端点又变了的线，等算完再要求重排；其实对得上的不要求", async () => {
      const { boxes, edges } = grid(0);
      const engine = new RouteEngine();
      const stale = vi.fn();
      engine.onStale(stale);
      const recompute = async (reported: RouteRequest) => {
        engine.update({ obstacles: boxes, edges });
        engine.markStale(reported);
        expect(stale).not.toHaveBeenCalled();
        await vi.runAllTimersAsync();
      };
      await recompute(edges[0]);
      expect(stale).not.toHaveBeenCalled();
      await recompute({ ...edges[0], source: { x: 100, y: 124 }, sourceSide: "bottom" });
      expect(stale).toHaveBeenCalledTimes(1);
    });
  });
});
