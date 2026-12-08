import type { LocalWebSocketServer } from "../server";

const LIST_REQUEST_TIMEOUT_MS = 8000;

export interface AdbVirtualDisplay {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface AdbVirtualDisplayListResult {
  request_id: string;
  controller_id: string;
  success: boolean;
  displays?: AdbVirtualDisplay[];
  error?: string;
}

interface PendingVirtualDisplayRequest {
  resolve: (result: AdbVirtualDisplayListResult) => void;
  reject: (error: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  abortHandler?: () => void;
}

export class VirtualDisplayRequestManager {
  private pendingRequests = new Map<string, PendingVirtualDisplayRequest>();

  request(
    wsClient: LocalWebSocketServer | null,
    controllerId: string,
    signal?: AbortSignal,
  ): Promise<AdbVirtualDisplayListResult> {
    if (!wsClient) {
      return Promise.reject(new Error("LocalBridge 未连接"));
    }
    if (signal?.aborted) {
      return Promise.reject(new DOMException("虚拟显示器列表请求已取消", "AbortError"));
    }

    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise<AdbVirtualDisplayListResult>((resolve, reject) => {
      const abortHandler = signal
        ? () => {
            this.reject(
              requestId,
              new DOMException("虚拟显示器列表请求已取消", "AbortError"),
            );
          }
        : undefined;

      const timeoutId = setTimeout(() => {
        this.reject(requestId, new Error("获取虚拟显示器列表超时"));
      }, LIST_REQUEST_TIMEOUT_MS);

      this.pendingRequests.set(requestId, {
        resolve,
        reject,
        timeoutId,
        signal,
        abortHandler,
      });

      if (signal && abortHandler) {
        signal.addEventListener("abort", abortHandler, { once: true });
      }

      const sent = wsClient.send("/etl/mfw/list_adb_virtual_displays", {
        controller_id: controllerId,
        request_id: requestId,
      });
      if (!sent) {
        this.reject(requestId, new Error("虚拟显示器列表请求发送失败"));
      }
    });
  }

  resolve(result: AdbVirtualDisplayListResult): void {
    const requestId = result?.request_id;
    if (!requestId) {
      return;
    }

    const pending = this.take(requestId);
    pending?.resolve(result);
  }

  rejectAll(reason: string): void {
    for (const requestId of [...this.pendingRequests.keys()]) {
      this.reject(requestId, new Error(reason));
    }
  }

  private take(requestId: string): PendingVirtualDisplayRequest | undefined {
    const pending = this.pendingRequests.get(requestId);
    if (!pending) return undefined;

    this.pendingRequests.delete(requestId);
    clearTimeout(pending.timeoutId);
    if (pending.signal && pending.abortHandler) {
      pending.signal.removeEventListener("abort", pending.abortHandler);
    }
    return pending;
  }

  private reject(requestId: string, error: Error): void {
    const pending = this.take(requestId);
    pending?.reject(error);
  }
}
