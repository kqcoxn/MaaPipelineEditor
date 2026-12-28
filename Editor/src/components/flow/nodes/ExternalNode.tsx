import { memo, useMemo } from "react";
import { type Node, type NodeProps } from "@xyflow/react";
import classNames from "classnames";
import { memoize } from "lodash";

import { pushTo } from "@/core/collections";
import { breakable, nameText } from "@/core/fieldDisplay";
import { filterLocalFilesByFolderFilter } from "@/utils/file/folderFilter";

import style from "../../../styles/flow/nodes.module.less";
import type { ExternalNodeDataType } from "../../../stores/flow";
import { getNodeTypeLabelKey, useFlowStore } from "../../../stores/flow";
import { useConfigStore } from "@/stores/app/configStore";
import { useLocalFileStore, type LocalFileInfo } from "@/stores/project/localFileStore";
import { NodeTypeEnum } from "./constants";
import { useNodeFocusState } from "../focusSelectors";
import { ReferenceNodeHandles } from "./components/NodeHandles";
import { FarTitle } from "../FarView";

/** 每个节点名在哪些本地文件里定义过；文件列表变化后才重算，所有外部卡片共用。 */
const filesByNode = memoize((files: LocalFileInfo[]) => {
  const result = new Map<string, LocalFileInfo[]>();
  for (const file of files) {
    for (const { label } of file.nodes ?? []) pushTo(result, label, file);
  }
  return result;
});
filesByNode.cache = new WeakMap();

/** 定义这个节点的文件。几个资源包都有同名节点时，用哪个要看怎么加载，所以全部列出来，不替作者选。 */
function useDefinedIn(label: string) {
  const files = useLocalFileStore((state) => filesByNode(state.files).get(label));
  const folderFilter = useConfigStore((state) => state.configs.crossFileSearchFolderFilter);
  const shown = files ? filterLocalFilesByFolderFilter(files, folderFilter) : [];
  return {
    text: shown.length > 1 ? `${shown[0].file_name} 等 ${shown.length} 处` : shown[0]?.file_name,
    paths: shown.map(({ relative_path }) => relative_path).join("\n"),
  };
}

/**外部节点内容 */
const ENodeContent = memo(
  ({
    data,
    replicaCount,
    width,
    height,
  }: {
    data: ExternalNodeDataType;
    replicaCount: number;
    width?: number;
    height?: number;
  }) => {
    const label = nameText(data.label);
    const definedIn = useDefinedIn(label);
    return (
      <>
        <div className={style.title}>
          <span className={style["title-text"]}>{breakable(label, 16)}</span>
          {replicaCount > 0 && (
            <span
              className={style["replica-badge"]}
              title={`此外部引用共有 ${replicaCount + 1} 个视觉副本`}
            >
              +{replicaCount}
            </span>
          )}
        </div>
        {definedIn.text && <div className={style.whereTo} title={definedIn.paths}>{definedIn.text}</div>}
        <FarTitle name={label} width={width} height={height} />
        <ReferenceNodeHandles kind="external" direction={data.handleDirection} />
      </>
    );
  },
);

type ExternalNodeData = Node<ExternalNodeDataType, NodeTypeEnum.External>;

/**外部节点组件 */
export function ExternalNode(props: NodeProps<ExternalNodeData>) {
  const focusOpacity = useConfigStore((state) => state.configs.focusOpacity);
  // 视觉副本数量（同 label 的其他 External 节点）
  const replicaCount = useFlowStore((state) =>
    Math.max(
      0,
      (state.nodeIdsByTypeAndLabel.get(
        getNodeTypeLabelKey(NodeTypeEnum.External, props.data.label),
      )?.size ?? 0) - 1,
    ),
  );

  const { isRelated } = useNodeFocusState({
    nodeId: props.id,
    selected: props.selected,
    focusOpacity,
  });

  const nodeClass = useMemo(
    () =>
      classNames({
        [style.node]: true,
        [style["external-node"]]: true,
        [style["node-selected"]]: props.selected,
      }),
    [props.selected],
  );

  const opacityStyle = useMemo(() => {
    if (isRelated || focusOpacity === 1) return undefined;
    return { opacity: focusOpacity };
  }, [isRelated, focusOpacity]);

  return (
    <div className={nodeClass} style={opacityStyle}>
      <ENodeContent
        data={props.data}
        replicaCount={replicaCount}
        width={props.width}
        height={props.height}
      />
    </div>
  );
}

export const ExternalNodeMemo = memo(ExternalNode, (prev, next) => {
  // 基础属性比较
  if (
    prev.id !== next.id ||
    prev.selected !== next.selected ||
    prev.dragging !== next.dragging ||
    prev.width !== next.width ||
    prev.height !== next.height
  ) {
    return false;
  }

  // data 字段比较
  if (
    prev.data.label !== next.data.label ||
    prev.data.handleDirection !== next.data.handleDirection
  ) {
    return false;
  }

  return true;
});
