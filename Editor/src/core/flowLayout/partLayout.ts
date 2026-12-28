import { maxBy, partition, sortBy } from "lodash";
import { stackHeight, toBlock, type Block, type Card } from "./block";
import { toColumns } from "./packing";
import { placeBlocks } from "./placement";
import { toSeat, type Seat, type SeatEdge } from "./plan";
import { FlowStructure, ROOT, type FlowPart } from "./structure";

/** 分支摞起来超过该高度就排成几列。 */
const STACK_LIMIT = 640;

/** 排好一个入口带的那一段流程，合成一块。 */
export function layoutPart(cards: Map<string, Card>, part: FlowPart): Promise<Block> {
  return new PartLayout(cards, part).arrange(ROOT);
}

class PartLayout {
  private readonly cards: Map<string, Card>;
  private readonly part: FlowPart;
  private readonly flow: FlowStructure;

  constructor(cards: Map<string, Card>, part: FlowPart) {
    this.cards = cards;
    this.part = part;
    this.flow = new FlowStructure(part.ids, part.links, part.entries);
  }

  /** 排好 root 和只有经过它才能到的卡片：分支先各自排好，再当成一整块参与排版。 */
  async arrange(root: string): Promise<Block> {
    const seats = await this.collect(root);
    if (seats.length === 1) return seats[0].block;
    const seatOf = new Map(seats.flatMap((seat) => seat.block.cards.map(({ id }) => [id, seat] as const)));
    const edges = this.part.links.flatMap((link): SeatEdge[] => {
      const [source, target] = [seatOf.get(link.source), seatOf.get(link.target)];
      if (!source || !target || source === target) return [];
      return [{ link, source, target, isPrimary: this.primaryOf(source.id) === link }];
    });
    const starts = root === ROOT ? this.flow.entries : [root];
    return placeBlocks(seats, edges, starts.map((id) => seatOf.get(id)!));
  }

  /** owner 和归它管的：每一步自成一块，旁支连同后面的卡片合成一块。 */
  private async collect(owner: string): Promise<Seat[]> {
    const { flow } = this;
    const seats = owner === ROOT ? [] : [toSeat(owner, toBlock([this.cards.get(owner)!]), false)];
    const primary = this.primaryOf(owner)?.target;
    const [sides, steps] = partition(this.inCallingOrder(owner), (id) => flow.isSideBranch(id));
    // 并列的分支太多、摞起来太高时，也各自合成一块，好排成几列。
    const closed = steps.filter((id) => id !== primary && !flow.entries.includes(id) && flow.isClosedBranch(id));
    const isCrowded = closed.length > 3 && stackHeight(closed.map((id) => this.cards.get(id)!)) > STACK_LIMIT;
    for (const id of steps) if (!isCrowded || !closed.includes(id)) seats.push(...await this.collect(id));
    // 只把挨着的合在一起：隔着主线的分在上下两块，从上到下仍是识别的先后。
    if (isCrowded) for (const run of splitRuns(steps, (id) => closed.includes(id))) seats.push(...await this.branchesOf(run, false));
    seats.push(...await this.branchesOf(sides, true));
    return seats;
  }

  /** 每条分支各自排好；摞起来太高的合成几列。 */
  private async branchesOf(heads: string[], isSide: boolean): Promise<Seat[]> {
    const branches: Block[] = [];
    for (const head of heads) branches.push(await this.arrange(head));
    if (heads.length > 2 && stackHeight(branches) > STACK_LIMIT) return [toSeat(`grid\u0000${heads[0]}`, toColumns(branches), isSide)];
    return heads.map((head, i) => toSeat(head, branches[i], isSide));
  }

  /** 主线上的下一步：往后还能走最远的那个去向。 */
  private primaryOf(id: string) {
    const { flow } = this;
    const next = (flow.outgoing.get(id) ?? []).filter((link) => link.main && !flow.isBackward(link));
    return next.length > 1 ? maxBy(next, ({ target }) => flow.mainDepth(target)) : next[0];
  }

  /** 归 owner 管的节点，按它识别的先后；它自己不直接去的排在后面。 */
  private inCallingOrder(owner: string): string[] {
    const { entries, outgoing, ownedBy } = this.flow;
    const called = owner === ROOT ? entries : outgoing.get(owner)!.map(({ target }) => target);
    const order = new Map(called.map((id, i) => [id, i]));
    return sortBy(ownedBy(owner), (id) => order.get(id) ?? Infinity);
  }
}

/** 按先后把符合条件、又连着的分成一段一段。 */
function splitRuns(ids: string[], isIn: (id: string) => boolean): string[][] {
  const runs: string[][] = [];
  ids.forEach((id, i) => {
    if (!isIn(id)) return;
    if (i > 0 && isIn(ids[i - 1])) runs[runs.length - 1].push(id);
    else runs.push([id]);
  });
  return runs;
}
