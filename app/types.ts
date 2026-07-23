export type BBox = {
  west: number;
  south: number;
  east: number;
  north: number;
};

export type VectorFeature = {
  coordinates: number[][];
  properties: Record<string, unknown>;
};

export type CountyFeature = {
  name: string;
  code: string;
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
};

export type Attraction = {
  id: string;
  name: string;
  district: string;
  category: string;
  location: [number, number];
};

export type ContextData = {
  bbox: BBox;
  boundary: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
  roads: VectorFeature[];
  waterways: VectorFeature[];
  counties?: CountyFeature[];
};

export type AOIData = {
  bbox: BBox;
  grid_size: number;
  heights: number[][];
  elevation: {
    min_m: number;
    max_m: number;
    mean_m: number;
  };
  roads: VectorFeature[];
  waterways: VectorFeature[];
  counties?: CountyFeature[];
  boundary?: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
  quality_flags: Array<{ code: string; severity: string; message: string }>;
};

export type ImageryStatus = {
  provider: string;
  configured: boolean;
  mode: string;
  notice: string;
};

export type StreetViewStatus = {
  provider: string;
  configured: boolean;
  mode: string;
};

export type BuildingState = {
  longitude: number;
  latitude: number;
  orientation_deg: number;
};

export type AnalysisData = {
  scores: {
    modern: number;
    cultural_proxy: number;
  };
  metrics: Record<string, number | null>;
  report: {
    summary: string;
    evidence: Array<{
      metric_id: string;
      label: string;
      value: number | null;
      unit: string;
      why: string;
    }>;
    suggestions: string[];
    risk_notice: string;
  };
  quality_flags: Array<{ code: string; severity: string; message: string }>;
};

export type SearchItem = {
  name: string;
  address: string;
  district: string;
  location: [number, number];
  crs: string;
};
