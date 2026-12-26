import type { Box, RouteObstacle } from "./types";

const CELL = 256;
/** 走线与卡片的硬间距，小于它视为碰到卡片。 */
export const CLEARANCE = 3;
/** 走线首选离卡片的距离；两张卡片靠得更近时取中线。 */
const LANE_MARGIN = 18;

/** 每张卡片四周可走线的位置。 */
type LaneLines = { left: number; right: number; top: number; bottom: number };

/** 卡片的空间网格索引，所有查询只看附近的卡片。 */
export class ObstacleIndex {
  readonly boxes: RouteObstacle[];
  readonly lanes: LaneLines[];
  readonly indexById = new Map<string, number>();
  private readonly cells = new Map<number, number[]>();
  private readonly stamps: Uint32Array;
  private stamp = 0;

  constructor(boxes: RouteObstacle[]) {
    this.boxes = boxes;
    this.stamps = new Uint32Array(boxes.length);
    boxes.forEach((box, index) => {
      this.indexById.set(box.id, index);
      this.forEachCell(box, (key) => {
        const cell = this.cells.get(key);
        if (cell) cell.push(index);
        else this.cells.set(key, [index]);
      });
    });
    this.lanes = boxes.map((box, index) => this.resolveLanes(box, index));
  }

  /** 更新一张卡片的位置（拖动过程中使用）。 */
  move(box: RouteObstacle) {
    const index = this.indexById.get(box.id);
    if (index === undefined) return;
    this.forEachCell(this.boxes[index], (key) => {
      const cell = this.cells.get(key);
      const at = cell?.indexOf(index) ?? -1;
      if (cell && at >= 0) cell.splice(at, 1);
    });
    this.boxes[index] = box;
    this.forEachCell(box, (key) => {
      const cell = this.cells.get(key);
      if (cell) cell.push(index);
      else this.cells.set(key, [index]);
    });
    this.lanes[index] = this.resolveLanes(box, index);
  }

  private forEachCell(area: Box, visit: (key: number) => void) {
    const x0 = Math.floor(area.minX / CELL);
    const x1 = Math.floor(area.maxX / CELL);
    const y0 = Math.floor(area.minY / CELL);
    const y1 = Math.floor(area.maxY / CELL);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) visit(x * 4_000_037 + y);
    }
  }

  query(area: Box): number[] {
    const found: number[] = [];
    const stamp = ++this.stamp;
    this.forEachCell(area, (key) => {
      const cell = this.cells.get(key);
      if (!cell) return;
      for (const index of cell) {
        if (this.stamps[index] === stamp) continue;
        this.stamps[index] = stamp;
        const box = this.boxes[index];
        if (
          box.minX < area.maxX &&
          box.maxX > area.minX &&
          box.minY < area.maxY &&
          box.maxY > area.minY
        ) {
          found.push(index);
        }
      }
    });
    return found;
  }

  /** 水平或垂直线段是否不碰任何卡片。 */
  isSegmentFree(x1: number, y1: number, x2: number, y2: number): boolean {
    return (
      this.query({
        minX: Math.min(x1, x2) - CLEARANCE,
        maxX: Math.max(x1, x2) + CLEARANCE,
        minY: Math.min(y1, y2) - CLEARANCE,
        maxY: Math.max(y1, y2) + CLEARANCE,
      }).length === 0
    );
  }

  /** 线段平移时能活动的范围；reach 之外不再查找。 */
  freeRange(
    vertical: boolean,
    position: number,
    from: number,
    to: number,
    reach: number,
  ): [number, number] {
    let low = position - reach;
    let high = position + reach;
    const area = vertical
      ? { minX: low, maxX: high, minY: from - CLEARANCE, maxY: to + CLEARANCE }
      : { minX: from - CLEARANCE, maxX: to + CLEARANCE, minY: low, maxY: high };
    for (const index of this.query(area)) {
      const box = this.boxes[index];
      const min = vertical ? box.minX : box.minY;
      const max = vertical ? box.maxX : box.maxY;
      if (max <= position) low = Math.max(low, max + CLEARANCE);
      else if (min >= position) high = Math.min(high, min - CLEARANCE);
      else return [position, position];
    }
    return [Math.min(low, position), Math.max(high, position)];
  }

  private resolveLanes(box: RouteObstacle, self: number): LaneLines {
    let left = LANE_MARGIN;
    let right = LANE_MARGIN;
    let top = LANE_MARGIN;
    let bottom = LANE_MARGIN;
    const reach = LANE_MARGIN * 2;
    for (const index of this.query({
      minX: box.minX - reach,
      maxX: box.maxX + reach,
      minY: box.minY - reach,
      maxY: box.maxY + reach,
    })) {
      if (index === self) continue;
      const other = this.boxes[index];
      if (other.minY < box.maxY && other.maxY > box.minY) {
        if (other.maxX <= box.minX) left = Math.min(left, (box.minX - other.maxX) / 2);
        if (other.minX >= box.maxX) right = Math.min(right, (other.minX - box.maxX) / 2);
      }
      if (other.minX < box.maxX && other.maxX > box.minX) {
        if (other.maxY <= box.minY) top = Math.min(top, (box.minY - other.maxY) / 2);
        if (other.minY >= box.maxY) bottom = Math.min(bottom, (other.minY - box.maxY) / 2);
      }
    }
    return {
      left: Math.round(box.minX - left),
      right: Math.round(box.maxX + right),
      top: Math.round(box.minY - top),
      bottom: Math.round(box.maxY + bottom),
    };
  }
}
