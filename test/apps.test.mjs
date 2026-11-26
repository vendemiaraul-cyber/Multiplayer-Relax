// Pure helpers of the RelaxOS YouTube and Maps apps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseYouTubeId, embedUrl, watchUrl, STATIONS, YT_ERRORS } from "../hub/public/js/apps/youtube.js";
import { parseLatLng, fmtLatLng, geocode, ENGINES, PLACES } from "../hub/public/js/apps/maps.js";

test("parseYouTubeId understands ids and every common link shape", () => {
  const id = "jfKfPfyJRdk";
  for (const s of [
    id,
    `https://www.youtube.com/watch?v=${id}`,
    `https://m.youtube.com/watch?v=${id}&t=30`,
    `https://music.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}?si=abc`,
    `https://www.youtube.com/live/${id}`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}`,
  ]) assert.equal(parseYouTubeId(s), id, s);
  assert.equal(parseYouTubeId("lofi beats"), null);
  assert.equal(parseYouTubeId("https://example.com/watch?v=jfKfPfyJRdk"), null);
});

test("embedUrl enables the IFrame API, passes the origin and switches hosts", () => {
  const u = new URL(embedUrl("4xDzrJKXOOY", "youtube", "https://relax.example.workers.dev"));
  assert.equal(u.origin, "https://www.youtube.com");
  assert.equal(u.pathname, "/embed/4xDzrJKXOOY");
  assert.equal(u.searchParams.get("enablejsapi"), "1");
  assert.equal(u.searchParams.get("playsinline"), "1");
  assert.equal(u.searchParams.get("origin"), "https://relax.example.workers.dev");
  assert.equal(new URL(embedUrl("4xDzrJKXOOY", "nocookie")).origin, "https://www.youtube-nocookie.com");
  assert.equal(new URL(embedUrl("x".repeat(11), "nonsense")).origin, "https://www.youtube.com");
  assert.equal(new URL(embedUrl("x".repeat(11), "youtube", "null")).searchParams.get("origin"), null);
  assert.equal(watchUrl("rUxyKA_-grg"), "https://www.youtube.com/watch?v=rUxyKA_-grg");
  assert.ok(STATIONS.length >= 3 && STATIONS.every((s) => /^[\w-]{11}$/.test(s.id)));
  assert.match(YT_ERRORS[153], /referrer/);
});

test("Maps: lat/lng parsing and formatting", () => {
  assert.deepEqual(parseLatLng("48.8584, 2.2945"), { lat: 48.8584, lng: 2.2945 });
  assert.deepEqual(parseLatLng("-33.86 151.21"), { lat: -33.86, lng: 151.21 });
  assert.equal(parseLatLng("91, 10"), null);
  assert.equal(parseLatLng("Paris"), null);
  assert.equal(fmtLatLng(-22.9519, -43.2105), "22.9519°S, 43.2105°W");
  assert.deepEqual(Object.keys(ENGINES).sort(), ["arcgis", "globe"]);
  assert.ok(PLACES.every((p) => Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180));
});

test("Maps: geocode uses ArcGIS, then falls back to OpenStreetMap", async () => {
  const calls = [];
  const json = (body) => ({ json: async () => body });
  // ArcGIS answers
  let hit = await geocode("Eiffel Tower", {
    key: "",
    fetchImpl: async (u) => (calls.push(String(u)), json({ candidates: [{ address: "Tour Eiffel", location: { x: 2.2945, y: 48.8584 } }] })),
  });
  assert.deepEqual(hit, { lat: 48.8584, lng: 2.2945, name: "Tour Eiffel" });
  assert.match(calls[0], /^https:\/\/geocode\.arcgis\.com\/.*findAddressCandidates\?SingleLine=Eiffel\+Tower/);

  // keyed → geocode-api with token; ArcGIS error → Nominatim
  calls.length = 0;
  hit = await geocode("Atomium", {
    key: "KEY",
    fetchImpl: async (u) => {
      calls.push(String(u));
      return String(u).includes("arcgis") ? json({ error: { code: 498 } }) : json([{ lat: "50.8949", lon: "4.3415", display_name: "Atomium, Brussels" }]);
    },
  });
  assert.deepEqual(hit, { lat: 50.8949, lng: 4.3415, name: "Atomium, Brussels" });
  assert.match(calls[0], /geocode-api\.arcgis\.com.*token=KEY/);
  assert.match(calls[1], /nominatim\.openstreetmap\.org/);

  // coordinates never hit the network
  hit = await geocode("10, 20", { fetchImpl: async () => assert.fail("no fetch") });
  assert.deepEqual([hit.lat, hit.lng], [10, 20]);

  // nothing anywhere
  assert.equal(await geocode("zzzz", { fetchImpl: async () => json({ candidates: [] }) }), null);
});

test("YouTube search goes to a keyed server, else the game Worker, else the multiplayer server", async () => {
  const { searchUrl } = await import("../hub/public/js/apps/youtube.js");
  const apiFn = (p) => "https://mp.example" + p;
  assert.equal(searchUrl("lo fi", { health: { ytSource: "youtube" }, local: { game: true } }, apiFn), "https://mp.example/api/yt/search?q=lo%20fi");
  assert.equal(searchUrl("lofi", { health: { ytSource: "catalog" }, local: { game: true } }, apiFn), "/api/yt/search?q=lofi");
  assert.equal(searchUrl("lofi", { health: { chat: true }, local: null }, apiFn), "https://mp.example/api/yt/search?q=lofi");
});

test("Chromium: fixed server vs launcher (old sandbox addresses are dropped)", async () => {
  const { browserBase, launcherUrl } = await import("../hub/public/js/apps/browser-live.js");
  const mem = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => (v === null ? m.delete(k) : m.set(k, v)) }; };
  let st = mem();
  assert.equal(browserBase("", st, ""), "");
  assert.equal(browserBase("?chromium=http://127.0.0.1:7860/", st, ""), "http://127.0.0.1:7860");
  assert.equal(browserBase("", st, ""), "http://127.0.0.1:7860", "remembered");
  assert.equal(browserBase("?chromium=default", st, ""), "");
  st = mem();
  st.set("chromiumBase", "https://sb-abc.vercel.run");
  assert.equal(browserBase("", st, ""), "", "old sandbox address forgotten");
  assert.equal(st.get("chromiumBase"), null);
  assert.equal(browserBase("?chromium=https://sb-x.vercel.run", st, ""), "");
  assert.equal(launcherUrl("https://relax-chromium.vercel.app/api/start"), "https://relax-chromium.vercel.app/api/start");
  assert.equal(launcherUrl(""), "");
  assert.equal(launcherUrl("javascript:alert(1)"), "");
});

// Photorealistic 3D cities in the ArcGIS SceneView page (Aerometrex + Esri 3D Cities)
test("ArcGIS SceneView lists photorealistic 3D city meshes with their credits", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../hub/public/maps/arcgis.html", import.meta.url), "utf8");
  const rows = [...html.matchAll(/\{ id: "([a-z-]+)", name: "[^"]+", sub: "[^"]+", item: "([0-9a-f]{32})", extent: \[(-?[\d.]+), (-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\], zoom: \d+, tilt: \d+, heading: \d+, group: "(aerometrex|more)", credit: "[^"]+"/g)];
  const ids = rows.map((r) => r[1]);
  assert.equal(new Set(ids).size, ids.length, "unique ids");
  assert.equal(new Set(rows.map((r) => r[2])).size, rows.length, "unique items");
  assert.ok(rows.filter((r) => r[7] === "aerometrex").length >= 20, "lots of Aerometrex cities");
  for (const id of ["brisbane", "brisbane-north", "ipswich-cbd", "caloundra", "launceston", "miami", "frankfurt", "vienna", "boston"]) assert.ok(ids.includes(id), id);
  for (const r of rows) {
    const [x1, y1, x2, y2] = r.slice(3, 7).map(Number);
    assert.ok(x1 < x2 && y1 < y2 && Math.abs(y1) <= 90 && Math.abs(x1) <= 180, `${r[1]} extent`);
  }
  // demo-only / staff-only layers stay out
  for (const bad of ["271e0de051ce45b2ab115a6f7e67a77e", "081ddec8ec8c47e2bcd13d1954792fee", "7ae129670b514ad381310b6d99fd7a9d"]) assert.ok(!html.includes(bad), bad);
  assert.match(html, /IntegratedMeshLayer\.js/);
  assert.match(html, /\(c\) Aerometrex Pty Ltd 2020\. Provided under licence by the State of Queensland/);
  assert.match(html, /In consideration of the State of Queensland permitting use of this data/);
  for (const p of PLACES.filter((x) => x.mesh)) assert.ok(ids.includes(p.mesh), p.mesh);
  // switches on by itself over a city with a mesh; no procedural buildings layer any more
  assert.match(html, /addEventListener\("arcgisViewChange", autoCheck\)/);
  assert.match(html, /basemap="satellite"/);
  assert.ok(!/SceneLayer\.js|ca0470dbbddb4db28bad74ed39949e25/.test(html), "3D buildings layer removed");
});
