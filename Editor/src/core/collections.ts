/** 把 value 归到 key 名下的列表里。 */
export function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** 把直接或间接相连的分到一组（并查集），没有相连的自成一组。各组按第一个成员的先后排，组内也按先后排。 */
export function connectedGroups<T>(items: T[], pairs: Iterable<readonly [T, T]>): T[][] {
  const parent = new Map(items.map((item) => [item, item]));
  const rootOf = (item: T): T => {
    let next = parent.get(item)!;
    while (next !== item) {
      parent.set(item, parent.get(next)!);
      item = next;
      next = parent.get(item)!;
    }
    return item;
  };
  for (const [a, b] of pairs) parent.set(rootOf(a), rootOf(b));
  const groups = new Map<T, T[]>();
  for (const item of items) pushTo(groups, rootOf(item), item);
  return [...groups.values()];
}

/** 把重叠或首尾相接的区间合成一段，结果按起点排；onMerge 用来合并区间以外的内容。会改动传入的对象。 */
export function mergeTouching<T extends { from: number; to: number }>(
  items: T[],
  onMerge?: (into: T, item: T) => void,
): T[] {
  const merged: T[] = [];
  for (const item of [...items].sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1];
    if (last && item.from <= last.to) {
      last.to = Math.max(last.to, item.to);
      onMerge?.(last, item);
    } else {
      merged.push(item);
    }
  }
  return merged;
}
