"use client";

import { useEffect, useRef } from "react";
import maplibregl, {
  type GeoJSONSource,
  type LngLat,
  type Map as MapLibreMap,
  type Marker,
  type StyleSpecification,
} from "maplibre-gl";
import { API_URL } from "../lib/api";
import type { AOIData, Attraction, BBox } from "../types";

const ARCGIS_ATTRIBUTION =
  "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community";
function selectionGeoJSON(selection: BBox | null) {
  return {
    type: "FeatureCollection" as const,
    features: selection
      ? [
          {
            type: "Feature" as const,
            properties: {},
            geometry: {
              type: "Polygon" as const,
              coordinates: [
                [
                  [selection.west, selection.north],
                  [selection.east, selection.north],
                  [selection.east, selection.south],
                  [selection.west, selection.south],
                  [selection.west, selection.north],
                ],
              ],
            },
          },
        ]
      : [],
  };
}

function clampSelection(
  start: LngLat,
  end: LngLat,
  bounds: BBox,
) {
  const west = Math.max(bounds.west, Math.min(start.lng, end.lng));
  const east = Math.min(bounds.east, Math.max(start.lng, end.lng));
  const south = Math.max(bounds.south, Math.min(start.lat, end.lat));
  const north = Math.min(bounds.north, Math.max(start.lat, end.lat));
  if (east <= west || north <= south) return null;
  return { west, south, east, north };
}

