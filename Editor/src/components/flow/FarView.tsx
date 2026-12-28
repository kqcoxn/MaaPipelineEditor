import { memo, useLayoutEffect, type RefObject } from "react";
import { useStore } from "@xyflow/react";

import { breakable, splitWords } from "@/core/fieldDisplay";
import style from "@/styles/flow/nodes.module.less";

/** 缩放低于该值时卡片里的小字已经看不清，改看大字标题。 */
const FAR_ZOOM = 0.45;

/**
 * 缩得很小时在画布上做个标记，样式据此切换；节点和连线不用重新渲染。
 * 导出图片时画布上另有 data-exporting（exportImage.ts），那时照样显示完整内容。
 */
export function FarViewMonitor({ target }: { target: RefObject<HTMLElement | null> }) {
  const isFar = useStore((state) => state.transform[2] < FAR_ZOOM);
  useLayoutEffect(() => {
    if (target.current) target.current.dataset.farView = String(isFar);
  }, [isFar, target]);
  return null;
}

const FONT = { min: 16, max: 52, splitWord: 30, line: 1.12 };

const widthOf = (text: string) =>
  [...text].reduce((sum, char) => sum + (char > "\u2e7f" ? 1 : /[A-Z]/.test(char) ? 0.72 : 0.58), 0);
/** 英文只在单词之间换行；中文每个字都能换，但横杠和句读不会落在行首，跟着前一个字。 */
const unitsOf = (name: string) =>
  splitWords(name).join("\n").match(/[\u2e80-\uffff]\n?[-，。、！？：；）】》」』]*|[^\u2e80-\uffff\n]+/g) ?? [name];

/** 从大往小试，取放得进卡片、又不拆开单词的最大字号；单词特别长时宁可拆开也不缩得太小。 */
function titleSize(name: string, width: number, height: number): number {
  const units = unitsOf(name).map(widthOf);
  for (let size = FONT.max; size > FONT.min; size -= 2) {
    const room = (width - 6) / size;
    if (room <= 0) continue;
    if (size > FONT.splitWord && Math.max(...units) > room) continue;
    let lines = 1;
    let used = 0;
    for (const unit of units) {
      if (used && used + unit > room) {
        lines++;
        used = 0;
      }
      used += unit;
      lines += Math.ceil(used / room) - 1;
      used -= (Math.ceil(used / room) - 1) * room;
    }
    if (lines * FONT.line * size <= height - 4) return size;
  }
  return FONT.min;
}

/** 盖住整张卡片的大字标题，平时不显示。 */
export const FarTitle = memo(({ name, width = 210, height = 60 }: { name: string; width?: number; height?: number }) => (
  <div className={style.farTitle} data-far-title aria-hidden style={{ fontSize: titleSize(name, width, height) }}>
    <div>{breakable(name)}</div>
  </div>
));
FarTitle.displayName = "FarTitle";
