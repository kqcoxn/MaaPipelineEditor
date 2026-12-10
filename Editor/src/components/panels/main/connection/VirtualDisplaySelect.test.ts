import { afterEach, describe, expect, it } from "vitest";
import { useMFWStore } from "@/stores/connection/mfwStore";
import { formatVirtualDisplayLabel } from "./VirtualDisplaySelect";

describe("Android 虚拟屏标签与会话状态重置", () => {
  afterEach(() => {
    useMFWStore.getState().clearConnection();
  });

  it("区分重名、无名及未知尺寸的虚拟显示器并保留大整数 ID 尾部", () => {
    const displays = [
      { id: "11529215048918000950", name: "Game", width: 1280, height: 720 },
      { id: "11529215048918000951", name: "Game", width: 1920, height: 1080 },
      { id: "11529215048918000952", name: "", width: 0, height: 0 },
      { id: "11529215048918000953", name: "Unique", width: 1600, height: 900 },
    ];

    expect(formatVirtualDisplayLabel(displays[0], 0, displays)).toBe(
      "Game #1 (…0950) · 1280×720",
    );
    expect(formatVirtualDisplayLabel(displays[1], 1, displays)).toBe(
      "Game #2 (…0951) · 1920×1080",
    );
    expect(formatVirtualDisplayLabel(displays[2], 2, displays)).toBe(
      "虚拟显示器 #3 (…0952)",
    );
    expect(formatVirtualDisplayLabel(displays[3], 3, displays)).toBe(
      "Unique (1600×900)",
    );
  });

  it("切换控制器或断开连接时自动重置会话级虚拟屏目标", () => {
    const store = useMFWStore.getState();
    store.setControllerInfo("adb", "ctrl-a", { name: "A" });
    store.setAdbVirtualDisplaysState({
      displays: [{ id: "11529215048918000950", name: "V1", width: 1280, height: 720 }],
      loaded: true,
      loading: false,
      error: null,
    });
    store.setAdbVirtualDisplayId("11529215048918000950");

    // 同一 ADB 控制器刷新元数据应保留选择
    useMFWStore.getState().setControllerInfo("adb", "ctrl-a", { name: "A2" });
    expect(useMFWStore.getState().selectedAdbVirtualDisplayId).toBe("11529215048918000950");

    // 切换到新控制器自动清空
    useMFWStore.getState().setControllerInfo("adb", "ctrl-b", { name: "B" });
    expect(useMFWStore.getState().selectedAdbVirtualDisplayId).toBeNull();
    expect(useMFWStore.getState().adbVirtualDisplays).toEqual([]);
    expect(useMFWStore.getState().adbVirtualDisplaysLoaded).toBe(false);

    // 连接置为失败态（setErrorMessage）时同样重置虚拟屏会话状态
    useMFWStore.getState().setAdbVirtualDisplayId("11529215048918000950");
    useMFWStore.getState().setErrorMessage("连接中断");
    expect(useMFWStore.getState().selectedAdbVirtualDisplayId).toBeNull();
    expect(useMFWStore.getState().adbVirtualDisplays).toEqual([]);
  });
});
