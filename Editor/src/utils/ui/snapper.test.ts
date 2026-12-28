import { toPng } from "html-to-image";
import { expect, it, vi } from "vitest";
import type { EdgeType, NodeType } from "@/stores/flow/types";
import { saveNodesToImage } from "./snapper";

vi.mock("html-to-image", () => ({ toPng: vi.fn(async () => "data:,") }));

it("只导出选中的卡片时，也包进它们之间绕到外面的线，别的线不算", async () => {
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  document.body.innerHTML = `<div class="react-flow__viewport"><svg>
    <path id="back" class="react-flow__edge-path"/><path id="other" class="react-flow__edge-path"/></svg></div>`;
  const setBox = (id: string, x: number, y: number, width: number, height: number) =>
    Object.assign(document.getElementById(id)!, { getBBox: () => ({ x, y, width, height }) });
  setBox("back", -100, -80, 1200, 200);
  setBox("other", -5000, 0, 9000, 10);

  const card = (id: string, x: number) => ({ id, position: { x, y: 0 }, measured: { width: 200, height: 120 }, data: {} }) as unknown as NodeType;
  const [a, b, c] = [card("a", 0), card("b", 800), card("c", 3000)];
  const edges = [{ id: "back", source: "b", target: "a" }, { id: "other", source: "a", target: "c" }] as EdgeType[];
  await saveNodesToImage([a, b], [a, b, c], edges, "file");
  // 四边各留 50 的空白。
  expect(vi.mocked(toPng).mock.calls[0][1]).toMatchObject({ width: 1300, height: 300, style: { transform: "translate(150px, 130px)" } });
});

it("选中分组时连同组内的卡片一起导出，按画布上的位置算范围；没选中的不画进去", async () => {
  vi.mocked(toPng).mockClear();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  document.body.innerHTML = `<div class="react-flow__viewport"><svg><g class="react-flow__edge" data-id="inner"/><g class="react-flow__edge" data-id="outer"/></svg>
    <div class="react-flow__node" data-id="a"></div><div class="react-flow__node" data-id="c"></div><div data-edge-id="outer"></div></div>`;
  const node = (id: string, x: number, width: number, parentId?: string) =>
    ({ id, position: { x, y: 0 }, parentId, measured: { width, height: 200 }, data: {} }) as unknown as NodeType;
  const nodes = [node("g", 2000, 1100), node("a", 40, 200, "g"), node("b", 840, 200, "g"), node("c", 0, 200)];
  const edges = [{ id: "inner", source: "a", target: "b" }, { id: "outer", source: "b", target: "c" }] as EdgeType[];
  await saveNodesToImage([nodes[0]], nodes, edges, "file");
  const [, options] = vi.mocked(toPng).mock.calls[0];
  expect(options).toMatchObject({ width: 1200, height: 300, style: { transform: "translate(-1950px, 50px)" } });
  const isDrawn = (selector: string) => options!.filter!(document.querySelector<HTMLElement>(selector)!);
  expect(["[data-id=a]", "[data-id=inner]", "[data-id=c]", "[data-id=outer]", "[data-edge-id=outer]"].map(isDrawn))
    .toEqual([true, true, false, false, false]);
});
