/**
 * 按流程从左往右排卡片。groupLayout.ts 从里到外逐层分组调用 layoutFlow，每次只排一层。
 *
 *   1. structure    把连在一起的卡片按入口分段，找出每个节点归谁管、哪些是旁支、哪些线往回走
 *   2. partLayout   每段从里到外排：旁支连同它后面的卡片先排好，再当成一整块，太多就排成几列（packing）
 *                   一批块怎么摆由 placement 定：先定列和先后（plan），再让 ELK 算高度（columnDraft），
 *                   最后把主线拉直、往左收紧
 *   3. packing      各段和没有连线的卡片拼成一页，尽量宽大于高
 *   4. channels     按实际走线试走一遍，把放不下线的通道撑开
 *
 * 一起排的每一块是一个 Seat（plan），列、先后、位置都记在它身上。
 * ports 定端点在卡片边上的位置，elkClient 把 ELK 放到后台线程里算。
 * 看图的人从左往右是先后、从上往下是识别次序，主线是一条直线；上面每一步都为这个服务。
 */
import { partition } from "lodash";
import { connectedGroups } from "../collections";
import { toBlock, type Block, type Card } from "./block";
import { openChannels } from "./channels";
import { toPage } from "./packing";
import { layoutPart } from "./partLayout";
import { splitByEntry, type FlowLink } from "./structure";

export type { Card } from "./block";
export type { FlowLink } from "./structure";
export { endpointOf, portsOf } from "./ports";

/**
 * 主线走直，「做完再回来」和出错的分支按先后挂在下面；
 * 每个入口各成一段，没有连线的卡片放在最后。传进来的坐标不用管，返回的从左上角算起。
 * drawn 是图上要画的全部连线，有的只画不参与排（合用别人旁边那份引用的线），撑开通道时要算上。
 */
export async function layoutFlow(cards: Card[], links: FlowLink[], drawn = links): Promise<Block> {
  const byId = new Map(cards.map((card) => [card.id, card]));
  // 由连线相连的卡片为一个流程，没有连线的单独放；都按文件中的先后排。
  const groups = connectedGroups(cards, links.map(({ source, target }) => [byId.get(source)!, byId.get(target)!] as const));
  const [flows, singles] = partition(groups, (group) => group.length > 1);
  const blocks: Block[] = [];
  for (const flow of flows) {
    const ids = flow.map(({ id }) => id);
    const own = new Set(ids);
    for (const part of splitByEntry(ids, links.filter(({ source }) => own.has(source)))) blocks.push(await layoutPart(byId, part));
  }
  return toBlock(openChannels(toPage(blocks, singles.flat()), drawn));
}
