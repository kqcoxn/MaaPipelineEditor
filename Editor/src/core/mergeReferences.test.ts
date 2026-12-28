import { describe, expect, it } from "vitest";
import { NodeTypeEnum, SourceHandleTypeEnum, TargetHandleTypeEnum } from "../components/flow/nodes/constants";
import type { EdgeType, NodeType } from "../stores/flow/types";
import { layoutWhole } from "./groupLayout";

const step = (id: string, height = 80) =>
  ({ id, type: NodeTypeEnum.Pipeline, position: { x: 0, y: 0 }, measured: { width: 220, height }, data: { label: id } }) as NodeType;
const reference = (label: string) =>
  ({ id: label, type: NodeTypeEnum.External, position: { x: 0, y: 0 }, measured: { width: 210, height: 60 }, data: { label } }) as NodeType;
/** 写法同脚本：[JumpBack] 是做完再回来。 */
const flow = (source: string, ...targets: string[]) => targets.map((text, i) => ({
  id: `${source}-${text}`, source, target: text.replace("[JumpBack]", ""), label: i + 1,
  sourceHandle: SourceHandleTypeEnum.Next,
  targetHandle: text.startsWith("[JumpBack]") ? TargetHandleTypeEnum.JumpBack : TargetHandleTypeEnum.Target,
}) as EdgeType);
type Graph = Awaited<ReturnType<typeof layoutWhole>>;
const copiesOf = ({ nodes }: Graph, label: string) => nodes.filter(({ data }) => data.label === label);
const targetOf = ({ nodes, edges }: Graph, id: string) => nodes.find((node) => node.id === edges.find((edge) => edge.id === id)!.target)!;

describe("挨在一起的同名引用合成一张", () => {
  it("上下挨着的几份合成一张，线都接过去，留在最上面那个来源旁边", async () => {
    // 文件里先写的是最下面那个来源，也不影响留在哪。
    const laid = await layoutWhole(["hub", "a", "b", "c"].map((id) => step(id)).concat(reference("X")), [
      ...flow("hub", "a", "b", "c"), ...flow("c", "X"), ...flow("b", "X"), ...flow("a", "X"),
    ]);
    const [shared, ...others] = copiesOf(laid, "X");
    expect(others).toEqual([]);
    expect(laid.edges.filter(({ target }) => target === shared.id)).toHaveLength(3);
    expect(Math.abs(shared.position.y - laid.nodes.find(({ id }) => id === "a")!.position.y)).toBeLessThan(40);
  });

  it("各在自己那一行、隔得开的不合", async () => {
    const laid = await layoutWhole([step("hub"), step("a", 300), step("b", 300), reference("X")], [
      ...flow("hub", "a", "b"), ...flow("a", "X"), ...flow("b", "X"),
    ]);
    expect(copiesOf(laid, "X")).toHaveLength(2);
    expect(targetOf(laid, "a-X").id).not.toBe(targetOf(laid, "b-X").id);
  });

  it("中间隔着别的卡片的不合，哪怕两步要去的名字一样", async () => {
    const laid = await layoutWhole([step("hub", 105), step("a", 105), step("b", 105), step("c", 380), step("d", 380), reference("X"), reference("Y")], [
      ...flow("hub", "a", "b"), ...flow("a", "X", "c", "Y"), ...flow("b", "X", "d", "Y"),
    ]);
    expect([copiesOf(laid, "X"), copiesOf(laid, "Y")].map(({ length }) => length)).toEqual([2, 2]);
  });

  it("相邻两步要去的几张完全一样时整组合用", async () => {
    const laid = await layoutWhole([step("hub"), step("a"), step("b"), reference("X"), reference("Y")], [
      ...flow("hub", "a", "b"), ...flow("a", "X", "[JumpBack]Y"), ...flow("b", "X", "[JumpBack]Y"),
    ]);
    expect([copiesOf(laid, "X"), copiesOf(laid, "Y")].map(({ length }) => length)).toEqual([1, 1]);
  });

  it("几份很多、排成几列，两步的分法又不一样时，也能排好", async () => {
    const names = Array.from({ length: 9 }, (_, i) => `X${i + 1}`);
    const targets = (plain: number) => names.map((name, i) => (i < plain ? name : `[JumpBack]${name}`));
    const laid = await layoutWhole([step("hub"), step("a"), step("b"), ...names.map(reference)], [
      ...flow("hub", "a", "b"), ...flow("a", ...targets(8)), ...flow("b", ...targets(2)),
    ]);
    expect(laid.edges.map(({ id }) => targetOf(laid, id).data.label)).toEqual(["a", "b", ...names, ...names]);
  });

  it("各在一条“做完再回来”的分支里、但挨着的也合", async () => {
    const laid = await layoutWhole([step("hub"), step("a"), step("b"), reference("X")], [
      ...flow("hub", "[JumpBack]a", "[JumpBack]b"), ...flow("a", "X"), ...flow("b", "X"),
    ]);
    expect(copiesOf(laid, "X")).toHaveLength(1);
  });

  it("对齐在一起的两份原来不在同一列时，合成的那张排在两个来源后面", async () => {
    const laid = await layoutWhole([step("a", 200), step("b", 140), step("c", 380), step("d", 380), reference("Y")], [
      ...flow("a", "d", "[JumpBack]Y"), ...flow("b", "c", "[JumpBack]Y"), ...flow("d", "c"),
    ]);
    const [shared, ...others] = copiesOf(laid, "Y");
    expect(others).toEqual([]);
    for (const id of ["a", "b"]) {
      expect(shared.position.x).toBeGreaterThanOrEqual(laid.nodes.find((node) => node.id === id)!.position.x + 220);
    }
  });

  it("随便什么流程：坐标都算得出来，线去的名字不变，再排一次还是一样", async () => {
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    for (let round = 0; round < 40; round++) {
      const steps = Array.from({ length: 4 + random(12) }, (_, i) => step(`n${i}`, 80 + random(6) * 60));
      const names = ["X", "Y", "Z"].slice(0, 1 + random(3));
      const edges = steps.flatMap(({ id }) => {
        const targets = Array.from({ length: random(4) }, () => (random(2) ? names[random(names.length)] : `n${random(steps.length)}`));
        return flow(id, ...[...new Set(targets)].filter((target) => target !== id).map((target) => (random(2) ? `[JumpBack]${target}` : target)));
      });
      const laid = await layoutWhole([...steps, ...names.map(reference)], edges);
      expect(laid.nodes.every(({ position: { x, y } }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
      expect(laid.edges.map(({ id }) => targetOf(laid, id).data.label)).toEqual(edges.map(({ target }) => target));
      const again = await layoutWhole(laid.nodes, laid.edges);
      expect(again.nodes.map(({ id, position }) => ({ id, position }))).toEqual(laid.nodes.map(({ id, position }) => ({ id, position })));
      expect(again.edges).toEqual(laid.edges);
    }
  });
});
