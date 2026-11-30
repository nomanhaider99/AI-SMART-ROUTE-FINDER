import { describe, expect, it } from 'vitest';
import { BinaryHeap } from './binary-heap';
import { randomSource } from './test-support.test-util';

const numberHeap = () => new BinaryHeap<number>((a, b) => a - b);

const drain = (heap: BinaryHeap<number>): number[] => {
  const out: number[] = [];
  for (let value = heap.pop(); value !== undefined; value = heap.pop()) out.push(value);
  return out;
};

describe('BinaryHeap', () => {
  it('is empty at first', () => {
    const heap = numberHeap();
    expect(heap.size).toBe(0);
    expect(heap.peek()).toBeUndefined();
    expect(heap.pop()).toBeUndefined();
  });

  it('returns values in order, including duplicates', () => {
    const random = randomSource(7);
    for (let round = 0; round < 100; round++) {
      const values = Array.from({ length: Math.floor(random() * 80) }, () =>
        Math.floor(random() * 20),
      );
      const heap = numberHeap();
      for (const value of values) heap.push(value);
      expect(heap.size).toBe(values.length);
      expect(drain(heap)).toEqual([...values].sort((a, b) => a - b));
    }
  });

  it('stays ordered when pushes and pops are mixed', () => {
    const random = randomSource(11);
    const heap = numberHeap();
    const reference: number[] = [];
    for (let step = 0; step < 2000; step++) {
      if (random() < 0.6) {
        const value = Math.floor(random() * 1000);
        heap.push(value);
        reference.push(value);
        reference.sort((a, b) => a - b);
      } else {
        expect(heap.pop()).toBe(reference.shift());
      }
      expect(heap.peek()).toBe(reference[0]);
    }
  });
});
