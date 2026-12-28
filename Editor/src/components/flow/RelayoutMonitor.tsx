import { useLayoutEffect } from "react";

import { relayoutOnGrowth } from "@/core/relayoutOnGrowth";
import { useWSStore } from "@/stores/connection/wsStore";
import { useFileStore } from "@/stores/project/fileStore";

/** 连上本地服务、或切到连上之前排好的文件时，看卡片有没有因为多出模板图而变高。 */
export function RelayoutMonitor() {
  const connected = useWSStore((state) => state.connected);
  const fileName = useFileStore((state) => state.currentFile.fileName);

  // 要赶在卡片量出新高度之前记下原来的尺寸，所以不能等到绘制之后。
  useLayoutEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    void relayoutOnGrowth(controller.signal);
    return () => controller.abort();
  }, [connected, fileName]);

  return null;
}
