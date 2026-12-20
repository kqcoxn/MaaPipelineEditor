import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type SyntheticEvent,
} from "react";

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.matches("input, textarea, select") || target.isContentEditable)
  );
}

function shouldTrackFocus(target: HTMLElement, fromPointer: boolean): boolean {
  if (isEditableTarget(target)) return true;
  if (fromPointer) return false;
  try {
    return target.matches(":focus-visible");
  } catch {
    return true;
  }
}

function hasValidFocus(shell: HTMLElement | null): boolean {
  const active = document.activeElement;
  if (!shell || !(active instanceof HTMLElement) || !shell.contains(active)) {
    return false;
  }
  return !active.matches(":disabled") && !active.closest("[inert], [hidden]");
}

/**
 * 追踪胶囊内的有效键盘/输入焦点。
 * 聚焦元素被禁用、inert、hidden 或卸载时浏览器不会触发 blur，因此同步校验真实 DOM 焦点，
 * 避免 focused 卡死阻塞自动收起；同时忽略普通按钮的指针点击残留焦点。
 */
export function useIslandFocus(identity: string | undefined) {
  const [focused, setFocused] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef(false);
  const pointerTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearPointer = useCallback(() => {
    pointerRef.current = false;
    if (pointerTimerRef.current !== undefined) {
      clearTimeout(pointerTimerRef.current);
      pointerTimerRef.current = undefined;
    }
  }, []);

  const onPointerDown = useCallback(
    (event: SyntheticEvent<HTMLDivElement>) => {
      clearPointer();
      pointerRef.current = true;
      if (!isEditableTarget(event.target)) {
        setFocused(false);
      }
      pointerTimerRef.current = setTimeout(clearPointer, 0);
    },
    [clearPointer],
  );

  useEffect(() => clearPointer, [clearPointer]);

  useEffect(() => {
    setFocused(false);
  }, [identity]);

  useEffect(() => {
    if (focused && !hasValidFocus(shellRef.current)) {
      setFocused(false);
    }
  });

  useEffect(() => {
    if (!focused || !shellRef.current) return;
    const syncFocus = () => {
      if (!hasValidFocus(shellRef.current)) {
        setFocused(false);
      }
    };
    const clearFocus = () => setFocused(false);
    const observer = new MutationObserver(syncFocus);
    observer.observe(shellRef.current, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "inert", "hidden"],
    });
    document.addEventListener("focusin", syncFocus, true);
    window.addEventListener("blur", clearFocus);
    return () => {
      observer.disconnect();
      document.removeEventListener("focusin", syncFocus, true);
      window.removeEventListener("blur", clearFocus);
    };
  }, [focused]);

  const onFocusCapture = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const fromPointer = pointerRef.current;
      clearPointer();
      if (!(event.target instanceof HTMLElement)) return;
      setFocused(shouldTrackFocus(event.target, fromPointer));
    },
    [clearPointer],
  );

  const onBlurCapture = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        clearPointer();
        setFocused(false);
      }
    },
    [clearPointer],
  );

  return {
    focused,
    shellRef,
    focusHandlers: {
      onPointerDownCapture: onPointerDown,
      onMouseDownCapture: onPointerDown,
      onKeyDownCapture: clearPointer,
      onFocusCapture,
      onBlurCapture,
    },
  };
}
