import { message } from "@/utils/ui/antdAppApi";
import { toPng } from "html-to-image";
import { emitAchievementEvent } from "@/features/achievements/bus";
import { selfAndAncestors } from "@/core/layoutGeometry";
import type { EdgeType, NodeType } from "@/stores/flow/types";
import { getNodeAbsoluteRect, rectAround } from "@/stores/flow/utils/coordinateUtils";

/**
 * 下载图片到本地
 */
function downloadImage(dataUrl: string, filename: string = "pipeline.png") {
  const a = document.createElement("a");
  a.setAttribute("download", filename);
  a.setAttribute("href", dataUrl);
  a.click();
}

/** 图上看不见的元素：连线加宽的点击范围、画布缩小时才用的大字标题。跳过它们，大图导出快得多。 */
const INVISIBLE = ".react-flow__edge-interaction, [data-far-title]";

/** 图片里有哪些东西：导出全部，或者只导出选中的卡片（选中分组时连同组内的）和它们之间的线。 */
function pickContent(selectedNodes: NodeType[], allNodes: NodeType[], allEdges: EdgeType[]) {
  const lookup = new Map(allNodes.map((node) => [node.id, node]));
  const selectedIds = new Set(selectedNodes.map(({ id }) => id));
  const nodes = selectedIds.size
    ? allNodes.filter((node) => selfAndAncestors(node, lookup).some(({ id }) => selectedIds.has(id)))
    : allNodes;
  const nodeIds = new Set(nodes.map(({ id }) => id));
  const edgeIds = new Set(
    allEdges.filter(({ source, target }) => nodeIds.has(source) && nodeIds.has(target)).map(({ id }) => id),
  );
  return {
    nodeIds, edgeIds,
    rects: nodes.map((node) => getNodeAbsoluteRect(node, lookup)),
  };
}

/** 包住全部内容的范围。回头的线会绕到卡片外面，也要包进去。 */
function boundsOf({ rects, edgeIds }: ReturnType<typeof pickContent>, viewport: HTMLElement) {
  const lines = [...viewport.querySelectorAll<SVGPathElement>("path.react-flow__edge-path")]
    .filter(({ id }) => edgeIds.has(id))
    .map((path) => path.getBBox())
    .filter((box) => box.width > 0 || box.height > 0);
  return rectAround([...rects, ...lines]);
}

/**
 * 将节点保存为图片
 * @param selectedNodes 选中的节点列表，没有选中时导出全部
 * @param allNodes 所有节点列表
 * @param allEdges 所有连线列表
 * @param fileName 当前文件名
 */
export async function saveNodesToImage(
  selectedNodes: NodeType[],
  allNodes: NodeType[],
  allEdges: EdgeType[],
  fileName: string = "pipeline"
) {
  try {
    const content = pickContent(selectedNodes, allNodes, allEdges);
    if (content.nodeIds.size === 0) {
      message.warning("没有可保存的节点");
      return;
    }

    // 获取视口
    const viewportElement = document.querySelector(
      ".react-flow__viewport"
    ) as HTMLElement;
    if (!viewportElement) {
      message.error("无法找到画布元素");
      return;
    }

    const isIncluded = (element: HTMLElement | SVGElement) => {
      if (!(element instanceof Element)) return true;
      if (element.matches(INVISIBLE)) return false;
      if (element.matches(".react-flow__node")) return content.nodeIds.has(element.dataset.id ?? "");
      const edgeId = element.matches(".react-flow__edge") ? element.dataset.id : element.dataset.edgeId;
      return edgeId === undefined || content.edgeIds.has(edgeId);
    };

    // 计算边界
    const bounds = boundsOf(content, viewportElement);
    const padding = 50; // 边距
    const imageWidth = Math.ceil(bounds.width + padding * 2);
    const imageHeight = Math.ceil(bounds.height + padding * 2);

    // 转换
    const dataUrl = await toPng(viewportElement, {
      backgroundColor: "#ffffff",
      width: imageWidth,
      height: imageHeight,
      filter: isIncluded,
      style: {
        width: `${imageWidth}px`,
        height: `${imageHeight}px`,
        transform: `translate(${padding - bounds.x}px, ${padding - bounds.y}px)`,
      },
    });

    // 下载
    const suffix = selectedNodes.length > 0 ? "-selected" : "";
    const exportFileName = `${fileName}${suffix}.png`;
    downloadImage(dataUrl, exportFileName);
    emitAchievementEvent("achievement:layout_image_saved");

    message.success(
      selectedNodes.length > 0
        ? `已保存 ${selectedNodes.length} 个选中节点为图片`
        : `已保存全部 ${allNodes.length} 个节点为图片`
    );
  } catch (error) {
    console.error("保存图片失败:", error);
    message.error("保存图片失败");
  }
}
