import { memoize, sortBy, uniq } from "lodash";
import { pushTo } from "../collections";

/** 排版用的连线。 */
export type FlowLink = {
  id: string;
  source: string;
  target: string;
  /** 两端接在哪个端点上，标识见 ports.ts。 */
  from: string;
  to: string;
  /** 同一出口的识别先后。 */
  order: number;
  /** 线的种类，走线时只有同一种类的才合用主干。 */
  kind: string;
  /** 主线：next 直接去的。其余是「做完再回来」的处理和出错分支。 */
  main: boolean;
};

/** 整个流程的虚拟起点，指向每个入口。 */
export const ROOT = "\u0000root";

/** 一段流程的结构：入口、每个节点归谁管、哪些是旁支。 */
export class FlowStructure {
  readonly entries: string[];
  readonly outgoing = new Map<string, FlowLink[]>();
  private readonly incoming = new Map<string, FlowLink[]>();
  /** 回到走过的步骤的线。 */
  private readonly backward: Set<FlowLink>;
  /** 每个节点的直接支配者：从入口走到它必经的最后一个节点。 */
  private readonly owner: Map<string, string>;
  private readonly owned = new Map<string, string[]>();

  constructor(ids: string[], links: FlowLink[], entries?: string[]) {
    for (const id of ids) {
      this.outgoing.set(id, []);
      this.incoming.set(id, []);
    }
    for (const link of sortBy(links, "order")) {
      this.outgoing.get(link.source)!.push(link);
      this.incoming.get(link.target)!.push(link);
    }
    this.entries = entries ?? this.findEntries(ids);
    const { backward, finished } = walkDepthFirst(this.entries, (id) => this.outgoing.get(id)!);
    this.backward = backward;
    this.owner = this.findOwners(finished.reverse());
    for (const id of ids) pushTo(this.owned, this.owner.get(id)!, id);
  }

  isBackward = (link: FlowLink) => this.backward.has(link);

  /** 直接归 id 管的节点。 */
  ownedBy = (id: string): string[] => this.owned.get(id) ?? [];

  /** 旁支：从外面进来的线全是「做完再回来」或出错。 */
  isSideBranch(id: string): boolean {
    return !this.entries.includes(id) &&
      this.incoming.get(id)!.every((link) => !link.main || this.regionOf(id).has(link.source));
  }

  /** 自成一体的分支：只从管它的那一步进来，除了往回走不去别处。 */
  isClosedBranch(id: string): boolean {
    const region = this.regionOf(id);
    const owner = this.owner.get(id)!;
    return this.incoming.get(id)!.every(({ source }) => source === owner || region.has(source)) &&
      [...region].every((inner) =>
        this.outgoing.get(inner)!.every((link) => region.has(link.target) || this.isBackward(link)));
  }

  /** 沿主线往后最多还有几步。 */
  readonly mainDepth = longestWalk((id) =>
    this.outgoing.get(id)!.filter((link) => link.main && !this.isBackward(link)).map(({ target }) => target));

  /** 只在 ids 里面走，从头走到每个节点最多几步。 */
  longestSteps(ids: string[]): Map<string, number> {
    const inside = new Set(ids);
    const stepsTo = longestWalk((id) =>
      this.incoming.get(id)!.filter((link) => inside.has(link.source) && !this.isBackward(link)).map(({ source }) => source));
    return new Map(ids.map((id) => [id, stepsTo(id)]));
  }

  /** 从 id 出发走得到、又不在 seen 里的节点；走到的同时加进 seen。 */
  reach(id: string, seen: Set<string>): string[] {
    const found: string[] = [];
    const stack = [id];
    while (stack.length) {
      const next = stack.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      found.push(next);
      for (const { target } of this.outgoing.get(next)!) stack.push(target);
    }
    return found;
  }

