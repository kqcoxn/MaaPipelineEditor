import { withAllNodesRendered } from "@/core/renderAllNodes";
import { useFlowStore, type NodeType } from "@/stores/flow";
import { useFileStore } from "@/stores/project/fileStore";
import { message } from "@/utils/ui/antdAppApi";
import { saveNodesToImage } from "@/utils/ui/snapper";

let isExporting = false;

/**
 * 把画布存成图片。画布平时省掉了两样东西，导出时都换回完整内容，导完恢复：
 * 大图只渲染视口里的节点；缩得很小时卡片只显示大字标题（FarView.tsx）。
 */
export async function exportCanvasImage(selectedNodes: NodeType[], fileName: string) {
  // 上一张还没存完，不重复导出。
  if (isExporting) return;
  isExporting = true;
  const canvas = document.querySelector("[data-far-view]");
  canvas?.setAttribute("data-exporting", "");
  try {
    await withAllNodesRendered(async () => {
      if (useFileStore.getState().currentFile.fileName !== fileName) {
        message.info("已切换到别的文件，这次没有导出");
        return;
      }
      const { nodes, edges } = useFlowStore.getState();
      await saveNodesToImage(selectedNodes, nodes, edges, fileName);
    });
  } finally {
    canvas?.removeAttribute("data-exporting");
    isExporting = false;
  }
}
