import { useMemo, useRef, useState, type PointerEvent } from "react";
import { BaseEdge, EdgeLabelRenderer, useReactFlow, useViewport, type Edge, type EdgeProps } from "@xyflow/react";
import { addBend, adjust, grid, removeBend, roundedPath, route, type Point, type Rect } from "../src/geometry.js";

type WireData = { boxes: Rect[]; bends?: Point[]; save?: (bends: Point[]) => void };
type Drag = { points: Point[]; index: number; bend: boolean; origin: Point; pointer: Point };

function Grips({ points, preview, save }: {
  points: Point[]; preview: (bends?: Point[]) => void; save: (bends: Point[]) => void;
}) {
  const { screenToFlowPosition } = useReactFlow();
  const { zoom } = useViewport();
  const drag = useRef<Drag | null>(null);
  const position = (e: { clientX: number; clientY: number }) => screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
  function move(e: PointerEvent, commit: boolean) {
    const d = drag.current;
    if (!d) return;
    const p = position(e);
    const dx = p.x - d.pointer.x, dy = p.y - d.pointer.y;
    const axis = d.points[d.index].x === d.points[d.index + 1].x ? dx : dy;
    const moved = (d.bend ? Math.hypot(dx, dy) : Math.abs(axis)) * zoom > 2;
    const bends = moved ? adjust(d.points, d.index, d.bend, { x: d.origin.x + dx, y: d.origin.y + dy }) : undefined;
    if (commit) {
      drag.current = null;
      if (bends) save(bends);
    }
    preview(commit ? undefined : bends);
  }
  function grip(a: Point, index: number, bend: boolean) {
    const b = points[index + 1];
    const vertical = a.x === b.x;
    const origin = bend ? a : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const length = Math.hypot(a.x - b.x, a.y - b.y) * zoom;
    if (!bend && length < 12) return null;
    const name = `${bend ? "Bend" : "Segment"} ${bend ? index : index + 1}`;
    const edit = (at: Point) => save(bend ? removeBend(points, index) : addBend(points, index, at));
    return <button type="button" key={name} aria-label={name} title={`${name} · Drag or use arrow keys · ${bend ? "Delete to remove" : "Double-click or Enter to add a bend"}`}
      onMouseDown={(e) => { if (e.detail === 2) { drag.current = null; edit(position(e)); } }}
      className={`wireGrip ${bend ? "bend" : vertical ? "vertical" : "horizontal"}`}
      style={{ transform: `translate(${origin.x}px, ${origin.y}px) translate(-50%, -50%) scale(${1 / zoom})`,
        ...(!bend && { [vertical ? "height" : "width"]: Math.max(10, length - 16) }) }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.stopPropagation();
        drag.current = { points, index, bend, origin, pointer: position(e) };
        // The grip itself can disappear when adjacent segments merge during the drag.
        e.currentTarget.parentElement!.setPointerCapture(e.pointerId);
      }} onKeyDown={(e) => {
        if (bend ? e.key === "Delete" || e.key === "Backspace" : e.key === "Enter") {
          e.preventDefault(); e.stopPropagation(); edit(origin); return;
        }
        const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
        const dy = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
        if (!dx && !dy) return;
        e.preventDefault(); e.stopPropagation();
        if (bend || (vertical ? dx : dy)) save(adjust(points, index, bend, { x: origin.x + grid * dx, y: origin.y + grid * dy }));
      }}/>;
  }
  return <EdgeLabelRenderer><div className="wireGrips nodrag nopan" onPointerMove={(e) => move(e, false)} onPointerUp={(e) => move(e, true)}
    onLostPointerCapture={() => { drag.current = null; preview(undefined); }}>
    {points.slice(0, -1).map((p, i) => grip(p, i, false))}
    {points.slice(1, -1).map((p, i) => grip(p, i + 1, true))}
  </div></EdgeLabelRenderer>;
}

function Wire({ id, data, sourceX, sourceY, targetX, targetY, markerEnd, style, label, labelStyle, labelBgStyle }: EdgeProps<Edge<WireData>>) {
  const [draft, preview] = useState<Point[]>();
  const { boxes, bends, save } = data!;
  const points = useMemo(() => route({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }, boxes, draft ?? bends),
    [sourceX, sourceY, targetX, targetY, boxes, draft, bends]);
  if (points.length < 2) return <text x={sourceX + 8} y={sourceY - 6} fill="var(--red)">Port blocked</text>;
  let longest = 0, labelX = 0, labelY = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    if (length > longest) {
      longest = length;
      labelX = (a.x + b.x) / 2;
      labelY = (a.y + b.y) / 2;
    }
  }
  return <>
    <BaseEdge id={id} path={roundedPath(points, boxes)} markerEnd={markerEnd} style={style}
      label={save ? undefined : label} labelX={labelX} labelY={labelY} labelStyle={labelStyle} labelBgStyle={labelBgStyle}/>
    {save && <Grips points={points} preview={preview} save={save}/>}
  </>;
}

export const edgeTypes = { wire: Wire };
