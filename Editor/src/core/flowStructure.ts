/** 排版用的连线。main 是主线（next 直接去的），其余是「做完再回来」的处理和出错分支。 */
export type FlowLink = {
  id: string;
  /** 两端的端点标识 */
  from: string;
  to: string;
  source: string;
  target: string;
  /** 同一出口的识别先后 */
  order: number;
  main: boolean;
};

/** 整个流程的虚拟起点，指向每个入口。 */
export const ROOT = "\u0000root";

/** 一段流程的结构：入口、每个节点归谁管、哪些是旁支。 */
export class FlowStructure {
  readonly outgoing = new Map<string, FlowLink[]>();
  readonly incoming = new Map<string, FlowLink[]>();
  /** 每个节点的直接支配者：从入口走到它必经的最后一个节点 */
  readonly owner: Map<string, string>;
  private readonly owned = new Map<string, string[]>();
  private readonly regions = new Map<string, Set<string>>();
  private readonly backward: Set<FlowLink>;
  readonly entries: string[];

  constructor(ids: string[], links: FlowLink[], entries?: string[]) {
    for (const id of ids) {
      this.outgoing.set(id, []);
      this.incoming.set(id, []);
    }
    for (const link of links) {
      this.outgoing.get(link.source)!.push(link);
      this.incoming.get(link.target)!.push(link);
    }
    for (const list of this.outgoing.values()) list.sort((a, b) => a.order - b.order);
    this.entries = entries ?? this.findEntries(ids);
    const { backward, finished } = this.walk();
    this.backward = backward;
    this.owner = this.findOwners(finished.reverse());
    for (const id of ids) push(this.owned, this.owner.get(id)!, id);
  }

  /** 回到走过的步骤的线。 */
  isBackward = (link: FlowLink) => this.backward.has(link);

  ownedBy = (id: string): string[] => this.owned.get(id) ?? [];

  /** 只有经过 id 才能到的全部节点，包括它自己。 */
  regionOf(id: string): Set<string> {
    let region = this.regions.get(id);
    if (!region) {
      region = new Set([id]);
      const stack = [...this.ownedBy(id)];
      while (stack.length) {
        const next = stack.pop()!;
        region.add(next);
        stack.push(...this.ownedBy(next));
      }
      this.regions.set(id, region);
    }
    return region;
  }

  /** 旁支：从外面进来的线全是「做完再回来」或出错。 */
  isSideBranch(id: string): boolean {
    return !this.entries.includes(id) &&
      this.incoming.get(id)!.every((link) => !link.main || this.regionOf(id).has(link.source));
  }

  /** 自成一体的分支：只从 owner 进来，除了往回走不去别处。 */
  isClosedBranch(id: string): boolean {
    const region = this.regionOf(id);
    const owner = this.owner.get(id)!;
    return this.incoming.get(id)!.every(({ source }) => source === owner || region.has(source)) &&
      [...region].every((inner) =>
        this.outgoing.get(inner)!.every((link) => region.has(link.target) || this.isBackward(link)));
  }

  /** 沿主线往后最多还有几步。 */
  readonly mainDepth = memoize((id: string, depthOf: (id: string) => number): number =>
    Math.max(0, ...this.outgoing.get(id)!
      .filter((link) => link.main && !this.isBackward(link))
      .map(({ target }) => 1 + depthOf(target))));

  /** 文件里的第一个节点算入口；没有任何节点指向的节点也是。环里没有入口时取文件中靠前的。 */
  private findEntries(ids: string[]): string[] {
    const reach = (from: string, seen = new Set<string>()) => {
      const stack = [from];
      while (stack.length) {
        const id = stack.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        for (const { target } of this.outgoing.get(id)!) stack.push(target);
      }
      return seen;
    };
    const fromFirst = reach(ids[0]);
    const isFirstEntry = this.incoming.get(ids[0])!.every(({ source }) => fromFirst.has(source));
    const entries = ids.filter((id, i) => (i === 0 && isFirstEntry) || !this.incoming.get(id)!.length);
    const seen = new Set<string>();
    for (const id of entries) reach(id, seen);
    for (const id of ids) {
      if (seen.has(id)) continue;
      entries.push(id);
      reach(id, seen);
    }
    return entries;
  }

