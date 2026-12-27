import { countBy, maxBy } from "lodash";
import type { RouteRequest } from "./types";

/** S 个出口都去往同样的 T 个入口，要画的线从 S×T 条降到 S+T 条；gain 是省下的条数。 */
type Bundle = { sources: string[]; targets: Set<string>; gain: number };
/** 每个出口去哪些入口，每个入口从哪些出口来。 */
type Links = { targetsOf: Map<string, Set<string>>; sourcesOf: Map<string, Set<string>> };

/**
 * 几个出口都去往同一批入口时（例如多个界面共用一组弹窗处理），合用一根主干。
 * 只合并去向完全相同的部分，主干上的每个分叉对每个来源都成立；不同种类的线不合并。
 * 返回连线 id 到共用主干标识的映射。
 */
export function findBundles(
  edges: Pick<RouteRequest, "id" | "sourcePort" | "targetPort" | "kind">[],
): Map<string, string> {
  const links: Links = { targetsOf: new Map(), sourcesOf: new Map() };
  // 种类写进出入口的标识里，不同种类的线自然合不到一起。
  const ends = edges.map(({ sourcePort, targetPort, kind }) => [`${kind}\n${sourcePort}`, `${kind}\n${targetPort}`]);
  for (const [source, target] of ends) {
    addToSet(links.targetsOf, source, target);
    addToSet(links.sourcesOf, target, source);
  }
  const bundleOf = new Map<string, string>();
  takeBundles(links).forEach(({ sources, targets }, i) => {
    for (const source of sources) for (const target of targets) bundleOf.set(`${source}\n${target}`, `bundle ${i}`);
  });
  const result = new Map<string, string>();
  edges.forEach(({ id }, i) => {
    const bundle = bundleOf.get(ends[i].join("\n"));
    if (bundle) result.set(id, bundle);
  });
  return result;
}

function addToSet(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

/** 每次取省线最多的一组，直到没有值得合并的；只重算受影响的来源。取走的连线会从 links 里删掉。 */
function takeBundles(links: Links): Bundle[] {
  const { targetsOf, sourcesOf } = links;
  const taken: Bundle[] = [];
  const candidates = new Map<string, Bundle | null>();
  while (true) {
    const best = maxBy([...targetsOf.keys()].map((source) => {
      if (!candidates.has(source)) candidates.set(source, bestBundleWith(source, links));
      return candidates.get(source);
    }), "gain");
    if (!best) return taken;
    taken.push(best);
    const changed = new Set(best.sources);
    for (const source of changed) {
      for (const target of best.targets) {
        targetsOf.get(source)!.delete(target);
        sourcesOf.get(target)!.delete(source);
      }
    }
    for (const [source, candidate] of candidates) {
      if (changed.has(source) || candidate?.sources.some((item) => changed.has(item))) candidates.delete(source);
    }
  }
}

/** 包含指定出口、省下的线最多的一组。 */
function bestBundleWith(source: string, { targetsOf, sourcesOf }: Links): Bundle | null {
  const own = targetsOf.get(source)!;
  const sharedCount = countBy([...own].flatMap((target) => [...sourcesOf.get(target)!]));
  const related = Object.keys(sharedCount)
    .filter((id) => sharedCount[id] > 1)
    .map((id) => ({ id, targets: targetsOf.get(id)! }));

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
      if (isSubset(targets, item.targets)) continue;
      const narrowed = intersect(targets, item.targets);
      if (consider(narrowed)) targets = narrowed;
    }
  }
  return best;
}

const intersect = (a: Set<string>, b: Set<string>) => new Set([...a].filter((item) => b.has(item)));
const isSubset = (part: Set<string>, whole: Set<string>) => part.size <= whole.size && [...part].every((item) => whole.has(item));
