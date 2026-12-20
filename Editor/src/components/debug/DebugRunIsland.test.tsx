import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDebugSessionStore } from "@/stores/debug/debugSessionStore";
import { useDebugTraceStore } from "@/stores/debug/debugTraceStore";
import type { DebugSessionSnapshot } from "@/features/debug/types";
import { useDebugStopControl } from "@/features/debug/hooks/useDebugStopControl";
import { debugProtocolClient } from "@/services/server";
import { DebugRunIsland } from "./DebugRunIsland";

vi.mock("@/services/server", () => ({ debugProtocolClient: { stopRun: vi.fn(() => true) } }));
vi.mock("@/utils/ui/antdAppApi", () => ({ message: { error: vi.fn(), warning: vi.fn() }, modal: { info: vi.fn() } }));
const desktop = vi.hoisted(() => ({ enabled: false, invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/features/desktop/host", () => ({
  get desktopContext() { return desktop.enabled ? {} : undefined; },
  desktopInvoke: desktop.invoke,
}));

const session: DebugSessionSnapshot = {
  sessionId: "live-session", status: "running", createdAt: "", updatedAt: "",
  capabilities: {
    generation: "debug-vNext", runModes: [], diagnostics: [], artifacts: [],
    screenshotSources: [], profileFeatures: [],
    maa: { mfwVersion: "test", supportedControllers: [], supportedTaskerApis: [], supportedResourceApis: [], supportedAgentTransports: [] },
  },
};

function startRun(runId = "run-1") {
  useDebugSessionStore.getState().setRunStarted({ sessionId: session.sessionId, runId, mode: "single-node-run", entry: "入口节点", startedAt: "", session });
}

