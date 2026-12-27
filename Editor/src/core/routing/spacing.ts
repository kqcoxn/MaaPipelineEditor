/**
 * 走线的公共尺寸。排版撑开通道时按同样的数算，所以只在这里定。
 * 改动时留意：就地折返的自环（selfLoopPath.ts）要比 CARD_MARGIN 窄；
 * 序号离箭头的距离（routeGraph.ts）要比 TERMINAL_GAP.target 小。
 */

/** 走线与卡片的硬间距，小于它视为碰到卡片。 */
export const CLEARANCE = 3;
/** 走线首选离卡片的距离；两张卡片靠得更近时取中线。 */
export const CARD_MARGIN = 18;
/** 相邻两条不相关的线之间的间距；通道太窄时按比例压缩。 */
export const LANE_GAP = 20;
/** 两条线靠得比这更近，看上去就是同一条。 */
export const TOUCHING = 8;
/** 拐弯处离卡片端点的最小距离：出口外要放得下就地折返的自环，入口前要放得下序号和箭头。 */
export const TERMINAL_GAP = { source: 24, target: 36 };
/** 分车道时线段最多平移的距离，也是沿通道两侧查找卡片的距离。 */
export const CHANNEL_REACH = 400;
