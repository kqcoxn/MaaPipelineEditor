import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useRecorderStore } from "./store";
import { useMFWStore } from "@/stores/connection/mfwStore";
import { makeRunRequest, newStep, type RecorderFrame, type RecorderResult } from "./types";
import { candidateRect } from "./capture";
const io = vi.hoisted(() => ({
  click: vi.fn(),
  screenshot: vi.fn(),
  run: vi.fn(),
}));
vi.mock("@/services/server", () => ({
  recorderProtocol: { click: io.click, run: io.run },
  mfwProtocol: { requestScreencap: io.screenshot },
}));
vi.mock("@/utils/ui/antdAppApi", () => ({
  message: { error: vi.fn(), warning: vi.fn() },
}));
import { useRecorderLive } from "./useRecorderLive";
const frame: RecorderFrame = {
  image: "before",
  width: 800,
  height: 600,
  controllerId: "device",
};
beforeEach(() => {
  vi.clearAllMocks();
  io.run.mockResolvedValue({ success: true, hit: false, boxes: [] });
  useRecorderStore.getState().reset();
  useRecorderStore.getState().setBusy(false);
  useMFWStore.setState({
    controllerId: "device",
    controllerType: "adb",
    selectedAdbVirtualDisplayId: null,
    connectionStatus: "connected",
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,candidate",
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRecorderStore.getState().reset();
});
it("sends input immediately and records an unverified candidate from the pre-click frame", async () => {
  let finish!: (result: RecorderResult) => void;
  io.click.mockImplementation(
    () =>
      new Promise<RecorderResult>((resolve) => {
        finish = resolve;
      }),
  );
  useRecorderStore.getState().setRecording(true);
  const { result } = renderHook(() => useRecorderLive());
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.click(frame, new Image(), 790, 590);
  });
  expect(io.screenshot).not.toHaveBeenCalled();
  expect(io.click).toHaveBeenCalledWith({
    controller_id: "device",
    x: 790,
    y: 590,
    width: 800,
    height: 600,
  });
  const step = useRecorderStore.getState().steps[0];
  expect(step.frame).toEqual(frame);
  expect(step.config.recognition).toBe("TemplateMatch");
  expect(step.config.roi).toEqual([0, 0, 0, 0]);
  expect(step.config.targetMode).toBe("recognition");
  expect(step.config.offset).toEqual([0, 0, 0, 0]);
  expect(step.capture?.status).toBe("pending");
  expect(step.result).toBeUndefined();
  // A deleted capture must not reappear when its device reply arrives.
  act(() => useRecorderStore.getState().remove(step.id));
  await act(async () => {
    finish({ request_id: "r", success: true, hit: false, boxes: [] });
    await pending;
  });
  expect(useRecorderStore.getState().steps).toEqual([]);
  expect(useRecorderStore.getState().current.id).not.toBe(step.id);
});
it("allows free operation without recording and blocks device input in review mode", async () => {
  io.click.mockResolvedValue({ success: true });
  const { result } = renderHook(() => useRecorderLive());
  await act(() => result.current.click(frame, new Image(), 10, 20));
  expect(useRecorderStore.getState().steps).toEqual([]);
  expect(io.click).toHaveBeenCalledTimes(1);
  act(() => useRecorderStore.getState().setDetailsOpen(true));
  await act(() => result.current.click(frame, new Image(), 10, 20));
  expect(io.click).toHaveBeenCalledTimes(1);
});
it("retains failed input as failed evidence and falls back to a coordinate draft if cropping fails", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(() => {
    throw new Error("unavailable");
  });
  io.click.mockRejectedValue(new Error("connection lost"));
  useRecorderStore.getState().setRecording(true);
  const { result } = renderHook(() => useRecorderLive());
  await act(() => result.current.click(frame, new Image(), 10, 20));
  const step = useRecorderStore.getState().steps[0];
  expect(step.config.recognition).toBe("DirectHit");
  expect(step.config.target).toEqual([10, 20, 1, 1]);
  expect(step.capture?.status).toBe("unknown");
  expect(io.click).toHaveBeenCalledTimes(1);
  expect(useRecorderStore.getState().busy).toBe(false);
});
it("clamps the candidate rectangle even for a small screen", () => {
  expect(candidateRect(0, 0, 30, 20)).toEqual([0, 0, 30, 20]);
  expect(candidateRect(799, 599, 800, 600)).toEqual([704, 536, 96, 64]);
});

it("uses the configured frame cadence, subtracts capture time, and cancels on close", async () => {
  vi.useFakeTimers();
  const { useConfigStore } = await import("@/stores/app/configStore");
  const original = useConfigStore.getState().configs.liveScreenRefreshRate;
  useConfigStore.getState().setConfig("liveScreenRefreshRate", 10);
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  io.screenshot.mockImplementation(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ success: true, ...frame }), 30);
      }),
  );
  useRecorderStore.getState().setOpen(true);
  try {
    renderHook(() => useRecorderLive());
    expect(io.screenshot).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(99));
    expect(io.screenshot).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(io.screenshot).toHaveBeenCalledTimes(2);
    act(() => useRecorderStore.getState().setOpen(false));
    expect(io.screenshot.mock.calls[1][1].aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(io.screenshot).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    useConfigStore.getState().setConfig("liveScreenRefreshRate", original);
    vi.useRealTimers();
  }
});

