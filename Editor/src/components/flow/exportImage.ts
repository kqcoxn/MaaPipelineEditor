import { withAllNodesRendered } from "@/core/renderAllNodes";
import { useFlowStore, type NodeType } from "@/stores/flow";
import { useFileStore } from "@/stores/project/fileStore";
import { message } from "@/utils/ui/antdAppApi";
import { saveNodesToImage } from "@/utils/ui/snapper";

let isExporting = false;

/** 把画布存成图片。大图平时只渲染视口里的节点，导出时换成全部渲染，导完恢复。 */
export async function exportCanvasImage(selectedNodes: NodeType[], fileName: string) {
  // 上一张还没存完，不重复导出。
  if (isExporting) return;
  isExporting = true;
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
    isExporting = false;
  }
}
