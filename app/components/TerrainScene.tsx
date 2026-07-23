"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  AOIData,
  Attraction,
  BBox,
  BuildingState,
  CountyFeature,
  VectorFeature,
} from "../types";

const MAX_TERRAIN_SIZE = 520;
const ARCGIS_ATTRIBUTION =
  "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community";

type TerrainDimensions = { width: number; depth: number };

function terrainDimensions(aoi: AOIData): TerrainDimensions {
  const latitude = (aoi.bbox.south + aoi.bbox.north) / 2;
  const widthMeters =
    (aoi.bbox.east - aoi.bbox.west) *
    111_320 *
    Math.cos((latitude * Math.PI) / 180);
  const depthMeters = (aoi.bbox.north - aoi.bbox.south) * 110_540;
  const longest = Math.max(widthMeters, depthMeters, 1);
  return {
    width: (widthMeters / longest) * MAX_TERRAIN_SIZE,
    depth: (depthMeters / longest) * MAX_TERRAIN_SIZE,
  };
}

function heightAt(
  aoi: AOIData,
  longitude: number,
  latitude: number,
  verticalScale: number,
) {
  const column = Math.max(
    0,
    Math.min(
      aoi.grid_size - 1,
      Math.round(
        ((longitude - aoi.bbox.west) / (aoi.bbox.east - aoi.bbox.west)) *
          (aoi.grid_size - 1),
      ),
    ),
  );
  const row = Math.max(
    0,
    Math.min(
      aoi.grid_size - 1,
      Math.round(
        ((aoi.bbox.north - latitude) /
          (aoi.bbox.north - aoi.bbox.south)) *
          (aoi.grid_size - 1),
      ),
    ),
  );
  return (aoi.heights[row][column] - aoi.elevation.min_m) * verticalScale;
}

function lonLatToWorld(
  aoi: AOIData,
  dimensions: TerrainDimensions,
  longitude: number,
  latitude: number,
) {
  return {
    x:
      ((longitude - aoi.bbox.west) / (aoi.bbox.east - aoi.bbox.west) - 0.5) *
      dimensions.width,
    z:
      ((aoi.bbox.north - latitude) / (aoi.bbox.north - aoi.bbox.south) - 0.5) *
      dimensions.depth,
  };
}

function worldToLonLat(
  aoi: AOIData,
  dimensions: TerrainDimensions,
  point: THREE.Vector3,
) {
  return {
    longitude:
      aoi.bbox.west +
      (point.x / dimensions.width + 0.5) * (aoi.bbox.east - aoi.bbox.west),
    latitude:
      aoi.bbox.north -
      (point.z / dimensions.depth + 0.5) * (aoi.bbox.north - aoi.bbox.south),
  };
}

function worldPixel(longitude: number, latitude: number, zoom: number) {
  const worldSize = 256 * 2 ** zoom;
  const safeLatitude = Math.max(-85.0511, Math.min(85.0511, latitude));
  const sine = Math.sin((safeLatitude * Math.PI) / 180);
  return {
    x: ((longitude + 180) / 360) * worldSize,
    y:
      (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) *
      worldSize,
  };
}

function chooseArcGisZoom(bbox: BBox, overviewMode: boolean) {
  // 局部沙盒优先使用 19 级；缺失瓦片会在加载阶段逐块回退。
  let zoom = overviewMode ? 12 : 19;
  const minimumZoom = overviewMode ? 8 : 14;
  const tileBudget = overviewMode ? 64 : 576;
  while (zoom > minimumZoom) {
    const start = worldPixel(bbox.west, bbox.north, zoom);
    const end = worldPixel(bbox.east, bbox.south, zoom);
    const columns = Math.floor(end.x / 256) - Math.floor(start.x / 256) + 1;
    const rows = Math.floor(end.y / 256) - Math.floor(start.y / 256) + 1;
    if (columns * rows <= tileBudget) return zoom;
    zoom -= 1;
  }
  return zoom;
}

