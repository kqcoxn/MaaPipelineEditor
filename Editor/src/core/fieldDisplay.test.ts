import { describe, expect, it } from "vitest";
import { breakable, fieldLabel, fieldText, splitWords, splitAlike } from "./fieldDisplay";

describe("卡片字段显示", () => {
  it("数字列表照 JSON 原样写，文字列表用顿号隔开", () => {
    expect(fieldText("roi", [1060, 595, 130, 40])).toBe("[1060,595,130,40]");
    expect(fieldText("expected", ["领取", "123", ""])).toBe(`领取、123、""`);
    expect(fieldText("expected", ["领取", 123, "123"])).toBe(`["领取",123,"123"]`);
    expect(fieldText("input_text", "123")).toBe("123");
    expect(fieldText("enabled", false)).toBe("false");
    expect(fieldText("next_list", [])).toBe("[]");
  });

  it("嵌套的对象整理成「键: 值」，看着像数字的文字加引号", () => {
    expect(fieldText("custom_action_param", { count: 2, on: { fast: true }, id: "2" })).toBe(`count: 2；on（fast: true）；id: "2"`);
    expect(fieldText("custom_action_param", [{ sub_name: "体力药", count: 3 }])).toBe("（sub_name: 体力药；count: 3）");
    expect(fieldText("post_wait_freezes", { time: 500, target: [1, 2, 3, 4] })).toBe("time: 500；target: [1,2,3,4]");
    expect(fieldText("swipes", [[1, 2], [3, 4]])).toBe("[1,2]、[3,4]");
  });

  it("focus 的通知只写内容，别的字段里的 content 不受影响", () => {
    expect(fieldText("focus", { content: "$Focus.Done", display: ["log", "toast"] })).toBe("$Focus.Done");
    expect(fieldText("focus", { trace: true })).toBe("trace: true");
    expect(fieldText("custom_action_param", { content: "a", count: 2 })).toBe("content: a；count: 2");
  });

  it("替换规则写成前后对照；别的字段里成对的文字不当成替换", () => {
    expect(fieldText("replace", [["０", "0"], ["１", "1"]])).toBe("０→0、１→1");
    expect(fieldText("replace", ["饕餮", ""])).toBe(`饕餮→""`);
    expect(fieldText("custom_action_param", [["a", "b"]])).toBe("[a、b]");
    expect(fieldText("replace", [{ toString: "abc" }])).toBe("（toString: abc）");
  });

  it("组合识别用名称或识别类型概括", () => {
    expect(fieldText("all_of", [
      { sub_name: "EventName", recognition: { type: "OCR", param: { roi: [1, 2, 3, 4] } } },
      { recognition: { type: "OCR", param: { expected: "领取" } } },
      { recognition: "DirectHit" },
      "Town",
      { recognition: { type: { toString: "abc" } } },
    ])).toBe("EventName、OCR（领取）、DirectHit、Town、（recognition（type（toString: abc）））");
  });

  it("名称只在单词之间断开", () => {
    expect(splitWords("Otherworld_Turn_BackToTown")).toEqual(["Otherworld_", "Turn_", "Back", "To", "Town"]);
    expect(splitWords("Combat/OpenReplays.png")).toEqual(["Combat/", "Open", "Replays.png"]);
    expect(splitWords("SOSNodeOCR")).toEqual(["SOS", "Node", "OCR"]);
    expect(splitWords("Pipeline.Failed")).toEqual(["Pipeline.", "Failed"]);
    expect(splitWords("Windows&Doors")).toEqual(["Windows&", "Doors"]);
    expect(splitWords("com.shenlan.m.reverse1999")).toEqual(["com.", "shenlan.m.", "reverse1999"]);
    expect(splitWords("LimboStageLightest_1")).toEqual(["Limbo", "Stage", "Lightest_1"]);
  });

  it("一行放得下的坐标、路径不拆，放不下的先在逗号、斜杠后面断开", () => {
    const lines = (text: string) => breakable(text, 28).split("\u200b");
    expect(lines("StartUp/BackButton.png、StartUp/BackButton_2.png")).toHaveLength(1);
    expect(lines("time: 300；target: [900,500,380,220]")).toEqual(["time:\u00a0300；target:\u00a0[900,500,380,220]"]);
    expect(lines("OutsideDeduction/SOD_Combating.png")).toEqual(["OutsideDeduction/", "SOD_Combating.png"]);
    expect(lines("[100,200,300,400,500,600,700]")).toEqual(["[100,", "200,", "300,", "400,", "500,", "600,", "700]"]);
    expect(lines("CosmicConquest_StarTour_InBattle")).toEqual(["Cosmic", "Conquest_", "Star", "Tour_", "In", "Battle"]);
  });

  it("去向名开头一样、截掉后面就分不清的，把结尾拆出来", () => {
    expect(splitAlike(["CosmicConquest_Tour_InBattle", "CosmicConquest_Tour_Retry", "StoryIntroductionBack", "Cosmic"]))
      .toEqual([["CosmicConquest_Tour_", "InBattle"], ["CosmicConquest_", "Tour_Retry"], ["StoryIntroductionBack", ""], ["Cosmic", ""]]);
    expect(splitAlike(["SOD_Quickformation", "SOD_Quickformation_On"])).toEqual([["SOD_Quic", "kformation"], ["SOD_Quickformation_", "On"]]);
    expect(splitAlike(["情报分析_死亡骑士目标1", "情报分析_死亡骑士目标2"])).toEqual([["情报分析_死", "亡骑士目标1"], ["情报分析_死", "亡骑士目标2"]]);
  });

  it("自定义识别和动作的字段名不重复小标题里的字", () => {
    expect(["custom_action", "custom_action_param", "custom_action_param_code", "max_hit"].map(fieldLabel))
      .toEqual(["action", "param", "action_param_code", "max_hit"]);
  });
});