export default function ImagerySelectionMap({
  overview,
  attractions,
  selection,
  selectionMode,
  selectedAttractionId,
  onSelectBBox,
  onSelectAttraction,
  onImageryAttribution,
  onImageryZoom,
}: {
  overview: AOIData | null;
  attractions: Attraction[];
  selection: BBox | null;
  selectionMode: boolean;
  selectedAttractionId: string | null;
  onSelectBBox: (bbox: BBox) => void;
  onSelectAttraction: (attraction: Attraction) => void;
  onImageryAttribution: (value: string) => void;
  onImageryZoom: (zoom: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const selectRef = useRef(onSelectBBox);
  const attractionRef = useRef(onSelectAttraction);
  selectRef.current = onSelectBBox;
  attractionRef.current = onSelectAttraction;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !overview) return;

    const terrainBounds: [number, number, number, number] = [
      overview.bbox.west,
      overview.bbox.south,
      overview.bbox.east,
      overview.bbox.north,
    ];
    const style: StyleSpecification = {
      version: 8,
      sources: {
        imagery: {
          type: "raster",
          tiles: [
            "https://services.arcgisonline.com/ArcGIS/rest/services/" +
              "World_Imagery/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
          maxzoom: 20,
          attribution: ARCGIS_ATTRIBUTION,
        },
        "hangzhou-dem": {
          type: "raster-dem",
          tiles: [`${API_URL}/api/terrain/{z}/{x}/{y}.png`],
          tileSize: 256,
          minzoom: 6,
          maxzoom: 14,
          bounds: terrainBounds,
          encoding: "mapbox",
        },
      },
      layers: [
        {
          // 米白宣纸底色：影像未加载或半透明时透出主题色
          id: "canvas-wash",
          type: "background",
          paint: { "background-color": "#eef1e4" },
        },
        {
          id: "imagery",
          type: "raster",
          source: "imagery",
          paint: {
            // 青绿水洗：降低不透明度并提亮，与青绿米白主题融合
            "raster-opacity": 0.6,
            "raster-saturation": -0.32,
            "raster-brightness-min": 0.3,
            "raster-brightness-max": 1,
            "raster-contrast": -0.06,
            "raster-resampling": "linear",
          },
        },
      ],
    };

    const map: MapLibreMap = new maplibregl.Map({
      container: host,
      style,
      center: [
        (overview.bbox.west + overview.bbox.east) / 2,
        (overview.bbox.south + overview.bbox.north) / 2,
      ],
      zoom: 8.15,
      pitch: 52,
      bearing: -16,
      minZoom: 3,
      maxZoom: 19,
      maxPitch: 70,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true },
      attributionControl: false,
    });
    map.addControl(
      new maplibregl.NavigationControl({
        visualizePitch: true,
        showCompass: true,
        showZoom: true,
      }),
      "bottom-left",
    );
    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      "bottom-right",
    );

    const markers: Marker[] = [];
    map.on("load", () => {
      map.setTerrain({ source: "hangzhou-dem", exaggeration: 1.45 });

      map.addSource("hangzhou-boundary", {
        type: "geojson",
        data: {
          type: "Feature",
          properties: { name: "杭州市" },
          geometry: overview.boundary,
        },
      });
      map.addLayer({
        id: "hangzhou-area",
        type: "fill",
        source: "hangzhou-boundary",
        paint: {
          "fill-color": "#d6ab4c",
          "fill-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            6,
            0.05,
            10,
            0.105,
          ],
        },
      });
      map.addLayer({
        id: "hangzhou-boundary-glow",
        type: "line",
        source: "hangzhou-boundary",
        paint: {
          "line-color": "#ffd873",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 5, 11, 11],
          "line-blur": ["interpolate", ["linear"], ["zoom"], 6, 4, 11, 8],
          "line-opacity": 0.72,
        },
      });
      map.addLayer({
        id: "hangzhou-boundary-line",
        type: "line",
        source: "hangzhou-boundary",
        paint: {
          "line-color": "#fff0b3",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.8, 11, 3.4],
          "line-opacity": 1,
        },
      });

      map.addSource("counties", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: (overview.counties ?? []).map((county) => ({
            type: "Feature",
            properties: { name: county.name, code: county.code },
            geometry: county.geometry,
          })),
        },
      });
      map.addLayer({
        id: "county-fill",
        type: "fill",
        source: "counties",
        paint: { "fill-color": "#d8af55", "fill-opacity": 0.025 },
      });
      map.addLayer({
        id: "county-line",
        type: "line",
        source: "counties",
        paint: {
          "line-color": "#ffe7a3",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.8, 12, 2.2],
          "line-opacity": 0.74,
          "line-dasharray": [3, 2],
        },
      });

      map.addSource("selection", {
        type: "geojson",
        data: selectionGeoJSON(selection),
      });
      map.addLayer({
        id: "selection-fill",
        type: "fill",
        source: "selection",
        paint: { "fill-color": "#ffd467", "fill-opacity": 0.15 },
      });
      map.addLayer({
        id: "selection-line",
        type: "line",
        source: "selection",
        paint: { "line-color": "#ffd467", "line-width": 3 },
      });

      attractions.forEach((item) => {
        const element = document.createElement("button");
        element.className = `national-attraction-marker${
          item.id === selectedAttractionId ? " selected" : ""
        }`;
        element.type = "button";
        element.title = `${item.name} · ${item.district}`;
        element.innerHTML = `<i></i><span>${item.name}</span>`;
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          attractionRef.current(item);
        });
        markers.push(
          new maplibregl.Marker({ element, anchor: "bottom" })
            .setLngLat(item.location)
            .addTo(map),
        );
      });

      const demLabel = document.createElement("div");
      demLabel.className = "hangzhou-dem-label";
      demLabel.textContent = "杭州 DEM 隆起区";
      markers.push(
        new maplibregl.Marker({ element: demLabel, anchor: "bottom" })
          .setLngLat([
            (overview.bbox.west + overview.bbox.east) / 2,
            overview.bbox.north,
          ])
          .addTo(map),
      );

      if (selection) {
        map.fitBounds(
          [
            [selection.west, selection.south],
            [selection.east, selection.north],
          ],
          {
            padding: { top: 110, right: 350, bottom: 120, left: 120 },
            maxZoom: 16,
            duration: 0,
          },
        );
        map.setPitch(55);
        map.setBearing(-18);
      }
    });

    const selectionBox = document.createElement("div");
    selectionBox.className = "map-selection-box";
    host.appendChild(selectionBox);
    let dragStart: { x: number; y: number } | null = null;

    function localPoint(event: MouseEvent) {
      const rect = host!.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    function handleMouseDown(event: MouseEvent) {
      if (!selectionMode || event.button !== 0) return;
      event.preventDefault();
      dragStart = localPoint(event);
      selectionBox.style.display = "block";
      selectionBox.style.left = `${dragStart.x}px`;
      selectionBox.style.top = `${dragStart.y}px`;
      selectionBox.style.width = "0";
      selectionBox.style.height = "0";
    }

    function handleMouseMove(event: MouseEvent) {
      if (!dragStart) return;
      const point = localPoint(event);
      selectionBox.style.left = `${Math.min(dragStart.x, point.x)}px`;
      selectionBox.style.top = `${Math.min(dragStart.y, point.y)}px`;
      selectionBox.style.width = `${Math.abs(point.x - dragStart.x)}px`;
      selectionBox.style.height = `${Math.abs(point.y - dragStart.y)}px`;
    }

    function handleMouseUp(event: MouseEvent) {
      if (!dragStart) return;
      const end = localPoint(event);
      const pixelDistance = Math.hypot(end.x - dragStart.x, end.y - dragStart.y);
      if (pixelDistance > 8) {
        const next = clampSelection(
          map.unproject([dragStart.x, dragStart.y]),
          map.unproject([end.x, end.y]),
          overview.bbox,
        );
        if (next) {
          const source = map.getSource("selection") as GeoJSONSource | undefined;
          source?.setData(selectionGeoJSON(next));
          selectRef.current(next);
        }
      }
      dragStart = null;
      selectionBox.style.display = "none";
    }

    if (selectionMode) {
      map.dragPan.disable();
      map.dragRotate.disable();
      map.boxZoom.disable();
      map.getCanvas().style.cursor = "crosshair";
      map.getCanvas().addEventListener("mousedown", handleMouseDown);
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    }

    const updateZoom = () => onImageryZoom(Math.round(map.getZoom()));
    map.on("zoomend", updateZoom);
    onImageryAttribution(ARCGIS_ATTRIBUTION);
    updateZoom();

    return () => {
      map.off("zoomend", updateZoom);
      map.getCanvas().removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      markers.forEach((marker) => marker.remove());
      selectionBox.remove();
      map.remove();
    };
  }, [
    attractions,
    onImageryAttribution,
    onImageryZoom,
    overview,
    selectedAttractionId,
    selection,
    selectionMode,
  ]);

  return (
    <div className="imagery-map-host national-terrain-map" ref={hostRef}>
      {!overview && (
        <div className="scene-placeholder">
          <span className="loader-ring" />
          <strong>正在载入全国倾斜卫星底图</strong>
          <span>准备杭州 DEM 渐变地形与选区工具</span>
        </div>
      )}
    </div>
  );
}
