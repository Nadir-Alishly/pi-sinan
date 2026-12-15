import assert from "node:assert/strict";
import test from "node:test";
import { adjust, route } from "../dist/geometry.js";

function check(source, target, nodes, bends) {
  const path = route(source, target, nodes, bends);
  assert.deepEqual(path[0], source);
  assert.deepEqual(path.at(-1), target);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    assert.ok(a.x === b.x || a.y === b.y);
    for (const r of nodes) {
      assert.ok(Math.max(a.x, b.x) <= r.x || Math.min(a.x, b.x) >= r.x + r.width ||
        Math.max(a.y, b.y) <= r.y || Math.min(a.y, b.y) >= r.y + r.height, JSON.stringify({ path, r }));
    }
  }
  return path;
}

const left = { x: 0, y: 0, width: 195, height: 100 };
const right = { ...left, x: 600 };
const from = { x: 201, y: 50 }, to = { x: 594, y: 50 };

test("orthogonal lines avoid intervening cards and recalculate after moves", () => {
  const middle = { ...left, x: 280, y: -40, height: 250 };
  const nodes = [left, middle, right];
  assert.ok(check(from, to, nodes).length >= 6);
  middle.y = 120;
  assert.deepEqual(check(from, to, nodes), [from, to]);
  middle.y = -40;
  check({ x: 801, y: 85 }, { x: -6, y: 35 }, nodes);
  check(from, { x: -6, y: 20 }, nodes);
});

test("adjusting a straight line leaves fixed ports, snaps bends and avoids new obstructions", () => {
  const nodes = [left, right];
  const bends = adjust([from, to], 0, false, { x: 0, y: 125 });
  const path = check(from, to, nodes, bends);
  assert.equal(path[2].y, 126);
  assert.equal(path[3].y, 126);
  const moved = adjust(path, 2, true, { x: 250, y: 153 });
  assert.deepEqual(check(from, to, nodes, moved)[2], { x: 252, y: 162 });
  const obstacle = { x: 235, y: 95, width: 210, height: 150 };
  check(from, to, [...nodes, obstacle], moved);
  assert.deepEqual(check(from, to, nodes, moved)[2], { x: 252, y: 162 });
});

test("narrow gaps stay connected but buried ports are reported", () => {
  check(from, { x: 209, y: 60 }, [left, { ...right, x: 215 }]);
  assert.deepEqual(route(from, to, [{ ...left, x: 120 }]), []);
});
