"use client";

import { useMemo, useRef, useState } from "react";
import type { BBox, ContextData, VectorFeature } from "../types";

const WIDTH = 800;
const HEIGHT = 520;
const PADDING = 12;

type Point = { x: number; y: number };

function boundaryRings(data: ContextData): number[][][] {
  if (data.boundary.type === "Polygon") {
    return data.boundary.coordinates as number[][][];
  }
  return (data.boundary.coordinates as number[][][][]).flatMap(
    (polygon) => polygon,
  );
}

function pointToPath(points: Point[]): string {
  return points
    .map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`)
    .join(" ");
}

export default function ContextMap({
  data,
  selection,
  focus,
  onSelect,
}: {
  data: ContextData | null;
  selection: BBox | null;
  focus: [number, number] | null;
  onSelect: (bbox: BBox) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragStart, setDragStart] = useState<Point | null>(null);
  const [dragEnd, setDragEnd] = useState<Point | null>(null);

  const projection = useMemo(() => {
    if (!data) return null;
    const lonSpan = data.bbox.east - data.bbox.west;
    const latSpan = data.bbox.north - data.bbox.south;
    const scale = Math.min(
      (WIDTH - PADDING * 2) / lonSpan,
      (HEIGHT - PADDING * 2) / latSpan,
    );
    const drawWidth = lonSpan * scale;
    const drawHeight = latSpan * scale;
    const offsetX = (WIDTH - drawWidth) / 2;
    const offsetY = (HEIGHT - drawHeight) / 2;
    const project = ([lon, lat]: number[]): Point => ({
      x: offsetX + (lon - data.bbox.west) * scale,
      y: offsetY + (data.bbox.north - lat) * scale,
    });
    const unproject = ({ x, y }: Point): [number, number] => [
      data.bbox.west + (x - offsetX) / scale,
      data.bbox.north - (y - offsetY) / scale,
    ];
    return { project, unproject };
  }, [data]);

  function svgPoint(event: React.PointerEvent<SVGSVGElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * WIDTH,
      y: ((event.clientY - bounds.top) / bounds.height) * HEIGHT,
    };
  }

  function featurePath(feature: VectorFeature): string {
    if (!projection) return "";
    return pointToPath(feature.coordinates.map(projection.project));
  }

  function finishDrag(event: React.PointerEvent<SVGSVGElement>) {
    if (!projection || !dragStart) return;
    const end = svgPoint(event);
    const a = projection.unproject(dragStart);
    const b = projection.unproject(end);
    let west = Math.min(a[0], b[0]);
    let east = Math.max(a[0], b[0]);
    let south = Math.min(a[1], b[1]);
    let north = Math.max(a[1], b[1]);
    if (east - west < 0.004 || north - south < 0.004) {
      const center = projection.unproject(end);
      west = center[0] - 0.012;
      east = center[0] + 0.012;
      south = center[1] - 0.012;
      north = center[1] + 0.012;
    }
    const maxSpan = 0.06;
    east = Math.min(east, west + maxSpan);
    north = Math.min(north, south + maxSpan);
    onSelect({ west, south, east, north });
    setDragStart(null);
    setDragEnd(null);
  }

  const selectionRect = useMemo(() => {
    if (!selection || !projection) return null;
    const nw = projection.project([selection.west, selection.north]);
    const se = projection.project([selection.east, selection.south]);
    return {
      x: nw.x,
      y: nw.y,
      width: se.x - nw.x,
      height: se.y - nw.y,
    };
  }, [projection, selection]);

  if (!data || !projection) {
    return <div className="map-placeholder">正在读取杭州边界与矢量数据…</div>;
  }

  const liveRect =
    dragStart && dragEnd
      ? {
          x: Math.min(dragStart.x, dragEnd.x),
          y: Math.min(dragStart.y, dragEnd.y),
          width: Math.abs(dragEnd.x - dragStart.x),
          height: Math.abs(dragEnd.y - dragStart.y),
        }
      : null;

  return (
    <svg
      ref={svgRef}
      className="context-map"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label="杭州地块圈选地图"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = svgPoint(event);
        setDragStart(point);
        setDragEnd(point);
      }}
      onPointerMove={(event) => {
        if (dragStart) setDragEnd(svgPoint(event));
      }}
      onPointerUp={finishDrag}
    >
      <rect width={WIDTH} height={HEIGHT} className="map-background" />
      {boundaryRings(data).map((ring, index) => (
        <path
          key={`boundary-${index}`}
          d={`${pointToPath(ring.map(projection.project))} Z`}
          className="boundary-shape"
        />
      ))}
      <g className="road-layer">
        {data.roads.map((feature, index) => (
          <path key={`road-${index}`} d={featurePath(feature)} />
        ))}
      </g>
      <g className="water-layer">
        {data.waterways.map((feature, index) => (
          <path key={`water-${index}`} d={featurePath(feature)} />
        ))}
      </g>
      {focus && (
        <circle
          className="focus-marker"
          cx={projection.project(focus).x}
          cy={projection.project(focus).y}
          r={8}
        />
      )}
      {selectionRect && <rect className="selection-box" {...selectionRect} />}
      {liveRect && <rect className="selection-box live" {...liveRect} />}
    </svg>
  );
}