  /** 只有经过 id 才能到的全部节点，包括它自己。 */
  private readonly regionOf = memoize((id: string): Set<string> => {
    const region = new Set([id]);
    // 往 Set 里加的同时也会接着遍历到。
    for (const inner of region) for (const next of this.ownedBy(inner)) region.add(next);
    return region;
  });

  /** 文件里的第一个节点算入口；没有任何节点指向的节点也是。环里没有入口时取文件中靠前的。 */
  private findEntries(ids: string[]): string[] {
    const fromFirst = new Set(this.reach(ids[0], new Set()));
    const isFirstEntry = this.incoming.get(ids[0])!.every(({ source }) => fromFirst.has(source));
    const entries = ids.filter((id, i) => (i === 0 && isFirstEntry) || !this.incoming.get(id)!.length);
    const seen = new Set<string>();
    for (const id of entries) this.reach(id, seen);
    for (const id of ids) if (this.reach(id, seen).length) entries.push(id);
    return entries;
  }

  /** Cooper-Harvey-Kennedy 支配树算法；order 是倒过来的走完次序。 */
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

/** 从一个节点出发、每次走到 nextOf 给的某一个，最多能走几步；不能绕圈。 */
function longestWalk(nextOf: (id: string) => string[]): (id: string) => number {
  const walk = memoize((id: string): number => Math.max(0, ...nextOf(id).map((next) => 1 + walk(next))));
  return walk;
}

/**
 * 从 starts 依次深度优先走一遍，每个节点的去向按给定的先后走。
 * finished 是走完的先后（去向都走完了，自己才算走完）；backward 是绕回还没走完的节点的线。
 */
export function walkDepthFirst<N, T extends { target: N }>(
  starts: N[],
  linksOf: (node: N) => T[],
): { finished: N[]; backward: Set<T> } {
  const finished: N[] = [];
  const backward = new Set<T>();
  const seen = new Set<N>();
  const open = new Set<N>();
  const visit = (node: N) => {
    if (seen.has(node)) return;
    seen.add(node);
    open.add(node);
    for (const link of linksOf(node)) {
      if (open.has(link.target)) backward.add(link);
      else visit(link.target);
    }
    open.delete(node);
    finished.push(node);
  };
  starts.forEach(visit);
  return { finished, backward };
}

/** 一个入口带的那一段流程。 */
export type FlowPart = { ids: string[]; entries: string[]; links: FlowLink[] };

/**
 * 每个入口带一段自己的流程，后面的入口只带前面没走到的部分；
 * 很短就接进前面流程的，和被接入的那段排在一起，看起来就是并列的几个入口。
 */
export function splitByEntry(ids: string[], links: FlowLink[]): FlowPart[] {
  const whole = new FlowStructure(ids, links);
  /** 每个节点算在哪个入口那一段，在那一段里是第几步。 */
  const entryOf = new Map<string, string>();
  const steps = new Map<string, number>();
  const seen = new Set<string>();
  for (const entry of whole.entries) {
    for (const [id, step] of whole.longestSteps(whole.reach(entry, seen))) {
      entryOf.set(id, entry);
      steps.set(id, step);
    }
  }
  // 后面的入口只会接到前面的段上，所以依次并就行。
  for (const entry of whole.entries) {
    const joins = links.filter(({ main, source, target }) => main && entryOf.get(source) === entry && entryOf.get(target) !== entry);
    const [into, ...others] = new Set(joins.map(({ target }) => entryOf.get(target)!));
    if (!into || others.length || joins.some(({ source, target }) => steps.get(source)! > steps.get(target)!)) continue;
    for (const id of ids) if (entryOf.get(id) === entry) entryOf.set(id, into);
  }
  return uniq(ids.map((id) => entryOf.get(id)!)).map((entry) => {
    const isIn = (id: string) => entryOf.get(id) === entry;
    return {
      ids: ids.filter(isIn),
      entries: whole.entries.filter(isIn),
      links: links.filter(({ source, target }) => isIn(source) && isIn(target)),
    };
  });
}
