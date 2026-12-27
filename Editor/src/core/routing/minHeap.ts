/** 按优先级从小到大取出的二叉堆；元素和优先级都是数字、各存一个数组，寻路时不产生临时对象。 */
export class MinHeap {
  private readonly items: number[] = [];
  private readonly priorities: number[] = [];

  get size() {
    return this.items.length;
  }

  push(item: number, priority: number) {
    let i = this.items.length;
    while (i > 0 && this.priorities[(i - 1) >> 1] > priority) i = this.shift((i - 1) >> 1, i);
    this.put(i, item, priority);
  }

  pop(): [item: number, priority: number] {
    const top: [number, number] = [this.items[0], this.priorities[0]];
    const [item, priority] = [this.items.pop()!, this.priorities.pop()!];
    const { size } = this;
    let i = 0;
    for (let child = 1; child < size; child = i * 2 + 1) {
      if (child + 1 < size && this.priorities[child + 1] < this.priorities[child]) child++;
      if (this.priorities[child] >= priority) break;
      i = this.shift(child, i);
    }
    if (size) this.put(i, item, priority);
    return top;
  }

  /** 把 from 处的挪到 to，返回空出来的位置。 */
  private shift(from: number, to: number): number {
    this.put(to, this.items[from], this.priorities[from]);
    return from;
  }

  private put(i: number, item: number, priority: number) {
    this.items[i] = item;
    this.priorities[i] = priority;
  }
}