describe("调试悬浮状态条", () => {
  beforeEach(() => {
    const canvas = document.createElement("div");
    canvas.id = "mpe-main-canvas";
    const host = document.createElement("div");
    host.id = "mpe-island-host";
    canvas.appendChild(host);
    document.body.appendChild(canvas);
    vi.useFakeTimers();
    useDebugSessionStore.setState(useDebugSessionStore.getInitialState());
    useDebugTraceStore.setState(useDebugTraceStore.getInitialState());
    vi.mocked(debugProtocolClient.stopRun).mockReset().mockReturnValue(true);
    desktop.enabled = false;
    desktop.invoke.mockClear();
  });
  afterEach(() => {
    cleanup();
    document.getElementById("mpe-main-canvas")?.remove();
    vi.useRealTimers();
  });

  it("历史会话不会唤起状态条，关闭面板的实时运行仍可停止和打开详情", () => {
    const stop = vi.fn();
    render(<DebugRunIsland stopPending={false} onStop={stop} />);
    expect(screen.queryByRole("button", { name: "打开调试面板" })).toBeNull();
    act(() => startRun());
    expect(screen.getByText("入口节点")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /停.*止/ }));
    expect(stop).toHaveBeenCalledOnce();
    expect(useDebugSessionStore.getState().modalOpen).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "打开调试面板" }));
    expect(useDebugSessionStore.getState().activePanel).toBe("overview");
    expect(useDebugSessionStore.getState().modalOpen).toBe(true);
  });

  it("结果定时收起不会隐藏紧接着开始的新运行，断线立即移除入口", () => {
    startRun();
    render(<DebugRunIsland stopPending={false} onStop={vi.fn()} />);
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "completed" }));
    expect(screen.getByText("已完成")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(3100));
    act(() => startRun("run-2"));
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText("调试运行中")).toBeInTheDocument();
    act(() => useDebugSessionStore.getState().resetForConnectionLoss());
    expect(screen.queryByText("调试运行中")).toBeNull();
  });

  it("停止结果显示后自动收起", () => {
    startRun();
    render(<DebugRunIsland stopPending={false} onStop={vi.fn()} />);
    act(() => useDebugTraceStore.setState({ displaySessions: [{ id: "live-session:run-1", sessionId: "live-session", runId: "run-1", status: "stopped", firstSeq: 1, lastSeq: 2, eventCount: 2 }] }));
    expect(screen.getByText("已停止")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^停.*止$/ })).toBeNull();
    act(() => vi.advanceTimersByTime(4999));
    expect(screen.getByText("已停止")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开调试面板" }).closest('[data-terminal]')).toHaveAttribute("data-exiting", "false");
    act(() => vi.advanceTimersByTime(241));
    expect(screen.getByText("已停止")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开调试面板" }).closest('[data-terminal]')).toHaveAttribute("data-exiting", "true");
    act(() => vi.advanceTimersByTime(240));
    expect(screen.queryByText("已停止")).toBeNull();
  });

  it("运行中聚焦并点击停止按钮后，停止完成仍会正常自动关闭", () => {
    startRun();
    function Harness() {
      const { stopRun, stopPending } = useDebugStopControl();
      return <DebugRunIsland stopPending={stopPending} onStop={stopRun} />;
    }
    render(<Harness />);
    const stopButton = screen.getByRole("button", { name: /停.*止/ });
    const shell = screen.getByRole("button", { name: "打开调试面板" }).closest("[data-hovered]")!;

    // 模拟真实交互：悬停 -> 聚焦停止按钮（不经过 blur）-> 点击停止 -> 移开鼠标
    fireEvent.mouseEnter(shell);
    act(() => stopButton.focus());
    fireEvent.click(stopButton);
    fireEvent.mouseLeave(shell);

    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "stopping" }));
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "completed" }));
    act(() => useDebugTraceStore.setState({
      displaySessions: [{
        id: "live-session:run-1",
        sessionId: "live-session",
        runId: "run-1",
        status: "stopped",
        firstSeq: 1,
        lastSeq: 2,
        eventCount: 2,
      }],
    }));

    expect(screen.getByText("已停止")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(5500));
    expect(screen.queryByText("已停止")).toBeNull();
    expect(screen.queryByRole("button", { name: "打开调试面板" })).toBeNull();
  });

  it("停止超过十秒提供恢复入口，保留真实状态，晚到的完成结果移除入口", () => {
    desktop.enabled = true;
    startRun();
    render(<DebugRunIsland stopPending={false} onStop={vi.fn()} />);
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "stopping" }));
    act(() => vi.advanceTimersByTime(9750));
    expect(screen.queryByRole("button", { name: "打开环境管理" })).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    expect(screen.getByText("停止尚未完成")).toBeInTheDocument();
    expect(useDebugSessionStore.getState().session?.status).toBe("stopping");
    expect(debugProtocolClient.stopRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "打开环境管理" }));
    expect(desktop.invoke).toHaveBeenCalledWith("desktop_open_recovery");
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "completed" }));
    expect(screen.queryByRole("button", { name: "打开环境管理" })).toBeNull();
    expect(screen.getByText("已完成")).toBeInTheDocument();
  });

  it("网页模式停止超时展示恢复指引，断线后清除", () => {
    startRun();
    render(<DebugRunIsland stopPending={true} onStop={vi.fn()} />);
    act(() => vi.advanceTimersByTime(10250));
    expect(screen.getByRole("button", { name: "恢复指引" })).toBeInTheDocument();
    expect(desktop.invoke).not.toHaveBeenCalled();
    act(() => useDebugSessionStore.getState().resetForConnectionLoss());
    expect(screen.queryByRole("button", { name: "恢复指引" })).toBeNull();
  });

  it("展开显示轮次和候选，结束后保持详情直到收起", () => {
    startRun();
    useDebugTraceStore.getState().appendEvents([
      { sessionId: "live-session", runId: "run-1", seq: 1, timestamp: "2026-09-05T00:00:00Z", source: "maafw", kind: "node", phase: "starting", node: { runtimeName: "入口节点" }, data: { nodeId: 1 } },
      { sessionId: "live-session", runId: "run-1", seq: 2, timestamp: "2026-09-05T00:00:01Z", source: "maafw", kind: "next-list", phase: "starting", node: { runtimeName: "入口节点" }, data: { next: [{ name: "候选A" }, { name: "候选B" }] } },
    ]);
    render(<DebugRunIsland stopPending={false} onStop={vi.fn()} />);
    expect(screen.getByText("识别下一步")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "展开当前阶段详情" }));
    expect(screen.getByText("候选A")).toBeInTheDocument();
    expect(screen.getByText("本轮尝试")).toBeInTheDocument();
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "completed" }));
    act(() => vi.advanceTimersByTime(10000));
    expect(screen.getByText("已完成")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "收起当前阶段详情" }));
    act(() => vi.advanceTimersByTime(5500));
    expect(screen.queryByText("已完成")).toBeNull();
  });

  it("失败结果悬停时暂停收起，离开后重新计时", () => {
    startRun();
    render(<DebugRunIsland stopPending={false} onStop={vi.fn()} />);
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "failed" }));
    const island = screen.getByRole("button", { name: "打开调试面板" }).closest('[data-terminal]')!;
    fireEvent.mouseEnter(island);
    act(() => vi.advanceTimersByTime(15000));
    expect(screen.getByText("执行失败")).toBeInTheDocument();
    fireEvent.mouseLeave(island);
    act(() => vi.advanceTimersByTime(5500));
    expect(screen.queryByText("执行失败")).toBeNull();
  });

  it("没有新事件时搜索计时继续，轮次不会随计时刷新增加", () => {
    startRun();
    useDebugTraceStore.getState().appendEvent({ sessionId: "live-session", runId: "run-1", seq: 1,
      timestamp: "2026-09-05T00:00:00Z", source: "maafw", kind: "next-list", phase: "starting",
      node: { runtimeName: "入口节点" }, data: { next: [{ name: "B" }] } });
    render(<DebugRunIsland stopPending={false} onStop={vi.fn()} />);
    expect(screen.getByText("已搜索 0.0s · 第 1 轮")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText("已搜索 2.0s · 第 1 轮")).toBeInTheDocument();
  });

  it("切换历史展示会话仍显示实时运行节点", () => {
    startRun();
    const event = { sessionId: "live-session", runId: "run-1", seq: 1, timestamp: "2026-09-05T00:00:00Z", source: "localbridge" as const, kind: "action" as const, phase: "starting" as const, node: { runtimeName: "实时节点" } };
    useDebugTraceStore.getState().appendEvents([
      event,
      { ...event, runId: "history", seq: 2, node: { runtimeName: "历史节点" } },
    ]);
    useDebugTraceStore.getState().selectDisplaySessions(["live-session:history"]);
    render(<DebugRunIsland stopPending={false} onStop={vi.fn()} />);
    expect(screen.getByText("实时节点")).toBeInTheDocument();
    expect(screen.queryByText("历史节点")).toBeNull();
  });

  it("连续点击只发送一次，后端停止失败后可重试", () => {
    startRun();
    const { result } = renderHook(() => useDebugStopControl());
    act(() => { result.current.stopRun(); result.current.stopRun(); });
    expect(debugProtocolClient.stopRun).toHaveBeenCalledTimes(1);
    expect(result.current.stopPending).toBe(true);
    act(() => useDebugSessionStore.getState().setProtocolError({ code: "debug_run_stop_failed", message: "停止失败" }));
    expect(result.current.stopPending).toBe(false);
    act(() => result.current.stopRun());
    expect(debugProtocolClient.stopRun).toHaveBeenCalledTimes(2);
    expect(result.current.stopPending).toBe(true);
  });

  it("发送失败可以重试，收到停止中状态仍等待运行结束", () => {
    startRun();
    vi.mocked(debugProtocolClient.stopRun).mockReturnValueOnce(false);
    const { result } = renderHook(() => useDebugStopControl());
    act(() => result.current.stopRun());
    expect(result.current.stopPending).toBe(false);
    act(() => result.current.stopRun());
    expect(result.current.stopPending).toBe(true);
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "stopping" }));
    expect(result.current.stopPending).toBe(true);
    act(() => useDebugSessionStore.getState().setSessionSnapshot({ ...session, status: "completed" }));
    expect(result.current.stopPending).toBe(false);
  });
});
