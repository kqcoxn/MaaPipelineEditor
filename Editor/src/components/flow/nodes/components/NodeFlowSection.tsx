import { memo } from "react";
import classNames from "classnames";

import { splitAlike, widthOf } from "@/core/fieldDisplay";
import style from "@/styles/flow/nodes.module.less";
import type { NodeFlowItem } from "../PipelineNode/useNodeFlowItems";

/** 名字特别长（以字号为 1）的不和别人各占半行，免得截掉太多。 */
const LONG = 14;

/** 一类去向：按识别先后列出全部节点，序号和颜色与连线上的一致。一行放几个看名字长短，放不下的截短，悬停看全名。 */
function FlowRow({ kind, items }: { kind: "next" | "on_error"; items: NodeFlowItem[] }) {
  if (!items.length) return null;
  const names = splitAlike(items.map(({ label }) => label));
  const [first, ...rest] = items.map(({ label, order, variant, isSelf }, i) => {
    const [start, end] = isSelf ? [`↻ ${label}`, ""] : names[i];
    return (
      <span
        key={i}
        title={label}
        className={classNames(style.flowTag, style.flowTagTarget, style[`flowTarget-${variant}`], {
          [style.flowTagSplit]: end,
          [style.flowTagLong]: widthOf(label) > LONG,
        })}
      >
        <b>{order}</b>
        {end ? <><span>{start}</span>{end}</> : start}
      </span>
    );
  });
  return (
    <div className={style.flowRow} data-kind={kind}>
      <span className={style.flowLead}>
        <span className={classNames(style.flowTag, kind === "next" ? style.flowTagNext : style.flowTagError)}>{kind}</span>
        →
        {first}
      </span>
      {rest}
    </div>
  );
}

/** 卡片底部的去向列表 */
export const NodeFlowSection = memo(
  ({ nextItems, errorItems }: { nextItems: NodeFlowItem[]; errorItems: NodeFlowItem[] }) => {
    if (!nextItems.length && !errorItems.length) return null;
    return (
      <div className={style.flowSection}>
        <FlowRow kind="next" items={nextItems} />
        <FlowRow kind="on_error" items={errorItems} />
      </div>
    );
  },
);
NodeFlowSection.displayName = "NodeFlowSection";
