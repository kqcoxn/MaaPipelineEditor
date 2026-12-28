import { describe, expect, it } from "vitest";
import { SourceHandleTypeEnum, TargetHandleTypeEnum } from "@/components/flow/nodes";
import {
  createExternalNode,
  createGroupNode,
  createPipelineNode,
  getNodeAbsolutePosition,
  useFlowStore,
  type EdgeType,
  type NodeType,
} from "@/stores/flow";
import { layoutWhole } from "../groupLayout";
import { rerouteEdgesToNearestReplica } from "./edgeRerouter";
import { flowToPipelineString } from "./exporter";
import { pipelineToFlow } from "./importer";

describe("rerouteEdgesToNearestReplica", () => {
  it("keeps edge identity stable when changing the target replica", () => {
    const source = createPipelineNode("node_1", {
      label: "Source",
      position: { x: 900, y: 0 },
    });
    const firstReplica = createExternalNode("node_2", {
      label: "Shared",
      position: { x: 0, y: 0 },
    });
    const nearestReplica = createExternalNode("node_3", {
      label: "Shared",
      position: { x: 800, y: 0 },
    });
    const edge: EdgeType = {
      id: "edge_1",
      source: source.id,
      sourceHandle: SourceHandleTypeEnum.Next,
      target: firstReplica.id,
      targetHandle: TargetHandleTypeEnum.Target,
      label: 1,
      type: "marked",
    };

    const [rerouted] = rerouteEdgesToNearestReplica(
      [source, firstReplica, nearestReplica],
      [edge],
    );

    expect(rerouted).toMatchObject({
      id: "edge_1",
      target: "node_3",
    });
  });

  const link = (source: string, target: string, label = 1): EdgeType => ({
    id: `${source}-${target}`, source, sourceHandle: SourceHandleTypeEnum.Next,
    target, targetHandle: TargetHandleTypeEnum.Target, label, type: "marked",
  });

  it("每个来源各配一份副本，离得再近也不和别的来源抢同一份", () => {
    const at = (x: number, y: number) => ({ position: { x, y } });
    // 两个来源都离第一份更近，但各要有自己的一份。
    const nodes = [
      createPipelineNode("near", { label: "Near", ...at(0, 0) }), createPipelineNode("far", { label: "Far", ...at(0, 200) }),
      createExternalNode("first", { label: "Shared", ...at(300, 0) }), createExternalNode("second", { label: "Shared", ...at(300, -900) }),
    ];
    const result = rerouteEdgesToNearestReplica(nodes, [link("near", "first"), link("far", "first")]);
    expect(new Set(result.map(({ target }) => target))).toEqual(new Set(["first", "second"]));
  });

  it("脚本里某份副本的坐标写坏了，也能配完", () => {
    const nodes = [
      createPipelineNode("a", { label: "A" }), createPipelineNode("b", { label: "B" }),
      createExternalNode("x", { label: "X" }), { ...createExternalNode("x2", { label: "X" }), position: { x: 100 } } as unknown as NodeType,
    ];
    const result = rerouteEdgesToNearestReplica(nodes, [link("a", "x"), link("b", "x")]);
    expect(new Set(result.map(({ target }) => target))).toEqual(new Set(["x", "x2"]));
  });

  describe("自动布局之后存盘再打开", () => {
    const inGroup = (node: NodeType) => ({ ...node, parentId: "g" }) as unknown as NodeType;
    const step = (id: string, height = 150) => ({ ...createPipelineNode(id, { label: id }), measured: { width: 220, height } }) as NodeType;
    const shared = { ...createExternalNode("x", { label: "X" }), measured: { width: 210, height: 60 } } as NodeType;
    const arrange = async (nodes: NodeType[], edges: EdgeType[]) => {
      const laid = await layoutWhole(nodes, edges);
      useFlowStore.getState().replace(laid.nodes, laid.edges, { skipHistory: true });
    };
    const save = () => flowToPipelineString({ forceExportConfig: true });
    /** 每条线从哪个节点出发、连着的那张在画布上的哪里。 */
    const ends = () => {
      const { nodes, edges, nodeById } = useFlowStore.getState();
      return Object.fromEntries(edges.map(({ source, target }) => {
        const [from, to] = [nodeById.get(source)!, nodeById.get(target)!];
        const { x, y } = getNodeAbsolutePosition(to, nodes);
        return [`${from.data.label} → ${to.data.label}`, `${Math.round(x)},${Math.round(y)}`];
      }));
    };
    const cards = () => useFlowStore.getState().nodes.length;

    it("每个来源连的还是自己旁边那份，下一步离得更近也不抢；节点先后被别的工具打乱、文件里没写明谁连哪份时也一样", async () => {
      await arrange([step("a"), step("b"), shared], [link("a", "b"), link("a", "x", 2), link("b", "x")]);
      const [laid, saved] = [ends(), save()];
      const { a, ...rest } = JSON.parse(saved);
      const unwritten = JSON.stringify(JSON.parse(saved), (key, value) => (key === "used_by" ? undefined : value));
      for (const text of [saved, JSON.stringify({ ...rest, a }), unwritten]) {
        await pipelineToFlow({ pString: text });
        expect(ends()).toEqual(laid);
      }
    });

    it("端点改成右入左出时也对得上：排版不看端点朝向，总是往右排", async () => {
      const flipped = ["a", "b"].map((id) => {
        const node = step(id);
        return { ...node, data: { ...node.data, handleDirection: "right-left" } } as unknown as NodeType;
      });
      await arrange([...flipped, shared], [link("a", "b"), link("a", "x", 2), link("b", "x")]);
      const laid = ends();
      await pipelineToFlow({ pString: save() });
      expect(ends()).toEqual(laid);
    });

    it("几个来源合用一份的，打开还是合用；离别人那份更近也不认错，反复存盘文件不变", async () => {
      const [short, tall] = [["a", "b", "c"].map((id) => step(id, 80)), step("d", 600)];
      const edges = [
        link("hub", "a"), link("hub", "b", 2), link("hub", "c", 3), link("hub", "d", 4),
        ...["a", "b", "c", "d"].map((id) => link(id, "x")),
      ];
      await arrange([step("hub"), ...short, tall, shared], edges);
      // 前三个挨着，合用一份；d 有自己的一份。把合用的手动挪到 d 那份的后面，前三个就都离 d 那份更近。
      const { nodes, nodeById } = useFlowStore.getState();
      const last = nodeById.get(useFlowStore.getState().edges.find(({ source }) => source === "d")!.target)!;
      useFlowStore.getState().replace(
        nodes.map((node) => (node.data.label === "X" && node.id !== last.id ? { ...node, position: { x: last.position.x, y: last.position.y + 500 } } : node)),
        useFlowStore.getState().edges, { skipHistory: true },
      );
      const [laid, count, saved] = [ends(), cards(), save()];
      expect(new Set([laid["a → X"], laid["b → X"], laid["c → X"]]).size).toBe(1);
      expect(laid["d → X"]).not.toBe(laid["c → X"]);
      await pipelineToFlow({ pString: saved });
      expect(ends()).toEqual(laid);
      expect(cards()).toBe(count);
      expect(save()).toBe(saved);
    });

    it("一个来源的几条线分别连着不同的两份时，再打开也分别连着", async () => {
      const at = (node: NodeType, x: number, y: number) => ({ ...node, position: { x, y } }) as NodeType;
      const nodes = [at(step("a"), 0, 0), at(shared, 500, 0), at({ ...shared, id: "x2" }, 500, 900)];
      const onError = { ...link("a", "x2"), id: "error", sourceHandle: SourceHandleTypeEnum.Error } as EdgeType;
      const toAnchor = { ...link("a", "x", 2), id: "anchor", attributes: { anchor: true } } as EdgeType;
      useFlowStore.getState().replace(nodes, [onError, link("a", "x"), toAnchor], { skipHistory: true });
      const rows = () => {
        const { edges, nodeById } = useFlowStore.getState();
        return Object.fromEntries(edges.map((edge) => [`${edge.sourceHandle}${edge.attributes?.anchor ? " anchor" : ""}`, nodeById.get(edge.target)!.position.y]));
      };
      expect(rows()).toEqual({ next: 0, "next anchor": 0, on_error: 900 });
      await pipelineToFlow({ pString: save() });
      expect(rows()).toEqual({ next: 0, "next anchor": 0, on_error: 900 });
    });

    it("位置、谁连着第几份写坏了也能打开，线一条不少；没写明的来源连离自己近的", async () => {
      const at = (x: number, y: number) => ({ $__mpe_code: { position: { x, y } } });
      const saved = {
        ...Object.fromEntries(["A", "B", "C", "D", "E", "F"].map((id, i) => [id, { next: ["X"], ...at(0, i * 100) }])),
        $__mpe_config_f: { $__mpe_code: { filename: "f", coordinateMode: "absolute-v1" } },
        $__mpe_external_X_f: { $__mpe_code: {
          position: { x: 500, y: 0 }, extra_positions: [null, { x: 500, y: 600 }], used_by: { A: 0, B: 9, C: "?", D: "length", E: "constructor", F: null },
        } },
      };
      expect(await pipelineToFlow({ pString: JSON.stringify(saved) })).toBe(true);
      expect(ends()).toMatchObject({ "A → X": "500,0", "F → X": "500,600" });
      const exported = JSON.parse(save());
      expect(["A", "B", "C", "D", "E", "F"].map((id) => exported[id].next)).toEqual(Array(6).fill(["X"]));
    });

    it("分组里外都有同名引用时，再打开还是原来那份在分组里", async () => {
      const outside = { ...shared, id: "x2", position: { x: 2000, y: 900 } } as NodeType;
      const nodes = [{ ...createGroupNode("g"), data: { label: "组" } } as NodeType, inGroup(step("a")), inGroup(shared), step("b"), outside];
      useFlowStore.getState().replace(nodes, [link("a", "x"), link("b", "x2")], { skipHistory: true });
      const laid = ends();
      await pipelineToFlow({ pString: save() });
      expect(ends()).toEqual(laid);
      const grouped = useFlowStore.getState().nodes.filter((node) => (node as { parentId?: string }).parentId);
      expect(grouped.map(({ data }) => data.label).sort()).toEqual(["X", "a"]);
      expect(grouped.find(({ data }) => data.label === "X")!.id).toBe(useFlowStore.getState().edges.find(({ source }) => grouped.some(({ id }) => id === source))!.target);
    });

    it("同一分组里的来源仍共用一份，再排一次不会多出副本", async () => {
      const nodes = [createGroupNode("g"), inGroup(step("a")), inGroup(step("b")), step("c"), shared];
      await arrange(nodes, [link("a", "c"), link("a", "x", 2), link("b", "x"), link("c", "x")]);
      const [laid, count] = [ends(), cards()];
      await pipelineToFlow({ pString: save() });
      expect(ends()).toEqual(laid);
      const state = useFlowStore.getState();
      expect((await layoutWhole(state.nodes, state.edges)).nodes).toHaveLength(count);
    });
  });
});
