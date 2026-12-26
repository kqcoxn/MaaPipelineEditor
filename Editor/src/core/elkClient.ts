import type { ELK, ElkNode } from "elkjs/lib/elk-api";

let bundled: Promise<ELK> | undefined;
let background: Promise<{ elk: ELK; failure: Promise<never> }> | undefined;

/** 在当前线程计算，仅在后台线程不可用时使用。 */
const loadBundled = () =>
  (bundled ??= import("elkjs/lib/elk.bundled.js").then(({ default: Elk }) => new Elk()));

/** 大图布局要几秒到几十秒，放到后台线程以免卡住界面。 */
const loadBackground = () =>
  (background ??= Promise.all([
    import("elkjs/lib/elk-api.js"),
    import("elkjs/lib/elk-worker.min.js?url"),
  ]).then(([{ default: Elk }, { default: url }]) => {
    const worker = new Worker(url);
    // 脚本加载失败时 ELK 不会报错，需要自己监听，否则布局会一直等待。
    const failure = new Promise<never>((_, reject) => {
      worker.addEventListener("error", (event) =>
        reject(new WorkerUnavailable(event.message)),
      );
    });
    failure.catch(() => undefined);
    return { elk: new Elk({ workerFactory: () => worker }), failure };
  }));

class WorkerUnavailable extends Error {}

export async function runElk(graph: ElkNode): Promise<ElkNode> {
  // 环境不支持、被安全策略拦截或脚本加载失败，都退回当前线程计算。
  const worker =
    typeof Worker === "undefined" ? null : await loadBackground().catch(() => null);
  if (!worker) return (await loadBundled()).layout(graph);
  try {
    return await Promise.race([worker.elk.layout(graph), worker.failure]);
  } catch (error) {
    if (!(error instanceof WorkerUnavailable)) throw error;
    return (await loadBundled()).layout(graph);
  }
}
