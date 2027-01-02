import { matchesShortcut } from "@/utils/shortcuts";
import { message } from "@/utils/ui/antdAppApi";
import { useEffect } from "react";
import { useFlowStore } from "../stores/flow";

/**
 * 检查目标元素是否为可编辑元素（输入框、文本域、富文本或 Monaco 编辑器等）
 */
function isEditableElement(element: EventTarget | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  return (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.isContentEditable ||
    Boolean(
      element.closest('[contenteditable="true"]') ||
        element.closest(".monaco-editor"),
    )
  );
}

/**
 * 在模态框打开时禁用全局撤销/重做快捷键
 */
function isModalOpen(): boolean {
  const modalWrap = document.querySelector(".ant-modal-wrap");
  if (!modalWrap) return false;

  // 检查是否可见
  const style = window.getComputedStyle(modalWrap);
  return style.display !== "none" && style.visibility !== "hidden";
}

/**
 * 处理当前平台的撤销快捷键
 */
function handleUndo(event: KeyboardEvent): boolean {
  if (!matchesShortcut(event, "undo")) {
    return false;
  }

  // 检查是否在输入框中，如果是则不处理
  if (isEditableElement(event.target)) {
    return false;
  }

  // 检查是否有模态框打开
  if (isModalOpen()) {
    return false;
  }

  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  if (useFlowStore.getState().undo()) {
    message.success("撤销成功");
  } else {
    message.warning("真的没有了😭");
  }

  return true;
}

/**
 * 处理当前平台的重做快捷键
 */
function handleRedo(event: KeyboardEvent): boolean {
  if (!matchesShortcut(event, "redo")) {
    return false;
  }

  // 检查是否在输入框中，如果是则不处理
  if (isEditableElement(event.target)) {
    return false;
  }

  // 检查是否有模态框打开
  if (isModalOpen()) {
    return false;
  }

  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  if (useFlowStore.getState().redo()) {
    message.success("重做成功");
  } else {
    message.warning("真的没有了😭");
  }

  return true;
}

/**
 * 全局快捷键处理函数
 */
function handleGlobalKeydown(event: KeyboardEvent) {
  // 按优先级处理各种快捷键
  if (handleUndo(event)) return;
  if (handleRedo(event)) return;
}

/**
 * 全局快捷键 Hook
 * 提供可控的订阅与解绑，避免对 document 的广域硬绑定
 *
 * @param enabled - 是否启用全局快捷键，默认为 true
 */
export function useGlobalShortcuts(enabled: boolean = true) {
  useEffect(() => {
    if (!enabled) return;

    // 订阅全局键盘事件
    document.addEventListener("keydown", handleGlobalKeydown, true);

    // 组件卸载时解绑
    return () => {
      document.removeEventListener("keydown", handleGlobalKeydown, true);
    };
  }, [enabled]);
}
