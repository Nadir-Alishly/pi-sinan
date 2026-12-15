import { useMemo } from "react";
import { BaseEdge, type Edge, type EdgeProps } from "@xyflow/react";
import { route, type Rect } from "../src/geometry.js";

type WireData = { boxes: Rect[] };

function Wire({ id, data, sourceX, sourceY, targetX, targetY, markerEnd, style, label, labelStyle, labelBgStyle }: EdgeProps<Edge<WireData>>) {
  const points = useMemo(() => route({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }, data!.boxes),
    [sourceX, sourceY, targetX, targetY, data!.boxes]);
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
  return <BaseEdge id={id} path={`M${points.map(({ x, y }) => `${x},${y}`).join(" L")}`} markerEnd={markerEnd} style={style}
    label={label} labelX={labelX} labelY={labelY} labelStyle={labelStyle} labelBgStyle={labelBgStyle}/>;
}

export const edgeTypes = { wire: Wire };
