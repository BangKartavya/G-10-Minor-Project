/**
 * Binary min-heap of (key, tie, value) entries, stored in flat typed arrays.
 * It is the priority queue (open set) for A*.
 *
 * Layout: implicit complete binary tree. Node i has children 2i+1 and 2i+2,
 * parent (i-1)>>1. Invariant: entry[parent] <= entry[child], comparing
 * `key` first and `tie` only when keys are equal.
 *
 * Why a tie key? On an open grid many A* states share the same f = g + h.
 * Preferring larger g among them (tie = -g) expands states closer to the
 * goal first: a straight front instead of a wide diamond. Encoding it as
 * `f - ε·g` instead would be fragile with floating-point keys.
 *
 * Decrease-key is NOT supported on purpose. A* uses *lazy deletion*: when a
 * state gets a better cost it is simply pushed again, and stale entries are
 * skipped when popped. That avoids an extra position-index array; the number
 * of extra entries is bounded by the number of edges, so A* stays O(E log V).
 *
 * Complexity: push/pop O(log n), peek O(1). Arrays double when full
 * (amortised O(1) growth), so no allocation happens per operation.
 */
export class BinaryHeap {
  private keys: Float64Array;
  private ties: Float64Array;
  private vals: Int32Array;
  private count = 0;

  /** `initialCapacity` is only a sizing hint; any value is normalised to an integer >= 1. */
  constructor(initialCapacity = 64) {
    const cap = Math.max(1, Math.ceil(initialCapacity) || 1); // NaN -> 1
    this.keys = new Float64Array(cap);
    this.ties = new Float64Array(cap);
    this.vals = new Int32Array(cap);
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    this.count = 0; // old slots are simply overwritten later
  }

  push(value: number, key: number, tie = 0): void {
    // NaN compares false with everything and would silently break the ordering.
    if (Number.isNaN(key) || Number.isNaN(tie)) throw new RangeError('heap key/tie must not be NaN');
    if (this.count === this.keys.length) this.grow();
    let i = this.count++;
    // Sift up: move the hole toward the root while the parent is larger.
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!less(key, tie, this.keys[p]!, this.ties[p]!)) break;
      this.move(p, i);
      i = p;
    }
    this.set(i, key, tie, value);
  }

  peekKey(): number {
    if (this.count === 0) throw new Error('peek on empty heap');
    return this.keys[0]!;
  }

  peekValue(): number {
    if (this.count === 0) throw new Error('peek on empty heap');
    return this.vals[0]!;
  }

  /** Removes the minimum entry and returns its value (use peekKey() first if you need the key). */
  pop(): number {
    if (this.count === 0) throw new Error('pop on empty heap');
    const top = this.vals[0]!;
    const n = --this.count;
    if (n > 0) {
      // Take the last entry and sift it down from the root.
      const key = this.keys[n]!;
      const tie = this.ties[n]!;
      const val = this.vals[n]!;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        // Pick the smaller child; stop once the moving entry is not larger than it.
        const c = r < n && less(this.keys[r]!, this.ties[r]!, this.keys[l]!, this.ties[l]!) ? r : l;
        if (!less(this.keys[c]!, this.ties[c]!, key, tie)) break;
        this.move(c, i);
        i = c;
      }
      this.set(i, key, tie, val);
    }
    return top;
  }

  /** Checks the heap property on every edge. O(n); for tests and debugging. */
  isValid(): boolean {
    for (let i = 1; i < this.count; i++) {
      const p = (i - 1) >> 1;
      if (less(this.keys[i]!, this.ties[i]!, this.keys[p]!, this.ties[p]!)) return false;
    }
    return true;
  }

  private move(from: number, to: number): void {
    this.set(to, this.keys[from]!, this.ties[from]!, this.vals[from]!);
  }

  private set(i: number, key: number, tie: number, value: number): void {
    this.keys[i] = key;
    this.ties[i] = tie;
    this.vals[i] = value;
  }

  private grow(): void {
    const cap = this.keys.length * 2;
    const keys = new Float64Array(cap);
    const ties = new Float64Array(cap);
    const vals = new Int32Array(cap);
    keys.set(this.keys);
    ties.set(this.ties);
    vals.set(this.vals);
    this.keys = keys;
    this.ties = ties;
    this.vals = vals;
  }
}

/** Lexicographic order: (k1, t1) < (k2, t2)? Key first, tie only when keys are equal. */
function less(k1: number, t1: number, k2: number, t2: number): boolean {
  return k1 < k2 || (k1 === k2 && t1 < t2);
}
