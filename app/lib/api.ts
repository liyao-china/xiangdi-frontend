import type {
  AOIData,
  AnalysisData,
  Attraction,
  BBox,
  BuildingState,
  ContextData,
  ImageryStatus,
  SearchItem,
  StreetViewStatus,
} from "../types";

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.detail ?? `请求失败：${response.status}`);
  }
  return response.json() as Promise<T>;
}

export function getHealth() {
  return request<{
    ok: boolean;
    amap_configured: boolean;
    google_tiles_configured: boolean;
    google_streetview_configured: boolean;
    mode: string;
    files: Record<string, { exists: boolean; path: string; size_mb: number }>;
  }>("/api/health");
}

export function getContext() {
  return request<ContextData>("/api/context");
}

export function getOverview() {
  return request<AOIData>("/api/overview?grid_size=161");
}

export function getImageryStatus() {
  return request<ImageryStatus>("/api/imagery/status");
}

export function getAttractions(query = "") {
  const suffix = query ? `?q=${encodeURIComponent(query)}` : "";
  return request<{ items: Attraction[]; source: string }>(
    `/api/attractions${suffix}`,
  );
}

export function getStreetViewStatus() {
  return request<StreetViewStatus>("/api/streetview/status");
}

export function streetViewImageUrl(
  longitude: number,
  latitude: number,
  heading = 0,
) {
  const params = new URLSearchParams({
    longitude: String(longitude),
    latitude: String(latitude),
    heading: String(heading),
    pitch: "0",
    fov: "90",
  });
  return `${API_URL}/api/streetview/image?${params.toString()}`;
}

export function getImageryViewport(bbox: BBox, zoom: number) {
  const params = new URLSearchParams({
    zoom: String(zoom),
    west: String(bbox.west),
    south: String(bbox.south),
    east: String(bbox.east),
    north: String(bbox.north),
  });
  return request<{ copyright?: string; maxZoomRects?: unknown[] }>(
    `/api/imagery/google/viewport?${params.toString()}`,
  );
}

export function searchPlaces(query: string) {
  return request<{
    configured: boolean;
    source: string;
    notice?: string;
    items: SearchItem[];
  }>(`/api/search?q=${encodeURIComponent(query)}`);
}

export function searchNearby(longitude: number, latitude: number) {
  const params = new URLSearchParams({
    longitude: String(longitude),
    latitude: String(latitude),
    keywords: "学校|医院|商场|公交站",
    radius_m: "3000",
  });
  return request<{
    configured: boolean;
    source: string;
    notice?: string;
    items: Array<{
      id: string;
      name: string;
      type: string;
      address: string;
      distance_m: number;
      location: [number, number];
    }>;
  }>(`/api/nearby?${params.toString()}`);
}

export function createAOI(bbox: BBox, gridSize = 65) {
  return request<AOIData>("/api/aoi", {
    method: "POST",
    body: JSON.stringify({ bbox, grid_size: gridSize }),
  });
}

export function analyzeAOI(
  bbox: BBox,
  building: BuildingState,
  gridSize = 65,
) {
  return request<AnalysisData>("/api/analyze", {
    method: "POST",
    body: JSON.stringify({ bbox, building, grid_size: gridSize }),
  });
}
