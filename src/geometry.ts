export const grid = 18;
export const snap = (value: number) => Math.round(value / grid) * grid;
export const newPosition = (i: number) => ({ x: snap((i % 3) * 285), y: snap(Math.floor(i / 3) * 200) });
export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };

function clear(a: Point, b: Point, boxes: Rect[]) {
  return !boxes.some((r) => Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.width &&
    Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.height);
}

function simplify(points: Point[]) {
  const path: Point[] = [];
  for (const p of points) {
    while (path.length >= 2) {
      const a = path.at(-2)!, b = path.at(-1)!;
      if (!(a.x === b.x && b.x === p.x) && !(a.y === b.y && b.y === p.y)) break;
      path.pop();
    }
    if (path.at(-1)?.x !== p.x || path.at(-1)?.y !== p.y) path.push(p);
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

export function addBend(points: Point[], index: number, at: Point) {
  const a = points[index], b = points[index + 1];
  const axis = a.x === b.x ? "y" : "x";
  const cross = axis === "x" ? "y" : "x";
  const radius = Math.min(grid, Math.abs(a[axis] - b[axis]) / 4);
  const center = Math.max(Math.min(a[axis], b[axis]) + radius, Math.min(Math.max(a[axis], b[axis]) - radius, snap(at[axis])));
  const delta = Math.sign(b[axis] - a[axis]) * radius;
  const start = { ...a, [axis]: center - delta }, end = { ...a, [axis]: center + delta };
  const offset = snap(a[cross] - grid);
  // A straight orthogonal line needs a return turn to keep both ports fixed.
  return [...points.slice(1, index + 1), start, { ...start, [cross]: offset },
    { ...end, [cross]: offset }, end, ...points.slice(index + 1, -1)];
}

export function removeBend(points: Point[], index: number) {
  const a = points[index - 1], b = points[index + 1], corner = points[index];
  const other = a.x === corner.x ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  return simplify([...points.slice(0, index), other, ...points.slice(index + 1)]).slice(1, -1);
}

export function roundedPath(points: Point[], boxes: Rect[]) {
  const xy = (p: Point) => `${p.x},${p.y}`;
  let path = `M${xy(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const r = Math.min(8, distance(a, b) / 2, distance(b, c) / 2);
    const toward = (p: Point) => ({ x: b.x + Math.sign(p.x - b.x) * r, y: b.y + Math.sign(p.y - b.y) * r });
    const start = toward(a), end = toward(c);
    path += clear(start, end, boxes) ? ` L${xy(start)} Q${xy(b)} ${xy(end)}` : ` L${xy(b)}`;
  }
  return `${path} L${xy(points.at(-1)!)}`;
}

// A segment moves on one axis. Moving a corner moves both adjacent segments.
export function adjust(points: Point[], index: number, bend: boolean, to: Point) {
  const path = points.map((p) => ({ ...p }));
  const last = path.length - 1;
  for (const i of bend ? [index - 1, index] : [index]) {
    const axis = points[i].x === points[i + 1].x ? "x" : "y";
    path[i][axis] = path[i + 1][axis] = snap(to[axis]);
  }
  // Leave room for a right-angle turn at either fixed port.
  if (path[last].y !== points[last].y) {
    const x = Math.floor((points[last].x - 10) / grid) * grid;
    path[last].x = x;
    path.push({ x, y: points[last].y }, points[last]);
  }
  if (path[0].y !== points[0].y) {
    const x = Math.ceil((points[0].x + 10) / grid) * grid;
    path[0].x = x;
    path.unshift(points[0], { x, y: points[0].y });
  }
  return simplify(path).slice(1, -1);
}

export function route(source: Point, target: Point, nodes: Rect[], bends: Point[] = []): Point[] {
  for (const gap of [10, 0]) {
    const start = { x: source.x + gap, y: source.y };
    const end = { x: target.x - gap, y: target.y };
    if (!clear(source, start, nodes) || !clear(end, target, nodes)) continue;
    const boxes = nodes.map((r) => ({ x: r.x - gap, y: r.y - gap, width: r.width + 2 * gap, height: r.height + 2 * gap }));
    if (!clear(start, start, boxes) || !clear(end, end, boxes)) continue;
    const path = [source, start];
    for (let i = 0; i < bends.length; i++) {
      let p = bends[i];
      // Keep port-adjacent turns level with their handles when a card moves or grows.
      if (i === 0 && p.x === bends[1]?.x) p = { x: p.x, y: source.y };
      if (i === bends.length - 1 && p.x === bends[i - 1]?.x) p = { x: p.x, y: target.y };
      // A moved or resized card can cover a saved bend. Bypass it without losing the edit.
      if (!clear(p, p, boxes)) continue;
      const section = leg(path.at(-1)!, p, boxes);
      if (section) path.push(...section.slice(1));
    }
    const tail = leg(path.at(-1)!, end, boxes);
    if (tail) return simplify([...path, ...tail, target]);
  }
  return []; // A port buried under another card has no unobstructed route.
}
