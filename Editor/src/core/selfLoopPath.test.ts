import { describe, expect, it } from "vitest";
import type { Point, Side } from "./routing";
import { getRetryLoopPath, getSelfLoopPath } from "./selfLoopPath";

const bounds = { minX: 100, minY: 200, maxX: 420, maxY: 380 };
const directions: { sourcePosition: Side; source: Point; target: Point }[] = [
  { sourcePosition: "right", source: { x: 420, y: 260 }, target: { x: 100, y: 260 } },
  { sourcePosition: "left", source: { x: 100, y: 260 }, target: { x: 420, y: 260 } },
  { sourcePosition: "bottom", source: { x: 200, y: 380 }, target: { x: 200, y: 200 } },
  { sourcePosition: "top", source: { x: 200, y: 200 }, target: { x: 200, y: 380 } },
];

describe("self-loop routing", () => {
  it.each(directions)("keeps $sourcePosition loops and labels outside the node", (direction) => {
    for (const error of [false, true]) {
      for (const radius of [0, 16]) {
        const result = getSelfLoopPath({ ...direction, bounds, error, radius });
        expect(result.points[0]).toEqual(direction.source);
        expect(result.points.at(-1)).toEqual(direction.target);
        // 每段必须在卡片边界之外，不能仅检查折点而漏掉穿过节点的线段。
        for (let i = 1; i < result.points.length; i++) {
          const a = result.points[i - 1];
          const b = result.points[i];
          expect(
            Math.max(a.x, b.x) <= bounds.minX ||
            Math.min(a.x, b.x) >= bounds.maxX ||
            Math.max(a.y, b.y) <= bounds.minY ||
            Math.min(a.y, b.y) >= bounds.maxY,
          ).toBe(true);
        }
        expect(result.labelX < bounds.minX || result.labelX > bounds.maxX ||
          result.labelY < bounds.minY || result.labelY > bounds.maxY).toBe(true);
        expect(result.path).not.toMatch(/NaN|Infinity/);
      }
    }
  });

  it("separates next, error and jump-back lanes", () => {
    const input = { ...directions[0], bounds };
    const next = getSelfLoopPath(input);
    const error = getSelfLoopPath({ ...input, error: true });
    const jump = getSelfLoopPath({ ...input, jumpBack: true });
    expect(next.labelY).toBeLessThan(bounds.minY);
    expect(error.labelY).toBeGreaterThan(bounds.maxY);
    expect(jump.labelY).toBeLessThan(next.labelY);
  });

  it("clamps dragging toward the card and follows resized absolute bounds", () => {
    const input = { ...directions[0], bounds };
    const dragged = getSelfLoopPath({ ...input, offset: { x: 0, y: 1000 } });
    expect(dragged.labelY).toBeLessThan(bounds.minY - 16);
    const resized = getSelfLoopPath({ ...input, bounds: { ...bounds, minY: -100 } });
    expect(resized.labelY).toBeLessThan(-100);
    expect(getSelfLoopPath({ ...input, offset: { x: 0, y: -80 } }).labelY)
      .toBeLessThan(getSelfLoopPath(input).labelY);
  });
});

describe("就地折返的自环", () => {
  // 端点有宽度，出口在卡片外沿再往外 4 像素。
  const outward: Record<Side, Point> = { right: { x: 4, y: 0 }, left: { x: -4, y: 0 }, bottom: { x: 0, y: 4 }, top: { x: 0, y: -4 } };

  it.each(directions)("$sourcePosition 出口：留在卡片外侧，箭头指回卡片，几种自环互相错开", ({ sourcePosition, source: edge }) => {
    const source = { x: edge.x + outward[sourcePosition].x, y: edge.y + outward[sourcePosition].y };
    const loops = [{}, { jumpBack: true }, { error: true }, { error: true, jumpBack: true }]
      .map((kind) => getRetryLoopPath({ source, sourcePosition, ...kind }));
    for (const { path, arrow: { tip, rotation }, label } of loops) {
      const points = [...path.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));
      for (const { x, y } of [...points, tip, label]) {
        expect(x > bounds.minX && x < bounds.maxX && y > bounds.minY && y < bounds.maxY).toBe(false);
      }
      expect(Math.hypot(tip.x - source.x, tip.y - source.y)).toBeGreaterThan(10);
      const angle = (rotation * Math.PI) / 180;
      const { x: outX, y: outY } = outward[sourcePosition];
      expect(Math.cos(angle) * outX + Math.sin(angle) * outY).toBeCloseTo(-4);
    }
    // next 和 on_error 各占一个出口，同一出口的「重试」和「做完再回来」要分开。
    expect(loops[0].arrow.tip).not.toEqual(loops[1].arrow.tip);
    expect(loops[2].arrow.tip).not.toEqual(loops[3].arrow.tip);
  });
});
