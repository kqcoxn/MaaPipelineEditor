import type { LocalWebSocketServer } from "../server";

export interface ScreencapRequestParams {
  controller_id: string;
  use_cache?: boolean;
  background?: boolean;
  target_long_side?: number;
  target_expand?: [number, number];
  target_short_side?: number;
  use_raw_size?: boolean;
  output_long_side?: number;
  virtual_display_id?: string;
}

export interface ScreencapResult {
  request_id: string;
  controller_id: string;
  success: boolean;
  image?: string;
  width?: number;
  height?: number;
  error?: string;
}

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

interface PendingRequest<TResult> {
  resolve: (result: TResult) => void;
  reject: (error: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  abortHandler?: () => void;
}

export class PendingRequestManager<TResult extends { request_id?: string }> {
  private pendingRequests = new Map<string, PendingRequest<TResult>>();

  constructor(
    private readonly path: string,
    private readonly timeoutMs: number,
    private readonly label: string,
  ) {}

  request(
    wsClient: LocalWebSocketServer | null,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<TResult> {
    if (!wsClient) return Promise.reject(new Error("LocalBridge 未连接"));
    if (signal?.aborted) return Promise.reject(new DOMException(`${this.label}已取消`, "AbortError"));

    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise<TResult>((resolve, reject) => {
      const abortHandler = signal
        ? () => this.reject(requestId, new DOMException(`${this.label}已取消`, "AbortError"))
        : undefined;
      const timeoutId = setTimeout(() => this.reject(requestId, new Error(`${this.label}超时`)), this.timeoutMs);

      this.pendingRequests.set(requestId, { resolve, reject, timeoutId, signal, abortHandler });
      if (signal && abortHandler) signal.addEventListener("abort", abortHandler, { once: true });

      if (!wsClient.send(this.path, { ...payload, request_id: requestId })) {
        this.reject(requestId, new Error(`${this.label}发送失败`));
      }
    });
  }

  resolve(result: TResult): void {
    if (!result?.request_id) return;
    this.take(result.request_id)?.resolve(result);
  }

  rejectAll(reason: string): void {
    for (const requestId of [...this.pendingRequests.keys()]) {
      this.reject(requestId, new Error(reason));
    }
  }

  private take(requestId: string): PendingRequest<TResult> | undefined {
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
    this.take(requestId)?.reject(error);
  }
}

export class ScreencapRequestManager extends PendingRequestManager<ScreencapResult> {
  constructor() {
    super("/etl/mfw/request_screencap", 10000, "截图请求");
  }

  override request(
    wsClient: LocalWebSocketServer | null,
    params: ScreencapRequestParams,
    signal?: AbortSignal,
  ): Promise<ScreencapResult> {
    return super.request(wsClient, { ...params }, signal);
  }
}
