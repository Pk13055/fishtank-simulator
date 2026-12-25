// The gravel as a grid of squares, for finding the snail's way round the decor: the cheapest way from where it
// lies to every square, by Dijkstra's method. All arrays are made once, so finding a way allocates nothing.

export type FloorGrid = {
  /** Metres along each side of a square. */
  cell: number;
  /** Starts finding the ways from (`x`, `z`) to everywhere; `spread` does the work. */
  from(x: number, z: number): void;
  /** Looks on from at most `squares` more squares. The ways are all found once none are left to look at. */
  spread(squares: number): void;
  /** How long the way to (`x`, `z`) is, in metres, with each square weighted by its cost. */
  cost(x: number, z: number): number;
  /** Lays the way to (`x`, `z`) out as points to pass, and returns how many there are. */
  way(x: number, z: number): number;
  /** The `index`th point of the way laid out last, written into `out`. */
  point(index: number, out: { x: number; z: number }): void;
};

/** `costOf` gives what a metre through the square with its middle at (`x`, `z`) counts for, 1 on open gravel. */
export function createFloorGrid(width: number, depth: number, cell: number, costOf: (x: number, z: number) => number): FloorGrid {
  const columns = Math.ceil(width / cell), rows = Math.ceil(depth / cell);
  const count = columns * rows;
  const costs = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    costs[i] = costOf(((i % columns) + 0.5) * cell - width / 2, (Math.floor(i / columns) + 0.5) * cell - depth / 2);
  }
  const best = new Float64Array(count);
  const before = new Int32Array(count);
  const path = new Int32Array(count);
  let length = 0;
  // A binary heap of squares still to be looked at, each by its cost when it was put in.
  const heapCells = new Int32Array(count * 8);
  const heapKeys = new Float64Array(count * 8);
  let size = 0;

  function put(at: number, key: number): void {
    let i = size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapKeys[parent]! <= key) break;
      heapKeys[i] = heapKeys[parent]!;
      heapCells[i] = heapCells[parent]!;
      i = parent;
    }
    heapKeys[i] = key;
    heapCells[i] = at;
  }

  function takeFirst(): void {
    const key = heapKeys[--size]!, at = heapCells[size]!;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= size) break;
      if (child + 1 < size && heapKeys[child + 1]! < heapKeys[child]!) child++;
      if (heapKeys[child]! >= key) break;
      heapKeys[i] = heapKeys[child]!;
      heapCells[i] = heapCells[child]!;
      i = child;
    }
    heapKeys[i] = key;
    heapCells[i] = at;
  }

  const index = (x: number, z: number) =>
    Math.min(rows - 1, Math.max(0, Math.floor((z + depth / 2) / cell))) * columns +
    Math.min(columns - 1, Math.max(0, Math.floor((x + width / 2) / cell)));

  return {
    cell,
    from(x, z) {
      best.fill(Infinity);
      const start = index(x, z);
      best[start] = 0;
      before[start] = -1;
      size = 0;
      put(start, 0);
    },
    spread(squares) {
      for (let looked = 0; looked < squares && size > 0; looked++) {
        const at = heapCells[0]!, key = heapKeys[0]!;
        takeFirst();
        if (key > best[at]!) continue;
        const column = at % columns, row = (at - column) / columns;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const c = column + dc, r = row + dr;
            if ((dr === 0 && dc === 0) || c < 0 || r < 0 || c >= columns || r >= rows) continue;
            const next = r * columns + c;
            const through = key + (dr !== 0 && dc !== 0 ? Math.SQRT2 : 1) * cell * costs[next]!;
            if (through >= best[next]!) continue;
            best[next] = through;
            before[next] = at;
            put(next, through);
          }
        }
      }
    },
    cost: (x, z) => best[index(x, z)]!,
    way(x, z) {
      length = 0;
      for (let at = index(x, z); at >= 0; at = before[at]!) path[length++] = at;
      return length;
    },
    point(i, out) {
      const at = path[length - 1 - i]!;
      out.x = ((at % columns) + 0.5) * cell - width / 2;
      out.z = (Math.floor(at / columns) + 0.5) * cell - depth / 2;
    },
  };
}