async function loadArcGisTexture(bbox: BBox, overviewMode: boolean) {
  const zoom = chooseArcGisZoom(bbox, overviewMode);
  const fallbackMinimumZoom = overviewMode ? Math.max(8, zoom - 2) : 17;
  const northWest = worldPixel(bbox.west, bbox.north, zoom);
  const southEast = worldPixel(bbox.east, bbox.south, zoom);
  const minX = Math.floor(northWest.x / 256);
  const minY = Math.floor(northWest.y / 256);
  const maxX = Math.floor(southEast.x / 256);
  const maxY = Math.floor(southEast.y / 256);
  const mosaic = document.createElement("canvas");
  mosaic.width = (maxX - minX + 1) * 256;
  mosaic.height = (maxY - minY + 1) * 256;
  const context = mosaic.getContext("2d");
  if (!context) throw new Error("浏览器无法创建卫星影像画布");

  const tileCache = new Map<string, Promise<ImageBitmap | null>>();

  function tileBitmap(
    tileZoom: number,
    tileX: number,
    tileY: number,
  ): Promise<ImageBitmap | null> {
    const key = `${tileZoom}/${tileX}/${tileY}`;
    const cached = tileCache.get(key);
    if (cached) return cached;
    const url =
      "https://services.arcgisonline.com/ArcGIS/rest/services/" +
      `World_Imagery/MapServer/tile/${tileZoom}/${tileY}/${tileX}` +
      "?blankTile=false";
    const request = fetch(url)
      .then(async (response) => {
        const blankTile = response.headers.get("blank-tile") === "true";
        if (response.status === 404 || blankTile) return null;
        if (!response.ok) {
          throw new Error(`ArcGIS 瓦片失败 ${response.status}`);
        }
        return createImageBitmap(await response.blob());
      })
      .catch(() => null);
    tileCache.set(key, request);
    return request;
  }

  async function drawBestAvailableTile(x: number, y: number) {
    for (
      let sourceZoom = zoom;
      sourceZoom >= fallbackMinimumZoom;
      sourceZoom -= 1
    ) {
      const scale = 2 ** (zoom - sourceZoom);
      const sourceX = Math.floor(x / scale);
      const sourceY = Math.floor(y / scale);
      const image = await tileBitmap(sourceZoom, sourceX, sourceY);
      if (!image) continue;

      const sourceTileSize = 256 / scale;
      const cropX = (x - sourceX * scale) * sourceTileSize;
      const cropY = (y - sourceY * scale) * sourceTileSize;
      context.drawImage(
        image,
        cropX,
        cropY,
        sourceTileSize,
        sourceTileSize,
        (x - minX) * 256,
        (y - minY) * 256,
        256,
        256,
      );
      return;
    }
    throw new Error(`ArcGIS 影像在 ${fallbackMinimumZoom}–${zoom} 级均不可用`);
  }

  const tasks: Promise<void>[] = [];
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      tasks.push(drawBestAvailableTile(x, y));
    }
  }
  await Promise.all(tasks);
  const loadedImages = await Promise.all(tileCache.values());
  loadedImages.forEach((image) => image?.close());

  const cropX = northWest.x - minX * 256;
  const cropY = northWest.y - minY * 256;
  const cropWidth = Math.max(1, southEast.x - northWest.x);
  const cropHeight = Math.max(1, southEast.y - northWest.y);
  const output = document.createElement("canvas");
  const aspect = cropWidth / cropHeight;
  const maximumTextureSize = overviewMode ? 2048 : 4096;
  const sourceLongSide = Math.max(cropWidth, cropHeight);
  const textureSize = Math.max(
    1,
    Math.round(Math.min(maximumTextureSize, sourceLongSide)),
  );
  output.width =
    aspect >= 1
      ? textureSize
      : Math.max(1, Math.round(textureSize * aspect));
  output.height =
    aspect >= 1
      ? Math.max(1, Math.round(textureSize / aspect))
      : textureSize;
  const outputContext = output.getContext("2d");
  if (!outputContext) throw new Error("浏览器无法创建影像输出画布");
  outputContext.imageSmoothingEnabled = true;
  outputContext.imageSmoothingQuality = "high";
  outputContext.drawImage(
      mosaic,
      cropX,
      cropY,
      cropWidth,
      cropHeight,
      0,
      0,
      output.width,
      output.height,
    );
  const texture = new THREE.CanvasTexture(output);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapNearestFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  return { texture, zoom };
}

function geometryRings(feature: CountyFeature): number[][][] {
  if (feature.geometry.type === "Polygon") {
    return [(feature.geometry.coordinates as number[][][])[0]];
  }
  return (feature.geometry.coordinates as number[][][][]).map(
    (polygon) => polygon[0],
  );
}

