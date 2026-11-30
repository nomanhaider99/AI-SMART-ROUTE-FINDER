/** A binary min-heap: `compare(a, b) < 0` means `a` leaves the heap first. */
export class BinaryHeap<T> {
  readonly #items: T[] = [];
  readonly #compare: (a: T, b: T) => number;

  constructor(compare: (a: T, b: T) => number) {
    this.#compare = compare;
  }

  get size(): number {
    return this.#items.length;
  }

  peek(): T | undefined {
    return this.#items[0];
  }

  push(item: T): void {
    const items = this.#items;
    let index = items.length;
    items.push(item);
    // Sift up: move parents down until the new item's place is found.
    while (index > 0) {
      const parentIndex = (index - 1) >> 1;
      const parent = items[parentIndex] as T;
      if (this.#compare(item, parent) >= 0) break;
      items[index] = parent;
      index = parentIndex;
    }
    items[index] = item;
  }

  pop(): T | undefined {
    const items = this.#items;
    const top = items[0];
    const last = items.pop();
    if (items.length === 0 || last === undefined) return top;

    // Sift down: refill the root with the smaller child until `last` fits.
    let index = 0;
    for (;;) {
      let childIndex = 2 * index + 1;
      if (childIndex >= items.length) break;
      const rightIndex = childIndex + 1;
      if (
        rightIndex < items.length &&
        this.#compare(items[rightIndex] as T, items[childIndex] as T) < 0
      ) {
        childIndex = rightIndex;
      }
      const child = items[childIndex] as T;
      if (this.#compare(child, last) >= 0) break;
      items[index] = child;
      index = childIndex;
    }
    items[index] = last;
    return top;
  }
}