  /** 按识别先后走一遍：找出往回走的线，并记下每个节点走完的次序。 */
  private walk() {
    const backward = new Set<FlowLink>();
    const finished: string[] = [];
    const state = new Map<string, "open" | "done">();
    for (const entry of this.entries) {
      if (state.has(entry)) continue;
      state.set(entry, "open");
      const stack = [{ id: entry, next: 0 }];
      while (stack.length) {
        const top = stack[stack.length - 1];
        const link = this.outgoing.get(top.id)![top.next++];
        if (!link) {
          state.set(top.id, "done");
          finished.push(top.id);
          stack.pop();
        } else if (state.get(link.target) === "open") {
          backward.add(link);
        } else if (!state.has(link.target)) {
          state.set(link.target, "open");
          stack.push({ id: link.target, next: 0 });
        }
      }
    }
    return { backward, finished };
  }

  /** Cooper-Harvey-Kennedy 支配树算法。 */
  private findOwners(order: string[]): Map<string, string> {
    const rank = new Map([ROOT, ...order].map((id, i) => [id, i]));
    const owner = new Map([[ROOT, ROOT]]);
    const common = (a: string, b: string) => {
      while (a !== b) {
        while (rank.get(a)! > rank.get(b)!) a = owner.get(a)!;
        while (rank.get(b)! > rank.get(a)!) b = owner.get(b)!;
      }
      return a;
    };
    const entries = new Set(this.entries);
    for (let changed = true; changed; ) {
      changed = false;
      for (const id of order) {
        const sources = this.incoming.get(id)!.map(({ source }) => source).filter((source) => owner.has(source));
        const next = (entries.has(id) ? [ROOT, ...sources] : sources).reduce(common);
        if (owner.get(id) !== next) {
          owner.set(id, next);
          changed = true;
        }
      }
    }
    return owner;
  }
}

/**
 * 每个入口带一段自己的流程，后面的入口只带前面没走到的部分；
 * 很短就接进前面流程的，和被接入的那段排在一起，看起来就是并列的几个入口。
 */
export function splitByEntry(ids: string[], links: FlowLink[]): { ids: string[]; entries: string[] }[] {
  const whole = new FlowStructure(ids, links);
  const partOf = new Map<string, number>();
  const step = new Map<string, number>();
  whole.entries.forEach((entry, part) => {
    if (partOf.has(entry)) return;
    const members: string[] = [];
    const stack = [entry];
    while (stack.length) {
      const id = stack.pop()!;
      if (partOf.has(id)) continue;
      partOf.set(id, part);
      members.push(id);
      for (const { target } of whole.outgoing.get(id)!) stack.push(target);
    }
    longestSteps(members, whole, step);
  });
  const mergedInto = new Map<number, number>();
  const finalPart = (part: number): number => (mergedInto.has(part) ? finalPart(mergedInto.get(part)!) : part);
  for (let part = 1; part < whole.entries.length; part++) {
    const joins = links.filter((link) => link.main && partOf.get(link.source) === part && partOf.get(link.target) !== part);
    const targets = new Set(joins.map(({ target }) => finalPart(partOf.get(target)!)));
    if (targets.size === 1 && joins.every((link) => step.get(link.source)! <= step.get(link.target)!)) {
      mergedInto.set(part, [...targets][0]);
    }
  }
  const parts = new Map<number, { ids: string[]; entries: string[] }>();
  const partAt = (part: number) => parts.get(part) ?? parts.set(part, { ids: [], entries: [] }).get(part)!;
  for (const id of ids) partAt(finalPart(partOf.get(id)!)).ids.push(id);
  whole.entries.forEach((entry, part) => partAt(finalPart(part)).entries.push(entry));
  return [...parts.values()].filter((part) => part.ids.length);
}

/** 从这一段的入口走到每个节点最多几步。 */
function longestSteps(members: string[], flow: FlowStructure, step: Map<string, number>) {
  const inside = new Set(members);
  const stepOf = memoize((id: string, previous: (id: string) => number): number =>
    Math.max(0, ...flow.incoming.get(id)!
      .filter((link) => inside.has(link.source) && !flow.isBackward(link))
      .map(({ source }) => 1 + previous(source))));
  for (const id of members) step.set(id, stepOf(id));
}

/** 带缓存的递归；图里没有环，深度就是流程步数。 */
function memoize(compute: (id: string, self: (id: string) => number) => number) {
  const cache = new Map<string, number>();
  const self = (id: string): number => {
    let value = cache.get(id);
    if (value === undefined) cache.set(id, (value = compute(id, self)));
    return value;
  };
  return self;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
