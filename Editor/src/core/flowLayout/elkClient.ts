import type { ELK, ElkNode } from "elkjs/lib/elk-api";

/** 在后台线程算一次；线程用不了时得到 null。 */
type BackgroundLayout = (graph: ElkNode) => Promise<ElkNode | null>;

let bundled: Promise<ELK> | undefined;
let background: Promise<BackgroundLayout | null> | undefined;

/** 大图布局要几秒到几十秒，放到后台线程以免卡住界面；后台线程用不了时在当前线程计算。 */
export async function runElk(graph: ElkNode): Promise<ElkNode> {
  background ??= startWorker().catch(() => null);
  const inBackground = await background;
  return (await inBackground?.(graph)) ?? (await loadBundled()).layout(graph);
}

const loadBundled = () =>
  (bundled ??= import("elkjs/lib/elk.bundled.js").then(({ default: Elk }) => new Elk()));

/** 环境不支持时返回 null，被安全策略拦截时抛错。 */
async function startWorker(): Promise<BackgroundLayout | null> {
  if (typeof Worker === "undefined") return null;
  const [{ default: Elk }, { default: url }] = await Promise.all([
    import("elkjs/lib/elk-api.js"),
    import("elkjs/lib/elk-worker.min.js?url"),
  ]);
  const worker = new Worker(url);
  const elk = new Elk({ workerFactory: () => worker });
  // 脚本加载失败时 ELK 不会报错，要自己监听，让正在等的几次都放弃，否则布局会一直等待。
  let isBroken = false;
  const waiting = new Set<() => void>();
  worker.addEventListener("error", () => {
    isBroken = true;
    waiting.forEach((giveUp) => giveUp());
    waiting.clear();
  });
  return (graph) =>
    new Promise((resolve, reject) => {
      const giveUp = () => resolve(null);
      if (isBroken) return giveUp();
      waiting.add(giveUp);
      elk.layout(graph).then(resolve, reject).finally(() => waiting.delete(giveUp));
    });
}
