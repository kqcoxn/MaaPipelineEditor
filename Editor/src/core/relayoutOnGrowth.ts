import { useFlowStore } from "../stores/flow";
import { getNodeAbsolutePosition } from "../stores/flow/utils/coordinateUtils";
import { followNode, nodeNearCenter } from "../stores/flow/utils/viewportUtils";
import { fileSignature, hasUnsavedContent } from "../stores/project/fileDirtyState";
import { useFileStore } from "../stores/project/fileStore";
import { layoutWhole } from "./groupLayout";
import { LayoutHelper } from "./layout";
import { dimensions } from "./layoutGeometry";
import { LARGE_GRAPH_NODE_COUNT } from "./routing";

/** 模板图区域出现后，等卡片量完新的高度。 */
const MEASURE_DELAY = 400;
/** 变高不到这么多，不会碰到下面的卡片。 */
const MIN_GROWTH = 8;

const near = (a: number, b: number) => Math.abs(a - b) <= 1;

/**
 * 连上本地服务后，带模板图的卡片会变高，压住下面的卡片。
 * 自动排好、没有手动挪过的图重新排一次；手动摆过的不动。要在卡片变高之前调用。
 */
export async function relayoutOnGrowth(signal: AbortSignal): Promise<void> {
  const { nodes: before, edges, topologyRevision } = useFlowStore.getState();
  // 大图只渲染视口里的卡片，量不到其余卡片的新高度，留给用户自己点自动布局。
  if (!before.length || before.length > LARGE_GRAPH_NODE_COUNT) return;
  // 刚打开的文件还没量过，分不清是卡片变高了，还是第一次量出尺寸。
  if (before.some((node) => !node.measured?.height)) return;
  await new Promise((resolve) => setTimeout(resolve, MEASURE_DELAY));

  const isStale = () => signal.aborted || useFlowStore.getState().topologyRevision !== topologyRevision;
  if (isStale()) return;
  const heights = new Map(before.map((node) => [node.id, dimensions(node).height]));
  const hasGrown = useFlowStore.getState().nodes.some((node) =>
    dimensions(node).height - (heights.get(node.id) ?? Infinity) > MIN_GROWTH);
  if (!hasGrown) return;

  // 按变高之前的尺寸再排一次，位置全都对得上，说明没有手动挪过。
  const auto = new Map((await layoutWhole(before, edges)).nodes.map(({ id, position }) => [id, position]));
  if (isStale()) return;
  const { nodes, instance, size, getHistoryState } = useFlowStore.getState();
  // 重排会记成一步操作：撤销过的就不能再重做，刚改还没记下的会混进这一步，这两种时候都不动。
  const { canRedo, isPending } = getHistoryState();
  if (canRedo || isPending) return;
  const isUntouched = nodes.every(({ id, position }) => {
    const expected = auto.get(id);
    return !!expected && near(expected.x, position.x) && near(expected.y, position.y);
  });
  if (!isUntouched) return;

  // 仅因连上本地服务自动避让重叠时，不把原本干净已保存的文件标成未保存。
  const { currentFile } = useFileStore.getState();
  const wasClean =
    Boolean(currentFile.config.savedContentSignature) &&
    !hasUnsavedContent({ ...currentFile, nodes, edges: useFlowStore.getState().edges });

  // 正在看的那张卡片留在屏幕上原来的地方。
  const view = instance?.getViewport();
  const watched = view && nodeNearCenter(nodes, view, size);
  const from = watched && placeOf(watched.id);
  await LayoutHelper.auto(false, false);
  const after = useFlowStore.getState();
  const latestFile = useFileStore.getState().currentFile;
  if (
    wasClean &&
    !signal.aborted &&
    latestFile.fileName === currentFile.fileName &&
    after.topologyRevision === topologyRevision + 1 &&
    after.nodes !== nodes
  ) {
    useFileStore.getState().setFileConfig(
      "savedContentSignature",
      fileSignature({ ...latestFile, nodes: after.nodes, edges: after.edges }),
    );
  }
  const to = watched && placeOf(watched.id);
  if (view && from && to && !signal.aborted) void instance?.setViewport(followNode(view, from, to));
}

/** 卡片在整张画布上的位置，已经不在了时为空。 */
function placeOf(id: string) {
  const { nodeById } = useFlowStore.getState();
  const node = nodeById.get(id);
  return node && getNodeAbsolutePosition(node, nodeById);
}
