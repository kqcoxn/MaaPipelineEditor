import { useFlowStore } from "../stores/flow";

const POLL_MS = 50;
const MAX_POLLS = 40;
/** 现在有几处要求全部渲染，都用完才恢复。 */
let users = 0;

/** 大图平时只渲染视口里的卡片。让全部卡片都渲染出来、量好尺寸，做完 work 再恢复。 */
export async function withAllNodesRendered(work: () => Promise<void>): Promise<void> {
  users++;
  useFlowStore.setState({ renderAllNodes: true });
  try {
    await sizesSettled();
    await work();
  } finally {
    users--;
    if (!users) useFlowStore.setState({ renderAllNodes: false });
  }
}

/** 渲染大图会占住主线程，第一次醒来时可能还没轮到测量，所以连着两次看到节点没变才算量完。 */
async function sizesSettled() {
  let { nodes } = useFlowStore.getState();
  for (let polls = 0, unchanged = 0; polls < MAX_POLLS && unchanged < 2; polls++) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const current = useFlowStore.getState().nodes;
    unchanged = current === nodes ? unchanged + 1 : 0;
    nodes = current;
  }
}
