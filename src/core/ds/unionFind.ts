/**
 * Disjoint-set (Union-Find) with path compression + union by rank.
 *
 * Used to build nets: every pin / wire point is an element, every electrical
 * connection is a union. Elements with the same root are on the same net.
 *
 * Complexity: find/union are O(α(n)) amortised (inverse Ackermann, ≤ 4 for
 * any practical n), so building a netlist is effectively linear.
 */
export class UnionFind {
  private readonly parent: Int32Array;
  private readonly rank: Uint8Array; // rank ≤ log2(n) < 32, fits in a byte

  constructor(readonly size: number) {
    this.parent = new Int32Array(size);
    this.rank = new Uint8Array(size);
    for (let i = 0; i < size; i++) this.parent[i] = i; // each element is its own set
  }

  /** Root of x's set. Two passes: find the root, then point every node on the path at it. */
  find(x: number): number {
    // Fail loudly: a bad index would otherwise silently corrupt the netlist.
    if (!Number.isInteger(x) || x < 0 || x >= this.size) {
      throw new RangeError(`UnionFind index ${x} out of range [0, ${this.size})`);
    }
    let root = x;
    while (this.parent[root] !== root) root = this.parent[root]!;
    while (this.parent[x] !== root) {
      const next = this.parent[x]!;
      this.parent[x] = root;
      x = next;
    }
    return root;
  }

  /** Merge the sets of a and b. Returns false if they were already joined. */
  union(a: number, b: number): boolean {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false;
    // Attach the shorter tree under the taller one so trees stay shallow.
    if (this.rank[ra]! < this.rank[rb]!) [ra, rb] = [rb, ra];
    this.parent[rb] = ra;
    if (this.rank[ra] === this.rank[rb]) this.rank[ra]!++;
    return true;
  }

  connected(a: number, b: number): boolean {
    return this.find(a) === this.find(b);
  }

  /** All sets as arrays of members, in order of first member. O(n α(n)). */
  groups(): number[][] {
    const byRoot = new Map<number, number[]>();
    for (let i = 0; i < this.size; i++) {
      const r = this.find(i);
      const g = byRoot.get(r);
      if (g) g.push(i);
      else byRoot.set(r, [i]);
    }
    return [...byRoot.values()];
  }
}
