import { memoize } from "lodash";

import { useFlowStore } from "@/stores/flow";
import type { FlowStore } from "@/stores/flow/types";
import { NodeTypeEnum } from "./constants";

type NameIndex = { names: Set<string>; prefix: string; shorten: (name: string) => string };

let latest: NameIndex | undefined;

/** 当前文件的节点名和缩短办法，所有卡片共用。节点每次变化都会重算；名字没变就沿用上一份，卡片不用跟着重渲染。 */
const nameIndexOf = memoize((nodes: FlowStore["nodeSemanticById"]): NameIndex => {
  const all = [...nodes.values()];
  const names = new Set(all.map(({ label }) => label));
  const prefix = commonNamePrefix(all.filter(({ type }) => type === NodeTypeEnum.Pipeline).map(({ label }) => label));
  const isSame = latest?.prefix === prefix && latest.names.size === names.size && [...names].every((name) => latest!.names.has(name));
  if (!latest || !isSame) latest = { names, prefix, shorten: (name) => shortNameIn(names, prefix, name) };
  return latest;
});
nameIndexOf.cache = new WeakMap();

/** 省去后会和另一个节点重名的不省，免得两个节点看着一样。 */
function shortNameIn(names: Set<string>, prefix: string, name: string): string {
  if (!name.startsWith(prefix) || name.length === prefix.length) return name;
  const short = name.slice(prefix.length);
  return names.has(short) ? name : short;
}

/** 缩小后的大字节点名：省去当前文件多数节点共有的前缀，字能放得更大。 */
export const useShortName = () => useFlowStore((state) => nameIndexOf(state.nodeSemanticById).shorten);

/** 多数名称共有的前几段（按下划线分段），例如「Otherworld_」。 */
export function commonNamePrefix(labels: string[]): string {
  let prefix = "";
  while (true) {
    const counts = new Map<string, number>();
    for (const label of labels) {
      if (!label.startsWith(prefix)) continue;
      const end = label.indexOf("_", prefix.length);
      if (end < 0) continue;
      const next = label.slice(0, end + 1);
      counts.set(next, (counts.get(next) ?? 0) + 1);
    }
    const [best] = [...counts].sort((a, b) => b[1] - a[1]);
    if (!best || best[1] < Math.max(2, labels.length * 0.6)) return prefix;
    if (cutsWords(labels, best[0])) return prefix;
    prefix = best[0];
  }
}

/** 去掉前缀后大多以小写单词接驼峰开头（redeem_codeMain → codeMain），说明这一段和后面是连着的词，不能拆。 */
const cutsWords = (labels: string[], prefix: string) => {
  const rest = labels.filter((label) => label.startsWith(prefix)).map((label) => label.slice(prefix.length));
  return rest.filter((text) => /^[a-z]+[A-Z\d]/.test(text)).length > rest.length / 2;
};
