/* Trail accessibility viewer: one page for any project built by pipeline/build.py.
   Everything about the project on show (its name, parks, trails, limits, colours,
   files) is read from the data folder; nothing about any one project is written here.
   First part: the map, its layers, the popups, the measure keys, the barrier and
   facility groups, the tables. Second part ("map-first layout"): the levels (all
   parks / park / trail), the three tabs, the list view and the header search. */
(() => {
  "use strict";

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const abs = (rel) => new URL(rel, location.href).href;
  const has = (v) => v !== null && v !== undefined && v !== "";
  const pct = (v, d = 0) => (has(v) ? `${Number(v).toFixed(d)}%` : "not enough data");

  // units: every length, elevation and width on the site follows the one setting
  // (Settings, in the header). The data is stored in miles, feet and inches.
  const metric = () => state.units === "metric";
  const num = (v, d = 0) => Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const plain = (s) => s.replace(/<\/?small>/g, "");
  const dist = (mi, d = 1) => (metric() ? `${num(mi * 1.609344, d)} <small>km</small>` : `${num(mi, d)} <small>mi</small>`);
  const elev = (ft) => (metric() ? `${num(ft * 0.3048)} <small>m</small>` : `${num(ft)} <small>ft</small>`);
  // a length along the trail, given in feet: to 10 ft or 5 m, miles or kilometres once long
  const span = (ft) => (metric()
    ? (ft * 0.3048 >= 1000 ? `${(ft * 0.0003048).toFixed(1)} km` : `${Math.round(ft * 0.3048 / 5) * 5} m`)
    : (ft >= 5280 ? `${(ft / 5280).toFixed(1)} mi` : `${Math.round(ft / 10) * 10} ft`));
  // trail width, given in inches (the survey records nothing wider than 60 in)
  const widthUnit = () => (metric() ? "cm" : "in");
  // A width as shown: anything over 60 in reads "60+" ("150+" in centimetres). Some trails come
  // with the width already written as a capped figure ("100+"): the number in front is read, so
  // those show the same way and never as "NaN".
  const widthTxt = (v) => { const n = parseFloat(v);
    if (!Number.isFinite(n)) return esc(v ?? "");
    return n > 60 ? (metric() ? "150+" : "60+") : metric() ? Math.round(n * 2.54) : esc(String(v).replace(/\+$/, "")); };

  const state = {
    units: "imperial",
    mode: "explore", view: "map", metric: "grade", lo: 0, hi: 30,
    showTrails: true, widthBySize: false, showSurface: false, trailView: "tai", filterView: false, flt: null,
    bins: new Set([0, 1, 2, 3, 4, 5, 6]), barriers: null,
    park: "", q: "", trailId: null, listKind: "trails",
    sort: { parks: ["park", 1], trails: ["trail", 1], segments: ["seg_id", 1], photos: ["trail", 1], sections: ["from_ft", 1], fixes: ["from_ft", 1] },
    // the map-first layout: the tab on show, whether the measurements are drawn, colour by a measure
    // or filter by limits, the measure in "How the mileage breaks down", the stretch picked in the fix list
    folded: new Set(),
    tab: "data", dataOn: true, useFilter: false, chart: "grade", fix: null, closestAll: false,
  };
  const data = {};
  let map, popup, scale;
  // the profile sheet's icon for a measure, shown beside its name everywhere
  const ico = (name, size = 16) => `<img class="ico" src="icons/${name}.png" alt="" width="${size}" height="${size}">`;
  // barrier types on show: everything while nothing is picked; otherwise only
  // the picked types ("show only") or everything except them ("hide")
  function visibleBarriers() {
    if (!state.showBarriers) return new Set();
    if (!state.barrierSel.size) return new Set(data.barrierKeys);
    return new Set(data.barrierKeys.filter((k) => state.barrierSel.has(k) === (state.barrierMode === "show")));
  }
  // zoomed out, the slope values are blurred along the trail and drawn on a
  // continuous colour ramp; from zoom 16 the 5 m sections show in their bins
  // Below this zoom the map is an overview: plain trail lines, park borders
  // and park names only; no slope colours and no photos.
  const OVERVIEW_BELOW = 11;
  // the project on show (data/project.json): its names, the area the map can be moved
  // over (the area the base map covers at wide zooms) and how far out it can be zoomed
  let PROJECT = null;
  let SEC = "5 m";      // the length of one section, as written on the page
  // overview: smallest city named (Protomaps population rank; 10 is roughly 100,000 people)
  const OVERVIEW_CITY_RANK = 10;
  // park facilities: map zoom from which every kind shows (before that only
  // parking, visitor contact / offices and campgrounds)
  const PLACES_ALL_FROM = 14.5;
  // drinking water points are many and sit on top of other facilities: later still
  const PLACES_WATER_FROM = 16;
  const PLACES_LABEL_FROM = 15.5;   // map zoom from which the important ones are named
  const PLACE_NAME = ["case", ["==", ["get", "name"], ""], ["get", "kind"], ["get", "name"]];
  const SECTIONS_FROM = 14, SECTIONS_FROM_JUDGED = 11;      // see applyChunkStyle
  const CHUNK_LAYERS = [
    { id: "blend5", min: OVERVIEW_BELOW, max: 12, blend: true },
    { id: "blend4", min: 12, max: 13, blend: true }, { id: "blend3", min: 13, max: 14, blend: true },
    { id: "blend2", min: 14, max: 15, blend: true }, { id: "blend1", min: 15, max: 16, blend: true },
    { id: "chunks", min: 16 },
    // on top of the 5 m sections: the same sections in 1 m pieces whose ends
    // blend toward the neighbouring section, so no hard edge shows
    { id: "fine", min: 16, soft: true },
  ];

  // ---------- visitor counts ----------
  // Google Analytics, only where the project's settings name a measurement ID
  // ("analytics": {"ga4": "G-..."}). Without one, nothing is loaded and nothing is sent.
  // What is sent: page views and the few named actions below. Never anything typed into the site.
  let gaOn = false;
  function startAnalytics() {
    const id = PROJECT.analytics?.ga4;
    if (!id || gaOn) return;
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;   // a preview on this computer is not a visit
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", id);
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(s);
    gaOn = true;
    // a file opened or saved from the site
    document.addEventListener("click", (e) => {
      const a = e.target.closest?.("a[href]");
      if (!a) return;
      const href = a.getAttribute("href");
      if (a.hasAttribute("download") || /\.(pdf|xlsx|csv|zip|gpkg|jpe?g|png)(\?|#|$)/i.test(href)) track("file_open", { file: href.split(/[?#]/)[0].split("/").pop().slice(0, 100) });
    }, true);
  }
  function track(name, params) {
    if (gaOn) try { window.gtag("event", name, params || {}); } catch (e) { /* counting never gets in the way of the site */ }
  }

  // ---------- data ----------
  async function load() {
    const get = (f) => fetch(`data/${f}`).then((r) => {
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return r.json();
    });
    PROJECT = await get("project.json");
    if (PROJECT.brand?.logo && !$(".brand-logo")) {          // the maker's logo, first in the header, linked to their site
      const b = PROJECT.brand, el = document.createElement(b.url ? "a" : "span");
      el.className = b.plain ? "brand-logo plain" : "brand-logo";       // plain: a reversed wordmark, straight on the header
      if (b.url) { el.href = b.url; el.target = "_blank"; el.rel = "noopener"; el.setAttribute("aria-label", `${b.alt} (opens in a new tab)`); }
      el.innerHTML = `<img src="${esc(b.logo)}" alt="${b.url ? "" : esc(b.alt)}" width="${b.plain ? Math.round((b.height_px || 26) * (b.ratio || 1)) : 40}" height="${b.plain ? (b.height_px || 26) : 40}">`;
      if (b.plain && b.height_px) el.style.height = `${b.height_px}px`;
      $(".bar").prepend(el);
    }
    startAnalytics();
    SEC = `${PROJECT.section_length_m} m`;
    const [meta, trails, segments, trailLines, photos, parkLabels, places, parkShapes] = await Promise.all([
      get("site_meta.json"), get("trails.json"), get("segments.geojson"),
      get("trails.geojson"), get("photos.geojson"), get("park_labels.geojson"),
      // park facilities, where the project supplies them; the site works without them
      get("places.geojson").catch(() => ({ type: "FeatureCollection", features: [], kinds: [] })),
      // generalized park shapes: contour labels are kept inside them
      get("parks_generalized.geojson").catch(() => null)]);
    Object.assign(data, { meta, trails, segments, trailLines, photos, parkLabels, places, parkShapes });
    trails.forEach(surfaceAside);
    data.trailById = new Map(trails.map((t) => [t.id, t]));
    data.trailByName = new Map(trails.map((t) => [`${t.park}|${t.trail}`, t]));
    segments.features.forEach((f) => {
      const tr = f.properties.trails;
      f.properties.trails = Array.isArray(tr) ? tr : JSON.parse(tr || "[]");
      f.id = f.properties.seg_id;
    });
    photos.features.forEach((f, i) => {
      const p = f.properties;
      p.icon = barrierIconKey(p.barrier_types);
      p.idx = i;
    });
    data.barrierKeys = [...new Set(photos.features.map((f) => f.properties.icon))]
      .sort((a, b) => (a === "none") - (b === "none") || a.localeCompare(b));
    state.barrierSel = new Set();          // barrier types the user has picked
    state.barrierMode = "show";            // show only the picked types, or hide them
    state.trailSel = new Set();            // the same two, for one trail's photos in Summary
    state.trailMode = "show";
    state.showBarriers = true;
    state.noColor = false;                 // Data explore "Colored by: None": trails drawn plain (width by thickness still works)
    state.hover = false;                   // map button "Hover for values": the readout card is opt-in
    state.check = false;                   // Data explore: pass / fail colours instead of slope colours
    state.checkWhy = new Set();            // show only sections failing for these reasons (fg / fx / fw)
    state.trailCheck = true;               // Summary: the same pass / fail colours on the chosen trail only
    state.trailWhy = new Set();            // and the same "failing for" filter, for that trail
    state.showPlaces = true;               // park facilities (state data, NPS symbols)
    data.parks = [...new Set(trails.map((t) => t.park))].sort();
    // extent of each park's trails, for the park filter
    data.parkBounds = {};
    segments.features.forEach((f) => {
      const b = (data.parkBounds[f.properties.park] ||= [180, 90, -180, -90]);
      const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates;
      lines.forEach((ln) => ln.forEach(([x, y]) => {
        b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
      }));
    });
  }

  // ---------- map ----------
  // one value at the widest view (zoom 9), another at the closest (zoom 17)
  const byZoom = (far, near) => ["interpolate", ["linear"], ["zoom"], 9, far, 17, near];

  function baseStyle() {
    const light = basemaps.namedFlavor("light");
    const flavor = {
      ...light,
      // no green from the base map: the only green on the map is state
      // park land, drawn from the park boundaries below
      background: "#e9e6dd", earth: "#f2efe7",
      park_a: "#f2efe7", park_b: "#f2efe7", wood_a: "#f2efe7", wood_b: "#f2efe7",
      scrub_a: "#f2efe7", scrub_b: "#f2efe7", sand: "#efe9da", beach: "#efe9da",
      // nor any other land-use tint (military land and airfields take the zoo colour)
      hospital: "#f2efe7", industrial: "#f2efe7", school: "#f2efe7", zoo: "#f2efe7",
      aerodrome: "#f2efe7", runway: "#f2efe7", military: "#f2efe7",
      water: "#b3bcd6", buildings: "#ddd8cc", pedestrian: "#eeeae0",
      minor_service: "#ffffff", minor_a: "#ffffff", minor_b: "#ffffff", other: "#f7f3ea",
      link: "#fbf6ea", major: "#fbf6ea", highway: "#ecdfc4",
      minor_service_casing: "#d9d4c8", minor_casing: "#d2ccbf", link_casing: "#cfc8b8",
      major_casing_early: "#cfc8b8", major_casing_late: "#cfc8b8",
      highway_casing_early: "#c9bfa6", highway_casing_late: "#c9bfa6",
      railway: "#b9b2a4", boundaries: "#a59a88",
      roads_label_minor: "#7a756a", roads_label_minor_halo: "#fbfaf7",
      roads_label_major: "#5f5a50", roads_label_major_halo: "#fbfaf7",
      ocean_label: "#5a70b5", city_label: "#44443f", city_label_halo: "#fbfaf7",
      subplace_label: "#6b6b63", subplace_label_halo: "#fbfaf7",
      state_label: "#9a917f", state_label_halo: "#fbfaf7",
      landcover: {
        ...(light.landcover || {}), forest: "#f2efe7", grassland: "#f2efe7",
        farmland: "#f2efe7", barren: "#efeadf", urban_area: "#ebe7dd", scrub: "#f2efe7",
      },
    };
    const layers = basemaps.layers("base", flavor, { lang: "en" });
    // the base map's own footpaths and their names are left out: they are
    // OpenStreetMap's version of the trails and often disagree with the
    // surveyed lines drawn here
    const dropPaths = (f) => (!Array.isArray(f) ? f
      : (f[0] === "in" && f[1] === "kind" ? f.filter((v) => v !== "path") : f.map(dropPaths)));
    layers.forEach((l) => { if (l.filter) l.filter = dropPaths(l.filter); });
    const sources = {
      base: {
        type: "vector", url: `pmtiles://${abs("data/basemap.pmtiles")}`,
        attribution: '<a href="https://www.openstreetmap.org/copyright">&copy; OpenStreetMap</a> &middot; <a href="https://protomaps.com">Protomaps</a>',
      },
    };
    // park land, under the relief, water, roads and labels
    sources.parks = { type: "vector", url: `pmtiles://${abs("data/parks.pmtiles")}` };
    layers.splice(Math.max(layers.findIndex((l) => l.id === "water"), 2), 0,
      // overview: everything outside the project's focus area is muted, fading out on the way in
      { id: "outside-focus", type: "fill", source: "state-mask",
        paint: { "fill-color": "#d9d5c8", "fill-antialias": false,
                 "fill-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.9, OVERVIEW_BELOW + 0.5, 0] } },
      { id: "state-parks", type: "fill", source: "parks", "source-layer": "parks", minzoom: OVERVIEW_BELOW,
        paint: { "fill-color": "#d3dda1", "fill-opacity": 1, "fill-antialias": false } },
      // overview: simplified park shapes (gaps and road cut-outs closed), with a border
      { id: "state-parks-overview", type: "fill", source: "parks", "source-layer": "parks_overview", maxzoom: OVERVIEW_BELOW,
        paint: { "fill-color": "#c3d18b", "fill-opacity": 1 } },
      { id: "state-parks-border", type: "line", source: "parks", "source-layer": "parks_overview", maxzoom: OVERVIEW_BELOW,
        paint: { "line-color": "#6f8a3a", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 10.9, 1.2] } });
    sources["state-mask"] = { type: "geojson", data: abs("data/state_mask.geojson") };
    // a simple first view: only larger cities are named at first, in small
    // type; smaller towns come in step by step on the way in; road, water and
    // point labels wait until the overview ends
    const big = [">=", ["get", "population_rank"], 12];
    layers.forEach((l) => {
      if (l.source !== "base" || l.type !== "symbol") return;
      if (l.id === "places_locality") {
        const atLeast = (rank) => ["all", ["==", ["get", "kind"], "locality"], [">=", ["get", "population_rank"], rank]];
        l.filter = ["step", ["zoom"], atLeast(OVERVIEW_CITY_RANK), 8.5, atLeast(OVERVIEW_CITY_RANK - 2),
          9.5, atLeast(OVERVIEW_CITY_RANK - 4), 10.25, ["==", ["get", "kind"], "locality"]];
        l.layout["text-size"] = ["interpolate", ["linear"], ["zoom"], 6, ["case", big, 11.5, 9.5], OVERVIEW_BELOW - 0.1, ["case", big, 12.5, 10.5],
          OVERVIEW_BELOW, ["case", ["<", ["get", "population_rank"], 9], 12, 20], 15, ["case", ["<", ["get", "population_rank"], 8], 12, 22]];
      } else if (/^(roads_|pois|water_label_lakes|water_waterway|address|earth_label)/.test(l.id)) {
        l.minzoom = Math.max(l.minzoom || 0, OVERVIEW_BELOW);
      }
    });
    // terrain shading and contour lines from open elevation tiles; the site
    // still works if these cannot be reached
    try {
      const dem = new mlcontour.DemSource({
        url: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
        encoding: "terrarium", maxzoom: 13, worker: true, cacheSize: 100, timeoutMs: 10000,
      });
      dem.setupMaplibre(maplibregl);
      sources.dem = { type: "raster-dem", tiles: [dem.sharedDemProtocolUrl], encoding: "terrarium", maxzoom: 13, tileSize: 256 };
      sources.contours = {
        type: "vector", maxzoom: 15,
        tiles: [dem.contourProtocolUrl({
          multiplier: 3.28084, elevationKey: "ele", levelKey: "level", contourLayer: "contours",
          thresholds: { 11: [100, 500], 12: [50, 250], 13: [20, 100], 14: [10, 50] },
        })],
      };
      const at = Math.max(layers.findIndex((l) => l.id === "water"), 2);
      layers.splice(at, 0,
        { id: "hillshade", type: "hillshade", source: "dem",
          paint: { "hillshade-exaggeration": byZoom(0.62, 0.48), "hillshade-shadow-color": "#5b5446",
                   "hillshade-highlight-color": "#ffffff", "hillshade-accent-color": "#8a7f6a" } },
        { id: "contours", type: "line", source: "contours", "source-layer": "contours", minzoom: 11,
          paint: { "line-color": byZoom("#d2a665", "#ab782b"),
                   "line-opacity": byZoom(["match", ["get", "level"], 1, 0.935, 0.476], ["match", ["get", "level"], 1, 0.77, 0.392]),
                   "line-width": byZoom(["match", ["get", "level"], 1, 0.18, 0.1], ["match", ["get", "level"], 1, 2.115, 1.175]) } });
      // elevation (feet) along the heavier index contours, under the other map labels
      const sym = layers.findIndex((l) => l.type === "symbol");
      layers.splice(sym < 0 ? layers.length : sym, 0,
        { id: "contour-labels", type: "symbol", source: "contours", "source-layer": "contours", minzoom: 12,
          filter: data.parkShapes ? ["all", ["==", ["get", "level"], 1], ["within", data.parkShapes]] : ["==", ["get", "level"], 1],
          layout: { "symbol-placement": "line", "symbol-spacing": 320, "text-max-angle": 28, "text-padding": 6,
                    "text-field": ["concat", ["number-format", ["get", "ele"], {}], " ft"],
                    "text-font": ["Noto Sans Italic"], "text-letter-spacing": 0.03,
                    "text-size": ["interpolate", ["linear"], ["zoom"], 12, 9, 17, 10.5] },
          paint: { "text-color": "#8a5f1f", "text-halo-color": "rgba(211,221,161,0.95)", "text-halo-width": 1.6 } });
    } catch (e) { console.warn("terrain layers unavailable", e); }
    // water and water names shift colour between the overview and close in
    layers.forEach((l) => {
      if (l.source !== "base" || !l.id.startsWith("water")) return;
      if (l.type === "fill" && typeof l.paint?.["fill-color"] === "string") l.paint["fill-color"] = byZoom(l.paint["fill-color"], "#a2cedd");
      if (l.type === "symbol") {
        if (typeof l.paint?.["text-color"] === "string") l.paint["text-color"] = byZoom(l.paint["text-color"], "#4071a5");
        if (typeof l.paint?.["text-halo-color"] === "string") l.paint["text-halo-color"] = byZoom(l.paint["text-halo-color"], "#a8c7da");
      }
    });
    // map labels in the project's fonts: Calibri throughout (park names and
    // values are set on their own layers)
    const FONT_SWAP = { "Noto Sans Regular": "Calibri Regular", "Noto Sans Medium": "Calibri Bold", "Noto Sans Italic": "Calibri Italic" };
    // (font names also sit inside the label text expressions, so walk the whole layout)
    const swapFont = (v) => (Array.isArray(v) ? v.map(swapFont)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swapFont(x)]))
      : typeof v === "string" && v.startsWith("Noto Sans") ? (FONT_SWAP[v] || "Calibri Regular") : v);
    layers.forEach((l) => { if (l.type === "symbol" && l.layout) l.layout = swapFont(l.layout); });
    const valueLabels = layers.find((l) => l.id === "contour-labels");
    if (valueLabels) valueLabels.layout["text-font"] = ["Google Sans Code Medium Italic"];
    return {
      version: 8, sources, layers,
      glyphs: `${abs("map_fonts/")}{fontstack}/{range}.pbf`,
      sprite: "https://protomaps.github.io/basemaps-assets/sprites/v4/light",
    };
  }

  function colorExpr(key, colors) {
    const e = ["match", ["get", key]];
    colors.forEach((c, i) => e.push(i, c));
    e.push("#9a9a92");
    return e;
  }

  async function addIcons() {
    await Promise.all(Object.keys(BARRIER_ICONS).map((k) => new Promise((res) => {
      const img = new Image(88, 88);
      img.onload = () => { map.addImage(`b-${k}`, img, { pixelRatio: 2 }); res(); };
      img.onerror = res;
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(barrierIconSvg(k, 88))}`;
    })));
    // National Park Service map symbols for park facilities
    await Promise.all((data.places.kinds || []).map(([, k]) => map.loadImage(abs(`icons/nps/${k}.png`))
      .then((r) => map.addImage(`nps-${k}`, r.data, { pixelRatio: 4 })).catch(() => {})));
  }

  function initMap() {
    // the base map file is detailed only near the parks (pipeline/build.py, write_basemap);
    // a missing tile is reported as an error so the map shows the wider tile enlarged
    const protocol = new pmtiles.Protocol({ errorOnMissingTile: true });
    maplibregl.addProtocol("pmtiles", protocol.tile);
    const b = data.meta.bounds;
    map = new maplibregl.Map({
      container: "map", style: baseStyle(), bounds: [[b[0], b[1]], [b[2], b[3]]],
      fitBoundsOptions: { padding: 40 }, maxZoom: 19, attributionControl: { compact: true },
      maxBounds: PROJECT.map.bounds, minZoom: PROJECT.map.min_zoom,
    });
    // tiles the base map file does not hold are expected, not faults
    map.on("error", (e) => { if (!/Tile not found/i.test(e?.error?.message || "")) console.error(e.error || e); });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    scale = new maplibregl.ScaleControl({ unit: state.units });
    map.addControl(scale, "bottom-right");
    popup = new maplibregl.Popup({ maxWidth: "380px", closeButton: true });

    map.on("load", async () => {
      const firstLabel = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
      const w = (a, b2, c) => ["interpolate", ["linear"], ["zoom"], 9, a, 13, b2, 17, c];
      map.addSource("segments", { type: "geojson", data: data.segments });
      map.addSource("trails", { type: "geojson", data: data.trailLines });
      map.addSource("chunks", { type: "vector", url: `pmtiles://${abs("data/chunks.pmtiles")}` });
      map.addSource("photos", { type: "geojson", data: data.photos });

      // the callout lines of the overview's "steepest" and "highest" labels (see goToPeak):
      // drawn first, so every trail line lies on top of them
      map.addSource("peak-stem", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "peak-stem-casing", type: "line", source: "peak-stem", layout: { "line-cap": "round" },
        paint: { "line-color": "#fff", "line-width": 4.5 } }, firstLabel);
      map.addLayer({ id: "peak-stem", type: "line", source: "peak-stem", layout: { "line-cap": "round" },
        paint: { "line-color": "#1c1a16", "line-width": 2 } }, firstLabel);
      map.on("zoom", () => { if (peakZoom != null && !peakArriving && Math.abs(map.getZoom() - peakZoom) > PEAK_ZOOM_SPAN) clearPeaks(); });
      map.on("zoomend", () => { if (peakZoom != null && !peakArriving) placePeaks(); });
      map.on("zoom", showEnds);
      map.on("zoom", syncWidthKey);
      map.addLayer({ id: "trail-hi", type: "line", source: "trails", filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": SELECT_GOLD, "line-opacity": 0.45, "line-width": w(8, 14, 22) } }, firstLabel);
      map.addLayer({ id: "segments", type: "line", source: "segments",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["case", ["boolean", ["feature-state", "hover"], false], HOVER_GOLD, "#6b4f36"],
                 "line-width": w(1.6, 3, 5) } }, firstLabel);
      // the selected trail again, on top of the others and SELECT_WIDER times as thick
      map.addLayer({ id: "trail-sel", type: "line", source: "trails", filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#6b4f36", "line-width": w(2, 3.75, 6.25) } }, firstLabel);
      map.addLayer({ id: "segments-hit", type: "line", source: "segments",
        paint: { "line-color": "#000", "line-opacity": 0, "line-width": 16 } });
      CHUNK_LAYERS.forEach(({ id, min, max, soft }) => {
        const zoom = { minzoom: min, ...(max ? { maxzoom: max } : {}) };
        if (soft) {
          map.addLayer({ id, type: "line", source: "chunks", "source-layer": id, ...zoom,
            layout: { "line-cap": "butt", "line-join": "round", visibility: "none" },
            paint: { "line-width": w(2.4, 4, 9) } }, firstLabel);
          return;
        }
        map.addLayer({ id: `${id}-casing`, type: "line", source: "chunks", "source-layer": id, ...zoom,
          // round ends: neighbouring 5 m pieces overlap slightly, so bends
          // and joints close up instead of showing wedge-shaped gaps
          layout: { "line-cap": "round", "line-join": "round", visibility: "none" },
          paint: { "line-color": "#4a4338", "line-width": w(3.4, 5.4, 10.8) } }, firstLabel);
        map.addLayer({ id, type: "line", source: "chunks", "source-layer": id, ...zoom,
          layout: { "line-cap": "round", "line-join": "round", visibility: "none" },
          paint: { "line-width": w(2.4, 4, 9) } }, firstLabel);
      });
      // Data explore "Surface type": a row of dots down the middle of every segment
      // whose surface is NOT firm and stable (or has nothing recorded), on top of the
      // slope colors so both read together. One answer per segment, so the dots follow
      // the whole segment line. Each dot is a drawn circle placed along the line (a
      // dashed line turns its dots into lozenges when the line is thin).
      {
        const px = 48, cv = Object.assign(document.createElement("canvas"), { width: px, height: px }), cx = cv.getContext("2d");
        cx.fillStyle = "#6b4f36"; cx.beginPath(); cx.arc(px / 2, px / 2, px / 2 - 2, 0, Math.PI * 2); cx.fill();
        map.addImage("surface-dot", cx.getImageData(0, 0, px, px), { pixelRatio: px / 2 });   // 2 px across at size 1: kept small, as the engine will not space symbols closer than their size-1 width allows
      }
      map.addLayer({ id: "surface-dots", type: "symbol", source: "segments", minzoom: OVERVIEW_BELOW,
        filter: ["!=", ["get", "firm"], 1],
        layout: { "symbol-placement": "line", "icon-image": "surface-dot", visibility: "none",
                  // spacing is set per whole zoom level and stretches up to 2x on the way to the next one
                  "symbol-spacing": ["interpolate", ["linear"], ["zoom"], 11, 7, 13, 9, 17, 14],
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 1.2, 13, 1.5, 17, 2.3],
                  "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-padding": 0 } });
      // Which way the open trail is walked: arrowheads beside its line, pointing from
      // Start to End, in the same order as the elevation profile (see applyTrailEnds).
      // They sit to the right of the direction walked, off the slope colors, so a
      // stretch walked out and back shows an arrow on each side.
      {
        const px = 64, cv = Object.assign(document.createElement("canvas"), { width: px, height: px }), cx = cv.getContext("2d");
        cx.beginPath(); cx.moveTo(14, 12); cx.lineTo(54, 32); cx.lineTo(14, 52); cx.lineTo(24, 32); cx.closePath();
        cx.lineJoin = "round"; cx.lineWidth = 9; cx.strokeStyle = "#fff"; cx.stroke();
        cx.fillStyle = "#2f4a23"; cx.fill();
        map.addImage("walk-arrow", cx.getImageData(0, 0, px, px), { pixelRatio: 4 });
      }
      map.addSource("walk-dir", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({ id: "walk-dir", type: "symbol", source: "walk-dir",
        layout: { "symbol-placement": "line", "icon-image": "walk-arrow", "symbol-spacing": WALK_ARROW_EVERY_PX,
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 12, 0.69, 16, 0.875],
                  "icon-offset": [0, 17], "icon-rotation-alignment": "map",
                  "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-padding": 0 } });
      await addIcons();
      // overview only: park names, the largest labels on the first view; click one to go to that park
      map.addSource("park-labels", { type: "geojson", data: data.parkLabels });
      map.addLayer({ id: "park-names", type: "symbol", source: "park-labels", maxzoom: OVERVIEW_BELOW,
        layout: { "text-field": ["get", "name"], "text-font": ["Candara Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 6, 14, 10, 18],
                  "text-max-width": 7, "text-line-height": 1.05, "text-offset": [0, 0.8], "text-anchor": "top", "text-allow-overlap": true },
        paint: { "text-color": "#2f4a2c", "text-halo-color": "#fbfaf7", "text-halo-width": 2 } });
      map.on("click", "park-names", (e) => setPark(e.features[0].properties.name));
      map.on("mouseenter", "park-names", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "park-names", () => { map.getCanvas().style.cursor = ""; });
      // park facilities: small NPS symbols, under the barrier photos; where
      // they crowd, parking and trailheads are kept first
      map.addSource("places", { type: "geojson", data: data.places });
      // parking, visitor contact / offices and campgrounds show first, with a
      // name; every other facility waits until PLACES_ALL_FROM
      map.addLayer({ id: "places", type: "symbol", source: "places", minzoom: 12,
        filter: ["step", ["zoom"], ["==", ["get", "major"], true], PLACES_ALL_FROM, ["!=", ["get", "icon"], "water"], PLACES_WATER_FROM, true],
        layout: { "icon-image": ["concat", "nps-", ["get", "icon"]], "icon-padding": 1, "symbol-sort-key": ["get", "rank"],
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 12, 0.5, 15, 0.68, 18, 0.9],
                  // no names until well zoomed in, then only on parking, visitor contact / offices and campgrounds
                  "text-field": ["step", ["zoom"], "", PLACES_LABEL_FROM, ["case", ["get", "major"], PLACE_NAME, ""]],
                  "text-font": ["Calibri Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 12, 10.5, 17, 12.5],
                  "text-anchor": "left", "text-offset": [0.85, 0], "text-max-width": 9, "text-optional": true },
        paint: { "icon-opacity": 1, "text-color": "#6b4f36", "text-halo-color": "rgba(251,250,247,0.92)", "text-halo-width": 1.4 } });
      // Data explore: readout for the 5 m section under the pointer
      map.on("mousemove", hoverReadout);
      $("#hover-btn").addEventListener("click", () => { state.hover = !state.hover; syncHoverBtn(); });
      map.getCanvas().addEventListener("mouseleave", () => { $("#hover-card").hidden = true; hoverRing?.remove(); });
      map.on("click", "places", (e) => placePopup(data.places.features[e.features[0].properties.idx]));
      map.on("mouseenter", "places", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "places", () => { map.getCanvas().style.cursor = ""; });
      // the barrier under the pointer: a gold glow behind its symbol, the trail hover's colour
      map.addLayer({ id: "photo-hover", type: "circle", source: "photos", minzoom: OVERVIEW_BELOW, filter: ["==", ["get", "idx"], -1],
        paint: { "circle-color": HOVER_GOLD, "circle-opacity": 0.8, "circle-blur": 0.35,
                 "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 8, 13, 12, 16, 16] } });
      map.addLayer({ id: "photos", type: "symbol", source: "photos", minzoom: OVERVIEW_BELOW,
        layout: { "icon-image": ["concat", "b-", ["get", "icon"]], "icon-allow-overlap": true,
                  "icon-size": ["interpolate", ["linear"], ["zoom"], 9, 0.27, 13, 0.42, 16, 0.585],
                  visibility: "none" } });

      // every trail line can be clicked, colored or not: the open trail gives the section under
      // the click, any other trail opens its own page. Pointing at a trail lights up the one a
      // click would open.
      const underPointer = (e) => (map.queryRenderedFeatures(e.point, { layers: ["photos"] }).length ? [] : trailsOnSegment(e.features[0].properties.seg_id));
      map.on("mousemove", "segments-hit", (e) => {
        const ids = underPointer(e);
        map.getCanvas().style.cursor = ids.length ? "pointer" : "";
        highlight(ids.includes(state.trailId) ? state.trailId : ids[0] || state.trailId);
      });
      map.on("mouseleave", "segments-hit", () => { map.getCanvas().style.cursor = ""; highlight(state.trailId); });
      map.on("click", "segments-hit", (e) => {
        const ids = underPointer(e);
        if (!ids.length) return;
        if (ids.includes(state.trailId)) chunkPopup(e.lngLat);
        else if (ids.length === 1) selectTrail(ids[0], true);
        else trailChoice(ids, e.lngLat);
      });
      // hover: a small preview; click: the full popup
      const preview = new maplibregl.Popup({ closeButton: false, closeOnClick: false, maxWidth: "230px", offset: 14, className: "mini photo-mini" });
      map.on("mousemove", "photos", (e) => {
        const f = data.photos.features[e.features[0].properties.idx], p = f.properties;
        if (preview._idx === p.idx && preview.isOpen()) return;
        preview._idx = p.idx;
        map.setFilter("photo-hover", ["==", ["get", "idx"], p.idx]);
        // the full popup, condensed: the same tinted header, then the photo
        preview.setLngLat(f.geometry.coordinates).setHTML(`<div class="mini-photo">${photoHead(p, true)}
          <img src="data/photos/thumb/${encodeURIComponent(p.file)}" alt=""></div>`).addTo(map);
      });
      map.on("mouseleave", "photos", () => { preview.remove(); map.setFilter("photo-hover", ["==", ["get", "idx"], -1]); });
      map.on("click", "photos", (e) => { preview.remove(); photoPopup(data.photos.features[e.features[0].properties.idx]); });
      ["photos"].forEach((id) => {
        map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
        map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
      });
      applyMode();
      map.on("moveend", parkFromView);
      onMapReady();
    });
  }

  const METRIC_NAME = { grade: "Running slope", xslope: "Cross slope" };
  // "Show trail width by line thickness": six classes at these breakpoints
  // (inches); a section with no width measured keeps the normal thickness
  const WIDTH_BREAKS = [24, 32, 36, 42, 60];
  const WIDTH_STEPS = [0.4, 0.62, 0.84, 1.05, 1.35, 1.85];
  const WIDTH_FACTOR = (() => {
    const st = ["step", ["get", "w"], WIDTH_STEPS[0]];
    WIDTH_BREAKS.forEach((b, i) => st.push(b, WIDTH_STEPS[i + 1]));
    return ["case", ["has", "w"], st, 1];
  })();
  // trail drawing values, one set for the widest view (zoom 9) and one for the
  // closest (zoom 17), blended in between (the local developer panel edits these)
  const Z_FAR = 9, Z_NEAR = 17;
  const TUNE_BASE = { slope: 0.75, casing: 1.4, casingColor: "#4a4338", trail: 2, trailColor: "#6b4f36", icon: 1 };
  const TUNE = { far: { ...TUNE_BASE }, near: { ...TUNE_BASE } };
  const tuneAt = (key, z) => TUNE.far[key] + (TUNE.near[key] - TUNE.far[key]) * Math.min(Math.max((z - Z_FAR) / (Z_NEAR - Z_FAR), 0), 1);
  const tuneColor = (key, wrap = (c) => c) => (TUNE.far[key] === TUNE.near[key] && wrap(1) === 1 ? TUNE.far[key]
    : ["interpolate", ["linear"], ["zoom"], Z_FAR, wrap(TUNE.far[key]), Z_NEAR, wrap(TUNE.near[key])]);
  // the plain trail line's width at a map zoom (px)
  const TRAIL_W = { 11: 2.75, 13: 3.6, 17: 6 };
  const trailW = (z) => TRAIL_W[z] * tuneAt("trail", z);
  // The trail width key shows the map's own lines: the same thickness in pixels as each width
  // class has at the zoom on show (the map blends between zooms 11, 13 and 17 and holds the
  // ends), the same dark outline, and the same inside share. Redrawn as the map zooms.
  const widthPxAt = (z) => { const zc = Math.min(Math.max(z, 11), 17), [a, b] = zc <= 13 ? [11, 13] : [13, 17];
    return trailW(a) + (trailW(b) - trailW(a)) * (zc - a) / (b - a); };
  const slopeShareAt = (z) => { const zc = Math.min(Math.max(z, 11), 17), [a, b] = zc <= 13 ? [11, 13] : [13, 17];
    const at = (q) => Math.min(tuneAt("slope", q), 0.95); return at(a) + (at(b) - at(a)) * (zc - a) / (b - a); };
  function syncWidthKey() {
    const bar = $(".sizebar");
    if (!bar || !map) return;
    const z = map.getZoom(), base = widthPxAt(z), share = slopeShareAt(z);
    $$("i", bar).forEach((el, i) => {
      const outer = base * WIDTH_STEPS[i], inner = Math.max(Math.min(outer * share, outer - 1), 0.6);
      el.style.height = `${outer.toFixed(2)}px`;
      el.style.borderWidth = `${(Math.max(outer - inner, 0) / 2).toFixed(2)}px 0`;
      // inside: the tan of the plain width view, or a mid colour of the measure the map is coloured by
      el.style.background = state.noColor ? PLAIN_TAN : (data.meta[state.metric]?.colors?.[2] || PLAIN_TAN);
    });
  }
  // Summary: pointing at a trail turns it gold; the chosen trail gets a see-through
  // gold glow and is drawn SELECT_WIDER times as thick as the others
  const HOVER_GOLD = "#c8961a", SELECT_GOLD = "#f2c12e", SELECT_WIDER = 1.25;
  // accessibility check colours: the two "meets" classes are one hue, dark and light; "neither" differs in hue too
  const CHECK = { route: "#1c7c74", trail: "#8fd3c4", fail: "#e2572b", unknown: "#bdb8ab" };
  // the four classes, best first (tile value `ok`: 2 route, 1 trail, 0 neither, -1 unknown)
  const CHECK_KEY = [["route", "Meets ABA accessible route"], ["trail", "Meets ODA trail"],
    ["fail", "Meets neither"], ["unknown", "Not enough data"]];
  const PLAIN_TAN = "#dba869";   // Data explore, no slope color: inside of the trail line
  // Data explore, Trails group: the views (each colors the same trail lines its own way)
  const TRAIL_VIEWS = [["tai", "Measurements", "Running slope, cross slope, width and surface, from the TAI survey"],
    ["check", "Accessibility Standards", "Which sections meet ABA, ODA or neither"],
    ["filter", "Limits", "Each section is marked as meeting every limit you set, or as over one."]];
  // "Meets my limits": one limit each for running slope, cross slope and width, and whether the
  // surface must be firm and stable. A section meets them all, is over at least one, or cannot
  // be judged because a measurement it needs is missing. `prop` is the map data's name for the
  // measure; `over` says when a value breaks the limit.
  const LIMITS = [
    { id: "grade", prop: "grade", icon: "grade", max: 30, say: "Slope no steeper than", over: (v, l) => v > l },
    { id: "xslope", prop: "xslope", icon: "xslope", max: 20, say: "Cross slope no more than", over: (v, l) => v > l },
    // width is tested on the minimum width (map tiles: "wm"), as the Standards are
    { id: "width", prop: "wm", icon: "width", max: 60, say: "Minimum width at least", over: (v, l) => v < l }];
  // a section's minimum width, whichever way the section was read (a section file, or the map lookup)
  const minWidth = (c) => c.width_min ?? c.widthMin ?? null;
  // the same three colours as the Accessibility Standards view, so both views read alike
  // "Meets every limit" takes the colour of the standard the limits start from: the ABA route's
  // dark teal, or the ODA trail's light teal. Custom limits belong to neither standard, so as soon
  // as a limit is moved what passes turns white (what is over stays red).
  const LIMIT_COLOR = { get pass() { const k = state.flt?.preset; return k === "oda" ? CHECK.trail : k === "aba" ? CHECK.route : "#ffffff"; },
    get passInk() { return state.flt?.preset === "aba" ? "#fff" : "#16302c"; },
    // a white chip or swatch needs an edge to be seen on a pale panel
    get passEdge() { return state.flt?.preset === "own" ? ";box-shadow:inset 0 0 0 1px #8d877a" : ""; },
    fail: CHECK.fail, unknown: CHECK.unknown };
  // starting points: the per-section limits of the two standards (from the data's own settings)
  const limPresets = () => { const c = data.meta.check; return !c ? {} : {
    aba: { name: "ABA", grade: c.route.grade_max, xslope: c.route.xslope_max, width: c.route.width_min, firm: true,
      about: "The ABA accessible route limits, tested section by section on running slope, cross slope, minimum width and surface." },
    oda: { name: "ODA", grade: c.trail.grade_max, xslope: c.trail.xslope_max, width: c.trail.width_min, firm: true,
      about: "The ODA trail limits. The standard also limits how long a steep stretch may run, which this view does not test; the Standards tab does." } }; };
  const limDefault = () => { const p = limPresets().aba;
    return p ? { preset: "aba", grade: p.grade, xslope: p.xslope, width: p.width, firm: !noSurface } : { preset: "own", grade: 8, xslope: 5, width: 36, firm: true }; };
  // a limit as typed and shown: percent for the slopes; inches for width, or centimetres when the
  // site is set to metric (the limit itself is always kept in inches)
  const limShown = (id) => (id === "width" ? Math.round(state.flt.width * (metric() ? 2.54 : 1)) : +(+state.flt[id]).toFixed(2));
  const limKept = (id, typed) => (id === "width" && metric() ? typed / 2.54 : typed);
  const limUnit = (id) => (id === "width" ? widthUnit() : "%");
  // the map color of a section under the limits on show
  const limExpr = () => { const L = state.flt;
    const has = (m) => [">=", ["coalesce", ["get", m.prop], -1], 0];
    const firmIs = (want) => ["in", ["get", "seg_id"], ["literal", data.segments.features.filter((f) => f.properties.firm === want).map((f) => f.properties.seg_id)]];
    const over = ["any", ...LIMITS.map((m) => ["all", has(m), [m.id === "width" ? "<" : ">", ["coalesce", ["get", m.prop], 0], L[m.id]]]), ...(L.firm ? [firmIs(0)] : [])];
    const missing = ["any", ...LIMITS.map((m) => ["!", has(m)]), ...(L.firm ? [firmIs(-1)] : [])];
    return ["case", over, LIMIT_COLOR.fail, missing, LIMIT_COLOR.unknown, LIMIT_COLOR.pass]; };
  // how much of the level on show meets the limits, and how much each limit rules out: worked
  // out from the sections of every trail in view, each section counted once
  // one section against the limits on show: within them all, over one (and which), or not judged
  // because a reading is missing (the same test the map colours by)
  function limJudge(c, L) {
    const v = { grade: c.grade, xslope: c.xslope, width: minWidth(c) }, names = { grade: "running slope", xslope: "cross slope", width: "width" };
    const over = LIMITS.filter((m) => has(v[m.id]) && m.over(v[m.id], L[m.id])).map((m) => names[m.id]).concat(L.firm && c.firm != null && !c.firm ? ["surface"] : []);
    const miss = LIMITS.some((m) => !has(v[m.id])) || (L.firm && c.firm == null);
    return { over, state: over.length ? "fail" : miss ? "unknown" : "pass" };
  }
  const limName = () => ({ aba: "ABA limits", oda: "ODA limits" }[state.flt?.preset] || "Custom limits");
  let limRun = 0;
  async function limStats() {
    const run = ++limRun, L = state.flt, t = curTrail();
    const trails = t ? [t] : data.trails.filter((x) => !state.park || x.park === state.park);
    let all;
    try { all = await Promise.all(trails.map((x) => trailSections(x.id))); } catch (e) { return; }
    if (run !== limRun || !$("#lim-result")) return;
    const seen = new Set(), out = { grade: 0, xslope: 0, width: 0, firm: 0 };
    let total = 0, pass = 0, unknown = 0;
    all.forEach((s) => s.sections.forEach((c) => {
      const k = `${c.lng},${c.lat}`;
      if (seen.has(k)) return;
      seen.add(k); total += c.len_ft;
      const v = { grade: c.grade, xslope: c.xslope, width: minWidth(c) };
      let fail = false, miss = false;
      LIMITS.forEach((m) => { if (!has(v[m.id])) miss = true; else if (m.over(v[m.id], L[m.id])) { fail = true; out[m.id] += c.len_ft; } });
      if (L.firm) { if (c.firm == null) miss = true; else if (!c.firm) { fail = true; out.firm += c.len_ft; } }
      if (fail) return;
      if (miss) unknown += c.len_ft; else pass += c.len_ft;
    }));
    const n = LIMITS.length + (L.firm ? 1 : 0);
    // Where less than the whole length meets the limits but the two lengths would read the same
    // ("1.2 mi of 1.2 mi"), both are given more exactly, down to the foot or metre if need be,
    // so the difference shows; and the share never rounds up to 100% unless it is all of it.
    let a = span(pass), b = span(total);
    if (pass < total && plain(a) === plain(b)) {
      const two = (ft) => (metric() ? `${(ft * 0.3048 / 1000).toFixed(2)} <small>km</small>` : `${(ft / 5280).toFixed(2)} <small>mi</small>`);
      const one = (ft) => (metric() ? `${Math.round(ft * 0.3048).toLocaleString()} <small>m</small>` : `${Math.round(ft).toLocaleString()} <small>ft</small>`);
      [a, b] = two(pass) !== two(total) ? [two(pass), two(total)] : [one(pass), one(total)];
    }
    const pc = pass < total && share(pass, total) === "100%" ? ">99%" : share(pass, total);
    $("#lim-result").innerHTML = `<b>${a}</b> of ${b} meets all ${n} limits <span class="pct">(${pc})</span>`;
    [...LIMITS.map((m) => m.id), "firm"].forEach((id) => { const el = $(`#lim-out-${id}`);
      if (el) el.textContent = id === "firm" && !L.firm ? "not applied" : out[id] ? `rules out ${plain(span(out[id]))}` : "rules out nothing"; });
  }
  const filterOn = () => state.mode === "explore" && state.filterView && !!state.flt;
  const SUMMARY_TRAIL = 0.6;   // share of that width used for the brown line in Summary
  // slope lines: the dark outline is exactly as wide as the plain trail line
  // (times the width class when "width by thickness" is on); the colour sits
  // inside it at the "slope" share of that width, leaving at least half a
  // pixel of outline each side
  const lineWidth = (a, b, c, withCasing = false) => {
    const at = (z) => {
      // Filtered view: one thickness everywhere; the color alone carries the measures
      const outer = filterOn() ? trailW(z)
        : state.widthBySize && state.mode === "explore" ? ["*", trailW(z), WIDTH_FACTOR] : trailW(z);
      const share = Math.min(tuneAt("slope", z), 0.95);
      return withCasing ? outer : ["max", ["min", ["*", outer, share], ["-", outer, 1]], 0.6];
    };
    return ["interpolate", ["linear"], ["zoom"], 11, at(11), 13, at(13), 17, at(17)];
  };

  // the brown trail line. Under the slope colours it must stay narrower than
  // the narrowest slope line, or it shows beside it as a second, uneven
  // outline; the dark casing is then the only outline, the same thickness
  // everywhere, following the line as its width changes.
  function trailLineWidth() {
    const under = state.mode === "explore" && (state.showTrails || state.check || state.filterView);
    // Summary draws the plain trail thinner than the outlined slope lines of Data explore
    const k = !under ? SUMMARY_TRAIL : (!filterOn() && state.widthBySize ? WIDTH_STEPS[0] : 1) * 0.6;
    map.setPaintProperty("segments", "line-width", ["interpolate", ["linear"], ["zoom"],
      // hairline on the first, statewide view, thickening on the way in to a park
      6, 0.7, 8.5, 1.3, 11, trailW(11) * k, 13, trailW(13) * k, 17, trailW(17) * k]);
    const ks = SUMMARY_TRAIL * SELECT_WIDER;
    if (map.getLayer("trail-sel")) map.setPaintProperty("trail-sel", "line-width", ["interpolate", ["linear"], ["zoom"],
      6, 0.7 * SELECT_WIDER, 8.5, 1.3 * SELECT_WIDER, 11, trailW(11) * ks, 13, trailW(13) * ks, 17, trailW(17) * ks]);
  }

  // Summary: the trail whose sections are coloured pass / fail (the chosen one, when its check is on)
  const checkedTrail = () => (state.mode === "summary" && state.trailCheck && state.trailId
    && data.trailById.get(state.trailId)?.check ? data.trailById.get(state.trailId) : null);
  // is the pass / fail colouring on the map right now, in either mode
  const checkShown = () => (state.mode === "explore" ? state.check : !!checkedTrail());

  function applyChunkStyle() {
    if (!map?.getLayer("chunks")) return;
    trailLineWidth();
    const m = data.meta[state.metric];
    const mine = checkedTrail();
    const check = checkShown();
    if (state.mode === "explore" && state.filterView) state.flt ||= limDefault();
    const filt = filterOn();
    const on = !!mine || (state.mode === "explore" && (state.showTrails || check || filt));
    const plain = state.mode === "explore" && state.noColor && !check;   // "Colored by: None"
    // no slope color: with trail width or surface type on, the inside of the line is a
    // light tan, so the brown surface dots and the dark outline both show against it
    const plainColor = state.widthBySize || state.showSurface ? PLAIN_TAN : tuneColor("trailColor");
    const key = state.metric === "grade" ? "gb" : "xb";
    const val = state.metric === "grade" ? "grade" : "xslope";
    const ramp = ["interpolate", ["linear"], ["coalesce", ["get", val], 0], 0, m.colors[0]];
    m.edges.forEach((e, i) => ramp.push(e, m.colors[i + 1]));
    const soft = ["interpolate", ["linear"], ["get", `${key}f`]];
    m.colors.forEach((c, i) => soft.push(i, c));
    const fMeasured = ["all", ["in", ["get", key], ["literal", [...state.bins]]],
      [">=", ["coalesce", ["get", val], -1], state.lo],
      // the top of the slider means "and anything steeper"
      ...(state.hi < 30 ? [["<=", ["coalesce", ["get", val], 9999], state.hi]] : [])];
    // A section with no reading for the measure on show (mostly the short leftover piece at the
    // end of a segment, too short for a slope) is still part of the trail: it is drawn in the
    // "not enough data" grey, so the line runs unbroken to its true end, where the End dot sits.
    // (Only while every range is on show; narrowed to some ranges, it is left out like the rest.)
    const wide = state.lo <= 0 && state.hi >= 30 && state.bins.size >= m.labels.length;
    const f = wide ? ["any", ["==", ["get", key], -1], fMeasured] : fMeasured;
    const noData = (expr) => ["case", ["==", ["get", key], -1], CHECK.unknown, expr];
    // accessibility check: every section is pass, fail or "not enough measurements";
    // picking reasons narrows the map to sections failing for one of them
    const passFail = ["match", ["coalesce", ["get", noSurface ? "ok_ns" : "ok"], -1], 2, CHECK.route, 1, CHECK.trail, 0, CHECK.fail, CHECK.unknown];
    const why = mine ? state.trailWhy : state.checkWhy;
    const whyKeys = [...why].filter((k) => !(noSurface && k === "fs")).map((k) => (noSurface && k === "fi" ? "fi_ns" : k));
    const fWhy = whyKeys.length ? ["any", ...whyKeys.map((k) => ["==", ["get", k], 1])] : null;
    // in Summary only the chosen trail's own segments are coloured
    const fMine = mine && ["in", ["get", "seg_id"], ["literal", mine.seg_ids]];
    const fCheck = fMine && fWhy ? ["all", fMine, fWhy] : fMine || fWhy;
    // "Meets my limits": strong where a section meets every limit, pale where it is over one,
    // grey where a measurement it needs is missing
    const filtFill = filt ? limExpr() : null;
    // with a trail open, only its own sections are colored; the other trails stay plain lines
    const open = curTrail();
    const fOpen = open ? ["in", ["get", "seg_id"], ["literal", open.seg_ids]] : null;
    const both = (x) => (fOpen && x ? ["all", fOpen, x] : fOpen || x);
    // From which zoom the sections themselves are drawn, in place of the blended pieces:
    //   standards and limits (each section is judged): zoom 11, wherever sections show at all, so a result is never a blend
    //   measurements: zoom 14 (below that the blended colours read better than specks)
    const exactFrom = check || filt ? SECTIONS_FROM_JUDGED : SECTIONS_FROM;
    CHUNK_LAYERS.forEach(({ id, min, max, blend, soft: isSoft }) => {
      if (!isSoft) {
        const lo = blend ? min : exactFrom, hi = blend ? Math.min(max, exactFrom) : 24;
        const range = lo < hi ? [lo, hi] : [24, 24];             // a blended level the sections have taken over is not drawn
        [id, `${id}-casing`].forEach((l) => map.setLayerZoomRange(l, range[0], range[1]));
      }
      map.setLayoutProperty(id, "visibility", on && !((check || plain || filt) && isSoft) ? "visible" : "none");
      map.setPaintProperty(id, "line-color", check ? passFail : filt ? filtFill : plain ? plainColor : isSoft ? noData(soft) : blend ? noData(ramp) : noData(colorExpr(key, m.colors)));
      map.setPaintProperty(id, "line-width", lineWidth(2.4, 4, 9));
      map.setFilter(id, both(check ? fCheck : filt || plain ? null : f));
      if (isSoft) return;
      map.setLayoutProperty(`${id}-casing`, "visibility", on ? "visible" : "none");
      map.setPaintProperty(`${id}-casing`, "line-width", lineWidth(2.4, 4, 9, true));
      map.setPaintProperty(`${id}-casing`, "line-color", tuneColor("casingColor"));
      map.setFilter(`${id}-casing`, both(check ? fCheck : filt || plain ? null : f));
    });
    if (map.getLayer("surface-dots")) {
      map.setLayoutProperty("surface-dots", "visibility",
        state.mode === "explore" && !filt && state.showTrails && state.showSurface ? "visible" : "none");
      // dots on what is not firm and stable (the Filtered view has no dots: surface is one of its ink layers)
      map.setFilter("surface-dots", both(["!=", ["get", "firm"], 1]));
    }
    applyPhotoLayer();
    syncHoverBtn();
  }

  // photos on a trail: taken on one of its segments, or filed under its name
  function trailPhotos(t) {
    const segs = new Set(t.seg_ids);
    return data.photos.features.filter(({ properties: p }) => p.park === t.park
      && (p.trail === t.trail || segs.has(p.seg_id)));
  }

  const shownTrailPhotos = (t) => trailPhotos(t).filter(({ properties: p }) =>
    !state.trailSel.size || state.trailSel.has(p.icon) === (state.trailMode === "show"));

  function applyPhotoLayer() {
    if (!map?.getLayer("photos")) return;
    if (map.getLayer("places")) map.setLayoutProperty("places", "visibility", state.showPlaces ? "visible" : "none");
    if (state.mode === "explore") {
      map.setLayoutProperty("photos", "visibility", "visible");
      const kinds = ["in", ["get", "icon"], ["literal", [...visibleBarriers()]]], open = curTrail();
      map.setFilter("photos", open ? ["all", kinds, ["in", ["get", "idx"], ["literal", trailPhotos(open).map((f) => f.properties.idx)]]] : kinds);
      return;
    }
    const t = state.trailId && data.trailById.get(state.trailId);
    // Summary: every barrier photo until a trail is chosen, then that trail's own
    map.setLayoutProperty("photos", "visibility", "visible");
    map.setFilter("photos", t ? ["in", ["get", "idx"], ["literal", shownTrailPhotos(t).map((f) => f.properties.idx)]] : null);
  }

  function applyMode() {
    if (!map?.getLayer("chunks")) return;
    const explore = state.mode === "explore";
    // the brown trail line stays at full strength under the slope colours, so
    // any section a filter hides still shows as plain trail
    map.setPaintProperty("segments", "line-opacity", 1);
    const hoverOr = (c) => ["case", ["boolean", ["feature-state", "hover"], false], HOVER_GOLD, c];
    map.setPaintProperty("segments", "line-color", ["interpolate", ["linear"], ["zoom"], Z_FAR, hoverOr(TUNE.far.trailColor), Z_NEAR, hoverOr(TUNE.near.trailColor)]);
    trailLineWidth();
    map.setLayoutProperty("photos", "icon-size", ["interpolate", ["linear"], ["zoom"],
      9, 0.27 * tuneAt("icon", 9), 13, 0.42 * tuneAt("icon", 13), 16, 0.585 * tuneAt("icon", 16)]);
    map.setLayoutProperty("segments-hit", "visibility", "visible");
    map.setLayoutProperty("trail-hi", "visibility", "visible");
    map.setLayoutProperty("trail-sel", "visibility", "visible");
    map.setPaintProperty("trail-sel", "line-color", tuneColor("trailColor"));
    popup.remove();
    applyChunkStyle();
  }

  // ---------- popups ----------
  const row = (label, value) => `<tr><th scope="row">${label}</th><td>${value}</td></tr>`;
  const chip = (v, metric = "grade") => {
    if (!has(v)) return "not enough data";
    const m = data.meta[metric];
    const i = m.edges.filter((e) => v >= e).length;
    return `<span class="chip" style="background:${m.colors[i]}">${Number(v).toFixed(0)}%</span>`;
  };

  // The same sections, icons and wording as the trail profile sheets.
  const TAI = {
    info: ["trail_length", "Trail Accessibility Information", ""],
    xslope: ["xslope", "Cross Slope (Percent)", "The sideways tilt of the trail"],
    width: ["width", "Trail Width (inches)", "Usable width of the trail surface"],
    surface: ["surface", "Surface", "What the trail is made of"],
    grade: ["grade", "Running Slope or Grade (Percent)", "Steepness along the trail"],
    profile: ["elevation_profile", "Elevation Profile", "Showing running slope and elevation by distance"],
    obstacles: ["obstacle", "Tread Obstacles & Barriers", ""],
  };
  const sec = (key, body) => {
    const [icon, title, desc] = TAI[key];
    return `<section class="tai"><h3 class="tai-h"><img src="icons/${icon}.png" alt="" width="22" height="22">
      <span>${metric() ? title.replace("(inches)", "(centimeters)") : title}</span>${desc ? `<i>${desc}</i>` : ""}</h3><div class="tai-b">${body}</div></section>`;
  };
  const tbl = (rows) => `<table class="stats">${rows}</table>`;
  const inches = (v) => (has(v) ? `${widthTxt(v)} <small>${widthUnit()}</small>` : "not enough data");
  // o: a trail or a segment
  function taiSections(o, { popup = false } = {}) {
    const len = has(o.length_mi) ? dist(o.length_mi, o.length_mi < 0.5 ? 2 : 1)
      : "not enough data";
    return (popup ? "" : sec("info", tbl(row("Length", len)
        + (has(o.gain_ft) ? row("Elevation Gain", elev(o.gain_ft))
          + row("Elevation Loss", elev(o.loss_ft)) : ""))))
      + sec("xslope", tbl(row("<b>Typical</b> cross slope", chip(o.xslope_typ, "xslope")) + row("<b>Maximum</b> cross slope", chip(o.xslope_max, "xslope"))))
      + sec("width", tbl(row("Typical width", inches(o.width_typ)) + row("Minimum width", inches(o.width_min))))
      // a segment carries one firm-and-stable result (a trail does not: its segments can differ);
      // say whether the surveyor answered or the surface type decided
      + sec("surface", tbl((o.firm == null ? "" : row("Firm and stable", `<span class="txt">${o.firm < 0 ? "Not recorded"
          : `${o.firm ? "Yes" : "No"} <small>(${o.firm_stable ? "surveyed" : "by surface type"})</small>`}</span>`))
        + row("Trail Surface Types", `<span class="txt">${esc(o.surfaces || o.surface || "not recorded")}</span>`)))
      + sec("grade", tbl(row("<b>Typical</b> grade", chip(o.grade_typ)) + row("<b>Maximum</b> grade", chip(o.grade_max))));
  }

  function segmentPopup(p, lngLat) {
    const names = typeof p.trails === "string" ? JSON.parse(p.trails) : p.trails;
    const el = document.createElement("div");
    el.className = "pop";
    el.innerHTML = `<header class="pop-head"><span class="eyebrow">${esc(p.park)} &middot; segment ${p.seg_id}</span>
      <h3>${esc(p.trail)} <span class="len">${plain(dist(p.length_mi, 2))}</span></h3>
      <div class="part-of"><span class="eyebrow">Part of:</span><div class="trail-tags"></div></div></header>
      <div class="pop-body">${taiSections(p, { popup: true })}</div>`;
    const tags = $(".trail-tags", el);
    names.forEach((n) => {
      const t = data.trailByName.get(`${p.park}|${n}`);
      const b = document.createElement(t ? "button" : "span");
      b.className = `tag${t ? "" : " grey"}`;
      b.textContent = n;
      if (t) b.addEventListener("click", () => { popup.remove(); selectTrail(t.id, true); });
      tags.append(b);
    });
    popup.options.anchor = undefined;
    popup.setLngLat(lngLat).setDOMContent(el).addTo(map);
  }

  // A click always reports the real 5 m section under it, at any zoom: the
  // blended colours are for looking, never for reading values.
  // Width is surveyed once per segment, as two numbers: the typical width and the narrowest.
  // Every section carries its segment's typical width; this finds the narrowest that goes
  // with it, from the segment the section lies on. null where none was recorded. segIds:
  // the segments it may belong to (a trail's own), so that a section beside a junction is
  // never given a neighbouring trail's number (or trailName: the same, by the trail's name).
  let segBoxes = null;
  function narrowestAt(lng, lat, segIds, trailName) {
    segBoxes ||= data.segments.features.filter((f) => has(f.properties.width_min)).map((f) => {
      const lines = f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry.coordinates];
      const xs = lines.flat().map((c) => c[0]), ys = lines.flat().map((c) => c[1]);
      return { lines, id: f.properties.seg_id, names: f.properties.trails || [], w: f.properties.width_min, box: [Math.min(...xs) - 2e-4, Math.min(...ys) - 2e-4, Math.max(...xs) + 2e-4, Math.max(...ys) + 2e-4] };
    });
    const kx = Math.cos(lat * Math.PI / 180);
    let best = null, bestD = (1.5e-4) ** 2;       // within about 50 ft of the segment's line
    for (const g of segBoxes) {
      if (lng < g.box[0] || lng > g.box[2] || lat < g.box[1] || lat > g.box[3] || (segIds && !segIds.includes(g.id)) || (trailName && !g.names.includes(trailName))) continue;
      for (const l of g.lines) for (let i = 1; i < l.length; i++) {
        const ax = (l[i - 1][0] - lng) * kx, ay = l[i - 1][1] - lat, bx = (l[i][0] - lng) * kx, by = l[i][1] - lat;
        const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        const d = (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
        if (d < bestD) { bestD = d; best = g.w; }
      }
    }
    return best;
  }
  // a section's two widths as one phrase: "44 in typical, 21 in minimum"
  const bothWidths = (typ, low, tag = (w) => `<small>${w}</small>`) => `${widthTxt(typ)} ${widthUnit()} ${tag("typical")}`
    + (has(low) ? `, ${widthTxt(low)} ${widthUnit()} ${tag("minimum")}` : "");
  let chunkPoints = null;
  async function nearestChunk(lngLat) {
    chunkPoints ||= await fetch("data/chunk_points.json").then((r) => r.json());
    const kx = Math.cos(lngLat.lat * Math.PI / 180);
    let best = null, bestD = Infinity;
    for (const c of chunkPoints.chunks) {
      const dx = (c[0] - lngLat.lng) * kx, dy = c[1] - lngLat.lat, d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = c; }
    }
    return best && { lng: best[0], lat: best[1], grade: best[2], xslope: best[3], trail: chunkPoints.trails[best[4]], width: best[5], widthMin: narrowestAt(best[0], best[1], null, chunkPoints.trails[best[4]]), check: noSurface && best.length > 10 ? best[10] : best[6], xfill: !!best[7],
      surface: best[8] == null ? null : chunkPoints.surfaces?.[best[8]], firm: best[9] == null ? null : !!(best[9] & 1), firmSurveyed: best[9] != null && !!(best[9] & 2) };
  }

  // Data explore: a small readout for the 5 m section under the pointer
  // (running slope, cross slope, trail width), with a ring on that section
  let hoverRing = null, hoverBusy = false;
  // are 5 m sections coloured on the map right now (slope, cross slope or the accessibility check)
  const coloursShown = () => !!checkedTrail() || (state.mode === "explore" && (state.showTrails || state.check || state.filterView));
  // the button is offered only while there is something to read; switching it off clears the card
  function syncHoverBtn() {
    const b = $("#hover-btn");
    b.hidden = !coloursShown();
    b.setAttribute("aria-pressed", String(state.hover));
    if (b.hidden || !state.hover) { $("#hover-card").hidden = true; hoverRing?.remove(); }
  }
  function hoverReadout(e) {
    const box = $("#hover-card");
    const off = () => { box.hidden = true; hoverRing?.remove(); };
    // only when the reader has switched it on with the map's "Hover for values" button
    // then wherever sections are coloured, in either mode
    const mine = checkedTrail(), showCheck = checkShown();
    if (!state.hover || !coloursShown() || map.getZoom() < OVERVIEW_BELOW) return off();
    // Summary: only over the chosen trail's coloured sections
    if (mine && !map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]],
      { layers: CHUNK_LAYERS.filter((l) => !l.soft).map((l) => l.id) }).length) return off();
    if (hoverBusy) return;
    hoverBusy = true;
    requestAnimationFrame(async () => {
      hoverBusy = false;
      const c = await nearestChunk(e.lngLat);
      const at = c && map.project([c.lng, c.lat]);
      if (!c || Math.hypot(at.x - e.point.x, at.y - e.point.y) > 14) return off();
      // a value pill in every row ("NA" where there is no measurement), so the card never changes shape
      const na = '<span class="chip na">NA</span>';
      const why = [[1, "running slope"], [2, "cross slope"], [4, "width"], [16, "surface"]].filter(([b]) => c.check !== 8 && c.check & b).map(([, n]) => n).join(", ");
      // The card reads what the map is drawing. Where the map is coloured by a measure, only the
      // measures switched on in the Data section; where it shows the standards result, all
      // four, as each of them goes into that result.
      // Under "Filter limits" (ABA, ODA or custom) the map draws each section as within or over
      // the limits on show, and the card says the same (see below).
      const lim = filterOn() && !showCheck && !mine ? state.flt : null;
      const all = showCheck || !!mine;
      const on = { grade: all || (!state.noColor && state.metric === "grade"), xslope: all || (!state.noColor && state.metric === "xslope"),
          width: all || state.widthBySize, surface: all || state.showSurface };
      if (lim) {
        // the result first, as the map draws it; under it only the readings that are over their
        // limit (each with the limit it is held to), or the ones not recorded
        const val = { grade: c.grade, xslope: c.xslope, width: minWidth(c) };
        const label = { grade: "Running slope", xslope: "Cross slope", width: "Trail width" };
        const limTxt = (m) => (m.id === "width" ? `minimum ${widthTxt(lim.width)} ${widthUnit()} or wider` : `${+(+lim[m.id]).toFixed(2)}% or less`);
        const overs = LIMITS.filter((m) => has(val[m.id]) && m.over(val[m.id], lim[m.id]));
        const gaps = LIMITS.filter((m) => !has(val[m.id]));
        const firmOver = lim.firm && c.firm === false, firmGap = lim.firm && c.firm == null;
        const fails = overs.length || firmOver;
        const result = fails ? `<span class="chip" style="background:${LIMIT_COLOR.fail};color:#1c1a16">Over a limit</span>`
          : gaps.length || firmGap ? `<span class="chip" style="background:${LIMIT_COLOR.unknown}">Not enough data</span>`
          : `<span class="chip" style="background:${LIMIT_COLOR.pass};color:${LIMIT_COLOR.passInk}${LIMIT_COLOR.passEdge}">Meets every limit</span>`;
        const reading = (m) => (m.id === "width" ? `<span class="txt wpair">${widthTxt(c.width)} ${widthUnit()} <small>typical</small>${has(c.widthMin) ? `<br>${widthTxt(c.widthMin)} ${widthUnit()} <small>minimum</small>` : ""}</span>` : chip(val[m.id], m.id === "xslope" ? "xslope" : undefined));
        const rows = fails
          ? overs.map((m) => row(`${ico(m.icon, 14)}${label[m.id]}`, `${reading(m)}<small class="lim">limit: ${limTxt(m)}</small>`)).join("")
            + (firmOver ? row(`${ico("surface", 14)}Surface`, `<span class="txt">Not firm and stable</span>`) : "")
          : gaps.map((m) => row(`${ico(m.icon, 14)}${label[m.id]}`, na)).join("") + (firmGap ? row(`${ico("surface", 14)}Surface`, na) : "");
        box.innerHTML = `<b>${esc(c.trail)}</b><div class="lim-result">${result}</div>${rows ? `<table class="stats">${rows}</table>` : ""}`;
        box.hidden = false;
        hoverRing ||= new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "hover-ring" }) });
        hoverRing.setLngLat([c.lng, c.lat]).addTo(map);
        return;
      }
      box.innerHTML = `<b>${esc(c.trail)}</b><table class="stats">
        ${on.grade ? row(`${ico("grade", 14)}Running slope`, has(c.grade) ? chip(c.grade) : na) : ""}
        ${on.xslope ? row(`${ico("xslope", 14)}Cross slope`, has(c.xslope) ? chip(c.xslope, "xslope") : na) : ""}
        ${on.width ? row(`${ico("width", 14)}Trail width`, has(c.width) ? `<span class="txt wpair">${widthTxt(c.width)} ${widthUnit()} <small>typical</small>${has(c.widthMin) ? `<br>${widthTxt(c.widthMin)} ${widthUnit()} <small>minimum</small>` : ""}</span>` : na) : ""}
        ${on.surface ? row(`${ico("surface", 14)}Surface`, all ? (c.firm == null ? na : `<span class="txt">${c.firm ? "Firm and stable" : "Not firm and stable"}</span>`)
          : c.surface ? `<span class="txt">${esc(c.surface)}</span>` : na) : ""}
        ${showCheck ? row("Standard", c.check == null ? na : c.check === 0 ? `<span class="chip" style="background:${CHECK.route};color:#fff">Meets ABA route</span>`
          : c.check === 8 ? `<span class="chip" style="background:${CHECK.trail}">Meets ODA trail</span>`
          : `<span class="chip" style="background:${CHECK.fail};color:#1c1a16">Meets neither</span>`) : ""}</table>
        ${showCheck && why ? `<p class="why">Over the trail limit for ${why}</p>` : ""}
        ${showCheck && !why && c.check !== 8 && c.check & 32 ? `<p class="why">Within the limits here, but not connected: ${connectTxt()}</p>` : ""}`;
      box.hidden = false;
      hoverRing ||= new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "hover-ring" }) });
      hoverRing.setLngLat([c.lng, c.lat]).addTo(map);
    });
  }

  const fmtTime = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? esc(iso) : d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  };
  // photos the sheet files under "OTHER" were taken off the mapped trail lines
  const trailName = (p) => (p.trail === "OTHER" ? "Off the mapped trails" : p.trail);
  const parkName = (p) => (p.park === "OTHER" ? "" : p.park);
  const photoAlt = (p) => p.description || `${p.barrier_type || "Field photo"} on ${p.trail}`;

  // a photo's barrier types, each with its symbol: used wherever a photo appears
  const barrierImg = (k, px = 18) => `<img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(barrierIconSvg(BARRIER_ICONS[k] ? k : "none", 44))}" width="${px}" height="${px}" alt="">`;
  const barrierTags = (p) => `<span class="btags">${(p.barrier_types.length ? p.barrier_types : ["No type recorded"])
    .map((b) => `<span class="btag">${barrierImg(b)}${esc(b)}</span>`).join("")}</span>`;

  // The same header in the hover preview, the map popup and the enlarged photo. It takes a tint
  // of the barrier's symbol colour: the symbol(s) on the left, the barrier type(s) as the main
  // line, the trail's name under it (with the park's name, except in the hover preview).
  const photoHead = (p, mini) => `<header class="pop-head photo-head" style="--bc:${ICON_GROUPS[(BARRIER_ICONS[p.icon] || BARRIER_ICONS.none).group]}">
      <span class="ph-icons">${(p.barrier_types.length ? p.barrier_types : [""]).map((b) => barrierImg(b)).join("")}</span>
      <div><span class="ph-types">${esc(p.barrier_types.join(", ") || "No type recorded")}</span>
      <h3>${esc(trailName(p))}${mini ? "" : ` <span class="ph-park">· ${esc(parkName(p))}</span>`}</h3></div></header>`;
  // The two things that can be done with any photo, wherever it is shown: see it on the map
  // (the same target button a trail's heading has) and save the full-size file.
  const photoFile = (p) => `data/photos/full/${encodeURIComponent(p.file)}`;
  const photoSaveBtn = (p, cls = "head-btn") => `<a class="${cls}" href="${photoFile(p)}" download="${esc(p.file)}" title="Download this photo" aria-label="Download this photo: ${esc(photoAlt(p))}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg></a>`;
  const photoMapBtn = (p) => `<button type="button" class="head-btn" data-locate="${p.idx}" title="Show this photo on the map" aria-label="Show this photo on the map: ${esc(photoAlt(p))}"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 2v3.500M12 18.500V22M2 12h3.500M18.500 12H22"/></svg></button>`;
  const photoText = (p) => `${p.permanence ? `<div><span class="tag grey">${esc(p.permanence)}</span></div>` : ""}
      ${p.description ? `<p>${esc(p.description)}</p>` : ""}
      <dl><dt>Taken</dt><dd>${fmtTime(p.taken)}</dd>
      <dt>Location</dt><dd>${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}</dd></dl>
      <p class="photo-save"><a class="btn ghost small dl" href="${photoFile(p)}" download="${esc(p.file)}" aria-label="Download this photo: ${esc(photoAlt(p))}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg>Download photo</a></p>`;

  // a park facility from the state's published points (not part of the survey)
  const npsImg = (k, px = 18) => `<img class="nps" src="icons/nps/${k}.png" width="${px}" height="${px}" alt="">`;
  function placePopup(f) {
    const p = f.properties;
    const el = document.createElement("div");
    el.className = "pop place";
    // one line: symbol and name on the left, where the point comes from on the right
    el.innerHTML = `<header class="pop-head place-head">${npsImg(p.icon, 22)}
      <h3>${esc(p.name || p.kind)}${p.season ? `<small>${esc(p.season)}</small>` : ""}</h3>
      <span class="src">${esc(PROJECT.places.source || "")}</span></header>`;
    popup.options.anchor = undefined;
    popup.setLngLat(f.geometry.coordinates).setDOMContent(el).addTo(map);
  }

  // Stepping through photos from an open one: the photos of the open trail (in the order they
  // are met walking it), or of the park, or all of them, limited to the barrier types on show.
  let photoNow = null, photoOrder = { key: null, list: [] };
  async function photoSet() {
    const t = curTrail(), vis = visibleBarriers();
    const key = `${t?.id || state.park || "all"}|${[...vis].sort().join(",")}`;
    if (photoOrder.key === key) return photoOrder.list;
    let list = (t ? trailPhotos(t) : data.photos.features.filter((f) => !state.park || f.properties.park === state.park))
      .filter((f) => vis.has(f.properties.icon));
    if (t) {
      try {                       // distance along the trail = that of the nearest section
        const secs = (await trailSections(t.id)).sections, kx = Math.cos((t.bbox[1] + t.bbox[3]) / 2 * Math.PI / 180);
        const along = (f) => { const [x, y] = f.geometry.coordinates; let best = Infinity, ft = 0;
          for (const c of secs) { const dx = (c.lng - x) * kx, dy = c.lat - y, d = dx * dx + dy * dy; if (d < best) { best = d; ft = c.from_ft; } }
          return ft; };
        list = list.map((f) => [along(f), f]).sort((m, n) => m[0] - n[0]).map((m) => m[1]);
      } catch (e) { /* no walking order: the photos stay in the order they are stored */ }
    } else {
      const k = (f) => `${f.properties.park}|${f.properties.trail}|${f.properties.taken}`;
      list = [...list].sort((m, n) => k(m).localeCompare(k(n)));
    }
    photoOrder = { key, list };
    return list;
  }
  // previous / next buttons with "Photo 2 of 5 on <trail>" between them: the same row in the
  // map popup and under the enlarged photo
  const photoNavHtml = (i, n, where) => `<button type="button" data-step="-1" aria-label="Previous photo ${where}" title="Previous photo (Left arrow)">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>
        <span aria-live="polite">Photo ${i + 1} of ${n} ${where}</span>
        <button type="button" data-step="1" aria-label="Next photo ${where}" title="Next photo (Right arrow)">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>`;
  const photoWhere = () => (curTrail() ? `on ${esc(curTrail().trail)}` : state.park ? `in ${esc(state.park)}` : "in all parks");
  async function stepPhoto(by, focus) {
    if (!photoNow) return;
    const list = await photoSet(), i = list.indexOf(photoNow);
    if (list.length < 2) return;
    const next = list[((i < 0 ? 0 : i + by) + list.length) % list.length];
    // the map popup follows along behind the enlarged photo, so closing it shows the same photo
    // (when the enlarged photo was opened from a list of photos, there is no map popup to move)
    const onMap = popup?.isOpen() && !!popup.getElement()?.querySelector(".pop.photo");
    if (!large()) photoPopup(next, undefined, focus);
    else { if (onMap) photoPopup(next); openPhoto(next.properties, focus); }
  }
  const large = () => $("#lightbox").open && !!$("#lightbox .photo-large");
  // Left and Right step through the photos while a photo's popup or the enlarged photo is open (and nothing that
  // uses those keys itself, a slider or a text box, has the focus)
  document.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (!photoNow) return;
    if ($("#lightbox").open ? !large() : state.view !== "map" || !popup?.isOpen() || !popup.getElement()?.querySelector(".pop.photo")) return;
    if (e.target.closest?.("input, textarea, select, [role=slider], [role=listbox], [role=combobox], [role=tab], table")) return;
    e.preventDefault(); e.stopPropagation();
    stepPhoto(e.key === "ArrowRight" ? 1 : -1);
  }, true);

  function photoPopup(f, zoom, focus) {
    const p = f.properties;
    const el = document.createElement("div");
    el.className = "pop photo";
    el.innerHTML = `${photoHead(p)}
      <div class="pop-body"><button class="imgbtn" aria-label="Open larger photo: ${esc(photoAlt(p))}"><img src="data/photos/thumb/${encodeURIComponent(p.file)}" alt="" loading="lazy"></button>
      ${photoText(p)}</div><nav class="photo-nav" aria-label="Photos in this set" hidden></nav>`;
    $(".imgbtn", el).addEventListener("click", () => openPhoto(p));
    photoNow = f;
    // previous / next, once the set of photos to step through is known
    photoSet().then((list) => {
      const i = list.indexOf(f), nav = $(".photo-nav", el);
      if (photoNow !== f || i < 0 || list.length < 2) return;
      const where = photoWhere();
      nav.innerHTML = photoNavHtml(i, list.length, where);
      nav.hidden = false;
      $$("[data-step]", nav).forEach((b) => b.addEventListener("click", () => stepPhoto(+b.dataset.step, b.dataset.step)));
      if (focus) $(`[data-step="${focus}"]`, nav)?.focus();
    });
    // The popup sits above the photo's point, and the map is moved so the whole popup is in
    // view: the point goes just far enough down the map for the popup (and its row of
    // previous / next buttons, which arrives a moment later) to fit above it. On a map too
    // short for that, the popup is held to the map's height and its text scrolls.
    // zoom: also zoom in to at least this level
    const H = map.getContainer().clientHeight;
    el.style.setProperty("--pop-max", `${Math.max(H - 56, 220)}px`);
    popup.options.anchor = "bottom";
    popup.setLngLat(f.geometry.coordinates).setDOMContent(el).addTo(map);
    const need = Math.min(el.offsetHeight + ($(".photo-nav", el)?.hidden ? 44 : 0), H - 56) + 40;   // popup, its pointer, a margin above
    map.easeTo({ center: f.geometry.coordinates, offset: [0, Math.max(need - H / 2, H / 6)],
      ...(zoom ? { zoom: Math.max(map.getZoom(), zoom) } : {}), duration: 600 });
  }

  let photoAsk = 0;
  async function openPhoto(p, focus) {
    const box = $("#lightbox");
    const f = data.photos.features[p.idx];
    if (f) photoNow = f;
    // Stepping from one enlarged photo to the next: the next photo is fetched first and the
    // view swapped only once it is ready, so the box never shrinks to an empty frame between.
    if (box.open && $(".photo-large", box)) {
      const ask = ++photoAsk, img = new Image();
      img.src = `data/photos/full/${encodeURIComponent(p.file)}`;
      try { await img.decode(); } catch (e) { /* shown anyway; the browser reports a missing photo */ }
      if (ask !== photoAsk || !box.open) return;          // another step, or closed, in the meantime
    }
    box.innerHTML = `<div class="pop photo-large">${photoHead(p)}
      <button class="close" data-close aria-label="Close photo" title="Close"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <div class="pop-body"><img src="data/photos/full/${encodeURIComponent(p.file)}" alt="${esc(photoAlt(p))}">
      ${photoText(p)}</div><nav class="photo-nav" aria-label="Photos in this set" hidden></nav></div>`;
    $("[data-close]", box).addEventListener("click", () => box.close());
    if (!box.open) box.showModal();
    // previous / next under the photo, as in the map popup
    if (!f) return;
    photoSet().then((list) => {
      const i = list.indexOf(f), nav = $(".photo-nav", box);
      if (photoNow !== f || !nav || i < 0 || list.length < 2) return;
      nav.innerHTML = photoNavHtml(i, list.length, photoWhere());
      nav.hidden = false;
      $$("[data-step]", nav).forEach((b) => b.addEventListener("click", () => stepPhoto(+b.dataset.step, b.dataset.step)));
      if (focus) $(`[data-step="${focus}"]`, nav)?.focus();
    });
  }

  // elevation profile pieces, shared by the trail panel and the enlarged chart
  const profileAlt = (t) => `Elevation profile of ${t.trail} colored by running slope. Starts at ${plain(elev(t.start_ft))}, ends at ${plain(elev(t.end_ft))}, high point ${plain(elev(t.high_ft))}.`;
  function profileBreakdown(t) {
    if (!t.breakdown) return "";
    const g = data.meta.grade;
    const total = t.breakdown.reduce((s, b) => s + b.miles, 0);
    const feet = has(t.length_mi) && t.length_mi < 0.5;
    // same rule as the profile sheets: feet on short trails, and for any row under 0.1 mi
    const len = (mi) => (metric()
      ? (feet || mi < 0.1 ? `${Math.max(Math.round(mi * 1609.344 / 5) * 5, 5).toLocaleString()} m` : `${(mi * 1.609344).toFixed(mi >= 0.5 ? 1 : 2)} km`)
      : feet || mi < 0.1 ? `${Math.max(Math.round(mi * 528) * 10, 10).toLocaleString()} ft`
      : `${mi >= 0.5 ? mi.toFixed(1) : mi.toFixed(2)} mi`);
    return `<h4>${ico("grade", 14)}Running Slope Breakdown</h4>
        <div class="breakdown" role="img" aria-label="Share of trail length in each running slope range">
          ${t.breakdown.map((b) => `<span style="width:${(b.miles / total * 100).toFixed(2)}%;background:${g.colors[g.labels.indexOf(b.bin)]}"></span>`).join("")}</div>
        <table class="bd-table">${t.breakdown.map((b) => `<tr><td><i class="swatch" style="background:${g.colors[g.labels.indexOf(b.bin)]}"></i>${esc(b.bin)}</td>
          <td>${len(b.miles)}</td><td>${b.pct < 1 ? b.pct.toFixed(1) : b.pct.toFixed(0)}%</td></tr>`).join("")}</table>`;
  }
  const profileElevations = (t) => (has(t.high_ft) ? `<h4>Key Elevations</h4>${tbl(row("Start elevation", elev(t.start_ft))
    + row("High point", elev(t.high_ft)) + row("End elevation", elev(t.end_ft)))}` : "");
  const profilePdf = (t) => (t.profile_pdf ? `<a class="btn pdf" href="${esc(t.profile_pdf)}" target="_blank" rel="noopener">Summary Sheet (PDF)</a>` : "");

  // the profile chart enlarged, with the same numbers beside it as text
  function openProfile(t) {
    const box = $("#lightbox");
    box.innerHTML = `<div class="pop photo-large profile-large"><header class="pop-head"><span class="eyebrow">${esc(t.park)}</span>
        <h3>${esc(t.trail)}: Elevation Profile</h3></header>
      <button class="close" data-close aria-label="Close elevation profile" title="Close"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <div class="pop-body"><img src="${esc(t.profile_png)}" alt="${esc(profileAlt(t))}">
        <div class="profile-cols tai"><div>${profileBreakdown(t)}</div><div>${profileElevations(t)}${profilePdf(t)}</div></div></div></div>`;
    $("[data-close]", box).addEventListener("click", () => box.close());
    box.showModal();
  }

  const checkFt = span;
  // [map property, icon, name, key of its length in a trail's check]
  // "Set surface aside": the build tests every section twice, with its surface counted and
  // with it set aside (what the section would meet if its surface were firm and stable). The
  // switch picks which result every view reads: `check` on a trail, a park, a level's totals
  // or a section answers with the one on show. (noSurface is the reader's choice; the limits
  // of "Filter limits" follow the same switch through state.flt.firm.)
  let noSurface = false;
  function surfaceAside(o) {
    if (!o || !o.check_ns || Object.getOwnPropertyDescriptor(o, "check")?.get) return o;
    const all = o.check, fix = o.fix_ft;
    Object.defineProperty(o, "check", { enumerable: true, get: () => (noSurface ? o.check_ns : all) });
    if (fix != null) Object.defineProperty(o, "fix_ft", { enumerable: true, get: () => (noSurface ? o.check_ns.fail : fix) });
    return o;
  }
  function setSurfaceAside(aside) {
    noSurface = aside;
    if (state.flt) state.flt.firm = !aside;
    if (aside) { state.checkWhy.delete("fs"); state.trailWhy.delete("fs"); }
  }
  // the switch itself, the same in the Standards group and under "Filter limits"
  const surfaceSwitch = () => `<div class="surf-aside">${ico("surface", 15)}<span id="surf-aside-l">Surface</span>
      <div class="seg-control" role="group" aria-labelledby="surf-aside-l">
        <button data-surf="0" aria-pressed="${!noSurface}">Counted</button><button data-surf="1" aria-pressed="${noSurface}">Set aside</button></div></div>
    ${noSurface ? `<p class="surf-note">Showing what each section would meet if its surface were firm and stable. Running slope, cross slope and width are tested as before.</p>` : ""}`;
  const CHECK_WHY = [["fg", "grade", "Running slope"], ["fx", "xslope", "Cross slope"], ["fw", "width", "Width"], ["fs", "surface", "Surface"],
    ["fi", "trail_length", "Not connected", "iso"]];

  // what each class in the key means, in one line: shown when the pointer is on that name,
  // or under every name while the info button is on
  // the connection rule, in the reader's unit
  const connectTxt = () => { const ft = data.meta.check.connect_min_ft; return `no unbroken stretch of at least ${metric() ? `${Math.round(ft * 0.3048)} m` : `${ft} ft`} that meets the standard leads here from the start of a trail`; };
  function checkDesc() {
    const { route: r, trail: o } = data.meta.check;
    const w = (v) => `${widthTxt(v)} ${widthUnit()}`;
    // the survey's own firm-and-stable "yes", or else judged from the surface type recorded
    const firm = `surface firm and stable (as marked in the survey; where the survey did not say, recorded as ${(data.meta.check.firm_stable || []).join(", ").toLowerCase()})`;
    const runs = o.runs_ft.map(([pct, ft]) => `over ${pct}% for no more than ${metric() ? `${Math.round(ft * 0.3048)} m` : `${ft} ft`}`).join(", ");
    return {
      route: `ABA accessible route (ABA Standards 403): running slope ${r.grade_max}% or less, cross slope ${r.xslope_max}% or less, width at least ${w(r.width_min)}; ${firm}.${data.meta.check.connect_min_ft ? ` Shown only where such a stretch runs unbroken from the start of a trail for at least ${metric() ? `${Math.round(data.meta.check.connect_min_ft * 0.3048)} m` : `${data.meta.check.connect_min_ft} ft`}.` : ""}`,
      trail: `Outdoor Developed Areas trail (ABA Standards 1017): running slope never over ${o.grade_max}%, and ${runs} at a stretch; cross slope ${o.xslope_max}% or less (${o.xslope_max_paved}% on concrete, asphalt or boards); width at least ${w(o.width_min)}; ${firm}.`,
      fail: `Over at least one of the trail limits for running slope, cross slope or width, or on a surface that is not firm and stable${data.meta.check.connect_min_ft ? `; or within the limits but not connected (${connectTxt()})` : ""}.`,
      unknown: "Running slope, cross slope, width or surface was not recorded here, and nothing that was recorded is over a limit.",
    };
  }

  // The Accessibility Standards group, the same in Summary (one trail) and Data explore (the
  // park's trails, or all): switch, colour key with the length in each class, and the "over a
  // limit for" buttons. c: lengths in feet by class and by reason.
  const checkInfoBtn = () => `<button type="button" class="lg-info" id="check-info" aria-pressed="${!!state.checkInfo}" aria-label="Explain each class in the key">i</button>`;
  // the key and the "over a limit for" picks, without a header (Data explore puts them under its Trails views)
  function standardsBody(c, { on, why, pick }) {
    const desc = checkDesc();
    // each class as a length and as its share of everything on show (the four add up to the whole)
    const whole = CHECK_KEY.reduce((n, [id]) => n + (c[id] || 0), 0);
    // "Meets ODA trail" counts everything within the trail limits, and that includes what also
    // meets the stricter ABA route limits. Its swatch is the plain light teal.
    const amount = (id) => (id === "trail" ? (c.route || 0) + (c.trail || 0) : c[id] || 0);
    const swatch = (id) => CHECK[id];
    return `<ul class="check-key desc-key${state.checkInfo ? " info" : ""}">${CHECK_KEY.map(([id, name]) =>
            `<li><i style="background:${swatch(id)}"></i><b class="k-name" tabindex="0" aria-describedby="kd-${id}">${name}</b><span>${checkFt(amount(id))}</span><span class="pc">${share(amount(id), whole)}</span>
              <p class="k-desc" id="kd-${id}" role="tooltip">${desc[id]}</p></li>`).join("")}</ul>
        <p class="key-note">What meets the ABA route limits also meets the ODA trail limits, so it is counted in both.</p>
        ${surfaceSwitch()}
        ${c.fail > 0 ? `<div class="lbl">Show only sections over a trail limit for</div>
          <div class="why-pick">${CHECK_WHY.filter(([key]) => (key !== "fi" || data.meta.check.connect_min_ft) && !(noSurface && key === "fs")).map(([key, icon, name, len]) => `<button ${pick}="${key}" aria-pressed="${why.has(key)}"${on ? "" : " disabled"}>${ico(icon, 14)}${name}<small>${checkFt(c[len || icon] || 0)} (${share(c[len || icon] || 0, whole)})</small></button>`).join("")}</div>` : ""}`;
  }
  function standardsGroup(c, { on, sw, swLabel, why, pick, cls = "" }) {
    return `<section class="group${cls}${on ? "" : " off"}">
        <header class="group-h"><h2>Accessibility Standards</h2><span class="gh-r">
          ${checkInfoBtn()}
          ${switchBtn(sw, on, swLabel)}</span></header>
        <div class="group-b">
          ${standardsBody(c, { on, why, pick })}
        </div>
      </section>`;
  }
  function trailCheckGroup(t) {
    if (!data.meta.check || !t.check) return "";
    return standardsGroup(t.check, { on: state.trailCheck, sw: "sw-trail-check", swLabel: "Color this trail by the standard it meets",
      why: state.trailWhy, pick: "data-twhy", cls: " trail-check" });
  }

  // a trail's field photos, filtered by barrier type the same way as the
  // Barriers group in Data explore; the map shows the same photos
  function trailPhotoList(t) {
    const all = trailPhotos(t), shown = shownTrailPhotos(t);
    const counts = {};
    all.forEach(({ properties: p }) => { counts[p.icon] = (counts[p.icon] || 0) + 1; });
    const keys = data.barrierKeys.filter((k) => counts[k]);
    const on = (k) => !state.trailSel.size || state.trailSel.has(k) === (state.trailMode === "show");
    const picked = state.trailSel.size;
    $("#trail-photos").innerHTML = `<h4>Field photos (${all.length})</h4>`
      + (all.length ? `<div class="inline"><span class="lbl">Types I select</span>
          <div class="seg-control" role="group" aria-label="What selecting a barrier type does">
            <button data-tmode="show" aria-pressed="${state.trailMode === "show"}">Show only</button>
            <button data-tmode="hide" aria-pressed="${state.trailMode === "hide"}">Hide</button></div></div>
        <div class="barrier-list">${keys.map((k) => `<button data-tbarrier="${esc(k)}" aria-pressed="${state.trailSel.has(k)}" class="${on(k) ? "" : "dim"}">
          ${barrierImg(k, 22)}<span>${k === "none" ? "No type recorded" : esc(k)} <small>${counts[k]}</small></span></button>`).join("")}</div>
        ${picked ? `<p class="count">${picked} selected. <button class="back" id="clear-t">Clear selection</button></p>` : ""}
        <p class="count" aria-live="polite">${shown.length} of ${all.length} photos shown</p>
        <div class="photo-grid">${shown.map(({ properties: p }) => `<figure class="photo-card">
          <button class="imgbtn" data-photo="${p.idx}" aria-label="Open larger photo: ${esc(photoAlt(p))}"><img src="data/photos/thumb/${encodeURIComponent(p.file)}" alt="" loading="lazy"></button>
          <figcaption>${barrierTags(p)}${p.description ? `<span class="desc">${esc(p.description)}</span>` : ""}
          <span class="pc-acts"><button class="back" data-locate="${p.idx}">Show on map</button>${photoSaveBtn(p, "back save")}</span></figcaption></figure>`).join("")}</div>`
        : `<p class="hint">No field photos were taken on this trail.</p>`);
    const again = (focus) => { trailPhotoList(t); applyPhotoLayer(); $(focus)?.focus(); };
    $$("[data-tbarrier]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.tbarrier; state.trailSel.has(k) ? state.trailSel.delete(k) : state.trailSel.add(k);
      again(`[data-tbarrier="${CSS.escape(k)}"]`); }));
    $$("[data-tmode]").forEach((b) => b.addEventListener("click", () => { state.trailMode = b.dataset.tmode; again(`[data-tmode="${state.trailMode}"]`); }));
    $("#clear-t")?.addEventListener("click", () => { state.trailSel = new Set(); again("[data-tbarrier]"); });
    $$("#trail-photos [data-photo]").forEach((b) => b.addEventListener("click", () => openPhoto(data.photos.features[+b.dataset.photo].properties)));
    $$("#trail-photos [data-locate]").forEach((b) => b.addEventListener("click", () => {
      const f = data.photos.features[+b.dataset.locate];
      setView("map");
      photoPopup(f, 16);
    }));
  }

  function zoomTrail(t) {
    map.fitBounds([[t.bbox[0], t.bbox[1]], [t.bbox[2], t.bbox[3]]], { padding: 70, maxZoom: 16, duration: 700 });
  }

  const switchBtn = (id, on, label) => `<button class="switch" id="${id}" role="switch" aria-checked="${on}" aria-label="${label}"><span></span></button>`;

  function explorePanel() {
    const m = data.meta[state.metric];
    // the layers list: a tick box per layer, its key underneath while it is on. Running
    // slope and cross slope both set the line color, so ticking one unticks the other.
    const stdRow = PROJECT.features?.standards_toggle === true && !!data.meta.check, stdOn = stdRow && !!state.stdOn;
    const slopeOn = (k) => !stdOn && !state.noColor && state.metric === k;
    // the standards as a plain key: lengths and shares, nothing to click (the Standards tab holds the interactive version)
    const stdKey = () => { const c = levelData().check || {}, amount = (id) => (id === "trail" ? (c.route || 0) + (c.trail || 0) : c[id] || 0);
      const whole = CHECK_KEY.reduce((n, [id]) => n + (c[id] || 0), 0);
      return `<ul class="check-key">${CHECK_KEY.map(([id, name]) => `<li><i style="background:${CHECK[id]}"></i><b class="k-name">${name}</b><span>${checkFt(amount(id))}</span><span class="pc">${share(amount(id), whole)}</span></li>`).join("")}</ul>
        <p class="key-note">What meets the ABA route limits also meets the ODA trail limits, so it is counted in both.</p>`; };
    const layerRow = (id, on, icon, name, key) => `<div class="layer${on ? " on" : ""}">
      <label class="layer-h"><input type="checkbox" data-layer="${id}"${on ? " checked" : ""}>${ico(icon, 14)}<span>${name}</span></label>
      ${on ? `<div class="layer-b">${key}</div>` : ""}</div>`;
    const slopeKey = state.noColor ? "" : `<div class="legbar" role="img" aria-label="${METRIC_NAME[state.metric]} colors: ${esc(m.labels.join(", "))}">
            ${m.labels.map((l, i) => `<i title="${esc(l)}" style="background:${m.colors[i]}"></i>`).join("")}</div>
          <div class="legticks" aria-hidden="true">${m.edges.map((e, i) => `<span style="left:${(i + 1) / m.labels.length * 100}%">${e}</span>`).join("")}<span class="unit">%</span></div>`;
    // the six line thicknesses, drawn as the map draws them at the zoom on show (see syncWidthKey)
    const widthKey = `<div class="sizebar" aria-hidden="true" title="Line thickness as drawn on the map at this zoom">${WIDTH_STEPS.map(() => `<span><i></i></span>`).join("")}</div>
          <div class="legticks" aria-hidden="true">${WIDTH_BREAKS.map((b, i) => `<span style="left:${(i + 1) / WIDTH_STEPS.length * 100}%">${metric() ? Math.round(b * 2.54) : b}</span>`).join("")}<span class="unit">${widthUnit()}</span></div>`;
    // each view's own controls, shown under its row while it is the one picked
    state.flt ||= limDefault();
    const presets = limPresets();
    const limKeptMax = (m) => (m.id === "width" && metric() ? m.max * 2.54 : m.max);
    const limRow = (m) => `<div class="lim-row">
        <div class="lim-head"><label for="lim-${m.id}">${ico(m.icon, 15)}<span>${m.say}</span></label>
          <span class="lim-num"><input type="number" id="lim-num-${m.id}" data-limnum="${m.id}" inputmode="decimal" min="0" max="${Math.round(limKeptMax(m))}"
            step="${m.id === "width" ? 1 : 0.1}" value="${limShown(m.id)}" aria-label="${m.say}, typed value in ${m.id === "width" ? widthUnit() : "percent"}"><span aria-hidden="true">${limUnit(m.id)}</span></span></div>
        <input type="range" id="lim-${m.id}" data-lim="${m.id}" min="0" max="${m.max}" step="1" value="${Math.round(state.flt[m.id])}" aria-label="${m.say}, slider">
        <span class="lim-out" id="lim-out-${m.id}">&nbsp;</span></div>`;
    const filterBody = () => `<div class="lim">
        ${Object.keys(presets).length ? `<span class="lbl" id="lim-start">Start from</span>
        <div class="seg-control chart-pick" role="group" aria-labelledby="lim-start">
          ${Object.entries(presets).map(([id, p]) => `<button data-preset="${id}" aria-pressed="${state.flt.preset === id}" title="${esc(p.about)}">${p.name}</button>`).join("")}
          <button data-preset="own" aria-pressed="${state.flt.preset === "own"}">Custom</button></div>` : ""}
        ${LIMITS.map(limRow).join("")}
        <div class="lim-row">${surfaceSwitch()}
          <span class="lim-out" id="lim-out-firm">&nbsp;</span></div>
        <p class="lim-result" id="lim-result" aria-live="polite">Working it out&hellip;</p>
        <ul class="lim-key" aria-label="Line colors on the map">
          <li><i id="lim-pass-key" style="background:${LIMIT_COLOR.pass}"></i>Meets every limit</li><li><i style="background:${LIMIT_COLOR.fail}"></i>Over a limit</li>
          <li><i style="background:${LIMIT_COLOR.unknown}"></i>Not enough data</li></ul>
      </div>`;
    const viewBody = { filter: filterBody, tai: () => `
          <div class="layers" role="group" aria-label="Layers">
            ${layerRow("grade", slopeOn("grade"), "grade", "Running slope", slopeKey)}
            ${layerRow("xslope", slopeOn("xslope"), "xslope", "Cross slope", slopeKey)}
            ${layerRow("width", !stdOn && state.widthBySize, "width", "Trail width", widthKey)}
            ${layerRow("surface", !stdOn && state.showSurface, "surface", "Surface type", `<ul class="surf-key">
              <li><i></i>Firm and stable</li>
              <li><i class="dots"></i>Not firm and stable${data.segments.features.some((f) => f.properties.firm === -1) ? ", or not recorded" : ""}</li></ul>`)}
            ${stdRow ? layerRow("std", stdOn, "trail_length", "Accessibility standards", stdKey()) : ""}
          </div>` };
    // one Trails group; its views are different ways of coloring the same trail lines, one at a time
    const trailsOn = state.dataOn;
    const views = TRAIL_VIEWS.filter(([id]) => id !== "check" || data.meta.check);
    const limitsOn = feature("limits") !== false;
    if (!limitsOn) state.useFilter = false;
    const view = state.useFilter ? "filter" : "tai";
    $("#explore-host").innerHTML = `<section class="group${trailsOn ? "" : " off"}">
        <header class="group-h"><h2>Data</h2></header>
        <div class="group-b">
          ${limitsOn ? `<div class="seg-control view-seg" role="group" aria-label="How the trails are drawn">
            <button data-useflt="0" aria-pressed="${!state.useFilter}">Measurements</button>
            <button data-useflt="1" aria-pressed="${state.useFilter}">Limits</button></div>` : ""}
          ${viewBody[view]()}
        </div>
      </section>`;
    $$("[data-layer]").forEach((b) => b.addEventListener("change", () => {
      const k = b.dataset.layer;
      if (k === "std") { state.stdOn = b.checked; refreshExplore(); $(`[data-layer="std"]`)?.focus(); return; }
      state.stdOn = false;                      // any other layer takes the map back from the standards colors
      if (k === "width") state.widthBySize = b.checked;
      else if (k === "surface") state.showSurface = b.checked;
      else if (!b.checked) state.noColor = true;
      else {
        state.noColor = false;
        if (state.metric !== k) { state.metric = k; state.bins = new Set(data.meta[k].labels.map((_, i) => i)); }   // every range of the new measure
      }
      refreshExplore(); $(`[data-layer="${k}"]`)?.focus(); }));
    $$("[data-bin]").forEach((b) => b.addEventListener("click", () => {
      const i = +b.dataset.bin; state.bins.has(i) ? state.bins.delete(i) : state.bins.add(i); refreshExplore(); }));
    const lo = $("#lo"), hi = $("#hi");
    const paint = () => {
      $(".dual-fill").style.left = `${state.lo / 30 * 100}%`;
      $(".dual-fill").style.width = `${(state.hi - state.lo) / 30 * 100}%`;
      $("#range-out").textContent = state.lo === 0 && state.hi === 30 ? "All sections"
        : `${state.lo}% to ${state.hi === 30 ? "30% and steeper" : `${state.hi}%`}`;
    };
    lo?.addEventListener("input", () => { state.lo = Math.min(+lo.value, state.hi); lo.value = state.lo; paint(); applyChunkStyle(); });
    hi?.addEventListener("input", () => { state.hi = Math.max(+hi.value, state.lo); hi.value = state.hi; paint(); applyChunkStyle(); });
    if (lo) paint();
    $$("[data-useflt]").forEach((b) => b.addEventListener("click", () => {
      state.useFilter = b.dataset.useflt === "1"; refreshExplore(); $(`[data-useflt="${b.dataset.useflt}"]`)?.focus(); }));
    // Filtered view: a slider and its two number boxes move together; the map follows as they change
    // "Meets my limits": a slider repaints the map and the figures as it moves, without
    // drawing the panel again (the thumb would be lost mid-drag)
    const limMoved = () => {
      state.flt.preset = "own";
      $$("[data-preset]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.preset === "own")));
      if ($("#lim-pass-key")) $("#lim-pass-key").style.background = LIMIT_COLOR.pass;      // the key follows at once
      applyChunkStyle(); limStats();
      // the list follows the limit as it is dragged, a moment after the hand stops
      if (state.view === "list") { clearTimeout(listLater); listLater = setTimeout(renderList, 250); }
    };
    $$("[data-lim]").forEach((inp) => inp.addEventListener("input", () => {
      const id = inp.dataset.lim;
      state.flt[id] = +inp.value;
      $(`#lim-num-${id}`).value = limShown(id);
      limMoved();
    }));
    // a typed value may be finer than the slider's whole steps (2.08, 8.33); the slider follows it
    $$("[data-limnum]").forEach((inp) => {
      const id = inp.dataset.limnum, m = LIMITS.find((x) => x.id === id);
      const take = (tidy) => {
        const typed = parseFloat(inp.value);
        if (!Number.isFinite(typed)) { if (tidy) inp.value = limShown(id); return; }
        state.flt[id] = Math.min(Math.max(limKept(id, typed), 0), m.max);
        $(`#lim-${id}`).value = Math.round(state.flt[id]);
        if (tidy) inp.value = limShown(id);
        limMoved();
      };
      inp.addEventListener("input", () => take(false));
      inp.addEventListener("change", () => take(true));
    });
    $$("[data-preset]").forEach((b) => b.addEventListener("click", () => {
      const p = limPresets()[b.dataset.preset];
      // (a starting point sets the three measured limits; the surface switch stays as the reader left it)
      state.flt = p ? { preset: b.dataset.preset, grade: p.grade, xslope: p.xslope, width: p.width, firm: !noSurface } : { ...state.flt, preset: "own" };
      refreshExplore(); $(`[data-preset="${b.dataset.preset}"]`)?.focus(); }));

    if (state.useFilter && $("#lim-result")) limStats();
  }

  // Barriers and park facilities are point layers on the map, so their switches and keys
  // sit on the map itself: a "Layers" button under the zoom buttons opens this panel. It is
  // there on every tab and at every level.
  function mapLayersPanel() {
    const host = $("#layers-body");
    if (!host || !data.photos) return;
    const vis = visibleBarriers();
    const open = curTrail();
    const pool = open ? trailPhotos(open) : data.photos.features;
    const shown = pool.filter((f) => vis.has(f.properties.icon)).length;
    const anyBarrier = state.showBarriers;
    const picked = state.barrierSel.size;
    host.innerHTML = `      <section class="group${anyBarrier ? "" : " off"}">
        <header class="group-h"><h2>Barriers</h2>${switchBtn("sw-barriers", anyBarrier, "Show all barrier photos")}</header>
        <div class="group-b">
          <div class="inline"><span class="lbl">Types I select</span>
            <div class="seg-control" role="group" aria-label="What selecting a barrier type does">
              <button data-bmode="show" aria-pressed="${state.barrierMode === "show"}">Show only</button>
              <button data-bmode="hide" aria-pressed="${state.barrierMode === "hide"}">Hide</button></div></div>
          <div class="barrier-list">${data.barrierKeys.map((k) => `<button data-barrier="${esc(k)}" aria-pressed="${state.barrierSel.has(k)}" class="${vis.has(k) ? "" : "dim"}">
            <img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(barrierIconSvg(k, 44))}" width="22" height="22" alt=""><span>${k === "none" ? "No type recorded" : esc(k)}</span></button>`).join("")}</div>
          ${picked ? `<p class="count">${picked} selected. <button class="back" id="clear-b">Clear selection</button></p>` : ""}
          <p class="count">${shown} of ${pool.length} photos shown${open ? ` on ${esc(open.trail)}` : ""}</p>
        </div>
      </section>
      ${data.places.features.length ? `<section class="group${state.showPlaces ? "" : " off"}">
        <header class="group-h"><h2>Park facilities</h2>${switchBtn("sw-places", state.showPlaces, "Show park facilities")}</header>
        <div class="group-b">
          <ul class="place-key">${data.places.kinds.map(([, k, name]) => `<li>${npsImg(k, 18)}<span>${esc(name)}</span></li>`).join("")}</ul>
          ${PROJECT.places.note ? `<p class="count">${esc(PROJECT.places.note)}</p>` : ""}
        </div>
      </section>` : ""}`;
    const again = (sel) => { renderAll(); $(sel, host)?.focus(); };
    $$("[data-barrier]", host).forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.barrier; state.barrierSel.has(k) ? state.barrierSel.delete(k) : state.barrierSel.add(k); again(`[data-barrier="${CSS.escape(k)}"]`); }));
    $$("[data-bmode]", host).forEach((b) => b.addEventListener("click", () => { state.barrierMode = b.dataset.bmode; again(`[data-bmode="${b.dataset.bmode}"]`); }));
    $("#clear-b", host)?.addEventListener("click", () => { state.barrierSel = new Set(); again("#sw-barriers"); });
    $("#sw-barriers", host).addEventListener("click", () => { state.showBarriers = !state.showBarriers; again("#sw-barriers"); });
    $("#sw-places", host)?.addEventListener("click", () => { state.showPlaces = !state.showPlaces; again("#sw-places"); });
  }
  function layersControl() {
    const btn = $("#layers-btn"), panel = $("#layers-panel");
    const set = (open) => { panel.hidden = !open; btn.setAttribute("aria-expanded", String(open)); };
    btn.addEventListener("click", () => set(panel.hidden));
    $("#layers-close").addEventListener("click", () => { set(false); btn.focus(); });
    panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { set(false); btn.focus(); } });
  }

  // ---------- list views ----------
  function sortRows(rows, kind) {
    const [key, dir] = state.sort[kind];
    return [...rows].sort((a, b) => {
      const x = a[key], y = b[key];
      if (!has(x) && !has(y)) return 0;
      if (!has(x)) return 1;
      if (!has(y)) return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { numeric: true })) * dir;
    });
  }
  const GROUP_ICON = { "Running Slope or Grade": "grade", "Cross Slope": "xslope", "Trail Width": "width",
    "Surface": "surface", "Length": "trail_length", "Tread Obstacles & Barriers": "obstacle" };
  // what a row is found by in the list's filter box: every value it shows, as plain lower-case text
  const rowText = (cols, r) => esc(cols.map((c) => (c.raw ? c.raw(r) : r[c.key])).filter((v) => typeof v === "string" || typeof v === "number").join(" ").toLowerCase());
  // a heading that gathers the rows of one park (trails, segments and photos of all parks)
  const bandHtml = (park, n, noun) => `<button class="linkish" data-park="${esc(park)}">${esc(park)}</button><small>${n.toLocaleString()} ${n === 1 ? noun.replace(/s$/, "") : noun}</small>`;
  const byPark = (rows) => { const m = new Map(); rows.forEach((r) => { if (!m.has(r.park)) m.set(r.park, []); m.get(r.park).push(r); });
    return [...m].sort((a, b) => String(a[0]).localeCompare(String(b[0]))); };
  // opt.band: gather the rows under a heading for each park; opt.open: a row opens what its first link opens
  // group headings as drawn over the columns: short, so the columns can sit close (a downloaded table keeps the full names)
  const GROUP_SHORT = { "Running Slope or Grade": "Running slope", "Cross Slope": "Cross slope", "Trail Width": "Width", "Tread Obstacles & Barriers": "Barriers" };
  function table(kind, allCols, rows, caption, opt = {}) {
    const [key, dir] = state.sort[kind];
    const cols = allCols.filter((c) => c.show !== false);
    const groups = [];
    cols.forEach((c) => {
      const g = c.group || "";
      if (g && groups.length && groups[groups.length - 1][0] === g) groups[groups.length - 1][1] += 1;
      else groups.push([g, 1]);
    });
    const groupRow = cols.some((c) => c.group)
      ? `<tr class="groups">${groups.map(([g, n]) => (g ? `<th scope="colgroup" colspan="${n}"><span>${GROUP_ICON[g] ? ico(GROUP_ICON[g]) : ""}${esc(g === "Trail Width" ? `${GROUP_SHORT[g]} (${widthUnit()})` : GROUP_SHORT[g] || g)}</span></th>` : `<td colspan="${n}"></td>`)).join("")}</tr>` : "";
    const tr = (r) => `<tr data-text="${rowText(allCols, r)}"${r.limState ? ` data-lim="${r.limState}"` : ""}${opt.perm ? ` data-perm="${esc(String(r.permanence || "").toLowerCase())}" data-types="${esc(typesKey(r))}"` : ""}${opt.open ? " data-open" : ""}>${cols.map((c) =>
      `<td class="${[c.num ? "num" : "", c.cls || ""].join(" ").trim()}">${c.cell ? c.cell(r) : esc(r[c.key] ?? "")}</td>`).join("")}</tr>`;
    const sorted = sortRows(rows, kind);
    const body = opt.band
      ? byPark(sorted).map(([park, rs]) => `<tbody data-band><tr class="band"><th scope="rowgroup" colspan="${cols.length}">${bandHtml(park, rs.length, opt.noun)}</th></tr>${rs.map(tr).join("")}</tbody>`).join("")
      : `<tbody>${sorted.map(tr).join("")}</tbody>`;
    // the caption is read out but not drawn: the table fills the whole pane
    return `<table class="data${groupRow ? " has-groups" : ""}"><caption class="sr-only">${caption}</caption><thead>${groupRow}<tr>
      ${cols.map((c) => `<th scope="col" class="${c.num ? "num" : ""}"${c.key === key ? ` aria-sort="${dir > 0 ? "ascending" : "descending"}"` : ""}>
        ${c.sort === false ? esc(c.short || c.label) : `<button data-sort="${c.key}"${c.short ? ` aria-label="${esc(c.label)}"` : ""}>${esc(c.short || c.label)}</button>`}</th>`).join("")}
      </tr></thead>${body}</table>`;
  }
  // a photo's barrier types as one string the list's "barrier type" choice is matched against
  const NO_TYPE = "No type recorded";
  const typesKey = (r) => `|${(r.barrier_types?.length ? r.barrier_types : [NO_TYPE]).join("|")}|`;
  // The photos of the list view: a card each (the barrier's header as in the map popup, the
  // photo, what was written about it), gathered by park where all parks are on show.
  function photoCards(cols, rows, band) {
    const card = (r) => `<article class="pcard" data-text="${rowText(cols, r)}" data-perm="${esc(String(r.permanence || "").toLowerCase())}" data-types="${esc(typesKey(r))}">
      <header class="pcard-h" style="--bc:${ICON_GROUPS[(BARRIER_ICONS[r.icon] || BARRIER_ICONS.none).group]}">
        <span class="ph-icons">${(r.barrier_types.length ? r.barrier_types : [""]).map((b) => barrierImg(b)).join("")}</span>
        <div><span class="ph-types" title="${esc(r.types || "No type recorded")}">${esc(r.types || "No type recorded")}</span><span class="pcard-trail" title="${esc(trailName(r))}">${esc(trailName(r))}</span></div>
        <span class="head-btns">${photoMapBtn(r)}${photoSaveBtn(r)}</span></header>
      <button class="imgbtn" data-photo="${r.idx}" aria-label="Open larger photo: ${esc(photoAlt(r))}"><img src="data/photos/thumb/${encodeURIComponent(r.file)}" alt="" loading="lazy"></button>
      <div class="pcard-b">${r.description ? `<p>${esc(r.description)}</p>` : ""}
        <footer><span>${r.permanence ? `${esc(r.permanence)}, ` : ""}${fmtTime(r.taken)}</span></footer></div></article>`;
    const sorted = sortRows(rows, "photos");
    if (!rows.length) return `<p class="hint">No photos to show here.</p>`;
    return band ? byPark(sorted).map(([park, rs]) => `<section data-band><h3 class="band">${bandHtml(park, rs.length, "photos")}</h3><div class="pgrid">${rs.map(card).join("")}</div></section>`).join("")
      : `<div class="pgrid">${sorted.map(card).join("")}</div>`;
  }
  // The side panel can be folded away to give the map or the list the whole width. It comes
  // back by itself when the reader opens a park or a trail, as its details are in the panel.
  function setPanel(open) {
    const btn = $("#panel-toggle");
    $(".layout").classList.toggle("panel-off", !open);
    btn.setAttribute("aria-expanded", String(open));
    btn.title = open ? "Hide the side panel" : "Show the side panel";
    requestAnimationFrame(() => { map?.resize(); placeEndsSafe(); });
  }
  const panelOpen = () => !$(".layout").classList.contains("panel-off");
  const placeEndsSafe = () => { try { syncWidthKey(); } catch (e) { /* nothing to redraw yet */ } };
  function setView(view) {
    if (view !== state.view) track("view_switch", { view });
    state.view = view;
    $$("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    $("#list").hidden = view !== "list";
    $("#map").style.visibility = view === "map" ? "visible" : "hidden";
    $(".stage").classList.toggle("list-on", view === "list");
    if (view === "list") renderList(); else { syncListSwitch(); map?.resize(); }
  }

  // the park chooser follows the map: one park in view (and zoomed in past the overview) picks
  // that park; zoomed out, or two parks in view, goes back to "All parks"; no park in view
  // leaves the choice alone
  function parkFromView() {
    if (state.view !== "map") return;
    const v = map.getBounds(), [w, s_, e, n] = [v.getWest(), v.getSouth(), v.getEast(), v.getNorth()];
    const seen = data.parks.filter((p) => { const b = data.parkBounds[p]; return b && b[0] < e && b[2] > w && b[1] < n && b[3] > s_; });
    const park = map.getZoom() < OVERVIEW_BELOW || seen.length > 1 ? "" : seen.length === 1 ? seen[0] : state.park;
    if (park !== state.park) setPark(park, true);
  }

  // park chooser: a button and a list styled like the rest of the site
  // a button that opens a list of options, in the same style and with the same keys as the Park
  // menu; used for menus inside the side panel, which is redrawn (so no listener is left on the page)
  function listMenu(btn, menu, onChoose) {
    const opts = $$("[role=option]", menu);
    const open = (yes) => {
      menu.hidden = !yes; btn.setAttribute("aria-expanded", String(yes));
      if (yes) (opts.find((o) => o.getAttribute("aria-selected") === "true") || opts[0]).focus();
    };
    btn.addEventListener("click", () => open(menu.hidden));
    btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); open(true); } });
    // leaving the menu (a click or Tab elsewhere) closes it
    btn.parentElement.addEventListener("focusout", (e) => { if (!btn.parentElement.contains(e.relatedTarget)) open(false); });
    opts.forEach((o, i) => {
      o.addEventListener("click", () => { open(false); onChoose(o.dataset.value); });
      o.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(false); onChoose(o.dataset.value); }
        else if (e.key === "ArrowDown") { e.preventDefault(); opts[Math.min(i + 1, opts.length - 1)].focus(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); opts[Math.max(i - 1, 0)].focus(); }
        else if (e.key === "Escape") { open(false); btn.focus(); }
      });
    });
  }

  function parkMenu() {
    const btn = $("#park-btn"), menu = $("#park-menu");
    menu.innerHTML = ["", ...data.parks].map((k) => `<li role="option" tabindex="-1" data-value="${esc(k)}" aria-selected="${k === state.park}">${esc(k || "All parks")}</li>`).join("");
    const opts = $$("[role=option]", menu);
    const open = (yes) => {
      menu.hidden = !yes; btn.setAttribute("aria-expanded", String(yes));
      if (yes) (opts.find((o) => o.getAttribute("aria-selected") === "true") || opts[0]).focus();
    };
    const choose = (o) => { open(false); btn.focus(); setPark(o.dataset.value); };
    btn.addEventListener("click", () => open(menu.hidden));
    btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); open(true); } });
    opts.forEach((o, i) => {
      o.addEventListener("click", () => choose(o));
      o.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(o); }
        else if (e.key === "ArrowDown") { e.preventDefault(); opts[Math.min(i + 1, opts.length - 1)].focus(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); opts[Math.max(i - 1, 0)].focus(); }
        else if (e.key === "Escape") { open(false); btn.focus(); }
      });
    });
    document.addEventListener("click", (e) => { if (!e.target.closest(".dd")) open(false); });
  }

  // Settings (the gear in the header): one choice of units for the whole site, remembered
  // in this browser. Every panel, popup, table and the map's scale bar is drawn again.
  function setUnits(u) {
    state.units = u === "metric" ? "metric" : "imperial";
    try { localStorage.setItem(`trailviewer.${PROJECT.id}.units`, state.units); } catch (e) { /* private window: not remembered */ }
    $$("[data-units]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.units === state.units)));
    scale?.setUnit(state.units);
    popup?.remove();
    if (!data.trailById) return;
    const y = $("#panel").scrollTop;
    setMode(state.mode);
    $("#panel").scrollTop = y;
  }
  function settingsMenu() {
    const btn = $("#settings-btn"), box = $("#settings");
    const open = (yes) => { box.hidden = !yes; btn.setAttribute("aria-expanded", String(yes)); };
    btn.addEventListener("click", () => open(box.hidden));
    document.addEventListener("click", (e) => { if (!e.target.closest(".settings-pick")) open(false); });
    $(".settings-pick").addEventListener("keydown", (e) => { if (e.key === "Escape" && !box.hidden) { open(false); btn.focus(); } });
    $$("[data-units]").forEach((b) => b.addEventListener("click", () => setUnits(b.dataset.units)));
    let saved = null;
    try { saved = localStorage.getItem(`trailviewer.${PROJECT.id}.units`); } catch (e) { /* no storage */ }
    setUnits(saved || state.units);
  }

  // =====================================================================
  // The map-first layout. One map stays on screen. The side panel follows
  // the level (all parks, one park, one trail) and has three tabs: Explore
  // the data (first), Standards, Files. The list view shows the same data
  // as the map, one table per data source. Everything above this line is
  // the map, popup and control code.
  // =====================================================================
  const key = (n) => n.replace(/[^A-Za-z0-9]+/g, "_");            // as in pipeline/build.py
  const curTrail = () => (state.trailId ? data.trailById.get(state.trailId) : null);
  const level = () => (curTrail() ? "trail" : state.park ? "park" : "all");
  const levelName = () => (curTrail() ? curTrail().trail : state.park || PROJECT.all_parks_title);
  // how the mileage breaks down at the level on show (data/explore.json)
  const levelData = () => { const t = curTrail(); return t ? data.explore.trails[t.id] : state.park ? data.explore.parks[state.park] : data.explore.all; };
  const share = (part, whole) => { const p = whole ? part / whole * 100 : 0; return p === 0 ? "0%" : p < 1 ? "<1%" : `${Math.round(p)}%`; };
  // the TAI Breakdown's shares: under 1% is given to the nearest 0.1 (and anything smaller than that as "<0.1%")
  const shareFine = (part, whole) => { const p = whole ? part / whole * 100 : 0;
    return p === 0 ? "0%" : p < 0.05 ? "<0.1%" : p < 0.95 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`; };

  async function loadExtra() {
    const get = (f) => fetch(`data/${f}`).then((r) => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); });
    [data.explore, data.files] = await Promise.all([get("explore.json"), get("downloads.json").catch(() => ({ files: {}, sheets: {} }))]);
    [data.explore.all, ...Object.values(data.explore.parks || {}), ...Object.values(data.explore.trails || {})].forEach(surfaceAside);
    data.sections = new Map();
  }
  // one trail's 5 m sections in walking order, and its stretches over a limit: fetched when first needed
  function trailSections(id) {
    if (!data.sections.has(id)) data.sections.set(id, fetch(`data/sections/${encodeURIComponent(id)}.json`).then((r) => {
      if (!r.ok) throw new Error(`sections: ${r.status}`);
      return r.json();
    }).then((s) => ({ ...s,
      sections: s.sections.map(([from_ft, len_ft, grade, xslope, width, surf, firm, check, lng, lat, check_ns], idx) => (
        { idx, from_ft, len_ft, grade, xslope, width, get check() { return noSurface && check_ns !== undefined ? check_ns : check; }, width_min: lng == null ? null : narrowestAt(lng, lat, data.trailById.get(id)?.seg_ids), surface: surf == null ? "" : s.surfaces[surf], firm, lng, lat })),
      fixes: s.fixes.map((f, idx) => ({ ...f, idx })) })));
    return data.sections.get(id);
  }

  // the drawing code above reads these; here they follow the tab
  function syncOld() {
    // a project can show the standards as one more tick box in the Data group instead of their own tab ("standards_toggle")
    const std = state.tab === "std" || (state.tab === "data" && !!state.stdOn && PROJECT.features?.standards_toggle === true);
    // the Data section has no switch: folded shut, the trail measurements are off the map; open, they are on
    state.dataOn = !state.folded.has("Data");
    state.mode = "explore";
    state.check = std;
    state.showTrails = !std && state.dataOn && !state.useFilter;
    state.filterView = !std && state.dataOn && state.useFilter;
  }

  // ---------- level: all parks / a park / a trail ----------
  // the trails that use a segment (a stretch of tread can be shared by two or more)
  function trailsOnSegment(segId) {
    const seg = data.segments.features.find((f) => f.properties.seg_id === segId)?.properties;
    if (!seg) return [];
    const names = Array.isArray(seg.trails) ? seg.trails : JSON.parse(seg.trails || "[]");
    return names.map((n) => data.trailByName.get(`${seg.park}|${n}`)?.id).filter(Boolean);
  }
  // a click on tread that several trails share: the reader says which one
  function trailChoice(ids, lngLat) {
    const el = document.createElement("div");
    el.className = "pop";
    el.innerHTML = `<header class="pop-head"><span class="eyebrow">${ids.length} trails share this stretch</span><h3>Open which trail?</h3></header>
      <div class="pop-body"><ul class="trail-list">${ids.map((id) => `<li><button data-open="${esc(id)}">${esc(data.trailById.get(id).trail)}</button></li>`).join("")}</ul></div>`;
    $$("[data-open]", el).forEach((b) => {
      b.addEventListener("click", () => selectTrail(b.dataset.open, true));
      b.addEventListener("mouseenter", () => highlight(b.dataset.open));
      b.addEventListener("focus", () => highlight(b.dataset.open));
    });
    popup.options.anchor = undefined;
    popup.setLngLat(lngLat).setDOMContent(el).addTo(map);
  }
  function highlight(id) {
    if (map?.getLayer("trail-hi")) ["trail-hi", "trail-sel"].forEach((l) => map.setFilter(l, ["==", ["get", "id"], id || ""]));
  }
  function showPark() {
    $("#park-btn").textContent = state.park || "All parks";
    $$("#park-menu [role=option]").forEach((o) => o.setAttribute("aria-selected", String(o.dataset.value === state.park)));
  }
  // the address carries the level, so a park or a trail can be sent as a link and Back works
  function writeHash(replace = false) {
    const t = curTrail();
    const h = t ? `#/trail/${t.id}` : state.park ? `#/park/${key(state.park)}` : "#/";
    if ((location.hash || "#/") === h) return;
    history[replace ? "replaceState" : "pushState"](null, "", h);
  }
  function readHash() {
    const [, kind, id = ""] = decodeURIComponent(location.hash).split("/");
    if (kind === "trail" && data.trailById.has(id)) return selectTrail(id, true);
    setPark((kind === "park" && data.parks.find((p) => key(p) === id)) || "");
  }
  // auto: the map view chose the park (parkFromView), so the map is left where it is
  function setPark(park, auto = false) {
    if (auto && state.trailId) return;            // a chosen trail keeps its park while the map is moved
    state.listQ = "";
    if (!auto && park && park !== state.park && !panelOpen()) setPanel(true);
    if (state.trailId) { state.trailId = null; highlight(null); }
    if (!auto && park && park !== state.park) track("park_open", { park });
    state.park = park;
    showPark();
    const b = park ? data.parkBounds[park] : data.meta.bounds;
    if (map && b && !auto) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, duration: 700 });
    popup?.remove();
    renderAll();
    if (!auto) $("#panel").scrollTop = 0;
    writeHash(auto);
  }
  // ---------- where the open trail starts and ends, and which way it is walked ----------
  // Two labelled markers on the map, from the first and the last section of the
  // trail in walking order. A walk that comes back to where it began (a loop, or
  // out and back) gets one marker for both.
  const ENDS_SAME_FT = 80;
  // The arrows that show the direction walked: how far apart along the line (screen
  // pixels), and the jump between two neighbouring sections (feet) past which the
  // line is broken instead of drawn straight across.
  const WALK_ARROW_EVERY_PX = 150, WALK_BREAK_FT = 60;
  const groundFt = (a, b) => Math.hypot((b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180), b.lat - a.lat) * 364000;
  function drawWalkDir(pts) {
    const lines = [];
    pts.forEach((p, i) => {
      if (!i || groundFt(pts[i - 1], p) > WALK_BREAK_FT) lines.push([]);
      lines[lines.length - 1].push([p.lng, p.lat]);
    });
    map.getSource("walk-dir")?.setData({ type: "FeatureCollection", features: lines.filter((l) => l.length > 1)
      .map((l) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l } })) });
  }
  let endMarkers = [], endsFor = null, endsAsked = null;
  function endMarker(kind, label, at) {
    const el = Object.assign(document.createElement("div"), { className: `trail-end ${kind}` });
    el.innerHTML = `<span class="trail-end-dot"></span><span class="trail-end-label">${esc(label)}</span>`;
    return new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([at.lng, at.lat]).addTo(map);
  }
  // The dots, their labels and the direction arrows show from the zoom at which the whole
  // trail fills the map (where the map goes when the trail is opened) and closer, and stay
  // for two zoom levels out from there; zoomed out past that, they are taken off.
  const ENDS_ZOOM_SLACK = 2;
  function showEnds() {
    if (!map) return;
    const t = endsFor && data.trailById.get(endsFor);
    let on = true;
    if (t?.bbox) {
      const fit = map.cameraForBounds([[t.bbox[0], t.bbox[1]], [t.bbox[2], t.bbox[3]]], { padding: 70, maxZoom: 16 });
      on = !fit || map.getZoom() >= fit.zoom - ENDS_ZOOM_SLACK;
    }
    endMarkers.forEach((m) => { m.getElement().hidden = !on; });
    if (map.getLayer("walk-dir")) map.setLayoutProperty("walk-dir", "visibility", on ? "visible" : "none");
  }
  async function applyTrailEnds() {
    const id = state.trailId || null;
    if (id === endsFor || (id && id === endsAsked)) return;
    endsAsked = null;
    endMarkers.forEach((m) => m.remove());
    endMarkers = [];
    endsFor = null;
    if (map) drawWalkDir([]);
    if (!id || !map || !data.sections) return;      // nothing open, or not ready yet: asked again at the next draw
    endsAsked = id;
    let s = null;
    try { s = await trailSections(id); } catch (e) { /* no markers for this trail */ }
    if (endsAsked !== id) return;                 // another trail was opened in the meantime
    endsAsked = null;
    if ((state.trailId || null) !== id) return;
    endsFor = id;
    const pts = (s?.sections || []).filter((x) => x.lng != null && x.lat != null);
    if (!pts.length) return;
    // the build gives the outer end of the first and of the last section, so each dot sits on
    // the very end of the line (a section's own point is its middle, half a section short)
    const tip = (i, p) => (s.ends?.[i] ? { lng: s.ends[i][0], lat: s.ends[i][1] } : p);
    const a = tip(0, pts[0]), b = tip(1, pts[pts.length - 1]);
    const ft = groundFt(a, b);
    drawWalkDir([a, ...pts, b]);
    endMarkers = ft <= ENDS_SAME_FT ? [endMarker("both", "Start and end", a)]
      : [endMarker("start", "Start", a), endMarker("end", "End", b)];
    showEnds();
  }

  function selectTrail(id, zoom = false) {
    if (id !== state.trailId) state.listQ = "";
    if (id && id !== state.trailId && !panelOpen()) setPanel(true);
    if (id !== state.trailId) { state.trailSel = new Set(); state.trailMode = "show"; state.fix = null; }
    const opened = id && id !== state.trailId;
    state.trailId = id || null;
    const t = curTrail();
    if (t && opened) track("trail_open", { trail: t.trail, park: t.park });
    if (t && state.park !== t.park) { state.park = t.park; showPark(); }
    highlight(state.trailId);
    popup?.remove();
    renderAll();
    $("#panel").scrollTop = 0;
    if (t && zoom && state.view === "map" && map) zoomTrail(t);
    writeHash();
  }
  function setTab(tab, focus = false) {
    if (tab !== state.tab) track("tab_open", { tab });
    state.tab = tab;
    popup?.remove();
    renderAll();
    $("#panel").scrollTop = 0;
    if (focus) $(`#tab-${tab}`)?.focus();
  }
  // Every section of the side panel can be folded to its heading, so the ones not needed stack
  // out of the way. What is folded is remembered by heading while the page stays open.
  function foldable() {
    if (feature("folding") === false) return;        // a project can keep every section open, with no fold buttons
    $$("#tab-body .group > .group-h, #tab-body .tai > .tai-h").forEach((head) => {
      const box = head.parentElement, title = $("h2, span", head) || head;
      if ($(".fold", head)) return;
      const name = title.textContent.trim(), body = head.nextElementSibling;
      const btn = Object.assign(document.createElement("button"), { type: "button", className: "fold" });
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg><span class="sr-only">Show or hide ${esc(name)}${name === "Data" ? " (also turns the trail measurements on the map on or off)" : ""}</span>`;
      const set = (shut) => { box.classList.toggle("folded", shut); btn.setAttribute("aria-expanded", String(!shut)); if (body) body.hidden = shut; };
      btn.addEventListener("click", () => { const shut = !box.classList.contains("folded"); shut ? state.folded.add(name) : state.folded.delete(name); set(shut);
        if (name === "Data") { renderAll(); $$("#tab-body .group-h h2").find((h) => h.textContent.trim() === "Data")?.parentElement.querySelector(".fold")?.focus(); } });
      head.prepend(btn);
      set(state.folded.has(name));
    });
  }
  function renderAll() {
    renderPanel();
    foldable();
    mapLayersPanel();
    if (map?.getLayer("chunks")) { applyChunkStyle(); applyPhotoLayer(); applyTrailEnds(); }
    syncWidthKey();
    if (state.view === "list") renderList();
  }
  function setMode() { popup?.remove(); renderAll(); }            // the units setting draws everything again
  function refreshExplore() { const y = $("#panel").scrollTop; renderAll(); $("#panel").scrollTop = y; }
  function syncListSwitch() {}                                    // the list's own bar says what it shows
  function onMapReady() { highlight(state.trailId); if (location.hash.length > 2) readHash(); }

  // ---------- side panel ----------
  const TABS = [["data", "Explore the data"], ["std", "Standards"], ["files", "Files"]];
  // A project can leave parts of the page out ("features" in its settings): tabs, the Limits view, the park picker.
  // With nothing set, everything is shown.
  const feature = (k, dflt = true) => (PROJECT.features && k in PROJECT.features ? PROJECT.features[k] : dflt);
  const tabsOn = () => { const want = feature("tabs", null); const t = want ? TABS.filter(([id]) => want.includes(id)) : TABS; return t.length ? t : TABS; };
  function renderPanel() {
    syncOld();
    if (!tabsOn().some(([id]) => id === state.tab)) state.tab = tabsOn()[0][0];
    const pick = $(".park-pick"); if (pick) pick.style.display = feature("park_picker") === false ? "none" : "";   // .park-pick is a flex row, so [hidden] alone would not hide it
    const t = curTrail(), lv = level();
    $("#crumbs").innerHTML = `<button data-up=""${lv === "all" ? ' aria-current="page"' : ""}>All parks</button>`
      + (lv === "all" ? "" : `<span aria-hidden="true">/</span><button data-up="park"${lv === "park" ? ' aria-current="page"' : ""}>${esc(t ? t.park : state.park)}</button>`)
      + (t ? `<span aria-hidden="true">/</span><button aria-current="page">${esc(t.trail)}</button>` : "");
    $$("#crumbs [data-up]").forEach((b) => b.addEventListener("click", () => {
      if (b.hasAttribute("aria-current")) return;
      setPark(b.dataset.up ? (t ? t.park : state.park) : "");
    }));
    $("#tabs").style.display = tabsOn().length < 2 ? "none" : "";      // one tab needs no tab bar
    $("#tabs").innerHTML = tabsOn().map(([id, name]) => `<button role="tab" id="tab-${id}" data-tab="${id}" aria-controls="tab-body"
      aria-selected="${state.tab === id}" tabindex="${state.tab === id ? 0 : -1}">${name}</button>`).join("");
    $$("#tabs [data-tab]").forEach((b, i, all) => {
      b.addEventListener("click", () => setTab(b.dataset.tab, true));
      b.addEventListener("keydown", (e) => {
        const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
        if (to === null) return;
        e.preventDefault();
        setTab(all[(to + all.length) % all.length].dataset.tab, true);
      });
    });
    const body = $("#tab-body");
    body.setAttribute("aria-labelledby", `tab-${state.tab}`);
    body.innerHTML = { data: dataTab, std: stdTab, files: filesTab }[state.tab](t);
    if (state.tab === "data") {
      explorePanel();                             // the trail measurements: color by a measure, or filter
      $$("#explore-host > section").slice(1).forEach((s) => $("#explore-more").append(s));
    }
    wirePanel(t);
    drawWins(t);
  }

  // a trail's four measures at a glance, at the top of its page: one line each, the typical
  // value first, then the extreme. The colors are the same ranges as on the map.
  // The overview's steepest running slope, highest cross slope and narrowest width are
  // buttons. Choosing one switches the Data section to that measure and zooms the map to
  // where it was measured.
  //   slopes: every section within half a percent of the trail's highest value (the whole
  //           number the overview shows), each with a label beside it
  //   width:  the Data section shows trail width alone. The narrowest width is recorded once for a whole surveyed segment, not at a
  //           spot, so the map goes to the segment (or segments) that carry the trail's value
  //
  // A slope's label ("Running slope 29%") is placed where it covers no trail line, with a
  // thin callout line from the section to it that runs under the trail lines. It goes away
  // when the map is zoomed more than PEAK_ZOOM_SPAN levels in or out from where the click
  // left it, when any other button is used (the map's own + and - excepted), and when
  // another trail opens.
  const PEAK_ZOOM_SPAN = 2;
  let peaks = [], peakFor = "", peakZoom = null, peakArriving = false;
  function clearPeaks() {
    peaks.forEach((k) => k.marker.remove());
    peaks = []; peakFor = ""; peakZoom = null;
    map?.getSource("peak-stem")?.setData({ type: "FeatureCollection", features: [] });
  }
  // The labels are placed by arithmetic on the trail lines themselves, not by asking the map
  // what it has drawn, so a label can be put in its place before the map has arrived there
  // and shows the moment the map starts to move.
  const mercXY = (lng, lat) => [(lng + 180) / 360, (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2];
  let trailLinesXY = null;                      // every trail line of the project, once, in map units
  const allTrailLines = () => (trailLinesXY ||= data.segments.features.flatMap((f) =>
    (f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry.coordinates]).map((l) => l.map(([x, y]) => mercXY(x, y)))));
  // does the line from a to b pass through the box [x0, y0, x1, y1]?
  function crosses(a, b, box) {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (const [p, q] of [[-dx, a[0] - box[0]], [dx, box[2] - a[0]], [-dy, a[1] - box[1]], [dy, box[3] - a[1]]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    }
    return true;
  }
  // put each label at the nearest spot around its section that is clear of every trail line,
  // of the other labels and of the map's edge; then draw the callout lines. cam = the view
  // to place them for ({center: [lng, lat], zoom}); left out, the view the map has now.
  // a view of the map as plain arithmetic: where a place falls on the screen and back, and
  // the trail lines that come anywhere near it, in screen pixels
  function viewLines(cam) {
    const c0 = cam ? cam.center : map.getCenter().toArray(), zoom = cam ? cam.zoom : map.getZoom();
    const cv = map.getCanvas(), W = cv.clientWidth, H = cv.clientHeight, k0 = 512 * 2 ** zoom, [cx, cy] = mercXY(c0[0], c0[1]);
    const px = ([x, y]) => [(x - cx) * k0 + W / 2, (y - cy) * k0 + H / 2];
    const lngLat = (x, y) => { const mx = (x - W / 2) / k0 + cx, my = (y - H / 2) / k0 + cy;
      return [mx * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180 / Math.PI]; };
    const near = allTrailLines().map((l) => l.map(px)).filter((l) => l.some(([x, y]) => x > -300 && x < W + 300 && y > -300 && y < H + 300));
    // how many pieces of trail line pass through a box grown by LINE (half the thickest trail
    // line and its glow), so that a label clear of the box is clear of the drawn line
    const hits = (box, LINE = 9) => { const wide = [box[0] - LINE, box[1] - LINE, box[2] + LINE, box[3] + LINE];
      let n = 0; for (const l of near) for (let i = 1; i < l.length; i++) if (crosses(l[i - 1], l[i], wide)) n++; return n; };
    return { W, H, px, lngLat, hits };
  }
  function placePeaks(cam) {
    if (!peaks.length || !map) return;
    const { W, H, px, lngLat, hits: lineHits } = viewLines(cam);
    const taken = [], stems = [];
    peaks.forEach((k) => {
      const el = k.marker.getElement(), w = el.offsetWidth / 2 + 8, h = el.offsetHeight / 2 + 8;
      const p = px(mercXY(k.c.lng, k.c.lat));
      let best = null;
      for (const d of [52, 70, 90, 115]) {
        // straight up first, then round to either side
        for (const deg of [-90, -60, -120, -30, -150, 0, 180, 30, 150, 60, 120, 90]) {
          const x = p[0] + d * Math.cos(deg * Math.PI / 180), y = p[1] + d * Math.sin(deg * Math.PI / 180);
          const box = [x - w, y - h, x + w, y + h];
          if (box[0] < 6 || box[1] < 6 || box[2] > W - 6 || box[3] > H - 6) continue;
          if (taken.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
          const hits = lineHits(box);
          if (!best || hits < best.hits) best = { x, y, box, hits };
          if (!hits) break;
        }
        if (best && !best.hits) break;
      }
      if (!best) { el.style.visibility = "hidden"; return; }     // the section is off the map: nothing to point at
      taken.push(best.box);
      const at = lngLat(best.x, best.y);
      k.marker.setLngLat(at);
      el.style.visibility = "visible";
      stems.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[k.c.lng, k.c.lat], at] } });
    });
    map.getSource("peak-stem")?.setData({ type: "FeatureCollection", features: stems });
  }
  document.addEventListener("click", (e) => {
    if (!peaks.length) return;
    const b = e.target.closest?.("button, a[href], input, select, summary, [role=tab], [role=option]");
    if (b && !b.closest(".maplibregl-ctrl-zoom-in, .maplibregl-ctrl-zoom-out")) clearPeaks();
  }, true);
  async function goToPeak(t, key) {
    clearPeaks();
    let box = null;
    const grow = ([x, y]) => { box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]; };
    if (key === "width") {
      const segs = data.segments.features.filter((f) => t.seg_ids.includes(f.properties.seg_id) && has(f.properties.width_min));
      const low = Math.min(...segs.map((f) => f.properties.width_min));
      segs.filter((f) => f.properties.width_min <= low + 0.5).forEach((f) => f.geometry.coordinates.flat(f.geometry.type === "MultiLineString" ? 1 : 0).forEach(grow));
      // trail width on its own: no slope colors and no surface dots over it
      state.widthBySize = true; state.noColor = true; state.showSurface = false;
    } else {
      let s = null;
      try { s = await trailSections(t.id); } catch (e) { return; }
      const secs = s.sections.filter((c) => has(c[key]) && c.lng != null && c.lat != null);
      const top = Math.max(...secs.map((c) => Math.abs(c[key])));
      const at = secs.filter((c) => Math.abs(c[key]) >= top - 0.5);
      at.forEach((c) => grow([c.lng, c.lat]));
      state.noColor = false;
      if (state.metric !== key) state.metric = key;
      state.bins = new Set(data.meta[key].labels.map((_, i) => i));   // every range, the whole slider: nothing hides the spot
      state.lo = 0; state.hi = 30;
      if ((state.trailId || null) === t.id) {
        peakFor = t.id;
        peaks = at.map((c) => {
          const el = Object.assign(document.createElement("div"), { className: "peak-flag",
            textContent: `${key === "grade" ? "Running slope" : "Cross slope"} ${Math.abs(c[key]).toFixed(0)}%` });
          el.style.visibility = "hidden";                        // shown once placePeaks has found it a clear spot
          return { c, marker: new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([c.lng, c.lat]).addTo(map) };
        });
      }
    }
    state.useFilter = false;
    state.folded.delete("Data");
    setView("map");
    refreshExplore();
    $(`[data-peak="${key}"]`)?.focus();
    if (!box) return;
    const cam = map.cameraForBounds([[box[0], box[1]], [box[2], box[3]]], { padding: 120, maxZoom: 17.5 });
    if (!cam) return;
    const to = { center: cam.center.toArray ? cam.center.toArray() : cam.center, zoom: cam.zoom };
    if (peaks.length) {
      // placed now for the view the map is about to reach; the zoom rule waits until it gets there
      peakZoom = to.zoom; peakArriving = true;
      placePeaks(to);
      map.once("moveend", () => { peakArriving = false; });
    }
    map.easeTo({ ...to, bearing: 0, pitch: 0, duration: 800 });
  }
  function trailGlance(t) {
    const line = (icon, name, main, extra) => `<tr><th scope="row">${ico(icon, 15)}${name}</th>${extra === null ? `<td colspan="2">${main}</td>` : `<td>${main}</td><td>${extra}</td>`}</tr>`;
    const lbl = (w) => `<small>${w}</small>`;
    // the extreme of each measure is a button that takes the map there (see goToPeak)
    const peak = (key, say, shown, inner) => `<button type="button" class="peak" data-peak="${key}" title="Show on the map" aria-label="${say}, ${shown}. Show on the map.">${inner}</button>`;
    return `<table class="glance"><caption class="sr-only">${esc(t.trail)} at a glance</caption>
      ${line("grade", "Running slope", `${chip(t.grade_typ)} ${lbl("typical")}`, has(t.grade_max) ? peak("grade", "Steepest running slope", `${Number(t.grade_max).toFixed(0)}%`, `${chip(t.grade_max)} ${lbl("steepest")}`) : "")}
      ${line("xslope", "Cross slope", `${chip(t.xslope_typ, "xslope")} ${lbl("typical")}`, has(t.xslope_max) ? peak("xslope", "Highest cross slope", `${Number(t.xslope_max).toFixed(0)}%`, `${chip(t.xslope_max, "xslope")} ${lbl("highest")}`) : "")}
      ${line("width", "Width", has(t.width_typ) ? `<b>${widthTxt(t.width_typ)} ${widthUnit()}</b> ${lbl("typical")}` : "not enough data", has(t.width_min) ? peak("width", "Minimum width", `${widthTxt(t.width_min)} ${widthUnit()}`, `<b>${widthTxt(t.width_min)} ${widthUnit()}</b> ${lbl("minimum")}`) : "")}
      ${line("surface", "Surface", `<b>${esc(t.surfaces || "not recorded")}</b>`, null)}</table>`;
  }
  function levelHead(t) {
    const nums = (items) => `<dl class="keynums">${items.map(([v, k]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
    // A trail's header is its name on the left and two small buttons in the upper right: the
    // document button for its Summary Sheet (which the trail's name opens too) and the locator
    // that zooms the map to it. Parks and "all parks" have the name only.
    const locate = (what) => `<button type="button" class="head-btn" data-locate title="Zoom the map to ${esc(what)}" aria-label="Zoom the map to ${esc(what)}">
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 2v3.500M12 18.500V22M2 12h3.500M18.500 12H22"/></svg></button>`;
    const title = (inner, buttons) => `<div class="lvl-title"><h2>${inner}</h2><span class="head-btns">${buttons}</span></div>`;
    if (t) return `<span class="eyebrow">${esc(t.park)}</span>${title(
      t.profile_pdf ? `<a href="${esc(t.profile_pdf)}" target="_blank" rel="noopener" title="Open the Summary Sheet (accessible PDF)">${esc(t.trail)}<span class="sr-only">: open the Summary Sheet (accessible PDF)</span></a>` : esc(t.trail),
      (t.profile_pdf ? `<a class="head-btn" href="${esc(t.profile_pdf)}" target="_blank" rel="noopener" title="Summary Sheet (accessible PDF)" aria-label="Summary Sheet for ${esc(t.trail)} (accessible PDF)">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/></svg></a>` : "") + locate(t.trail))}`;
    if (state.park) {
      const p = data.explore.parks[state.park];
      return `<span class="eyebrow">${p.mapped ? `Surveyed ${esc(p.mapped)}` : esc(PROJECT.park_word)}</span><h2>${esc(state.park)}</h2>`;
    }
    return `<span class="eyebrow">${esc(PROJECT.owner)}</span><h2>${esc(PROJECT.all_parks_title)}</h2>`;
  }
  // The Overview of a park, or of all parks: the same group, in the same place and the same
  // layout, as a trail's Overview (key numbers, then the four measures at a glance). Worked out
  // from the surveyed segments in view: "typical" is the value half the surveyed length is at or
  // under (each segment's own typical value, weighted by its length); steepest, highest and
  // minimum are the extremes of any segment; surface lists the commonest types by length.
  function levelInfoGroup() {
    const park = state.park, d = levelData();
    const segs = data.segments.features.map((f) => f.properties).filter((r) => !park || r.park === park);
    const numOf = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
    const typical = (key) => { const rows = segs.map((r) => [numOf(r[key]), +r.length_mi || 0]).filter(([v, L]) => v != null && L > 0).sort((a, b) => a[0] - b[0]);
      const whole = rows.reduce((n, [, L]) => n + L, 0); let run = 0;
      for (const [v, L] of rows) { run += L; if (run >= whole / 2) return v; }
      return null; };
    const most = (key, f) => { const v = segs.map((r) => numOf(r[key])).filter((x) => x != null); return v.length ? f(...v) : null; };
    const surfaces = data.explore.surfaces.map((n, i) => [n, d.surface?.[i] || 0]).filter(([, ft]) => ft > 0).sort((a, b) => b[1] - a[1]);
    const shown = surfaces.filter(([, ft]) => ft / (d.len_ft || 1) >= 0.1).slice(0, 3).map(([n]) => n);
    const line = (icon, name, main, extra) => `<tr><th scope="row">${ico(icon, 15)}${name}</th>${extra === null ? `<td colspan="2">${main}</td>` : `<td>${main}</td><td>${extra}</td>`}</tr>`;
    const lbl = (w) => `<small>${w}</small>`, na = "not enough data";
    const gT = typical("grade_typ"), gM = most("grade_max", Math.max), xT = typical("xslope_typ"), xM = most("xslope_max", Math.max);
    const wT = typical("width_typ"), wM = most("width_min", Math.min);
    const nums = park ? [[dist(d.len_ft / 5280), "surveyed"], [data.explore.parks[park].trails, "trails"], [data.explore.parks[park].photos, "photos"]]
      : [[dist(d.len_ft / 5280), "surveyed"], [data.trails.length, "trails"], [data.photos.features.length, "photos"]];
    return `<section class="group trail-info"><header class="group-h"><h2>Overview</h2></header><div class="group-b">
      <dl class="keynums">${nums.map(([v, k]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      <table class="glance"><caption class="sr-only">${esc(levelName())} at a glance</caption>
        ${line("grade", "Running slope", gT == null ? na : `${chip(gT)} ${lbl("typical")}`, gM == null ? "" : `${chip(gM)} ${lbl("steepest")}`)}
        ${line("xslope", "Cross slope", xT == null ? na : `${chip(xT, "xslope")} ${lbl("typical")}`, xM == null ? "" : `${chip(xM, "xslope")} ${lbl("highest")}`)}
        ${line("width", "Width", wT == null ? na : `<b>${widthTxt(wT)} ${widthUnit()}</b> ${lbl("typical")}`, wM == null ? "" : `<b>${widthTxt(wM)} ${widthUnit()}</b> ${lbl("minimum")}`)}
        ${line("surface", "Surface", `<b>${esc(shown.join(", ") || surfaces[0]?.[0] || "not recorded")}</b>`, null)}</table>
    </div></section>`;
  }

  // ---- tab 1: explore the data ----
  // Explore tab, a trail: its key numbers, its four measures, its written summary and its
  // priority, together under one heading
  function trailInfoGroup(t) {
    const nums = [[has(t.length_mi) ? dist(t.length_mi, t.length_mi < 0.5 ? 2 : 1) : "not enough data", "length"],
      ...(has(t.gain_ft) ? [[elev(t.gain_ft), "gain"], [elev(t.loss_ft), "loss"]] : []), [trailPhotos(t).length, "photos"]];
    return `<section class="group trail-info"><header class="group-h"><h2>Overview</h2></header><div class="group-b">
      <dl class="keynums">${nums.map(([v, k]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      ${trailGlance(t)}
      ${t.barrier_summary ? `<div class="note"><p>${esc(t.barrier_summary)}</p></div>` : ""}
      ${t.priority ? `<p class="trail-top"><span class="tag brown">Priority: ${esc(t.priority)}</span></p>` : ""}
    </div></section>`;
  }
  function dataTab(t) {
    const notes = t ? [["Context", t.context], ["General user summary", t.user_summary]].filter(([, v]) => v) : [];
    return `<div class="lvl">${levelHead(t)}</div>
      ${t ? trailInfoGroup(t) : levelInfoGroup()}
      <div id="explore-host" class="host"></div>
      ${t ? alongGroup(t) : ""}
      ${feature("breakdown") === false ? "" : breakdownGroup()}
      ${t ? "" : drillGroup()}
      ${t && feature("barriers") !== false ? `<section class="group barriers"><header class="group-h"><h2>Barriers</h2></header><div class="group-b">${
        (t.barrier_issue ? `<h4>Barriers noted</h4><div>${t.barrier_issue.split(",").map((x) => `<span class="tag brown">${esc(x.trim())}</span>`).join("")}</div>` : "")
        + notes.map(([k, v]) => `<h4>${k}</h4><div class="note"><p>${esc(v)}</p></div>`).join("")
        + `<div id="trail-photos"></div>`}</div></section>` : ""}
      <div id="explore-more" class="host"></div>`;
  }

  // "How the mileage breaks down": a real table (range, length, share) whose
  // middle column is drawn as bars, so it reads the same by eye and by screen reader
  const CHARTS = [["grade", "Running slope"], ["xslope", "Cross slope"], ["width", "Width"], ["surface", "Surface"]];
  function breakdownGroup() {
    const d = levelData(), kind = state.chart, name = CHARTS.find(([id]) => id === kind)[1];
    const firmTypes = new Set(data.meta.check?.firm_stable || []);
    const rows = kind === "surface"
      ? data.explore.surfaces.map((n, i) => [n, d.surface[i] || 0, firmTypes.has(n) ? PLAIN_TAN : "#6b4f36"]).concat([["Not recorded", d.surface_na, null]])
      : data.meta[kind].labels.map((l, i) => [kind === "width" && metric() ? l.replace(/\d+/g, (n) => Math.round(n * 2.54)).replace(/\bin\b/, "cm") : l, d[kind][i], data.meta[kind].colors[i]]).concat([["Not enough data", d[`${kind}_na`], null]]);
    const max = Math.max(...rows.map((r) => r[1]), 1);
    return `<section class="group"><header class="group-h"><h2>TAI Breakdown</h2></header><div class="group-b">
      <div class="seg-control chart-pick" role="group" aria-label="Measure">${CHARTS.map(([id, n]) =>
        `<button data-chart="${id}" aria-pressed="${kind === id}">${n}</button>`).join("")}</div>
      <table class="bars"><caption class="sr-only">${name}, ${esc(levelName())}: length of trail in each range</caption>
        <thead class="sr-only"><tr><th scope="col">Range</th><th scope="col">Bar</th><th scope="col">Length</th><th scope="col">Share</th></tr></thead>
        <tbody>${rows.filter((r) => r[1] > 0).map(([label, ft, color]) => `<tr><th scope="row">${esc(label)}</th>
          <td class="barcell" aria-hidden="true"><i class="${color ? "" : "na"}" style="width:${(ft / max * 100).toFixed(1)}%${color ? `;background:${color}` : ""}"></i></td>
          <td class="num">${span(ft)}</td><td class="num">${shareFine(ft, d.len_ft)}</td></tr>`).join("")}</tbody></table>
      ${kind === "surface" ? `<p class="count">Firm and stable ${span(d.firm.yes)} (${shareFine(d.firm.yes, d.len_ft)}), not firm and stable ${span(d.firm.no)} (${shareFine(d.firm.no, d.len_ft)}).</p>` : ""}
    </div></section>`;
  }

  // the way down a level: parks, then the park's trails
  function drillGroup() {
    if (!state.park) return `<section class="group"><header class="group-h"><h2>Parks</h2></header><div class="group-b">
      <ul class="trail-list">${data.parks.map((p) => `<li><button data-park="${esc(p)}"><span>${esc(p)}</span>
        <span class="meta">${plain(dist(data.explore.parks[p].len_ft / 5280))} &middot; ${data.explore.parks[p].trails} trails</span></button></li>`).join("")}</ul></div></section>`;
    const ts = data.trails.filter((x) => x.park === state.park);
    return `<section class="group"><header class="group-h"><h2>Trails in this park</h2></header><div class="group-b">
      <ul class="trail-list">${ts.map((x) => `<li><button data-id="${esc(x.id)}"><span>${esc(x.trail)}</span>
        <span class="meta">${has(x.length_mi) ? plain(dist(x.length_mi, 1)) : ""}</span></button></li>`).join("")}</ul></div></section>`;
  }

  // ---- along the trail: the elevation profile, then one strip per measure on the same distance axis ----
  // The strips (one bar each for running slope, cross slope, width, surface and the standard,
  // along the trail's length) are switched off while the site is developed: they need more
  // work. All their code is kept. Set this to true to bring back the strips in the side panel
  // and the "Open larger" viewer that shows them under the elevation chart.
  const SHOW_STRIPS = false;
  // The same for "Stretches over a limit" (the fix list): its section on a trail's Standards tab,
  // its table in the list view, its CSV on the Files tab and the stretch counts beside trail
  // names are all switched off while the site is developed. Set to true to bring them back.
  const SHOW_FIXES = false;
  // "Least over a limit, first" (the trails ranked by how little is over an ODA limit, on the
  // Standards tab of a park and of all parks) is switched off for now as well. Code kept.
  const SHOW_CLOSEST = false;
  // Tables as files (the CSV downloads on the Files tab and the list view's "Download this
  // table") are offered only where the project's settings say so ("offer_tables": true).
  const offerTables = () => PROJECT.offer_tables === true;
  function alongGroup(t) {
    if (!SHOW_STRIPS && !t.profile_png) return "";
    return `<section class="group"><header class="group-h"><h2>Elevation</h2>
        ${SHOW_STRIPS ? `<button class="btn ghost small" id="along-open" aria-haspopup="dialog">Open larger</button>` : ""}</header><div class="group-b">
      ${t.profile_png ? `<button class="imgbtn" id="profile-open" aria-label="Enlarge the elevation profile">
        <img class="profile" src="${esc(t.profile_png)}" alt="${esc(profileAlt(t))}"></button>` : ""}
      ${SHOW_STRIPS ? `<div id="strips" class="strips"><p class="hint">Loading this trail's sections&hellip;</p></div>` : ""}
    </div></section>`;
  }
  // the elevation profile and every strip, large, in their own viewer
  async function openAlong(t) {
    const box = $("#lightbox");
    box.innerHTML = `<div class="pop photo-large profile-large along-large"><header class="pop-head"><span class="eyebrow">${esc(t.park)}</span>
        <h3>${esc(t.trail)}: Along the Trail</h3></header>
      <button class="close" data-close aria-label="Close this view" title="Close"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <div class="pop-body">${t.profile_png ? `<img src="${esc(t.profile_png)}" alt="${esc(profileAlt(t))}">` : ""}
        <div class="strips large"><p class="hint">Loading this trail's sections&hellip;</p></div></div></div>`;
    $("[data-close]", box).addEventListener("click", () => box.close());
    box.showModal();
    const host = $(".strips.large", box), img = $(".pop-body > img", box);
    drawStrips(t, await trailSections(t.id), host, true);
    $(".strip-area", box)?.focus();
    // the strips sit exactly under the chart's distance axis: same start, same end
    const axis = img && await chartAxis(img);
    if (axis) { host.style.setProperty("--a0", axis[0]); host.style.setProperty("--a1", axis[1]); }
  }
  // where the distance axis starts and ends across a profile chart image, as shares of its
  // width: the longest dark line in the lower half of the picture. null if it cannot be found.
  async function chartAxis(img) {
    try {
      await img.decode();
      const w = img.naturalWidth, h = img.naturalHeight, top = Math.floor(h / 2);
      const cx = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true });
      cx.drawImage(img, 0, 0);
      const px = cx.getImageData(0, top, w, h - top).data;
      let best = [0, 0, 0];
      for (let y = 0; y < h - top; y++) {
        let n = 0, first = -1, last = -1;
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (px[i + 3] > 128 && 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < 110) { n++; if (first < 0) first = x; last = x; }
        }
        if (n > best[0]) best = [n, first, last];
      }
      return best[0] > w * 0.5 ? [best[1] / w, (best[2] + 1) / w] : null;
    } catch (e) { return null; }
  }
  const band = (v, edges) => (v == null ? -1 : edges.filter((e) => v >= e).length);
  const STRIP_NA = "#e9e7e1";
  // the strips are drawn twice: small in the side panel, and large in their own viewer
  // (openAlong), where the standard always has its strip and every range has its key
  function drawStrips(t, s, host = $("#strips"), large = false) {
    const m = data.meta, total = s.total_ft || 1, secs = s.sections, std = large || state.tab === "std";
    if (!host) return;
    if (!secs.length) { host.innerHTML = `<p class="hint">No sections were measured on this trail.</p>`; return; }
    const rows = [["grade", "Running slope", (c) => band(c.grade, m.grade.edges), m.grade.colors],
      ["xslope", "Cross slope", (c) => band(c.xslope, m.xslope.edges), m.xslope.colors],
      ["width", "Width", (c) => band(c.width, m.width.edges), m.width.colors],
      ["surface", "Surface", (c) => (c.firm == null ? -1 : c.firm ? 0 : 1), [PLAIN_TAN, "#6b4f36"]],
      ...(std ? [["trail_length", "Standard", (c) => (c.check == null ? -1 : c.check === 0 ? 0 : c.check === 8 ? 1 : 2), [CHECK.route, CHECK.trail, CHECK.fail]]] : [])];
    // neighbouring sections in the same range are drawn as one piece
    const strip = (cls, colors) => {
      let out = "", a = 0;
      for (let i = 1; i <= secs.length; i++) {
        if (i < secs.length && cls(secs[i]) === cls(secs[a]) && secs[i].from_ft - (secs[i - 1].from_ft + secs[i - 1].len_ft) < 20) continue;
        const x0 = secs[a].from_ft / total * 1000, x1 = (secs[i - 1].from_ft + secs[i - 1].len_ft) / total * 1000, k = cls(secs[a]);
        out += `<rect x="${x0.toFixed(1)}" y="0" width="${Math.max(x1 - x0, 0.6).toFixed(1)}" height="10" fill="${k < 0 ? STRIP_NA : colors[k]}"/>`;
        a = i;
      }
      return `<svg viewBox="0 0 1000 10" preserveAspectRatio="none" aria-hidden="true">${out}</svg>`;
    };
    host.innerHTML = `<div class="strip-grid">
        ${rows.map(([icon, name], i) => `<span class="strip-lbl" style="grid-row:${i + 1};--row:${i}">${ico(icon, 14)}${name}</span>`).join("")}
        <div class="strip-area" style="grid-row:1 / span ${rows.length}" tabindex="0" role="slider" aria-label="Position along ${esc(t.trail)}"
          aria-valuemin="0" aria-valuemax="${Math.round(total)}" aria-valuenow="0" aria-valuetext="Start of the trail">
          ${rows.map(([, , cls, colors]) => strip(cls, colors)).join("")}<div class="strip-cursor" hidden></div></div></div>
      <div class="strip-ends" aria-hidden="true"><span>start</span><span>${span(total)}</span></div>
      ${large ? ["grade", "xslope", "width"].map((k, i) => `<p class="strip-key"><b>${rows[i][1]}</b>${m[k].labels.map((l, j) => `<span><i style="background:${m[k].colors[j]}"></i>${esc(l)}</span>`).join("")}</p>`).join("") : ""}
      <p class="strip-key">${large ? "<b>Surface</b>" : ""}${!large && std ? "" : `<span><i style="background:${PLAIN_TAN}"></i>Firm and stable</span><span><i style="background:#6b4f36"></i>Not firm and stable</span>`}
        ${!large && std ? CHECK_KEY.slice(0, 3).map(([id, n]) => `<span><i style="background:${CHECK[id]}"></i>${n}</span>`).join("") : ""}
        <span><i style="background:${STRIP_NA}"></i>Not enough data</span></p>
      ${large ? `<p class="strip-key"><b>Standard</b>${CHECK_KEY.slice(0, 3).map(([id, n]) => `<span><i style="background:${CHECK[id]}"></i>${n}</span>`).join("")}</p>` : ""}
      <p class="strip-out" aria-live="polite">Point at the strips, or focus them and use the arrow keys, to read one ${SEC} section. Click or press Enter to open it on the map.</p>`;
    const area = $(".strip-area", host), cursor = $(".strip-cursor", host), out = $(".strip-out", host);
    let at = -1;
    const say = (c) => `${span(c.from_ft)} from the start: running slope ${has(c.grade) ? `${c.grade}%` : "not enough data"}, cross slope ${has(c.xslope) ? `${c.xslope}%` : "not enough data"}, `
      + `width ${has(c.width) ? bothWidths(c.width, c.width_min, (w) => w) : "not enough data"}, ${c.surface ? esc(c.surface).toLowerCase() : "surface not recorded"}`
      + `${c.firm == null ? "" : c.firm ? " (firm and stable)" : " (not firm and stable)"}.`;
    const pick = (i) => {
      at = Math.min(Math.max(i, 0), secs.length - 1);
      const c = secs[at];
      out.innerHTML = say(c);
      cursor.hidden = false;
      cursor.style.left = `${(c.from_ft + c.len_ft / 2) / total * 100}%`;
      area.setAttribute("aria-valuenow", Math.round(c.from_ft));
      area.setAttribute("aria-valuetext", out.textContent);
      if (map && state.view === "map") {
        hoverRing ||= new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "hover-ring" }) });
        hoverRing.setLngLat([c.lng, c.lat]).addTo(map);
      }
    };
    const open = () => {
      if (at < 0) return;
      const c = secs[at];
      if (large) $("#lightbox").close();
      setView("map");
      map.easeTo({ center: [c.lng, c.lat], zoom: Math.max(map.getZoom(), 16.5), duration: 600 });
      chunkPopup({ lng: c.lng, lat: c.lat });
    };
    area.addEventListener("mousemove", (e) => {
      const r = area.getBoundingClientRect(), ft = (e.clientX - r.left) / r.width * total;
      let i = secs.findIndex((c) => c.from_ft > ft);
      pick(i < 0 ? secs.length - 1 : Math.max(i - 1, 0));
    });
    area.addEventListener("click", open);
    area.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
      if (step) { e.preventDefault(); pick(at + step); }
      else if (e.key === "Home") { e.preventDefault(); pick(0); }
      else if (e.key === "End") { e.preventDefault(); pick(secs.length - 1); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
    });
  }

  // ---- tab 2: standards ----
  function stdTab(t) {
    const d = levelData();
    return `<div class="lvl">${levelHead(t)}
</div>
      <section class="group"><header class="group-h"><h2>Accessibility Standards</h2><span class="gh-r">${checkInfoBtn()}</span></header>
        <div class="group-b">${standardsBody(d.check, { on: true, why: state.checkWhy, pick: "data-why" })}</div></section>
      ${winsGroup(t)}
      ${t ? alongGroup(t) + (SHOW_FIXES ? `<section class="group"><header class="group-h"><h2>Stretches over a limit</h2></header>
          <div class="group-b" id="fixes"><p class="hint">Loading this trail's sections&hellip;</p></div></section>` : "")
        : parkShares() + closestGroup()}`;
  }
  // all parks: the share of each park's measured length that meets each standard
  // "Share meeting standards": for all parks, a row a park; inside a park, a row for each of its
  // trails. One bar a row: the light teal runs to the share that meets the ODA trail limits, and
  // the dark teal inside it to the share that also meets the ABA route limits (so ODA includes
  // ABA, as in the key above). Shares are of the surveyed length; they follow the Surface switch.
  function parkShares() {
    const pc = (p) => (p === 0 ? "0%" : p < 1 ? "<1%" : `${Math.round(p)}%`);
    const park = state.park;
    const rows = (park ? data.trails.filter((x) => x.park === park).map((x) => ({ name: x.trail, k: data.explore.trails[x.id]?.check, attr: `data-id="${esc(x.id)}"` }))
      : data.parks.map((p) => ({ name: p, k: data.explore.parks[p].check, attr: `data-park="${esc(p)}"` })))
      .filter((r) => r.k && has(r.k.route))
      .map((r) => { const w = r.k.route + r.k.trail + r.k.fail + r.k.unknown;
        return { ...r, aba: w ? r.k.route / w * 100 : 0, oda: w ? (r.k.route + r.k.trail) / w * 100 : 0 }; });
    if (park) rows.sort((a, b) => b.oda - a.oda || b.aba - a.aba || a.name.localeCompare(b.name));
    if (!rows.length) return "";
    return `<section class="group"><header class="group-h"><h2>Share meeting standards</h2></header><div class="group-b">
      <table class="shares${park ? "" : " parks"}"><caption class="sr-only">Share of each ${park ? "trail's" : "park's"} surveyed length that meets each standard${park ? `, in ${esc(park)}, highest first` : ""}</caption>
        <thead><tr><th scope="col">${park ? "Trail" : "Park"}</th><td aria-hidden="true"></td>
          <th scope="col"><i style="background:${CHECK.route}"></i>ABA</th><th scope="col"><i style="background:${CHECK.trail}"></i>ODA</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><th scope="row"><button class="back" ${r.attr} title="${esc(r.name)}">${esc(r.name)}</button></th>
          <td class="track" aria-hidden="true"><span><i class="oda" style="width:${r.oda.toFixed(1)}%"></i><i class="aba" style="width:${r.aba.toFixed(1)}%"></i></span></td>
          <td class="num">${pc(r.aba)}</td><td class="num">${pc(r.oda)}</td></tr>`).join("")}</tbody></table>
      <p class="count">Share of the surveyed length. ODA includes what also meets ABA.</p>
    </div></section>`;
  }
  // ---- PROOF OF CONCEPT (2026-12-01): "Smallest fixes, biggest gain" ----
  // For a land manager: where a short length of work brings a whole trail within the ODA trail
  // limits. Worked out here from each trail's sections, so it follows the Surface switch.
  //   all parks / one park: the trails where only a small share is over a limit, least first
  //   one trail: its stretches over a limit, numbered, each one a jump to that place on the map
  // A stretch = sections one after another that are over a trail limit. Lengths are measured
  // lengths, not construction quantities. A section walked twice (out and back) counts once.
  // Switched off 2026-12-01 (Maddy: scrap it for now). Code kept; set to true to bring it back.
  const SHOW_WINS = false;
  const WINS_MAX_SHARE = 15;          // a trail with more than this share over a limit is not a "small fix"
  const WHY_BITS = [[1, "running slope"], [2, "cross slope"], [4, "width"], [16, "surface"], [32, "not connected"]];
  function overStretches(s) {
    const seen = new Set(), out = [];
    let cur = null, total = 0, over = 0;
    s.sections.forEach((c) => {
      const key = `${c.lng},${c.lat}`, k = c.check;
      if (seen.has(key) || k == null) { cur = null; return; }
      seen.add(key);
      total += c.len_ft;
      if (k === 0 || k === 8) { cur = null; return; }
      over += c.len_ft;
      if (cur && Math.abs(c.from_ft - (cur.from_ft + cur.len_ft)) < 20) { cur.len_ft += c.len_ft; cur.code |= k; cur.pts.push(c); }
      else { cur = { from_ft: c.from_ft, len_ft: c.len_ft, code: k, pts: [c] }; out.push(cur); }
    });
    return { stretches: out, total, over, code: out.reduce((n, f) => n | f.code, 0) };
  }
  const whyOf = (code) => WHY_BITS.filter(([b]) => code & b).map(([, n]) => n).join(", ");
  const winsGroup = (t) => (!SHOW_WINS || !data.meta.check ? "" : `<section class="group wins"><header class="group-h"><h2>${t ? "Stretches to fix" : "Smallest fixes, biggest gain"}</h2>
      <span class="gh-r"><span class="tag grey">Proof of concept</span></span></header>
      <div class="group-b" id="wins"><p class="hint">Working it out from the trail sections&hellip;</p></div></section>`);
  let winsRun = 0;
  async function drawWins(t) {
    if (!$("#wins")) return;
    const run = ++winsRun;
    const trails = t ? [t] : data.trails.filter((x) => !state.park || x.park === state.park);
    let all;
    try { all = await Promise.all(trails.map((x) => trailSections(x.id))); } catch (e) { return; }
    const host = $("#wins");
    if (run !== winsRun || !host) return;
    const aside = noSurface ? " (surface set aside)" : "";
    if (t) {
      const r = overStretches(all[0]);
      if (!r.total) { host.innerHTML = `<p class="hint">Not enough was measured on this trail to say.</p>`; return; }
      if (!r.over) { host.innerHTML = `<p class="hint">Nothing on this trail is over an ODA trail limit${aside}.</p>`; return; }
      host.innerHTML = `<p class="hint"><b>${span(r.over)}</b> in ${r.stretches.length} ${r.stretches.length === 1 ? "stretch" : "stretches"} is over an ODA trail limit${aside}: ${share(r.over, r.total)} of the trail. In walking order:</p>
        <ol class="win-list">${r.stretches.slice(0, 40).map((f, i) => `<li><button type="button" data-win="${i}">
          <span class="nm">${span(f.len_ft)} <small>starting ${plain(span(f.from_ft))} from the start</small></span>
          <span class="why">${esc(whyOf(f.code))}</span></button></li>`).join("")}</ol>
        ${r.stretches.length > 40 ? `<p class="count">The first 40 of ${r.stretches.length} stretches are listed.</p>` : ""}`;
      $$("[data-win]", host).forEach((b) => b.addEventListener("click", () => {
        const f = r.stretches[+b.dataset.win], xs = f.pts.map((c) => c.lng), ys = f.pts.map((c) => c.lat);
        showFix({ bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
      }));
      return;
    }
    const rows = trails.map((x, i) => ({ t: x, ...overStretches(all[i]) })).filter((r) => r.total > 0);
    const within = rows.filter((r) => !r.over), wins = rows.filter((r) => r.over && r.over / r.total * 100 <= WINS_MAX_SHARE)
      .sort((a, b) => a.over - b.over || a.t.trail.localeCompare(b.t.trail));
    const rest = rows.length - within.length - wins.length;
    host.innerHTML = `<p class="hint">Trails where only a short length is over an ODA trail limit${aside}. Fix those stretches and the whole trail is within the limits. Shortest fix first.</p>
      ${wins.length ? `<ol class="check-list win-rank">${wins.map((r) => `<li><button type="button" data-win-trail="${esc(r.t.id)}">
        <span class="nm">${esc(r.t.trail)}<small>${state.park ? "" : `${esc(r.t.park)}: `}${esc(whyOf(r.code))}</small></span>
        <span class="num">fix ${span(r.over)}<small>${r.stretches.length} ${r.stretches.length === 1 ? "stretch" : "stretches"}, ${share(r.over, r.total)} of ${plain(span(r.total))}</small></span></button></li>`).join("")}</ol>`
        : `<p class="hint">No trail here is that close: on every trail more than ${WINS_MAX_SHARE}% of the length is over a limit.</p>`}
      <p class="count">${within.length} ${within.length === 1 ? "trail is" : "trails are"} already within the limits throughout. ${rest} ${rest === 1 ? "needs" : "need"} more than spot fixes (over ${WINS_MAX_SHARE}% of the length is over a limit).
        Lengths are measured on the survey's ${SEC} sections; they are not construction estimates, and "within the limits" is not the same as an accessible route from a parking area.</p>`;
    $$("[data-win-trail]", host).forEach((b) => b.addEventListener("click", () => selectTrail(b.dataset.winTrail, true)));
  }
  // trails with the least length over an ODA trail limit, first
  const CLOSEST_SHOWN = 10;
  function closestGroup() {
    if (!SHOW_CLOSEST) return "";
    const all = data.trails.filter((x) => !state.park || x.park === state.park)
      .map((x) => ({ t: x, e: data.explore.trails[x.id] })).filter(({ e }) => e && e.check.route + e.check.trail + e.check.fail > 0)
      .sort((a, b) => a.e.fix_ft - b.e.fix_ft || a.t.trail.localeCompare(b.t.trail));
    const shown = state.closestAll ? all : all.slice(0, CLOSEST_SHOWN);
    return `<section class="group"><header class="group-h"><h2>Least over a limit, first</h2></header><div class="group-b">
      <p class="hint">Length over an ODA trail limit, shortest first.</p>
      <ol class="check-list">${shown.map(({ t: x, e }) => `<li><button data-id="${esc(x.id)}">
        <span class="nm">${esc(x.trail)}<small>${state.park ? "" : esc(x.park)}${SHOW_FIXES ? `${state.park ? "" : " &middot; "}${e.n_fix} ${e.n_fix === 1 ? "stretch" : "stretches"}` : ""}</small></span>
        <span class="num">${span(e.fix_ft)}<small>${share(e.fix_ft, e.walked_ft)} of the trail</small></span></button></li>`).join("")}</ol>
      ${all.length > CLOSEST_SHOWN ? `<p class="count"><button class="back" id="closest-all" style="margin:0">${state.closestAll ? `Show the first ${CLOSEST_SHOWN}` : `Show all ${all.length} trails`}</button></p>` : ""}
    </div></section>`;
  }
  const WHY_NAME = { grade: "Running slope", xslope: "Cross slope", width: "Width", surface: "Surface" };
  const fixWhy = (f) => f.why.map((k) => WHY_NAME[k]).join(", ") || "Not connected as a route";
  const fixMeasured = (f) => f.why.map((k) => (k === "grade" ? `running slope up to ${f.grade_max}%` : k === "xslope" ? `cross slope up to ${f.xslope_max}%`
    : k === "width" ? `minimum width ${widthTxt(f.width_min)} ${widthUnit()}` : esc(f.surface || "surface not firm and stable"))).join("; ");
  const fixFails = (f) => (f.fails === "both" ? "ODA, ABA" : "ABA only");
  function showFix(f) {
    setView("map");
    map.fitBounds([[f.bbox[0], f.bbox[1]], [f.bbox[2], f.bbox[3]]], { padding: 140, maxZoom: 18, duration: 700 });
    hoverRing ||= new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "hover-ring" }) });
    hoverRing.setLngLat([(f.bbox[0] + f.bbox[2]) / 2, (f.bbox[1] + f.bbox[3]) / 2]).addTo(map);
  }
  function drawFixes(t, s) {
    const host = $("#fixes");
    if (!host) return;
    if (!s.fixes.length) { host.innerHTML = `<p class="hint">No stretch of this trail is over a limit it was measured for.</p>`; return; }
    const e = data.explore.trails[t.id];
    host.innerHTML = `<p class="hint">${e.n_fix} ${e.n_fix === 1 ? "stretch" : "stretches"} over an ODA trail limit (${span(e.fix_ft)} in all)${e.n_aba_only ? `, and ${e.n_aba_only} within the trail limits but over an ABA route limit` : ""}, in walking order. Choose one to see it on the map.</p>
      <table class="fix"><thead><tr><th scope="col">From the start</th><th scope="col">Length</th><th scope="col">Over a limit for</th><th scope="col">Fails</th></tr></thead>
      <tbody>${s.fixes.map((f) => `<tr class="${state.fix === f.idx ? "on" : ""}"><td class="num"><button class="linkish" data-fix="${f.idx}">${span(f.from_ft)}</button></td>
        <td class="num">${span(f.len_ft)}</td><td>${fixWhy(f)}<small>${fixMeasured(f)}</small></td><td class="nowrap">${fixFails(f)}</td></tr>`).join("")}</tbody></table>`;
    $$("[data-fix]", host).forEach((b) => b.addEventListener("click", () => {
      state.fix = +b.dataset.fix;
      $$("tr", host).forEach((r) => r.classList.toggle("on", r.contains(b)));
      showFix(s.fixes[state.fix]);
    }));
  }

  // ---- tab 3: files ----
  const fileHref = (path) => `data/${path.split("/").map(encodeURIComponent).join("/")}`;
  // every file is offered the same way: its name, and a button that downloads it
  const dlBtn = (href, what, short = "Download") => `<a class="btn ghost small dl" href="${href}" download aria-label="Download ${esc(what)}">
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg>${short}</a>`;
  const fileLink = (path, label, what = label) => (data.files.files[path] == null ? "" : dlBtn(fileHref(path), what, label));
  // A file's name opens it in a new browser tab where a browser can show the file (PDF, image);
  // the Download button always saves it. Tables (CSV) and Excel files have no in-browser view.
  const opensInBrowser = (href) => /\.(pdf|png|jpe?g|gif|webp|svg)$/i.test(href);
  const fileName = (href, label) => (opensInBrowser(href)
    ? `<a class="open" href="${href}" target="_blank" rel="noopener" title="Open in a new tab">${esc(label)}</a>` : `<span>${esc(label)}</span>`);
  const fileRow = (path, label) => (data.files.files[path] == null ? "" : `<li>${fileName(fileHref(path), label)}${dlBtn(fileHref(path), label)}</li>`);
  const filesGroup = (title, items, hint = "") => (items.trim() ? `<section class="group"><header class="group-h"><h2>${title}</h2></header>
    <div class="group-b">${hint ? `<p class="hint files-hint">${hint}</p>` : ""}<ul class="files">${items}</ul></div></section>` : "");
  // the methods report, where the project offers one
  const methodsReport = () => (data.files.methods ? Object.keys(data.files.files).find((p) => p.startsWith(`${data.files.methods}/`) && /\.pdf$/i.test(p)) : undefined);
  // files the project offers beside the tables and summary sheets, under the headings its settings give
  function extraFiles() {
    const groups = new Map();
    (data.files.extra || []).forEach((e) => { if (!groups.has(e.group)) groups.set(e.group, []); groups.get(e.group).push(e); });
    return [...groups].map(([title, items]) => filesGroup(esc(title), items.map((e) => (e.url ? linkRow(e) : fileRow(e.path, e.label))).join(""),
      items.map((e) => e.hint).filter(Boolean).map(esc).join(" "))).join("");
  }
  // a file kept somewhere else (too large to serve from this site): a link that opens there, in a new tab
  const linkRow = (e) => `<li><span>${esc(e.label)}${e.size ? ` <small class="meta">${esc(e.size)}</small>` : ""}</span>
    <a class="btn ghost small dl" href="${esc(e.url)}" target="_blank" rel="noopener" aria-label="Open ${esc(e.label)}${e.size ? `, ${esc(e.size)}` : ""} (opens another site in a new tab)">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>Open</a></li>`;
  // ---- all the photos of a park or a trail, as one zip made in the reader's browser ----
  // The photos are fetched one by one and packed here, so no file on the site has to hold a
  // whole park (the host serves at most 25 MB a file; one park's photos are up to 93 MB).
  // The zip holds a folder of the full-size photos and photos.csv (what was recorded for each).
  // Plain "stored" zip: the photos are JPEGs already, so there is nothing to gain by squeezing.
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i += 1) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zipStore(files) {                       // [{ name, bytes: Uint8Array }]
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    files.forEach((f) => {
      const name = enc.encode(f.name), crc = crc32(f.bytes), n = f.bytes.length;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, crc, true); h.setUint32(18, n, true); h.setUint32(22, n, true); h.setUint16(26, name.length, true);
      parts.push(h.buffer, name, f.bytes);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
      c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
      central.push(c.buffer, name);
      offset += 30 + name.length + n;
    });
    const size = central.reduce((n, b) => n + b.byteLength, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, offset, true);
    return new Blob([...parts, ...central, e.buffer], { type: "application/zip" });
  }
  let zipBusy = false;
  async function downloadPhotos(feats, folder, btn) {
    if (zipBusy || !feats.length) return;
    zipBusy = true;
    const say = (t) => { btn.lastChild.textContent = t; }, was = btn.lastChild.textContent;
    btn.setAttribute("aria-busy", "true");
    try {
      const files = [];
      let done = 0;
      const one = async (f) => { const p = f.properties, r = await fetch(photoFile(p));
        if (!r.ok) throw new Error(`photo ${p.file}: ${r.status}`);
        files.push({ name: `${folder}/${p.file}`, bytes: new Uint8Array(await r.arrayBuffer()) });
        done += 1; say(`${done} of ${feats.length}`); };
      for (let i = 0; i < feats.length; i += 4) await Promise.all(feats.slice(i, i + 4).map(one));
      files.sort((a, b) => a.name.localeCompare(b.name));
      const q = (v) => { const x = v == null ? "" : String(v); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
      const csv = [["file", "park", "trail", "barrier_types", "description", "permanence", "taken", "latitude", "longitude"].join(",")]
        .concat(feats.map(({ properties: p }) => [p.file, p.park, p.trail, (p.barrier_types || []).join("; "), p.description, p.permanence, p.taken, p.lat, p.lon].map(q).join(","))).join("\r\n");
      files.unshift({ name: `${folder}/photos.csv`, bytes: new TextEncoder().encode("\uFEFF" + csv) });
      const a = Object.assign(document.createElement("a"), { download: `${folder}.zip`, href: URL.createObjectURL(zipStore(files)) });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      say(was);
    } catch (e) { say("Could not download; try again"); }
    btn.removeAttribute("aria-busy");
    zipBusy = false;
  }

  // The Files tab reads the same way at every level, top to bottom:
  //   1. the summary sheets (the trail's own, a park's list, or the parks to choose from)
  //   2. photos (where they are and how to save them)
  //   3. map data (the same files at every level: they cover all parks)
  //   4. about the data (the methods report, how the standards are tested)
  function filesTab(t) {
    const F = data.files, head = `<div class="lvl">${levelHead(t)}</div>`;
    const report = methodsReport();
    const about = filesGroup("About the data", (report ? fileRow(report, "Methods report (PDF)") : "")
      + `<li><button class="linkish" id="methods-open">How the standards are tested</button></li>`);
    const mapData = extraFiles();
    const nPhotos = t ? trailPhotos(t).length : state.park ? data.explore.parks[state.park].photos : data.photos.features.length;
    // a park's or a trail's photos can be saved together; all parks at once would be too large to pack in a browser
    const zipRow = (t || state.park) ? `<li><span>${nPhotos === 1 ? "The photo" : `All ${nPhotos.toLocaleString()} photos`}, full size (zip)</span>
        <button type="button" class="btn ghost small dl" id="photos-zip" aria-label="Download ${nPhotos === 1 ? "the photo" : `all ${nPhotos} photos`} of ${esc(t ? t.trail : state.park)} as a zip file">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg><span aria-live="polite">Download</span></button></li>` : "";
    const photos = nPhotos ? filesGroup("Photos", `${zipRow}<li><button class="linkish" id="files-photos">See ${nPhotos === 1 ? "the photo" : `all ${nPhotos.toLocaleString()} photos`}</button></li>`,
      (t || state.park) ? "The zip holds the full-size photos and a table of what was recorded for each. Each photo also has its own download button, on its card and on the map."
        : "Open a park to download its photos together. Each photo also has its own download button, on its card and on the map.") : "";
    const sheetPair = (x) => { const s = F.sheets[x.id] || {};
      return `<span class="pair">${s.pdf ? fileLink(s.pdf, "PDF", `the Summary Sheet PDF for ${x.trail}`) : ""}${s.xlsx ? fileLink(s.xlsx, "Excel", `the Summary Sheet Excel file for ${x.trail}`) : ""}</span>`; };
    if (t) {
      const s = F.sheets[t.id] || {};
      return head + filesGroup("This trail", (s.pdf ? fileRow(s.pdf, "Summary sheet (PDF)") : "") + (s.xlsx ? fileRow(s.xlsx, "Summary sheet (Excel)") : "")
          + (t.profile_png ? `<li>${fileName(esc(t.profile_png), "Elevation profile (image)")}${dlBtn(esc(t.profile_png), "the elevation profile image")}</li>` : "")
          + (offerTables() ? fileRow(`downloads/tables/sections/${t.id}.csv`, `Every ${SEC} section, in walking order (CSV)`) : "")
          + `<li><button class="linkish" data-up-park>Summary sheets for every trail in ${esc(t.park)}</button></li>`)
        + photos + mapData + about;
    }
    const k = state.park ? data.explore.parks[state.park].key : "all_parks";
    const tables = !offerTables() ? "" : fileRow(`downloads/tables/trails_${k}.csv`, "Trails (CSV)") + fileRow(`downloads/tables/segments_${k}.csv`, "Segments (CSV)")
      + (SHOW_FIXES ? fileRow(`downloads/tables/fix_list_${k}.csv`, "Stretches over a limit (CSV)") : "") + fileRow(`downloads/tables/photos_${k}.csv`, "Photo list with descriptions (CSV)");
    if (state.park) {
      const ts = data.trails.filter((x) => x.park === state.park);
      return head + filesGroup("Trail summary sheets", ts.map((x) => `<li><button class="linkish" data-id="${esc(x.id)}">${esc(x.trail)}</button>${sheetPair(x)}</li>`).join(""),
          "One sheet per trail, as a PDF and as an Excel file. A trail's name opens the trail.")
        + filesGroup("Tables", tables) + photos + mapData + about;
    }
    return head + filesGroup("Trail summary sheets", data.parks.map((p) => `<li><button class="linkish" data-park="${esc(p)}">${esc(p)}</button>
          <span class="meta">${data.explore.parks[p].trails} ${data.explore.parks[p].trails === 1 ? "trail" : "trails"}</span></li>`).join(""),
        `One sheet per trail (${data.trails.length} in all), as a PDF and as an Excel file. Choose a park to see its trails.`)
      + filesGroup("Tables", tables) + photos + mapData + about;
  }

  // every control in the three tabs that the code above does not already wire
  function wirePanel(t) {
    const body = $("#tab-body");
    // the locator button in a trail's header: zoom the map to the trail
    $("[data-locate]", body)?.addEventListener("click", () => { if (t) { setView("map"); zoomTrail(t); } });
    if (peakFor && peakFor !== (t?.id || "")) clearPeaks();
    $$("[data-peak]", body).forEach((b) => b.addEventListener("click", () => goToPeak(t, b.dataset.peak)));
    $$("[data-park]", body).forEach((b) => b.addEventListener("click", () => setPark(b.dataset.park)));
    $$("[data-id]", body).forEach((b) => {
      b.addEventListener("click", () => selectTrail(b.dataset.id, true));
      // pointing at a trail in a list lights it up on the map
      b.addEventListener("mouseenter", () => highlight(b.dataset.id));
      b.addEventListener("mouseleave", () => highlight(state.trailId));
      b.addEventListener("focus", () => highlight(b.dataset.id));
      b.addEventListener("blur", () => highlight(state.trailId));
    });
    $$("[data-chart]", body).forEach((b) => b.addEventListener("click", () => { state.chart = b.dataset.chart; refreshExplore(); $(`[data-chart="${state.chart}"]`)?.focus(); }));
    $$("[data-why]", body).forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.why; state.checkWhy.has(k) ? state.checkWhy.delete(k) : state.checkWhy.add(k); refreshExplore(); $(`[data-why="${k}"]`)?.focus(); }));
    // surface counted, or set aside: one switch for the Standards group and for "Filter limits"
    $$("[data-surf]", body).forEach((b) => b.addEventListener("click", () => {
      setSurfaceAside(b.dataset.surf === "1"); popup?.remove(); refreshExplore(); $(`[data-surf="${b.dataset.surf}"]`)?.focus(); }));
    $("#check-info", body)?.addEventListener("click", () => { state.checkInfo = !state.checkInfo; refreshExplore(); $("#check-info")?.focus(); });
    $("#closest-all", body)?.addEventListener("click", () => { state.closestAll = !state.closestAll; refreshExplore(); $("#closest-all")?.focus(); });
    $("#methods-open", body)?.addEventListener("click", openMethods);
    $("#files-photos", body)?.addEventListener("click", () => { state.listKind = "photos"; state.listQ = ""; setView("list"); });
    $("#photos-zip", body)?.addEventListener("click", (e) => downloadPhotos(t ? trailPhotos(t) : data.photos.features.filter((f) => f.properties.park === state.park),
      `${key(t ? `${t.park}_${t.trail}` : state.park)}_photos`, e.currentTarget));
    $("[data-up-park]", body)?.addEventListener("click", () => setPark(t.park));
    if (!t) return;
    $("#profile-open", body)?.addEventListener("click", () => openProfile(t));
    $("#along-open", body)?.addEventListener("click", () => openAlong(t));
    if ($("#trail-photos")) trailPhotoList(t);
    if ($("#strips") || $("#fixes")) trailSections(t.id).then((s) => {
      if (state.trailId !== t.id) return;
      drawStrips(t, s);
      drawFixes(t, s);
    }).catch(() => { ["#strips", "#fixes"].forEach((q) => { if ($(q)) $(q).innerHTML = `<p class="hint">This trail's sections could not be loaded.</p>`; }); });
  }

  // ---------- the 5 m section under a click: every measure, and the way to its trail ----------
  async function chunkPopup(lngLat) {
    const c = await nearestChunk(lngLat);
    if (!c) return;
    const el = document.createElement("div");
    el.className = "pop";
    const std = c.check == null ? "Not enough data" : c.check === 0 ? "Meets ABA route" : c.check === 8 ? "Meets ODA trail" : "Meets neither";
    const why = [[1, "running slope"], [2, "cross slope"], [4, "width"], [16, "surface"]].filter(([b]) => c.check && c.check !== 8 && c.check & b).map(([, n]) => n).join(", ");
    el.innerHTML = `<header class="pop-head"><span class="eyebrow">${SEC} section</span><h3>${esc(c.trail)}</h3></header><div class="pop-body">
      <section class="tai"><div class="tai-b">${tbl(row(`${ico("grade", 14)}Running slope`, chip(c.grade))
        + row(`${ico("xslope", 14)}Cross slope`, chip(c.xslope, "xslope"))
        + row(`${ico("width", 14)}Trail width`, has(c.width) ? `<span class="txt">${bothWidths(c.width, c.widthMin)}</span>` : "not enough data")
        + row(`${ico("surface", 14)}Surface`, `<span class="txt">${esc(c.surface || "not recorded")}${c.firm == null ? "" : `<small> (${c.firm ? "firm and stable" : "not firm and stable"})</small>`}</span>`)
        + row("Standard", `<span class="txt">${std}</span>`))}</div></section>
      ${why ? `<p class="why">Over the trail limit for ${why}</p>` : ""}
      ${!why && c.check && c.check !== 8 && c.check & 32 ? `<p class="why">Within the limits here, but not connected: ${connectTxt()}</p>` : ""}
      <div class="part-of open-in" hidden><span class="eyebrow">Open trail:</span><div class="trail-tags"></div></div></div>`;
    // the trail (or trails) this section belongs to, from the segment under it
    const at = map.project([c.lng, c.lat]);
    const seg = map.queryRenderedFeatures([[at.x - 6, at.y - 6], [at.x + 6, at.y + 6]], { layers: ["segments"] })[0]?.properties;
    const names = seg ? (typeof seg.trails === "string" ? JSON.parse(seg.trails) : seg.trails) : [];
    names.map((n) => data.trailByName.get(`${seg.park}|${n}`)).filter(Boolean).forEach((x) => {
      const b = Object.assign(document.createElement("button"), { className: "tag", textContent: x.trail });
      b.addEventListener("click", () => { popup.remove(); selectTrail(x.id, true); });
      $(".trail-tags", el).append(b);
      $(".open-in", el).hidden = false;
    });
    popup.options.anchor = undefined;
    popup.setLngLat([c.lng, c.lat]).setDOMContent(el).addTo(map);
  }

  // ---------- list view: the same data as the map, one table per data source ----------
  const LIST_KINDS = { all: ["parks", "trails", "segments", "photos"], park: ["trails", "segments", "photos"], trail: ["sections", ...(SHOW_FIXES ? ["fixes"] : []), "segments", "photos"] };
  const KIND_NAME = { parks: "Parks", trails: "Trails", segments: "Segments", photos: "Photos", get sections() { return `${SEC} sections`; }, fixes: "Stretches over a limit" };
  const listKind = () => (LIST_KINDS[level()].includes(state.listKind) ? state.listKind : LIST_KINDS[level()][0]);
  const STD = "Accessibility Standards";
  const stdName = (c) => (c == null ? "Not enough data" : c === 0 ? "Meets ABA route" : c === 8 ? "Meets ODA trail" : "Meets neither");
  function listTable(kind, t, s) {
    const std = state.tab === "std", inPark = (r) => !state.park || r.park === state.park;
    const lenCol = { key: "length_mi", label: metric() ? "Kilometers" : "Miles", group: "Length", num: true };
    const slopeCols = [
      { key: "grade_typ", label: "Typical", group: "Running Slope or Grade", num: true, cell: (r) => chip(r.grade_typ) },
      { key: "grade_max", label: "Maximum", group: "Running Slope or Grade", num: true, cell: (r) => chip(r.grade_max) },
      { key: "xslope_typ", label: "Typical", group: "Cross Slope", num: true, cell: (r) => chip(r.xslope_typ, "xslope") },
      { key: "xslope_max", label: "Maximum", group: "Cross Slope", num: true, cell: (r) => chip(r.xslope_max, "xslope") },
      { key: "width_typ", label: `Typical (${widthUnit()})`, short: "Typical", group: "Trail Width", num: true, cell: (r) => (has(r.width_typ) ? widthTxt(r.width_typ) : "") },
      { key: "width_min", label: `Minimum (${widthUnit()})`, short: "Minimum", group: "Trail Width", num: true, cell: (r) => (has(r.width_min) ? widthTxt(r.width_min) : "") }];
    // a length and, beside it, its share of the trail's surveyed length
    const ft = (k, label, group = STD) => ({ key: k, label, group, num: true, cls: "len-share",
      cell: (r) => (has(r[k]) ? `${span(r[k])}${r.c_whole ? `<small class="pc">${share(r[k], r.c_whole)}</small>` : ""}` : "") });
    if (kind === "parks") {
      const rows = data.parks.map((p) => { const e = data.explore.parks[p], k = e.check, w = k.route + k.trail + k.fail + k.unknown;
        return { park: p, length_mi: e.len_ft / 5280, trails: e.trails, photos: e.photos, mapped: e.mapped,
          aba_pct: w ? k.route / w * 100 : null, oda_pct: w ? (k.route + k.trail) / w * 100 : null, over_pct: w ? k.fail / w * 100 : null }; });
      const pc = (k, label) => ({ key: k, label, group: STD, num: true, cell: (r) => (has(r[k]) ? `${r[k] < 1 && r[k] > 0 ? "<1" : Math.round(r[k])}%` : ""), raw: (r) => (has(r[k]) ? +r[k].toFixed(1) : "") });
      return { rows, caption: `${rows.length} parks. Select a park name to open it.`, cols: [
        { key: "park", label: "Park", cls: "name", cell: (r) => `<button class="linkish" data-park="${esc(r.park)}">${esc(r.park)}</button>` },
        { ...lenCol, cell: (r) => (r.length_mi * (metric() ? 1.609344 : 1)).toFixed(1), raw: (r) => +r.length_mi.toFixed(2) },
        { key: "trails", label: "Trails", num: true }, { key: "photos", label: "Photos", num: true }, { key: "mapped", label: "Surveyed" },
        ...(std ? [pc("aba_pct", "Meets ABA route"), pc("oda_pct", "Meets ODA trail"), pc("over_pct", "Meets neither")] : [])] };
    }
    if (kind === "trails") {
      const rows = data.trails.filter(inPark).map((x) => { const e = data.explore.trails[x.id] || { check: {} };
        const k = e.check;
        return { ...x, fix_ft: e.fix_ft, n_fix: e.n_fix, c_route: k.route, c_trail: has(k.route) ? k.route + k.trail : k.trail,   // ODA includes what meets ABA
          c_whole: has(k.route) ? k.route + k.trail + k.fail + k.unknown : 0 }; });
      return { rows, caption: `${rows.length} trails. Select a trail name to open it.`, cols: [
        { key: "trail", label: "Trail", cls: "name", cell: (r) => `<button class="linkish" data-trail="${esc(r.id)}">${esc(r.trail)}</button>` },
        { key: "park", label: "Park", show: false },
        { ...lenCol, cell: (r) => (has(r.length_mi) ? (r.length_mi * (metric() ? 1.609344 : 1)).toFixed(1) : "") },
        ...slopeCols, { key: "surfaces", label: "Surfaces", group: "Surface", cls: "soft", cell: (r) => `<span title="${esc(r.surfaces || "")}">${esc(r.surfaces || "")}</span>` },
        ...(std ? [ft("fix_ft", "Over a trail limit"), ...(SHOW_FIXES ? [{ key: "n_fix", label: "Stretches", group: STD, num: true }] : []), ft("c_route", "Meets ABA route"), ft("c_trail", "Meets ODA trail")]
          : [{ key: "priority", label: "Priority", group: "Tread Obstacles & Barriers" }]),
        { key: "profile_pdf", label: "Summary Sheet", short: "Sheet", sort: false, csv: false, cell: (r) => (r.profile_pdf ? `<a class="sheet" href="${esc(r.profile_pdf)}" target="_blank" rel="noopener" aria-label="Summary sheet for ${esc(r.trail)} (PDF)">PDF</a>` : "") }] };
    }
    if (kind === "segments") {
      const mine = t && new Set(t.seg_ids);
      const rows = data.segments.features.map((f) => ({ ...f.properties, trailsText: f.properties.trails.join(", ") }))
        .filter((r) => (mine ? mine.has(r.seg_id) : inPark(r)));
      return { rows, caption: `${rows.length} segments. A segment can belong to more than one trail.`, cols: [
        { key: "park", label: "Park", show: false }, { key: "seg_id", label: "Segment", num: true },
        { key: "trailsText", label: "Trails", cell: (r) => r.trails.map((n) => {
          const x = data.trailByName.get(`${r.park}|${n}`);
          return x ? `<button class="linkish" data-trail="${esc(x.id)}">${esc(n)}</button>` : esc(n); }).join(`<span class="sep">, </span>`), cls: "trails" },
        { ...lenCol, cell: (r) => (r.length_mi * (metric() ? 1.609344 : 1)).toFixed(2) },
        ...slopeCols, { key: "surface", label: "Surface", group: "Surface", cls: "soft", cell: (r) => `<span title="${esc(r.surface || "")}">${esc(r.surface || "")}</span>` },
        { key: "firm", label: "Firm and stable", group: "Surface", cell: (r) => ({ 1: "Yes", 0: "No" }[r.firm] || "Not recorded"), raw: (r) => ({ 1: "yes", 0: "no" }[r.firm] || "") }] };
    }
    if (kind === "photos") {
      const feats = t ? trailPhotos(t) : data.photos.features.filter((f) => visibleBarriers().has(f.properties.icon) && inPark(f.properties));
      const rows = feats.map((f) => ({ ...f.properties, types: f.properties.barrier_types.join(", ") }));
      return { rows, caption: `${rows.length} of ${data.photos.features.length} photos${t ? ` on ${esc(t.trail)}` : state.park ? ` in ${esc(state.park)}` : ""}.`, cols: [
        { key: "file", label: "Photo", sort: false, csv: false, cell: (r) => `<button class="imgbtn" data-photo="${r.idx}" aria-label="Open larger photo: ${esc(photoAlt(r))}"><img src="data/photos/thumb/${encodeURIComponent(r.file)}" alt="" loading="lazy"></button>` },
        { key: "park", label: "Park", show: false }, { key: "trail", label: "Trail", cls: "keep" },
        { key: "types", label: "Barrier type", cell: (r) => barrierTags(r) }, { key: "description", label: "Description", cls: "desc" },
        { key: "permanence", label: "Permanence" }, { key: "taken", label: "Taken", cls: "keep", cell: (r) => fmtTime(r.taken) },
        { key: "lat", label: "Location", cls: "keep", sort: false, cell: (r) => `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}`, raw: (r) => `${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}` },
        { key: "idx", label: "Map / save", sort: false, csv: false, cls: "keep", cell: (r) => `<span class="head-btns">${photoMapBtn(r)}${photoSaveBtn(r)}</span>` }] };
    }
    if (kind === "sections") return { rows: s.sections, caption: `${s.sections.length} sections of ${SEC} on ${esc(t.trail)}, in walking order. Select a distance to open that section on the map.`, cols: [
      { key: "from_ft", label: "From the start", num: true, cell: (r) => `<button class="linkish mono" data-sec="${r.idx}">${span(r.from_ft)}</button>` },
      { key: "grade", label: "Running slope", group: "Running Slope or Grade", num: true, cell: (r) => chip(r.grade) },
      { key: "xslope", label: "Cross slope", group: "Cross Slope", num: true, cell: (r) => chip(r.xslope, "xslope") },
      { key: "width", label: `Typical (${widthUnit()})`, short: "Typical", group: "Trail Width", num: true, cell: (r) => (has(r.width) ? widthTxt(r.width) : "") },
      { key: "width_min", label: `Minimum (${widthUnit()})`, short: "Minimum", group: "Trail Width", num: true, cell: (r) => (has(r.width_min) ? widthTxt(r.width_min) : "") },
      { key: "surface", label: "Type", group: "Surface", cls: "keep" },
      { key: "firm", label: "Firm and stable", group: "Surface", cell: (r) => (r.firm == null ? "" : r.firm ? "Yes" : "No"), raw: (r) => (r.firm == null ? "" : r.firm ? "yes" : "no") },
      ...(std ? [{ key: "check", label: "Result", group: STD, cell: (r) => stdName(r.check), raw: (r) => stdName(r.check) }] : [])] };
    return { rows: s.fixes.map((f) => ({ ...f, whyText: fixWhy(f), failsText: fixFails(f) })),
      caption: `${s.fixes.length} stretches over a limit on ${esc(t.trail)}, in walking order. Select a distance to see that stretch on the map.`, cols: [
        { key: "from_ft", label: "From the start", num: true, cell: (r) => `<button class="linkish mono" data-fixrow="${r.idx}">${span(r.from_ft)}</button>` },
        { key: "len_ft", label: "Length", num: true, cell: (r) => span(r.len_ft) },
        { key: "whyText", label: "Over a limit for" }, { key: "failsText", label: "Fails" },
        { key: "grade_max", label: "Steepest", group: "Running Slope or Grade", num: true, cell: (r) => chip(r.grade_max) },
        { key: "xslope_max", label: "Highest", group: "Cross Slope", num: true, cell: (r) => chip(r.xslope_max, "xslope") },
        { key: "width_min", label: `Minimum (${widthUnit()})`, group: "Trail Width", num: true, cell: (r) => (has(r.width_min) ? widthTxt(r.width_min) : "") },
        { key: "surface", label: "Type", group: "Surface", cls: "keep" }] };
  }
  let listRun = 0, listLater = 0;
  async function renderList() {
    const el = $("#list"), kind = listKind(), t = curTrail(), run = ++listRun;
    const bar = (extra) => `<div class="list-bar">
      <div class="seg-control" role="group" aria-label="What the list shows">${LIST_KINDS[level()].map((k) => `<button data-kind="${k}" aria-pressed="${k === kind}">${KIND_NAME[k]}</button>`).join("")}</div>${extra}</div>`;
    const wireBar = () => $$("[data-kind]", el).forEach((b) => b.addEventListener("click", () => { state.listKind = b.dataset.kind; state.listQ = ""; renderList().then(() => $(`[data-kind="${state.listKind}"]`)?.focus()); }));
    let s = null;
    if (kind === "sections" || kind === "fixes") {
      try { s = await trailSections(t.id); } catch (e) { el.innerHTML = `${bar("")}<p class="hint">This trail's sections could not be loaded.</p>`; wireBar(); return; }
      if (run !== listRun) return;
    }
    const { cols, rows, caption } = listTable(kind, t, s);
    // "Filter limits" in the side panel carries into the list: each section, or each trail, is
    // tested against the limits on show, gets its result as columns, and can be narrowed to
    // what meets them or what is over
    const lim = filterOn() && state.tab !== "std" && (kind === "sections" || kind === "trails") ? state.flt : null;
    if (lim && kind === "sections") {
      rows.forEach((r) => { const j = limJudge(r, lim); r.limState = j.state;
        r.limTxt = j.state === "pass" ? "Meets every limit" : j.state === "fail" ? `Over: ${j.over.join(", ")}` : "Not enough data"; });
      cols.push({ key: "limTxt", label: "Result", group: limName(), cls: "keep",
        cell: (r) => `<span class="lim-chip ${r.limState}"${r.limState === "pass" ? ` style="background:${LIMIT_COLOR.pass};color:${LIMIT_COLOR.passInk}${LIMIT_COLOR.passEdge}"` : ""}>${esc(r.limTxt)}</span>` });
    }
    if (lim && kind === "trails") {
      let all;
      try { all = await Promise.all(rows.map((x) => trailSections(x.id))); } catch (e) { all = null; }
      if (run !== listRun) return;
      if (all) {
        rows.forEach((r, i) => { let total = 0, pass = 0, over = 0;
          all[i].sections.forEach((c) => { const j = limJudge(c, lim).state; total += c.len_ft; if (j === "pass") pass += c.len_ft; else if (j === "fail") over += c.len_ft; });
          r.lim_pct = total ? pass / total * 100 : null; r.lim_over_ft = over;
          r.limState = !total ? "unknown" : over ? "fail" : pass === total ? "pass" : "unknown"; });
        const at = cols.findIndex((c) => c.key === "profile_pdf");
        cols.splice(at < 0 ? cols.length : at, 0,
          { key: "lim_pct", label: "Meets every limit", short: "Meets all", group: limName(), num: true,
            cell: (r) => (has(r.lim_pct) ? `<span class="lim-chip ${r.limState}"${r.limState === "pass" ? ` style="background:${LIMIT_COLOR.pass};color:${LIMIT_COLOR.passInk}${LIMIT_COLOR.passEdge}"` : ""}>${r.lim_pct > 0 && r.lim_pct < 1 ? "<1" : r.lim_pct > 99 && r.lim_pct < 100 ? ">99" : Math.round(r.lim_pct)}%</span>` : ""), raw: (r) => (has(r.lim_pct) ? +r.lim_pct.toFixed(1) : "") },
          { key: "lim_over_ft", label: "Over a limit", short: "Over", group: limName(), num: true, cell: (r) => (r.lim_over_ft ? span(r.lim_over_ft) : "none"), raw: (r) => Math.round(r.lim_over_ft || 0) });
      }
    }
    const limPick = lim && rows.some((r) => r.limState) ? (["all", "pass", "fail"].includes(state.listLim) ? state.listLim : "all") : null;
    if (!cols.some((c) => c.key === state.sort[kind]?.[0])) state.sort[kind] = [cols[0].key, 1];
    // trails, segments and photos of every park are gathered under a heading for each park
    const band = !state.park && !t && ["trails", "segments", "photos"].includes(kind);
    const noun = KIND_NAME[kind].toLowerCase();
    // photos can be looked at as cards or as rows of a table: the reader's choice, kept while the page is open
    const cards = kind === "photos" && state.photoView !== "table";
    const perms = kind === "photos" ? [...new Set(rows.map((r) => String(r.permanence || "").toLowerCase()).filter(Boolean))].sort() : [];
    state.listPermOff ||= new Set();
    // the barrier types these photos have, commonest first (a photo with two types counts under each)
    const typeCount = new Map();
    if (kind === "photos") rows.forEach((r) => (r.barrier_types?.length ? r.barrier_types : [NO_TYPE]).forEach((n) => typeCount.set(n, (typeCount.get(n) || 0) + 1)));
    const types = [...typeCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (!typeCount.has(state.listType)) state.listType = "";
    if (cards) state.sort.photos = ["trail", 1];           // cards are always in trail order (the table keeps its sortable headings)
    const tools = `<p class="count" id="list-count" aria-live="polite"></p>
      <label class="list-find"><span class="sr-only">Filter these ${noun}</span>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.600-3.600"/></svg>
        <input id="list-q" type="search" placeholder="Filter ${noun}" value="${esc(state.listQ || "")}" autocomplete="off"></label>
      ${kind === "photos" ? `<div class="seg-control icon-pick" role="group" aria-label="Show the photos as">
        <button data-pview="cards" aria-pressed="${cards}" aria-label="Cards" title="Cards"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg></button>
        <button data-pview="table" aria-pressed="${!cards}" aria-label="List" title="List"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.500 6h.01M4.500 12h.01M4.500 18h.01"/></svg></button></div>` : ""}
      ${kind === "photos" && perms.length > 1 ? `<span class="list-ticks" role="group" aria-label="Show barriers that are">${perms.map((v) =>
        `<label><input type="checkbox" data-perm-pick="${esc(v)}"${state.listPermOff?.has(v) ? "" : " checked"}>${esc(v[0].toUpperCase() + v.slice(1))}</label>`).join("")}</span>` : ""}
      ${kind === "photos" && types.length > 1 ? `<div class="type-pick" id="type-pick">
        <button type="button" id="list-type-btn" class="type-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="list-type-menu">
          <span class="type-now">${state.listType ? `${barrierImg(state.listType === NO_TYPE ? "" : state.listType, 20)}${esc(state.listType)}` : "All barrier types"}</span>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
        <ul id="list-type-menu" class="type-menu" role="listbox" aria-label="Barrier type" tabindex="-1" hidden>
          <li role="option" id="lt-0" data-v="" aria-selected="${!state.listType}"><span class="type-ico"></span><span class="type-name">All barrier types</span><small>${rows.length}</small></li>
          ${types.map(([n, c], k) => `<li role="option" id="lt-${k + 1}" data-v="${esc(n)}" aria-selected="${state.listType === n}">
            <span class="type-ico">${barrierImg(n === NO_TYPE ? "" : n, 20)}</span><span class="type-name">${esc(n)}</span><small>${c}</small></li>`).join("")}</ul></div>` : ""}
      ${limPick ? `<label class="list-sort">${esc(limName())} <select id="list-lim"><option value="all"${limPick === "all" ? " selected" : ""}>Show all</option>
        <option value="pass"${limPick === "pass" ? " selected" : ""}>${kind === "trails" ? "Meeting every limit throughout" : "Meets every limit"}</option>
        <option value="fail"${limPick === "fail" ? " selected" : ""}>${kind === "trails" ? "With a stretch over a limit" : "Over a limit"}</option></select></label>` : ""}
      ${offerTables() ? `<button class="btn ghost small" id="csv">Download this table (CSV)</button>` : ""}`;
    el.innerHTML = `${bar(tools)}<div class="list-body" tabindex="-1"><h2 class="sr-only">${KIND_NAME[kind]}: ${esc(levelName())}</h2>
      ${cards ? photoCards(cols, rows, band) : table(kind, cols, rows, caption, { band, noun, open: kind === "trails" || kind === "parks", perm: kind === "photos" })}
      <p class="hint" id="list-none" hidden>Nothing here matches that. Clear the filter box to see every row.</p></div>`;
    // the filter box: rows are hidden as it is typed in, nothing is drawn again
    const find = () => {
      const q = $("#list-q", el).value.trim().toLowerCase();
      state.listQ = q;
      let n = 0;
      const want = $("#list-lim", el)?.value || "all";
      // temporary / permanent: a photo shows while its kind is ticked; one with neither recorded shows while both are
      const picks = $$("[data-perm-pick]", el), offP = picks.filter((b) => !b.checked).map((b) => b.dataset.permPick), perm = offP.length > 0;
      const permOk = (v) => !perm || (v ? !offP.includes(v) : false);
      const type = kind === "photos" ? state.listType || "" : "";
      $$("[data-text]", el).forEach((r) => { const on = (!q || r.dataset.text.includes(q)) && (want === "all" || r.dataset.lim === want) && (r.dataset.perm === undefined || permOk(r.dataset.perm)) && (!type || (r.dataset.types || "").includes(`|${type}|`)); r.hidden = !on; n += on; });
      $$("[data-band]", el).forEach((g) => { g.hidden = !$("[data-text]:not([hidden])", g); });
      const some = rows.length === 1 ? noun.replace(/s$/, "") : noun;
      $("#list-count", el).textContent = q || want !== "all" || perm || type ? `${n.toLocaleString()} of ${rows.length.toLocaleString()} ${some}` : `${rows.length.toLocaleString()} ${some}`;
      $("#list-none", el).hidden = !!n || !rows.length;
    };
    $("#list-q", el).addEventListener("input", find);
    $("#list-lim", el)?.addEventListener("change", (e) => { state.listLim = e.target.value; find(); });
    $$("[data-perm-pick]", el).forEach((b) => b.addEventListener("change", () => {
      b.checked ? state.listPermOff.delete(b.dataset.permPick) : state.listPermOff.add(b.dataset.permPick); find(); }));
    find();
    $$("[data-pview]", el).forEach((b) => b.addEventListener("click", () => { state.photoView = b.dataset.pview; renderList().then(() => $(`[data-pview="${state.photoView}"]`)?.focus()); }));
    // the barrier type chooser: a button that opens a list of the types, each with its symbol
    const tBtn = $("#list-type-btn", el), tMenu = $("#list-type-menu", el);
    if (tBtn) {
      const opts = $$("[role=option]", tMenu);
      let at = Math.max(opts.findIndex((o) => o.getAttribute("aria-selected") === "true"), 0);
      const mark = (i) => { at = (i + opts.length) % opts.length; opts.forEach((o, k) => o.classList.toggle("at", k === at));
        tMenu.setAttribute("aria-activedescendant", opts[at].id); opts[at].scrollIntoView({ block: "nearest" }); };
      const open = (yes) => { tMenu.hidden = !yes; tBtn.setAttribute("aria-expanded", String(yes)); if (yes) { mark(at); tMenu.focus(); } };
      const choose = (o) => { state.listType = o.dataset.v; opts.forEach((x) => x.setAttribute("aria-selected", String(x === o)));
        $(".type-now", tBtn).innerHTML = o.dataset.v ? `${$(".type-ico", o).innerHTML}${esc(o.dataset.v)}` : "All barrier types";
        open(false); tBtn.focus(); find(); };
      tBtn.addEventListener("click", () => open(tMenu.hidden));
      tBtn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open(true); } });
      opts.forEach((o, k) => { o.addEventListener("click", () => choose(o)); o.addEventListener("mousemove", () => mark(k)); });
      tMenu.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); mark(at + 1); }
        else if (e.key === "ArrowUp") { e.preventDefault(); mark(at - 1); }
        else if (e.key === "Home") { e.preventDefault(); mark(0); }
        else if (e.key === "End") { e.preventDefault(); mark(opts.length - 1); }
        else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(opts[at]); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); open(false); tBtn.focus(); }
        else if (e.key === "Tab") open(false);
      });
      tMenu.addEventListener("focusout", (e) => { if (!$("#type-pick", el)?.contains(e.relatedTarget)) open(false); });
    }
    // a trail's or a park's whole row opens it (its name is the link a keyboard reaches)
    $$("tr[data-open]", el).forEach((r) => r.addEventListener("click", (e) => { if (!e.target.closest("a, button")) $(".linkish", r)?.click(); }));
    wireBar();
    $$("[data-sort]", el).forEach((b) => b.addEventListener("click", () => {
      const [cur, dir] = state.sort[kind];
      state.sort[kind] = [b.dataset.sort, cur === b.dataset.sort ? -dir : 1];
      renderList().then(() => $(`[data-sort="${b.dataset.sort}"]`)?.focus());
    }));
    $$("[data-trail]", el).forEach((b) => b.addEventListener("click", () => selectTrail(b.dataset.trail)));
    $$("[data-park]", el).forEach((b) => b.addEventListener("click", () => setPark(b.dataset.park)));
    $$("[data-photo]", el).forEach((b) => b.addEventListener("click", () => openPhoto(data.photos.features[+b.dataset.photo].properties)));
    $$("[data-locate]", el).forEach((b) => b.addEventListener("click", () => { setView("map"); photoPopup(data.photos.features[+b.dataset.locate], 16); }));
    $$("[data-sec]", el).forEach((b) => b.addEventListener("click", () => {
      const c = s.sections[+b.dataset.sec];
      setView("map");
      map.easeTo({ center: [c.lng, c.lat], zoom: Math.max(map.getZoom(), 16.5), duration: 600 });
      chunkPopup({ lng: c.lng, lat: c.lat });
    }));
    $$("[data-fixrow]", el).forEach((b) => b.addEventListener("click", () => { state.fix = +b.dataset.fixrow; showFix(s.fixes[state.fix]); }));
    $("#csv", el)?.addEventListener("click", () => {
      const keep = cols.filter((c) => c.csv !== false);
      const q = (v) => { const x = v == null ? "" : String(v); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
      const lines = [keep.map((c) => q(c.group ? `${c.group}: ${c.label}` : c.label)).join(",")]
        .concat(sortRows(rows, kind).map((r) => keep.map((c) => q(c.raw ? c.raw(r) : r[c.key])).join(",")));
      const a = Object.assign(document.createElement("a"), { download: `${key(KIND_NAME[kind])}_${key(levelName())}.csv`,
        href: URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv" })) });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  }

  // ---------- header: find a trail ----------
  function findBox() {
    const inp = $("#find"), menu = $("#find-menu");
    let opts = [], at = -1;
    const close = () => { menu.hidden = true; inp.setAttribute("aria-expanded", "false"); inp.removeAttribute("aria-activedescendant"); at = -1; };
    const choose = (id) => { close(); inp.value = ""; selectTrail(id, true); };
    const mark = (i) => {
      at = opts.length ? (i + opts.length) % opts.length : -1;
      opts.forEach((o, k) => o.setAttribute("aria-selected", String(k === at)));
      if (at >= 0) { inp.setAttribute("aria-activedescendant", opts[at].id); opts[at].scrollIntoView({ block: "nearest" }); }
    };
    const draw = () => {
      const q = inp.value.trim().toLowerCase();
      if (!q) return close();
      const hits = data.trails.filter((t) => t.trail.toLowerCase().includes(q) || t.park.toLowerCase().includes(q))
        .sort((a, b) => b.trail.toLowerCase().startsWith(q) - a.trail.toLowerCase().startsWith(q) || a.trail.localeCompare(b.trail)).slice(0, 12);
      menu.innerHTML = hits.length ? hits.map((t, i) => `<li role="option" id="find-${i}" data-id="${esc(t.id)}" aria-selected="false"><b>${esc(t.trail)}</b><small>${esc(t.park)}</small></li>`).join("")
        : `<li class="none" role="option" aria-disabled="true" aria-selected="false">No trail by that name</li>`;
      menu.hidden = false;
      inp.setAttribute("aria-expanded", "true");
      opts = $$("[data-id]", menu);
      at = -1;
      // mousedown, not click: the choice is made before the box loses focus and the list closes
      opts.forEach((o) => o.addEventListener("mousedown", (e) => { e.preventDefault(); choose(o.dataset.id); }));
    };
    inp.addEventListener("input", draw);
    inp.addEventListener("focus", draw);
    inp.addEventListener("blur", () => setTimeout(close, 120));
    inp.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); if (menu.hidden) draw(); mark(at + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); mark(at - 1); }
      else if (e.key === "Enter" && opts.length) { e.preventDefault(); choose(opts[Math.max(at, 0)].dataset.id); }
      else if (e.key === "Escape") { close(); inp.value = ""; }
    });
  }

  // ---------- settings: methods ----------
  function openMethods() {
    const box = $("#lightbox"), m = data.meta, d = checkDesc();
    const report = methodsReport();
    box.innerHTML = `<div class="pop photo-large methods"><header class="pop-head"><span class="eyebrow">About the data</span><h3>Methods</h3></header>
      <button class="close" data-close aria-label="Close methods" title="Close"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <div class="pop-body">
        <p>${m.counts.trails} trails in ${data.parks.length} ${data.parks.length === 1 ? "park" : "parks"}, measured in ${m.counts.chunks.toLocaleString()} sections of ${SEC}${m.counts.photos ? `, with ${m.counts.photos} field photos` : ""}. Data built ${esc(m.built)}.</p>
        <h4>The two standards</h4>
        <p>Every ${SEC} section is tested for running slope, cross slope, width and surface. Tread obstacles, openings, resting intervals, passing spaces, handrails and signs are not tested.</p>
        <dl class="defs">${CHECK_KEY.map(([id, name]) => `<dt>${name}</dt><dd>${d[id]}</dd>`).join("")}</dl>
        <h4>Totals</h4>
        <p>Park and all-park totals count each ${SEC} section once, so a stretch shared by two trails is not counted twice. Where the survey marked a stretch firm and stable or not, that answer decides; the surface type is used only where the survey left it blank.</p>
        ${feature("limits") !== false ? `<h4>Limits</h4>
        <p>Width in this view is the minimum width, as in the standards. The ODA starting point does not test how long a steep stretch runs; the Standards tab does.</p>` : ""}
        ${report ? `<p style="margin-top:16px"><a class="btn pdf" href="${fileHref(report)}" target="_blank" rel="noopener">Full methods report (PDF)</a></p>`: PROJECT.methods_link?.url ? `<p style="margin-top:16px"><a class="btn" href="${esc(PROJECT.methods_link.url)}" target="_blank" rel="noopener">${esc(PROJECT.methods_link.label || PROJECT.methods_link.url)}</a></p>` : ""}
      </div></div>`;
    $("[data-close]", box).addEventListener("click", () => box.close());
    $("#settings").hidden = true;
    $("#settings-btn").setAttribute("aria-expanded", "false");
    box.showModal();
  }

  async function start() {
    try { await load(); await loadExtra(); } catch (e) {
      $("#tab-body").innerHTML = `<h2>The trail data could not be loaded</h2><p class="hint">${esc(e.message)}</p>`;
      return;
    }
    $$("[data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
    $("#panel-toggle").addEventListener("click", () => setPanel(!panelOpen()));
    $("#lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox") e.target.close(); });
    $("#home").addEventListener("click", (e) => { e.preventDefault(); setPark(""); });
    $("#methods-btn").addEventListener("click", openMethods);
    layersControl();
    window.addEventListener("popstate", readHash);
    parkMenu();
    settingsMenu();
    findBox();
    renderPanel();
    initMap();
  }
  start();
})();