function boundaryRings(aoi: AOIData): number[][][] {
  if (!aoi.boundary) {
    return [
      [
        [aoi.bbox.west, aoi.bbox.north],
        [aoi.bbox.east, aoi.bbox.north],
        [aoi.bbox.east, aoi.bbox.south],
        [aoi.bbox.west, aoi.bbox.south],
        [aoi.bbox.west, aoi.bbox.north],
      ],
    ];
  }
  if (aoi.boundary.type === "Polygon") {
    return [(aoi.boundary.coordinates as number[][][])[0]];
  }
  return (aoi.boundary.coordinates as number[][][][]).map(
    (polygon) => polygon[0],
  );
}

function pointInRing(longitude: number, latitude: number, ring: number[][]) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [x1, y1] = ring[index];
    const [x2, y2] = ring[previous];
    if (
      y1 > latitude !== y2 > latitude &&
      longitude < ((x2 - x1) * (latitude - y1)) / (y2 - y1 || 1e-12) + x1
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInBoundary(aoi: AOIData, longitude: number, latitude: number) {
  if (!aoi.boundary) return true;
  const polygons =
    aoi.boundary.type === "Polygon"
      ? [aoi.boundary.coordinates as number[][][]]
      : (aoi.boundary.coordinates as number[][][][]);
  return polygons.some(
    (polygon) =>
      pointInRing(longitude, latitude, polygon[0]) &&
      !polygon.slice(1).some((hole) => pointInRing(longitude, latitude, hole)),
  );
}

function addVectorLines(
  scene: THREE.Scene,
  aoi: AOIData,
  dimensions: TerrainDimensions,
  features: VectorFeature[],
  color: number,
  verticalScale: number,
  flat: boolean,
  lift: number,
  opacity: number,
) {
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
  });
  features.forEach((feature) => {
    const points = feature.coordinates.map(([longitude, latitude]) => {
      const world = lonLatToWorld(aoi, dimensions, longitude, latitude);
      const y = flat ? lift : heightAt(aoi, longitude, latitude, verticalScale) + lift;
      return new THREE.Vector3(world.x, y, world.z);
    });
    if (points.length > 1) {
      scene.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material),
      );
    }
  });
}

function addCountyLines(
  scene: THREE.Scene,
  aoi: AOIData,
  dimensions: TerrainDimensions,
  verticalScale: number,
  flat: boolean,
) {
  const material = new THREE.LineBasicMaterial({
    color: flat ? 0xffd36c : 0xe3c77f,
    transparent: true,
    opacity: 0.96,
  });
  (aoi.counties ?? []).forEach((county) => {
    geometryRings(county).forEach((ring) => {
      const points = ring.map(([longitude, latitude]) => {
        const world = lonLatToWorld(aoi, dimensions, longitude, latitude);
        return new THREE.Vector3(
          world.x,
          flat ? 2.2 : heightAt(aoi, longitude, latitude, verticalScale) + 3.2,
          world.z,
        );
      });
      if (points.length > 2) {
        scene.add(
          new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), material),
        );
      }
    });
  });
}

function selectionBox(
  aoi: AOIData,
  dimensions: TerrainDimensions,
  bbox: BBox,
  verticalScale: number,
  flat: boolean,
  color = 0xffcc55,
) {
  const corners = [
    [bbox.west, bbox.north],
    [bbox.east, bbox.north],
    [bbox.east, bbox.south],
    [bbox.west, bbox.south],
    [bbox.west, bbox.north],
  ].map(([longitude, latitude]) => {
    const world = lonLatToWorld(aoi, dimensions, longitude, latitude);
    return new THREE.Vector3(
      world.x,
      flat ? 4 : heightAt(aoi, longitude, latitude, verticalScale) + 5,
      world.z,
    );
  });
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(corners),
    new THREE.LineBasicMaterial({ color }),
  );
}

function createLabel(text: string, selected: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 72;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = selected ? "rgba(74,56,25,.94)" : "rgba(20,28,27,.86)";
  context.roundRect(4, 4, 312, 64, 18);
  context.fill();
  context.fillStyle = "#fffaf0";
  context.font = "600 28px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 160, 37);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true }),
  );
  sprite.scale.set(54, 12, 1);
  return sprite;
}

