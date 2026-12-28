import { memo } from "react";
import classNames from "classnames";

import { breakable, fieldText } from "@/core/fieldDisplay";
import style from "../../../../styles/flow/nodes.module.less";
import { JsonHelper } from "../../../../utils/data/jsonHelper";

/** 值最多显示五行，再长的画不出来，不必放进页面。 */
const VISIBLE_LENGTH = 180;

/** 说明占满一行，不然几个字就换行。 */
const isNote = (key: string) => key === "desc" || key === "doc";

/** 默认关着、识别结果取反：都会改变流程，要一眼看到。 */
const isSwitched = (key: string, value: unknown) =>
  (key === "enabled" && value === false) || (key === "inverse" && value === true);

interface KVElemProps {
  paramKey: string;
  value: any;
  /** 卡片上写的名字，默认就是字段名 */
  label?: string;
  /** 按哪个字段的写法显示值，默认就是自己 */
  field?: string;
}

/**键值对元素组件；悬停看完整内容 */
export const KVElem = memo(
  ({ paramKey, value, label = paramKey, field = paramKey }: KVElemProps) => (
    <li className={classNames(isNote(paramKey) && style.note, isSwitched(paramKey, value) && style.switched)}>
      <div className={style.key} title={paramKey}>{breakable(label)}</div>
      <div className={style.value}>
        <div className={style.container} title={JsonHelper.objToString(value) ?? String(value)}>
          {breakable(fieldText(field, value).slice(0, VISIBLE_LENGTH), 28)}
        </div>
      </div>
    </li>
  ),
);
