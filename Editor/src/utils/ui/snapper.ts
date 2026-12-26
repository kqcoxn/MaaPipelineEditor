import { message } from "@/utils/ui/antdAppApi";
import { toPng } from "html-to-image";
import { emitAchievementEvent } from "@/features/achievements/bus";
import { getNodesBounds } from "@xyflow/react";
import type { Node, Rect } from "@xyflow/react";

/**
 * 下载图片到本地
 */
function downloadImage(dataUrl: string, filename: string = "pipeline.png") {
  const a = document.createElement("a");
  a.setAttribute("download", filename);
  a.setAttribute("href", dataUrl);
  a.click();
}

/** 图上看不见的元素：连线加宽的点击范围。跳过它们，大图导出快得多。 */
const INVISIBLE = ".react-flow__edge-interaction";
const isVisible = (node: HTMLElement) => !(node instanceof Element && node.matches(INVISIBLE));

/** 回头的线会绕到所有卡片外面，图片范围要把它们也包进去。 */
function includeEdges(bounds: Rect, viewport: HTMLElement): Rect {
  let { x: left, y: top } = bounds;
  let [right, bottom] = [left + bounds.width, top + bounds.height];
  for (const path of viewport.querySelectorAll<SVGPathElement>("path.react-flow__edge-path")) {
    const box = path.getBBox();
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * 将节点保存为图片
 * @param selectedNodes 选中的节点列表
 * @param allNodes 所有节点列表
 * @param fileName 当前文件名
 */
export async function saveNodesToImage(
  selectedNodes: Node[],
  allNodes: Node[],
  fileName: string = "pipeline"
) {
  try {
    // 确定节点
    const targetNodes = selectedNodes.length > 0 ? selectedNodes : allNodes;
    if (targetNodes.length === 0) {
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

    // 计算边界
    const nodesBounds = getNodesBounds(targetNodes);
    const bounds = selectedNodes.length > 0 ? nodesBounds : includeEdges(nodesBounds, viewportElement);
    const padding = 50; // 边距
    const imageWidth = Math.ceil(bounds.width + padding * 2);
    const imageHeight = Math.ceil(bounds.height + padding * 2);

    // 转换
    const dataUrl = await toPng(viewportElement, {
      backgroundColor: "#ffffff",
      width: imageWidth,
      height: imageHeight,
      filter: isVisible,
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