export default function TerrainScene({
  aoi,
  overviewMode,
  selection,
  selectionMode,
  building,
  satelliteMode,
  attractions,
  selectedAttractionId,
  onSelectBBox,
  onPlaceBuilding,
  onSelectAttraction,
  onImageryAttribution,
  onImageryZoom,
}: {
  aoi: AOIData | null;
  overviewMode: boolean;
  selection: BBox | null;
  selectionMode: boolean;
  building: BuildingState | null;
  satelliteMode: boolean;
  attractions: Attraction[];
  selectedAttractionId: string | null;
  onSelectBBox: (bbox: BBox) => void;
  onPlaceBuilding: (longitude: number, latitude: number) => void;
  onSelectAttraction: (attraction: Attraction) => void;
  onImageryAttribution: (value: string) => void;
  onImageryZoom: (zoom: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const selectRef = useRef(onSelectBBox);
  const placeRef = useRef(onPlaceBuilding);
  const attractionRef = useRef(onSelectAttraction);
  selectRef.current = onSelectBBox;
  placeRef.current = onPlaceBuilding;
  attractionRef.current = onSelectAttraction;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !aoi) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(satelliteMode ? 0x1f2928 : 0xb7c4bf);
    if (!satelliteMode) {
      scene.fog = new THREE.FogExp2(0xb7c4bf, overviewMode ? 0.0005 : 0.00072);
    }
    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 420);
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 1800);
    const dimensions = terrainDimensions(aoi);
    const framing = Math.max(dimensions.width, dimensions.depth);
    camera.position.set(framing * 0.5, framing * 0.72, framing * 0.82);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = !satelliteMode;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = satelliteMode ? 1 : 1.08;
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, overviewMode ? 45 : 25, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.rotateSpeed = 0.45;
    controls.zoomSpeed = 0.72;
    controls.zoomToCursor = true;
    controls.enablePan = false;
    controls.enableZoom = true;
    controls.enableRotate = true;
    controls.minPolarAngle = 0.82;
    controls.maxPolarAngle = 0.82;
    controls.minDistance = 120;
    controls.maxDistance = 1100;
    controls.mouseButtons.LEFT = selectionMode
      ? THREE.MOUSE.PAN
      : THREE.MOUSE.ROTATE;
    controls.mouseButtons.MIDDLE = THREE.MOUSE.DOLLY;
    controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
    renderer.domElement.style.cursor =
      overviewMode && selectionMode ? "crosshair" : "grab";

    scene.add(new THREE.HemisphereLight(0xeaf5ff, 0x26382f, 1.4));
    const sun = new THREE.DirectionalLight(0xffe9be, 3.2);
    sun.position.set(-320, 460, 240);
    sun.castShadow = !satelliteMode;
    scene.add(sun);

    const gridSize = aoi.grid_size;
    const positions = new Float32Array(gridSize * gridSize * 3);
    const colors = new Float32Array(gridSize * gridSize * 3);
    const uvs = new Float32Array(gridSize * gridSize * 2);
    const verticalScale = Math.min(
      overviewMode ? 0.17 : 1.6,
      (overviewMode ? 105 : 190) /
        Math.max(aoi.elevation.max_m - aoi.elevation.min_m, 1),
    );
    const low = new THREE.Color(0x244a3e);
    const middle = new THREE.Color(0x748064);
    const high = new THREE.Color(0xd2bd98);
    const color = new THREE.Color();
    for (let row = 0; row < gridSize; row += 1) {
      for (let column = 0; column < gridSize; column += 1) {
        const index = row * gridSize + column;
        const normalized =
          (aoi.heights[row][column] - aoi.elevation.min_m) /
          Math.max(aoi.elevation.max_m - aoi.elevation.min_m, 1);
        positions[index * 3] =
          (column / (gridSize - 1) - 0.5) * dimensions.width;
        positions[index * 3 + 1] =
          (aoi.heights[row][column] - aoi.elevation.min_m) * verticalScale;
        positions[index * 3 + 2] =
          (row / (gridSize - 1) - 0.5) * dimensions.depth;
        if (normalized < 0.55) color.lerpColors(low, middle, normalized / 0.55);
        else color.lerpColors(middle, high, (normalized - 0.55) / 0.45);
        colors.set([color.r, color.g, color.b], index * 3);
        uvs.set([column / (gridSize - 1), 1 - row / (gridSize - 1)], index * 2);
      }
    }
    const indices: number[] = [];
    for (let row = 0; row < gridSize - 1; row += 1) {
      for (let column = 0; column < gridSize - 1; column += 1) {
        const a = row * gridSize + column;
        const longitude =
          aoi.bbox.west +
          ((column + 0.5) / (gridSize - 1)) *
            (aoi.bbox.east - aoi.bbox.west);
        const latitude =
          aoi.bbox.north -
          ((row + 0.5) / (gridSize - 1)) *
            (aoi.bbox.north - aoi.bbox.south);
        if (pointInBoundary(aoi, longitude, latitude)) {
          indices.push(a, a + gridSize, a + 1, a + 1, a + gridSize, a + gridSize + 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      vertexColors: !satelliteMode,
      roughness: 0.86,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    const terrain = new THREE.Mesh(geometry, material);
    terrain.receiveShadow = !satelliteMode;
    scene.add(terrain);

    let imageryTexture: THREE.Texture | null = null;
    if (satelliteMode) {
      loadArcGisTexture(aoi.bbox, overviewMode)
        .then(({ texture, zoom }) => {
          imageryTexture = texture;
          texture.anisotropy = Math.min(
            16,
            renderer.capabilities.getMaxAnisotropy(),
          );
          texture.needsUpdate = true;
          material.map = texture;
          material.vertexColors = false;
          material.needsUpdate = true;
          onImageryAttribution(ARCGIS_ATTRIBUTION);
          onImageryZoom(zoom);
        })
        .catch((error) => {
          onImageryAttribution(
            error instanceof Error ? error.message : "ArcGIS 卫星影像加载失败",
          );
        });
    }

    if (!satelliteMode) {
      addVectorLines(
        scene,
        aoi,
        dimensions,
        aoi.waterways,
        0x69b6c2,
        verticalScale,
        false,
        2.4,
        0.88,
      );
      if (!overviewMode) {
        addVectorLines(
          scene,
          aoi,
          dimensions,
          aoi.roads,
          0xd0ba8e,
          verticalScale,
          false,
          1.5,
          0.74,
        );
      }
    }
    addCountyLines(scene, aoi, dimensions, verticalScale, false);

    if (overviewMode && (aoi.counties?.length ?? 0) === 0) {
      const fallback: CountyFeature[] = boundaryRings(aoi).map((ring, index) => ({
        name: "杭州市",
        code: String(index),
        geometry: { type: "Polygon", coordinates: [ring] },
      }));
      addCountyLines(
        scene,
        { ...aoi, counties: fallback },
        dimensions,
        verticalScale,
        false,
      );
    }

    if (selection && overviewMode) {
      scene.add(
        selectionBox(aoi, dimensions, selection, verticalScale, false),
      );
    }

    if (building && !overviewMode) {
      const world = lonLatToWorld(
        aoi,
        dimensions,
        building.longitude,
        building.latitude,
      );
      const y =
        heightAt(aoi, building.longitude, building.latitude, verticalScale) + 7;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(24, 15, 18),
        new THREE.MeshStandardMaterial({ color: 0xf4eee0, roughness: 0.72 }),
      );
      mesh.position.set(world.x, y, world.z);
      mesh.rotation.y = THREE.MathUtils.degToRad(-building.orientation_deg);
      scene.add(mesh);
    }

    const markerMeshes: THREE.Object3D[] = [];
    const visibleAttractions = attractions.filter(
      (item) =>
        item.location[0] >= aoi.bbox.west &&
        item.location[0] <= aoi.bbox.east &&
        item.location[1] >= aoi.bbox.south &&
        item.location[1] <= aoi.bbox.north,
    );
    visibleAttractions.forEach((item) => {
      const selected = item.id === selectedAttractionId;
      const world = lonLatToWorld(aoi, dimensions, item.location[0], item.location[1]);
      const baseY =
        heightAt(aoi, item.location[0], item.location[1], verticalScale) + 5;
      const marker = new THREE.Mesh(
        new THREE.ConeGeometry(selected ? 5.5 : 4, selected ? 15 : 12, 16),
        new THREE.MeshStandardMaterial({
          color: selected ? 0xffc552 : 0xe96349,
          emissive: selected ? 0x5b3b08 : 0x2c0804,
        }),
      );
      marker.rotation.x = Math.PI;
      marker.position.set(world.x, baseY + 8, world.z);
      marker.userData.attractionId = item.id;
      scene.add(marker);
      markerMeshes.push(marker);
      const label = createLabel(item.name, selected);
      if (label) {
        label.position.set(world.x, baseY + 24, world.z);
        scene.add(label);
      }
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragOrigin: { longitude: number; latitude: number } | null = null;
    let liveSelection: THREE.Line | null = null;

    function prepareRay(event: PointerEvent | MouseEvent) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
    }

    function hitTerrain(event: PointerEvent | MouseEvent) {
      prepareRay(event);
      return raycaster.intersectObject(terrain)[0]?.point ?? null;
    }

    function buildSelection(
      start: { longitude: number; latitude: number },
      end: { longitude: number; latitude: number },
    ): BBox {
      return {
        west: Math.max(aoi.bbox.west, Math.min(start.longitude, end.longitude)),
        south: Math.max(aoi.bbox.south, Math.min(start.latitude, end.latitude)),
        east: Math.min(aoi.bbox.east, Math.max(start.longitude, end.longitude)),
        north: Math.min(aoi.bbox.north, Math.max(start.latitude, end.latitude)),
      };
    }

    function handlePointerDown(event: PointerEvent) {
      if (event.button !== 0) return;
      prepareRay(event);
      const markerHit = raycaster.intersectObjects(markerMeshes, false)[0];
      if (markerHit) {
        const id = markerHit.object.userData.attractionId as string;
        const item = attractions.find((candidate) => candidate.id === id);
        if (item) attractionRef.current(item);
        return;
      }
      if (!overviewMode || !selectionMode) return;
      const point = raycaster.intersectObject(terrain)[0]?.point;
      if (!point) return;
      dragOrigin = worldToLonLat(aoi, dimensions, point);
      renderer.domElement.setPointerCapture(event.pointerId);
    }

    function handlePointerMove(event: PointerEvent) {
      if (!dragOrigin) return;
      const point = hitTerrain(event);
      if (!point) return;
      const next = buildSelection(
        dragOrigin,
        worldToLonLat(aoi, dimensions, point),
      );
      if (liveSelection) {
        scene.remove(liveSelection);
        liveSelection.geometry.dispose();
        (liveSelection.material as THREE.Material).dispose();
      }
      liveSelection = selectionBox(
        aoi,
        dimensions,
        next,
        verticalScale,
        false,
        0xffdb79,
      );
      scene.add(liveSelection);
    }

    function handlePointerUp(event: PointerEvent) {
      if (!dragOrigin) return;
      const point = hitTerrain(event);
      if (point) {
        const end = worldToLonLat(aoi, dimensions, point);
        if (
          Math.abs(end.longitude - dragOrigin.longitude) > 0.00015 &&
          Math.abs(end.latitude - dragOrigin.latitude) > 0.00015
        ) {
          selectRef.current(buildSelection(dragOrigin, end));
        }
      }
      dragOrigin = null;
      if (renderer.domElement.hasPointerCapture(event.pointerId)) {
        renderer.domElement.releasePointerCapture(event.pointerId);
      }
    }

    function handleDoubleClick(event: MouseEvent) {
      if (overviewMode) return;
      const point = hitTerrain(event);
      if (!point) return;
      const location = worldToLonLat(aoi, dimensions, point);
      placeRef.current(location.longitude, location.latitude);
    }

    function preventContextMenu(event: MouseEvent) {
      event.preventDefault();
    }

    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("dblclick", handleDoubleClick);
    renderer.domElement.addEventListener("contextmenu", preventContextMenu);

    const resizeObserver = new ResizeObserver(() => {
      const nextWidth = Math.max(host.clientWidth, 320);
      const nextHeight = Math.max(host.clientHeight, 420);
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(nextWidth, nextHeight);
    });
    resizeObserver.observe(host);

    let frame = 0;
    function animate() {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(animate);
    }
    animate();

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      renderer.domElement.removeEventListener("dblclick", handleDoubleClick);
      renderer.domElement.removeEventListener("contextmenu", preventContextMenu);
      controls.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
          object.geometry.dispose();
          const objectMaterial = object.material;
          if (Array.isArray(objectMaterial)) {
            objectMaterial.forEach((item) => item.dispose());
          } else {
            objectMaterial.dispose();
          }
        }
        if (object instanceof THREE.Sprite) {
          object.material.map?.dispose();
          object.material.dispose();
        }
      });
      imageryTexture?.dispose();
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, [
    aoi,
    attractions,
    building,
    onImageryAttribution,
    onImageryZoom,
    overviewMode,
    satelliteMode,
    selectedAttractionId,
    selection,
    selectionMode,
  ]);

  return (
    <div className="terrain-host" ref={hostRef}>
      {!aoi && (
        <div className="scene-placeholder">
          <span className="loader-ring" />
          <strong>正在载入杭州 30 m DEM</strong>
          <span>准备县界、道路、水系与景点</span>
        </div>
      )}
    </div>
  );
}
