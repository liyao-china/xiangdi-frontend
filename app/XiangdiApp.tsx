"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import ImagerySelectionMap from "./components/ImagerySelectionMap";
import TerrainScene from "./components/TerrainScene";
import {
  analyzeAOI,
  createAOI,
  getAttractions,
  getHealth,
  getOverview,
  getStreetViewStatus,
  searchPlaces,
  streetViewImageUrl,
} from "./lib/api";
import type {
  AOIData,
  AnalysisData,
  Attraction,
  BBox,
  BuildingState,
  SearchItem,
  StreetViewStatus,
} from "./types";

type Stage = "select" | "terrain" | "place" | "analyze";
type StudioIconName =
  | "analyze"
  | "layers"
  | "place"
  | "select"
  | "sun"
  | "terrain";

function StudioIcon({ name }: { name: StudioIconName }) {
  const paths: Record<StudioIconName, React.ReactNode> = {
    select: (
      <>
        <circle cx="12" cy="12" r="6.5" strokeDasharray="2.5 2.5" />
        <path d="M7 3.5H3.5V7M17 3.5h3.5V7M7 20.5H3.5V17M17 20.5h3.5V17" />
      </>
    ),
    terrain: (
      <>
        <path d="M3 17.5 8.8 9l3.1 4.2 2.3-3.1L21 17.5" />
        <path d="M5.5 20h13M9 17.5l3-4.3" />
      </>
    ),
    place: (
      <>
        <path d="M12 21s6-5.4 6-11a6 6 0 1 0-12 0c0 5.6 6 11 6 11Z" />
        <circle cx="12" cy="10" r="2.2" />
      </>
    ),
    analyze: (
      <>
        <path d="M4 19V9M10 19V5M16 19v-7M22 19V3" />
        <path d="M2.5 19.5h20" />
      </>
    ),
    sun: (
      <>
        <circle cx="12" cy="12" r="3.5" />
        <path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7" />
      </>
    ),
    layers: (
      <>
        <path d="m12 3 8.5 5L12 13 3.5 8 12 3Z" />
        <path d="m5 12 7 4 7-4M5 16l7 4 7-4" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      className="studio-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function bboxAround([longitude, latitude]: [number, number]): BBox {
  return {
    west: longitude - 0.006,
    south: latitude - 0.006,
    east: longitude + 0.006,
    north: latitude + 0.006,
  };
}

function formatDistance(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : `${Math.round(value)} m`;
}

export default function XiangdiApp() {
  const [overview, setOverview] = useState<AOIData | null>(null);
  const [localAOI, setLocalAOI] = useState<AOIData | null>(null);
  const [selection, setSelection] = useState<BBox | null>(null);
  const [selectionToolActive, setSelectionToolActive] = useState(false);
  const [building, setBuilding] = useState<BuildingState | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisData | null>(null);
  const [stage, setStage] = useState<Stage>("select");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [health, setHealth] = useState<Awaited<ReturnType<typeof getHealth>> | null>(
    null,
  );
  const [satelliteMode, setSatelliteMode] = useState(true);
  const [imageryAttribution, setImageryAttribution] = useState("");
  const [imageryZoom, setImageryZoom] = useState<number | null>(null);
  const [attractions, setAttractions] = useState<Attraction[]>([]);
  const [selectedAttraction, setSelectedAttraction] =
    useState<Attraction | null>(null);
  const [streetViewStatus, setStreetViewStatus] =
    useState<StreetViewStatus | null>(null);
  const [query, setQuery] = useState("余杭区");
  const [searchItems, setSearchItems] = useState<SearchItem[]>([]);
  const [hour, setHour] = useState(15);

  const overviewMode = !localAOI;

  useEffect(() => {
    setBusy("正在读取杭州地形");
    Promise.all([
      getOverview(),
      getHealth(),
      getAttractions(),
      getStreetViewStatus(),
    ])
      .then(([overviewResult, healthResult, attractionResult, streetResult]) => {
        setOverview(overviewResult);
        setHealth(healthResult);
        setAttractions(attractionResult.items);
        setStreetViewStatus(streetResult);
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(""));
  }, []);

  const instruction = useMemo(() => {
    if (busy) return busy;
    if (overviewMode && selectionToolActive)
      return "杭州圈选模式：左键拖拽选择范围 · 框选仅限 DEM 覆盖区";
    if (overviewMode && selection)
      return "选区已确定：拖动浏览倾斜影像 · 点击下方按钮生成三维沙盒";
    if (overviewMode)
      return "全国倾斜卫星底图 · 左键拖动浏览 · 右键旋转 · 滚轮缩放 · 点击“圈选”开始选区";
    if (stage === "place") return "双击地形放置宅院，再调整建筑朝向";
    if (stage === "analyze") return "运行空间分析，查看双轨评分与证据";
    return satelliteMode
      ? overviewMode
        ? "ArcGIS 影像已叠加全域 DEM · 框选后加载更高清局部纹理"
        : "高清 ArcGIS 影像已叠加局部 DEM · 左键换视角 · 滚轮缩放"
      : "30 m DEM 三维 · 左键左右拖动换视角 · 滚轮平滑缩放";
  }, [
    busy,
    overviewMode,
    satelliteMode,
    selection,
    selectionToolActive,
    stage,
  ]);

  const onSelectBBox = useCallback((bbox: BBox) => {
    setSelection(bbox);
    setSelectionToolActive(false);
    setError("");
  }, []);

  const onPlaceBuilding = useCallback((longitude: number, latitude: number) => {
    setBuilding((current) => ({
      longitude,
      latitude,
      orientation_deg: current?.orientation_deg ?? 180,
    }));
    setAnalysis(null);
    setStage("place");
  }, []);

  const onImageryAttribution = useCallback((value: string) => {
    setImageryAttribution(value);
  }, []);

  const onImageryZoom = useCallback((value: number) => {
    setImageryZoom(value);
  }, []);

  async function generateLocalAOI() {
    if (!selection) return;
    setBusy("正在裁剪 30 m DEM、道路与水系");
    setError("");
    try {
      const result = await createAOI(selection, 129);
      setLocalAOI(result);
      setSatelliteMode(true);
      setStage("terrain");
      setBuilding({
        longitude: (selection.west + selection.east) / 2,
        latitude: (selection.south + selection.north) / 2,
        orientation_deg: 180,
      });
      setAnalysis(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "局部地形生成失败");
    } finally {
      setBusy("");
    }
  }

  function returnToOverview() {
    setLocalAOI(null);
    setSelection(null);
    setSelectionToolActive(true);
    setBuilding(null);
    setAnalysis(null);
    setSatelliteMode(true);
    setImageryAttribution("");
    setStage("select");
  }

  async function runAnalysis() {
    if (!selection || !building) return;
    setBusy("正在计算坡度、水系、道路与开阔度");
    setError("");
    try {
      setAnalysis(await analyzeAOI(selection, building, 129));
      setStage("analyze");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "空间分析失败");
    } finally {
      setBusy("");
    }
  }

  async function handleSearch(event: React.FormEvent) {
    event.preventDefault();
    setBusy("正在定位目标地点");
    try {
      const localAttraction = attractions.find((item) =>
        `${item.name}${item.district}${item.category}`.includes(query.trim()),
      );
      if (localAttraction) {
        setSelectedAttraction(localAttraction);
        setSelection(bboxAround(localAttraction.location));
        setSelectionToolActive(false);
        setSearchItems([]);
        return;
      }
      const result = await searchPlaces(query);
      setSearchItems(result.items);
      if (result.items[0]) {
        setSelection(bboxAround(result.items[0].location));
        setSelectionToolActive(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "地点搜索失败");
    } finally {
      setBusy("");
    }
  }

  function selectSearchItem(index: number) {
    const item = searchItems[index];
    if (item) {
      setSelection(bboxAround(item.location));
      setSelectionToolActive(false);
    }
  }

  const selectAttraction = useCallback((item: Attraction) => {
    setSelectedAttraction(item);
    setSelection(bboxAround(item.location));
    setSelectionToolActive(false);
  }, []);

  const modernScore = analysis?.scores.modern ?? 0;
  const culturalScore = analysis?.scores.cultural_proxy ?? 0;
  const overallScore = analysis
    ? Math.round(modernScore * 0.6 + culturalScore * 0.4)
    : 0;

  return (
    <main className="studio-shell">
      <header className="studio-header glass">
        <div className="brand-mark">⌁</div>
        <div className="brand-name">相 地</div>
        <div className="brand-divider" />
        <span className="brand-subtitle">山水明堂 · 智能选址工作台</span>

        <form className="location-search" onSubmit={handleSearch}>
          <span>◆</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="搜索杭州地点"
          />
          <button type="submit" aria-label="定位地点">
            定位
          </button>
          {searchItems.length > 0 && (
            <select
              aria-label="搜索结果"
              onChange={(event) => selectSearchItem(Number(event.target.value))}
            >
              {searchItems.map((item, index) => (
                <option key={`${item.name}-${index}`} value={index}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
        </form>

        <div className="header-actions">
          <button aria-label="日照模式"><StudioIcon name="sun" /></button>
          <button aria-label="图层"><StudioIcon name="layers" /></button>
          <div className="user-orb">山</div>
        </div>
      </header>

      <section className="scene-layer">
        {overviewMode ? (
          <ImagerySelectionMap
            overview={overview}
            attractions={attractions}
            selection={selection}
            selectionMode={selectionToolActive}
            selectedAttractionId={selectedAttraction?.id ?? null}
            onSelectBBox={onSelectBBox}
            onSelectAttraction={selectAttraction}
            onImageryAttribution={onImageryAttribution}
            onImageryZoom={onImageryZoom}
          />
        ) : (
          <TerrainScene
            aoi={localAOI}
            overviewMode={false}
            selection={selection}
            selectionMode={false}
            building={building}
            satelliteMode={satelliteMode}
            attractions={attractions}
            selectedAttractionId={selectedAttraction?.id ?? null}
            onSelectBBox={onSelectBBox}
            onPlaceBuilding={onPlaceBuilding}
            onSelectAttraction={selectAttraction}
            onImageryAttribution={onImageryAttribution}
            onImageryZoom={onImageryZoom}
          />
        )}
      </section>

      <div className="instruction-pill glass">
        <span>◇</span>
        {instruction}
      </div>

      <nav className="tool-rail glass" aria-label="工作步骤">
        {[
          { id: "select", icon: "select" as const, label: "圈选" },
          { id: "terrain", icon: "terrain" as const, label: "地形" },
          { id: "place", icon: "place" as const, label: "放置" },
          { id: "analyze", icon: "analyze" as const, label: "分析" },
        ].map((item) => (
          <button
            key={item.id}
            className={
              stage === item.id &&
              (item.id !== "select" || selectionToolActive)
                ? "active"
                : ""
            }
            onClick={() => {
              if (item.id === "select") returnToOverview();
              else if (localAOI) setStage(item.id as Stage);
            }}
          >
            <span><StudioIcon name={item.icon} /></span>
            {item.label}
          </button>
        ))}
      </nav>

      <aside className="inspector">
        <section className="inspector-card glass insight-card">
          <div className="card-title">
            <span>◉</span>
            AI 相地洞察
            <b>›</b>
          </div>
          {analysis ? (
            <>
              <div className="score-row">
                <strong>{overallScore}</strong>
                <small>/100</small>
                <div>
                  <b>{overallScore >= 80 ? "适宜" : "待优化"}</b>
                  <span>综合格局评分</span>
                </div>
              </div>
              <div className="confidence">
                <span>模型可信度</span>
                <i>
                  <em style={{ width: "78%" }} />
                </i>
                <b>78%</b>
              </div>
            </>
          ) : (
            <div className="waiting-score">
              <strong>—</strong>
              <div>
                <b>等待分析</b>
                <span>框选地块并运行空间分析</span>
              </div>
            </div>
          )}
        </section>

        <section className="inspector-card glass metric-card">
          <div className="segmented">
            <button className="active">现代地理</button>
            <button>传统格局</button>
            <button>风险</button>
          </div>
          <div className="metric-grid">
            <div>
              <span>平均坡度</span>
              <strong className={!analysis ? "metric-empty" : undefined}>
                {analysis ? `${analysis.metrics.slope_at_building_deg}°` : "—"}
              </strong>
              <small>建设友好度</small>
            </div>
            <div>
              <span>距水系</span>
              <strong className={!analysis ? "metric-empty" : undefined}>
                {formatDistance(analysis?.metrics.water_distance_m)}
              </strong>
              <small>空间关系</small>
            </div>
            <div>
              <span>前向开敞</span>
              <strong className={!analysis ? "metric-empty" : undefined}>
                {analysis
                  ? `${Math.round((analysis.metrics.front_open_ratio ?? 0) * 100)}`
                  : "—"}
              </strong>
              <small>明堂代理</small>
            </div>
            <div>
              <span>距道路</span>
              <strong className={!analysis ? "metric-empty" : undefined}>
                {formatDistance(analysis?.metrics.road_distance_m)}
              </strong>
              <small>交通可达</small>
            </div>
          </div>
          {analysis && (
            <div className="dual-score">
              <span>现代环境 {modernScore}</span>
              <span>传统格局 {culturalScore}</span>
            </div>
          )}
        </section>

        <section className="inspector-card glass layers-card">
          <div className="card-title">▧ 分析图层</div>
          {[
            ["坡度", true],
            ["日照", true],
            ["汇流", true],
            ["道路", true],
            ["水系", true],
          ].map(([label, checked]) => (
            <label key={String(label)}>
              <span>{label}</span>
              <input type="checkbox" defaultChecked={Boolean(checked)} />
              <i />
            </label>
          ))}
          <label>
            <span>
              ArcGIS 卫星影像
              <small>
                {overviewMode ? "动态影像选区" : "叠加 DEM 高程"}
              </small>
            </span>
            <input
              type="checkbox"
              checked={satelliteMode}
              disabled={overviewMode}
              onChange={(event) => {
                setImageryAttribution("");
                setSatelliteMode(event.target.checked);
              }}
            />
            <i />
          </label>
        </section>

        <section className="inspector-card glass attraction-card">
          <div className="card-title">
            <span>⌖</span>
            杭州景点
          </div>
          <div className="attraction-list">
            {attractions.map((item) => (
              <button
                key={item.id}
                className={selectedAttraction?.id === item.id ? "active" : ""}
                onClick={() => selectAttraction(item)}
              >
                <b>{item.name}</b>
                <span>{item.district} · {item.category}</span>
              </button>
            ))}
          </div>
        </section>
      </aside>

      <aside className="runtime-card glass">
        <span>实时计算状态</span>
        <strong>
          <i className={busy ? "processing" : "ready"} />
          {busy ? "处理中" : "已就绪"}
        </strong>
        <small>
          {overviewMode ? "ArcGIS 动态影像" : "DEM 30 m"} ·{" "}
          {overviewMode
            ? "实时瓦片"
            : `显示网格 ${localAOI?.grid_size ?? 0}×${localAOI?.grid_size ?? 0}`}
        </small>
        {error && <p>{error}</p>}
      </aside>

      {overviewMode && selection && (
        <section className="selection-action glass">
          <span>已框选地块</span>
          <strong>
            {((selection.east - selection.west) * 96.4).toFixed(2)} ×{" "}
            {((selection.north - selection.south) * 111).toFixed(2)} km
          </strong>
          <button onClick={generateLocalAOI} disabled={Boolean(busy)}>
            用该区域生成三维沙盒
          </button>
        </section>
      )}

      {!overviewMode && (
        <section className="bottom-controls">
          <div className="time-control glass">
            <span>四时推演</span>
            <b>{hour}:00</b>
            <input
              type="range"
              min="6"
              max="20"
              value={hour}
              onChange={(event) => setHour(Number(event.target.value))}
            />
            <em>夏</em>
          </div>
          <div className="view-control glass">
            <button
              className={!satelliteMode ? "active" : ""}
              onClick={() => setSatelliteMode(false)}
            >
              DEM
            </button>
            <button
              className={satelliteMode ? "active" : ""}
              onClick={() => setSatelliteMode(true)}
            >
              影像地形
            </button>
            <button className="active">3D</button>
          </div>
          <button
            className="analyze-action glass"
            onClick={runAnalysis}
            disabled={!building || Boolean(busy)}
          >
            运行空间分析
          </button>
        </section>
      )}

      {satelliteMode && (
        <div className="map-attribution glass">
          <b>ArcGIS World Imagery</b>
          <span>{imageryAttribution || "正在读取影像版权信息…"}</span>
          {imageryZoom && <small>z{imageryZoom}</small>}
        </div>
      )}

      {selectedAttraction && (
        <section className="streetview-card glass">
          <div className="streetview-heading">
            <div>
              <strong>{selectedAttraction.name}</strong>
              <span>
                {selectedAttraction.location[1].toFixed(5)},{" "}
                {selectedAttraction.location[0].toFixed(5)}
              </span>
            </div>
            <button onClick={() => setSelectedAttraction(null)}>×</button>
          </div>
          {streetViewStatus?.configured ? (
            <img
              src={streetViewImageUrl(
                selectedAttraction.location[0],
                selectedAttraction.location[1],
              )}
              alt={`${selectedAttraction.name} Google 街景`}
            />
          ) : (
            <div className="streetview-empty">
              <b>Google 街景未配置</b>
              <span>
                在 backend/.env 中设置 GOOGLE_STREETVIEW_API_KEY 后显示
              </span>
            </div>
          )}
          <small>Street View © Google · 在线请求，不做离线缓存</small>
        </section>
      )}

      <div className="source-note">
        DEM: ALOS AW3D30 本地重采样数据 · Roads/Water: © OpenStreetMap contributors
        {" · Satellite: ArcGIS World Imagery"}
        {health?.google_streetview_configured ? " · Street View: Google" : ""}
      </div>
    </main>
  );
}
