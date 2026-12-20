import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Island } from "./Island";

function mountHost() {
  const canvas = document.createElement("div");
  canvas.id = "mpe-main-canvas";
  const host = document.createElement("div");
  host.id = "mpe-island-host";
  canvas.appendChild(host);
  document.body.appendChild(canvas);
}

describe("Island", () => {
  beforeEach(() => {
    mountHost();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    document.getElementById("mpe-main-canvas")?.remove();
    vi.useRealTimers();
  });

  it("点击摘要触发 onOpen，动作槽可自定义", () => {
    const onOpen = vi.fn();
    const onAction = vi.fn();
    render(
      <Island
        indicator="*"
        summary={{ title: "标题", owner: "分类", subtitle: "说明" }}
        onOpen={onOpen}
        openLabel="打开详情"
        actions={[{
          key: "act",
          node: <button type="button" onClick={onAction}>自定义动作</button>,
        }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "打开详情" }));
    fireEvent.click(screen.getByRole("button", { name: "自定义动作" }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("停留后自动收起，悬停时暂停收起", () => {
    const onHidden = vi.fn();
    render(
      <Island
        indicator="*"
        summary={{ title: "可收起", subtitle: "副标题" }}
        onOpen={() => undefined}
        openLabel="打开"
        autoHide={{ enabled: true, durationMs: 4000 }}
        onHidden={onHidden}
      />,
    );

    const shell = screen.getByRole("button", { name: "打开" }).closest("[data-hovered]")!;
    fireEvent.mouseEnter(shell);
    act(() => vi.advanceTimersByTime(15000));
    expect(screen.getByText("可收起")).toBeInTheDocument();
    expect(onHidden).not.toHaveBeenCalled();

    fireEvent.mouseLeave(shell);
    act(() => vi.advanceTimersByTime(3999));
    expect(screen.getByText("可收起")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(481));
    expect(screen.queryByText("可收起")).toBeNull();
    expect(onHidden).toHaveBeenCalledOnce();
  });

  it("展开详情，并在展开时暂停自动收起", () => {
    render(
      <Island
        indicator="*"
        summary={{ title: "可展开", subtitle: "副标题" }}
        onOpen={() => undefined}
        openLabel="打开"
        expandable
        expandLabel="展开当前阶段详情"
        collapseLabel="收起当前阶段详情"
        details={<div>详情内容</div>}
        autoHide={{ enabled: true, durationMs: 1000, pauseWhenExpanded: true }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开当前阶段详情" }));
    expect(screen.getByText("详情内容")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText("可展开")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "收起当前阶段详情" }));
    act(() => vi.advanceTimersByTime(1481));
    expect(screen.queryByText("可展开")).toBeNull();
  });

  it("identity 变化时重置离场状态", () => {
    const { rerender } = render(
      <Island
        islandKey="a"
        indicator="*"
        summary={{ title: "第一条", subtitle: "A" }}
        onOpen={() => undefined}
        openLabel="打开"
        autoHide={{ enabled: true, durationMs: 1000 }}
      />,
    );

    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("button", { name: "打开" }).closest("[data-exiting]")).toHaveAttribute(
      "data-exiting",
      "true",
    );

    rerender(
      <Island
        islandKey="b"
        indicator="*"
        summary={{ title: "第二条", subtitle: "B" }}
        onOpen={() => undefined}
        openLabel="打开"
        autoHide={{ enabled: true, durationMs: 1000 }}
      />,
    );

    expect(screen.getByText("第二条")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "打开" }).closest("[data-exiting]")).toHaveAttribute(
      "data-exiting",
      "false",
    );
  });

  it("键盘聚焦暂停收起，聚焦动作被禁用或卸载后恢复自动收起", () => {
    const { rerender } = render(
      <Island
        islandKey="focus-action"
        indicator="*"
        summary={{ title: "已完成", subtitle: "详情" }}
        onOpen={() => undefined}
        openLabel="打开"
        actions={[{ key: "stop", node: <button type="button">停止</button> }]}
        autoHide={{ enabled: true, durationMs: 1000 }}
      />,
    );

    const stopBtn = screen.getByRole("button", { name: "停止" });
    const shell = stopBtn.closest("[data-focused]")!;
    act(() => stopBtn.focus());
    expect(shell).toHaveAttribute("data-focused", "true");
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText("已完成")).toBeInTheDocument();

    // 动作按钮禁用后不会触发 blur，需立即释放焦点并恢复自动收起
    rerender(
      <Island
        islandKey="focus-action"
        indicator="*"
        summary={{ title: "已完成", subtitle: "详情" }}
        onOpen={() => undefined}
        openLabel="打开"
        actions={[{ key: "stop", node: <button type="button" disabled>停止中</button> }]}
        autoHide={{ enabled: true, durationMs: 1000 }}
      />,
    );
    expect(shell).toHaveAttribute("data-focused", "false");

    // 聚焦按钮直接卸载同样不会触发 blur，也应释放焦点并完成自动收起
    rerender(
      <Island
        islandKey="focus-action"
        indicator="*"
        summary={{ title: "已停止", subtitle: "详情" }}
        onOpen={() => undefined}
        openLabel="打开"
        actions={[{ key: "act", node: <button type="button">临时按钮</button> }]}
        autoHide={{ enabled: true, durationMs: 1000 }}
      />,
    );
    act(() => screen.getByRole("button", { name: "临时按钮" }).focus());
    expect(shell).toHaveAttribute("data-focused", "true");
    rerender(
      <Island
        islandKey="focus-action"
        indicator="*"
        summary={{ title: "已停止", subtitle: "详情" }}
        onOpen={() => undefined}
        openLabel="打开"
        autoHide={{ enabled: true, durationMs: 1000 }}
      />,
    );
    expect(shell).toHaveAttribute("data-focused", "false");

    act(() => vi.advanceTimersByTime(1481));
    expect(screen.queryByText("已停止")).toBeNull();
  });

  it("鼠标点击展开并收起或窗口失焦后，不会阻塞自动收起", () => {
    render(
      <Island
        islandKey="pointer-focus"
        indicator="*"
        summary={{ title: "已完成", subtitle: "详情" }}
        onOpen={() => undefined}
        openLabel="打开"
        expandable
        expandLabel="展开详情"
        collapseLabel="收起详情"
        details={<div>详情内容</div>}
        autoHide={{ enabled: true, durationMs: 1000, pauseWhenExpanded: true }}
      />,
    );

    const openBtn = screen.getByRole("button", { name: "打开" });
    const shell = openBtn.closest("[data-hovered]")!;
    const toggleBtn = screen.getByRole("button", { name: "展开详情" });
    // 先键盘聚焦，再鼠标点击同一按钮展开并收起，不应残留 focused
    act(() => toggleBtn.focus());
    expect(shell).toHaveAttribute("data-focused", "true");
    fireEvent.mouseEnter(shell);
    fireEvent.mouseDown(toggleBtn);
    act(() => toggleBtn.focus());
    fireEvent.click(toggleBtn);
    expect(shell).toHaveAttribute("data-focused", "false");
    fireEvent.mouseDown(toggleBtn);
    fireEvent.click(toggleBtn);
    fireEvent.mouseLeave(shell);

    // 窗口失焦同样释放键盘焦点，不阻塞自动收起
    fireEvent.keyDown(shell, { key: "Tab" });
    act(() => openBtn.focus());
    expect(shell).toHaveAttribute("data-focused", "true");
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(shell).toHaveAttribute("data-focused", "false");

    act(() => vi.advanceTimersByTime(1481));
    expect(screen.queryByText("已完成")).toBeNull();
  });
});
