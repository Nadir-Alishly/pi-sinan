export const grid = 18;
export const snap = (value: number) => Math.round(value / grid) * grid;
export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };

function clear(a: Point, b: Point, boxes: Rect[]) {
  return !boxes.some((r) => Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.width &&
    Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.height);
}

function simplify(points: Point[]) {
  const path: Point[] = [];
  for (const p of points) {
    const a = path.at(-2), b = path.at(-1);
    if (b && b.x === p.x && b.y === p.y) continue;
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) path.pop();
    path.push(p);
  }
  return path;
}

const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const lanes = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

// Search only lanes through the endpoints and obstacle boundaries, not every canvas pixel.
function detour(start: Point, end: Point, boxes: Rect[]) {
  const xs = lanes([start.x, end.x, ...boxes.flatMap((r) => [r.x, r.x + r.width])]);
  const ys = lanes([start.y, end.y, ...boxes.flatMap((r) => [r.y, r.y + r.height])]);
  type Step = { p: Point; vertical: boolean; cost: number; estimate: number; prev?: Step };
  const queue: Step[] = [{ p: start, vertical: false, cost: 0, estimate: 0 }];
  const costs = new Map<number, number>();
  while (queue.length) {
    const step = queue.pop()!;
    const { p } = step;
    if (p.x === end.x && p.y === end.y) {
      const points = [];
      for (let s: Step | undefined = step; s; s = s.prev) points.push(s.p);
      return points.reverse();
    }
    const i = xs.indexOf(p.x), j = ys.indexOf(p.y);
    for (const [x, y] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
      if (xs[x] === undefined || ys[y] === undefined) continue;
      const next = { x: xs[x], y: ys[y] };
      const vertical = i === x;
      const key = (y * xs.length + x) * 2 + Number(vertical);
      const cost = step.cost + distance(p, next) + (vertical === step.vertical ? 0 : grid);
      if (cost >= (costs.get(key) ?? Infinity) || !clear(p, next, boxes)) continue;
      costs.set(key, cost);
      const estimate = cost + distance(next, end);
      const index = queue.findIndex((s) => s.estimate <= estimate);
      queue.splice(index < 0 ? queue.length : index, 0, { p: next, vertical, cost, estimate, prev: step });
    }
  }
}

function leg(a: Point, b: Point, boxes: Rect[]) {
  const x = (a.x + b.x) / 2;
  const u = { x, y: a.y }, v = { x, y: b.y };
  if (clear(a, u, boxes) && clear(u, v, boxes) && clear(v, b, boxes)) return [a, u, v, b];
  return detour(a, b, boxes);
}

export function route(source: Point, target: Point, nodes: Rect[]): Point[] {
  for (const gap of [10, 0]) {
    const start = { x: source.x + gap, y: source.y };
    const end = { x: target.x - gap, y: target.y };
    if (!clear(source, start, nodes) || !clear(end, target, nodes)) continue;
    const boxes = nodes.map((r) => ({ x: r.x - gap, y: r.y - gap, width: r.width + 2 * gap, height: r.height + 2 * gap }));
    if (!clear(start, start, boxes) || !clear(end, end, boxes)) continue;
    const path = leg(start, end, boxes);
    if (path) return simplify([source, ...path, target]);
  }
  return []; // A port buried under another card has no unobstructed route.
}
