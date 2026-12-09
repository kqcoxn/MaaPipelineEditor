import { emitAchievementEvent } from "@/features/achievements/bus";
import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScreenshotModalBase } from "./ScreenshotModalBase";

const { requestScreencap, listAdbVirtualDisplays, setAdbVirtualDisplayId, mfwState } = vi.hoisted(() => ({
  requestScreencap: vi.fn(),
  listAdbVirtualDisplays: vi.fn(),
  setAdbVirtualDisplayId: vi.fn(),
  mfwState: {
    connectionStatus: "connected" as string,
    controllerType: "adb" as string | null,
    controllerId: "controller-1" as string | null,
    adbVirtualDisplays: [] as Array<{ id: string; name: string; width: number; height: number }>,
    adbVirtualDisplaysLoaded: false,
    adbVirtualDisplaysLoading: false,
    adbVirtualDisplaysError: null as string | null,
    selectedAdbVirtualDisplayId: null as string | null,
  },
}));

vi.mock("@/stores/connection/mfwStore", () => ({
  useMFWStore: () => ({
    ...mfwState,
    setAdbVirtualDisplayId,
  }),
}));

vi.mock("@/stores/app/configStore", () => ({
  getScreenshotResolutionParams: () => ({ target_short_side: 720 }),
  useConfigStore: <T,>(selector: (state: { configs: Record<string, number> }) => T) =>
    selector({
      configs: {
        screenshotResolutionMode: 0,
        screenshotResolutionValue: 0,
      },
    }),
}));

vi.mock("../../services/server", () => ({
  mfwProtocol: { requestScreencap, listAdbVirtualDisplays },
}));

vi.mock("@/features/achievements/bus", () => ({ emitAchievementEvent: vi.fn() }));

describe("ScreenshotModalBase", () => {
  afterEach(() => {
    vi.clearAllMocks();
    mfwState.connectionStatus = "connected";
    mfwState.controllerType = "adb";
    mfwState.controllerId = "controller-1";
    mfwState.adbVirtualDisplays = [];
    mfwState.adbVirtualDisplaysLoaded = false;
    mfwState.adbVirtualDisplaysLoading = false;
    mfwState.adbVirtualDisplaysError = null;
    mfwState.selectedAdbVirtualDisplayId = null;
  });

  it.each([true, false])("截图成功状态为 %s 时仅成功取图计数", async (success) => {
    requestScreencap.mockResolvedValue({ success, image: success ? "data:image/png;base64,test" : undefined });
    const changed = vi.fn();
    const { unmount } = render(<ScreenshotModalBase open onClose={vi.fn()} title="截图" onConfirm={vi.fn()} renderCanvas={() => null} onScreenshotChange={changed} />);
    await waitFor(() => expect(requestScreencap).toHaveBeenCalledTimes(1));
    if (success) {
      await waitFor(() => expect(changed).toHaveBeenCalledWith("data:image/png;base64,test", "device"));
      expect(emitAchievementEvent).toHaveBeenCalledExactlyOnceWith("achievement:tool_screenshot_captured");
    } else {
      expect(emitAchievementEvent).not.toHaveBeenCalled();
    }
    unmount();
  });

  it("在 StrictMode 下首次打开只发起一次截图", async () => {
    requestScreencap.mockReturnValue(new Promise(() => undefined));

    const { unmount } = render(
      <StrictMode>
        <ScreenshotModalBase
          open
          onClose={vi.fn()}
          title="截图"
          onConfirm={vi.fn()}
          renderCanvas={() => null}
        />
      </StrictMode>,
    );

    await waitFor(() => {
      expect(requestScreencap).toHaveBeenCalledTimes(1);
    });

    unmount();
  });

  it("选中虚拟屏时透传大整数字符串 ID 与全局分辨率参数，失败时不静默回退且支持原地切回默认屏幕", async () => {
    mfwState.selectedAdbVirtualDisplayId = "11529215048918000950";
    mfwState.adbVirtualDisplays = [
      { id: "11529215048918000950", name: "GameVirtual", width: 1280, height: 720 },
    ];
    requestScreencap
      .mockResolvedValueOnce({ success: false, error: "虚拟显示器目标已失效" })
      .mockResolvedValueOnce({ success: true, image: "data:image/png;base64,default" });

    const { unmount } = render(
      <ScreenshotModalBase
        open
        onClose={vi.fn()}
        title="截图"
        onConfirm={vi.fn()}
        renderCanvas={() => null}
      />,
    );

    await waitFor(() => expect(requestScreencap).toHaveBeenCalledTimes(1));
    expect(requestScreencap.mock.calls[0][0]).toEqual({
      controller_id: "controller-1",
      target_short_side: 720,
      virtual_display_id: "11529215048918000950",
    });
    expect(setAdbVirtualDisplayId).not.toHaveBeenCalled();

    const fallbackBtn = await screen.findByRole("button", { name: "切回默认屏幕" });
    expect(screen.getByRole("button", { name: "刷新虚拟屏" })).toBeTruthy();

    fireEvent.click(fallbackBtn);
    await waitFor(() => expect(requestScreencap).toHaveBeenCalledTimes(2));
    expect(setAdbVirtualDisplayId).toHaveBeenCalledWith(null);
    expect(requestScreencap.mock.calls[1][0]).toEqual({
      controller_id: "controller-1",
      target_short_side: 720,
    });

    unmount();
  });
});
