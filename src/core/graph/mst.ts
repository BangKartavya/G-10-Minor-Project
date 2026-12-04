/**
 * Minimum spanning tree with Prim's algorithm on a COMPLETE graph.
 *
 * Used for:
 *  - the ratsnest: airwires of a net = MST edges between its pads (or between
 *    already-connected groups of pads);
 *  - the router: the order in which a multi-pin net's pads are connected.
 *
 * Why the O(V²) array version of Prim, not Kruskal or a heap?
 * Every pair of pads can be connected, so E = V(V-1)/2. Kruskal would be
 * O(E log E) = O(V² log V) and a heap-based Prim O(E log V) = O(V² log V).
 * Plain Prim scans an array of best distances: O(V²), optimal for dense
 * graphs, and the simplest to explain.
 */
export interface MstEdge {
  a: number; // tree vertex already present when the edge was added
  b: number; // vertex the edge brought into the tree
  w: number;
}

export interface MstResult {
  /** n-1 edges, in the order Prim added them. */
  edges: MstEdge[];
  /** Vertices in the order they joined the tree (order[0] is the root, 0). */
  order: number[];
  total: number;
}

/**
 * @param n    number of vertices (0..n-1)
 * @param dist symmetric, non-negative distance between two vertices
 */
export function primMST(n: number, dist: (i: number, j: number) => number): MstResult {
  const edges: MstEdge[] = [];
  const order: number[] = [];
  if (n === 0) return { edges, order, total: 0 };

  const inTree = new Uint8Array(n);
  const best = new Float64Array(n).fill(Infinity); // cheapest edge from the tree to v
  const via = new Int32Array(n).fill(-1); // tree vertex that edge comes from
  best[0] = 0;
  let total = 0;

  for (let k = 0; k < n; k++) {
    // 1. Pick the cheapest vertex not yet in the tree (lowest index on ties).
    let u = -1;
    for (let v = 0; v < n; v++) {
      if (!inTree[v] && (u === -1 || best[v]! < best[u]!)) u = v;
    }
    inTree[u] = 1;
    order.push(u);
    if (via[u] !== -1) {
      edges.push({ a: via[u]!, b: u, w: best[u]! });
      total += best[u]!;
    }
    // 2. The tree grew by u: relax distances of everything still outside it.
    for (let v = 0; v < n; v++) {
      if (inTree[v]) continue;
      const d = dist(u, v);
      // NaN/∞ would make `d < best` false and silently leave v unconnected.
      if (!Number.isFinite(d) || d < 0) {
        throw new RangeError(`MST distance dist(${u}, ${v}) = ${d}; must be finite and >= 0`);
      }
      if (d < best[v]!) {
        best[v] = d;
        via[v] = u;
      }
    }
  }
  return { edges, order, total };
}