it("continues sending device input while OCR analysis is pending", async () => {
  let finish!: (result: RecorderResult) => void;
  io.run.mockImplementation(
    () =>
      new Promise<RecorderResult>((resolve) => {
        finish = resolve;
      }),
  );
  io.click.mockResolvedValue({ success: true });
  useRecorderStore.getState().setRecording(true);
  const { result } = renderHook(() => useRecorderLive());
  await act(() => result.current.click(frame, new Image(), 100, 100));
  expect(io.run).toHaveBeenCalledTimes(1);
  expect(useRecorderStore.getState().busy).toBe(false);
  await act(() => result.current.click(frame, new Image(), 150, 100));
  expect(io.click).toHaveBeenCalledTimes(2);
  expect(io.run).toHaveBeenCalledTimes(1);
  expect(useRecorderStore.getState().steps).toHaveLength(2);
  await act(async () => {
    useRecorderStore.getState().skipSuggestions();
    finish({ request_id: "r", success: true, hit: false, boxes: [] });
    await Promise.resolve();
  });
});

it("suspends screenshots and device input during close confirmation and resumes on cancel", async () => {
  vi.useFakeTimers();
  useRecorderStore.getState().setOpen(true);
  io.screenshot.mockResolvedValue({ success: true, ...frame });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  try {
    const { result, rerender } = renderHook(({ active }) => useRecorderLive(active), { initialProps: { active: true } });
    expect(io.screenshot).toHaveBeenCalledTimes(1);
    rerender({ active: false });
    expect(io.screenshot.mock.calls[0][1].aborted).toBe(true);
    await act(async () => {
      await result.current.click(frame, new Image(), 10, 20);
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(io.click).not.toHaveBeenCalled();
    expect(io.screenshot).toHaveBeenCalledTimes(1);
    expect(useRecorderStore.getState().recording).toBe(true);
    rerender({ active: true });
    expect(io.screenshot).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it("follows selected ADB virtual display for live screencap and clicks, and guards target switches", async () => {
  vi.useFakeTimers();
  const { useConfigStore } = await import("@/stores/app/configStore");
  const prevMode = useConfigStore.getState().configs.screenshotResolutionMode;
  const prevValue = useConfigStore.getState().configs.screenshotResolutionValue;
  useConfigStore.getState().setConfig("screenshotResolutionMode", "shortSide");
  useConfigStore.getState().setConfig("screenshotResolutionValue", 1080);
  useMFWStore.setState({
    controllerId: "device",
    controllerType: "adb",
    selectedAdbVirtualDisplayId: "11529215049185310730",
    connectionStatus: "connected",
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  io.screenshot.mockResolvedValue({
    success: true,
    image: "vd-frame",
    width: 1280,
    height: 720,
  });
  io.click.mockResolvedValue({ success: true });
  useRecorderStore.getState().setOpen(true);

  try {
    let hook!: ReturnType<typeof renderHook<ReturnType<typeof useRecorderLive>, unknown>>;
    await act(async () => {
      hook = renderHook(() => useRecorderLive());
      await Promise.resolve();
    });
    const { result } = hook;
    expect(io.screenshot).toHaveBeenCalledWith(
      {
        controller_id: "device",
        use_cache: false,
        background: true,
        target_short_side: 1080,
        virtual_display_id: "11529215049185310730",
      },
      expect.any(AbortSignal),
    );
    const liveFrame = useRecorderStore.getState().liveFrame;
    expect(liveFrame).toEqual({
      image: "vd-frame",
      width: 1280,
      height: 720,
      controllerId: "device",
      virtualDisplayId: "11529215049185310730",
      screenshotResolution: { target_short_side: 1080 },
    });

    await act(async () => {
      await result.current.click(liveFrame!, new Image(), 100, 200);
      await Promise.resolve();
    });
    expect(io.click).toHaveBeenCalledWith({
      controller_id: "device",
      virtual_display_id: "11529215049185310730",
      x: 100,
      y: 200,
      width: 1280,
      height: 720,
    });

    // 切回默认屏幕时，旧虚拟屏帧应被清空且不能再向新目标发送点击
    io.screenshot.mockImplementation(() => new Promise(() => {}));
    await act(async () => {
      useMFWStore.getState().setAdbVirtualDisplayId(null);
      await Promise.resolve();
    });
    expect(useRecorderStore.getState().liveFrame).toBeUndefined();
    await act(async () => {
      await result.current.click(liveFrame!, new Image(), 100, 200);
    });
    expect(io.click).toHaveBeenCalledTimes(1);

    const step = newStep();
    step.frame = liveFrame;
    const executeReq = makeRunRequest(step, "execute", "device", "");
    expect(executeReq.virtual_display_id).toBe("11529215049185310730");
    expect(executeReq.screenshot_resolution).toEqual({
      target_short_side: 1080,
    });
    const previewReq = makeRunRequest(step, "preview", "device", "");
    expect(previewReq.virtual_display_id).toBeUndefined();
    expect(previewReq.screenshot_resolution).toBeUndefined();
    hook.unmount();
  } finally {
    useConfigStore.getState().setConfig("screenshotResolutionMode", prevMode);
    useConfigStore.getState().setConfig("screenshotResolutionValue", prevValue);
    vi.useRealTimers();
  }
});
