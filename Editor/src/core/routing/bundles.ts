import type { RouteRequest } from "./types";

type Bundle = { sources: string[]; targets: Set<string>; gain: number };
type Group = { targetsBySource: Map<string, Set<string>>; sourcesByTarget: Map<string, Set<string>> };

/**
 * 几个出口都去往同一批入口时（例如多个界面共用一组弹窗处理），合用一根主干。
 * 只合并去向完全相同的部分：主干上的每个分叉，对每个来源都成立。
 * 返回连线 id 到共用主干标识的映射。
 */
export function bundleKeys(
  edges: Pick<RouteRequest, "id" | "sourceKey" | "targetKey">[],
): Map<string, string> {
  const groups = new Map<string, Group>();
  for (const { sourceKey, targetKey } of edges) {
    const kind = kindOf(sourceKey);
    let group = groups.get(kind);
    if (!group) groups.set(kind, (group = { targetsBySource: new Map(), sourcesByTarget: new Map() }));
    addTo(group.targetsBySource, sourceKey, targetKey);
    addTo(group.sourcesByTarget, targetKey, sourceKey);
  }
  const bundleOf = new Map<string, string>();
  for (const [kind, group] of groups) {
    takeBundles(group).forEach(({ sources, targets }, i) => {
      for (const source of sources) {
        for (const target of targets) bundleOf.set(`${source}\n${target}`, `bundle\n${kind}\n${i}`);
      }
    });
  }
  const result = new Map<string, string>();
  for (const { id, sourceKey, targetKey } of edges) {
    const key = bundleOf.get(`${sourceKey}\n${targetKey}`);
    if (key) result.set(id, key);
  }
  return result;
}

/** 出口标识去掉节点，只剩端点和颜色；不同颜色的线不合并。 */
const kindOf = (sourceKey: string) => sourceKey.split("\u0000").slice(1).join("\u0000");

function addTo(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

/** 每次取省线最多的一组，直到没有值得合并的；只重算受影响的来源。 */
function takeBundles({ targetsBySource, sourcesByTarget }: Group): Bundle[] {
  const taken: Bundle[] = [];
  const candidates = new Map<string, Bundle | null>();
  while (true) {
    let best: Bundle | null = null;
    for (const source of targetsBySource.keys()) {
      let candidate = candidates.get(source);
      if (candidate === undefined) {
        candidate = findBundle(source, targetsBySource, sourcesByTarget);
        candidates.set(source, candidate);
      }
      if (candidate && candidate.gain > (best?.gain ?? 0)) best = candidate;
    }
    if (!best) return taken;
    taken.push(best);
    const changed = new Set(best.sources);
    for (const source of changed) {
      for (const target of best.targets) {
        targetsBySource.get(source)!.delete(target);
        sourcesByTarget.get(target)!.delete(source);
      }
    }
    for (const [source, candidate] of candidates) {
      if (changed.has(source) || candidate?.sources.some((item) => changed.has(item))) candidates.delete(source);
    }
  }
}

/** 包含指定来源、省下的线最多的一组：S 个来源都去 T 个目标，要画的线从 S×T 降到 S+T。 */
function findBundle(
  source: string,
  targetsBySource: Map<string, Set<string>>,
  sourcesByTarget: Map<string, Set<string>>,
): Bundle | null {
  const own = targetsBySource.get(source)!;
  const shared = new Map<string, number>();
  for (const target of own) {
    for (const other of sourcesByTarget.get(target)!) shared.set(other, (shared.get(other) ?? 0) + 1);
  }
  const related = [...shared].filter(([, count]) => count > 1).map(([id]) => ({ id, targets: targetsBySource.get(id)! }));
  let best: Bundle | null = null;
  const consider = (targets: Set<string>) => {
    if (targets.size < 2) return false;
    const sources = related.filter((item) => isSubset(targets, item.targets)).map(({ id }) => id);
    const gain = sources.length * targets.size - sources.length - targets.size;
    if (gain <= (best?.gain ?? 1)) return false;
    best = { sources, targets, gain };
    return true;
  };
  for (const { id, targets: others } of related) {
    if (id === source) continue;
    let targets = intersect(own, others);
    consider(targets);
    // 再收窄到更多来源共有的部分。
    for (const item of related) {
      const narrowed = intersect(targets, item.targets);
      if (narrowed.size < targets.size && consider(narrowed)) targets = narrowed;
    }
  }
  return best;
}

const intersect = (a: Set<string>, b: Set<string>) => new Set([...a].filter((item) => b.has(item)));
const isSubset = (part: Set<string>, whole: Set<string>) => {
  for (const item of part) if (!whole.has(item)) return false;
  return true;
};
