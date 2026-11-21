// Arcade catalogue + the games hosted in hub/public/games/.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GAMES } from "../hub/public/js/apps/arcade.js";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../hub/public");

test("car games come first, no duplicates, every entry is complete", () => {
  const firstOther = GAMES.findIndex((g) => g.cat === "other");
  assert.ok(GAMES.slice(firstOther).every((g) => g.cat === "other"), "car games must all be above the others");
  assert.equal(new Set(GAMES.map((g) => g.id)).size, GAMES.length);
  for (const g of GAMES) {
    for (const k of ["id", "cat", "name", "by", "url", "tag", "desc", "color", "license", "source"]) assert.ok(g[k], `${g.id}.${k}`);
    assert.match(g.source, /^https:\/\//);
  }
  const cars = GAMES.filter((g) => g.cat === "car").map((g) => g.id);
  for (const id of ["slowroads", "beachroad", "longdrive", "horizondrift", "toycar", "kartrush", "kartrally"]) assert.ok(cars.includes(id), id);
  assert.ok(GAMES.some((g) => g.id === "freeculture" && g.cat === "other"));
  assert.ok(!GAMES.some((g) => /doom|quake|wolfenstein|supertux/i.test(g.name)));
});

test("every hosted game exists and keeps its licence file", () => {
  for (const g of GAMES.filter((x) => !/^https?:/.test(x.url))) {
    const file = path.join(PUBLIC, g.url);
    assert.ok(fs.existsSync(file), `${g.id}: ${g.url}`);
    const dir = path.dirname(file);
    assert.ok(fs.readdirSync(dir).some((f) => /^licen[cs]e/i.test(f)), `${g.id} has no LICENSE file`);
  }
});

// The toy car is Bruno Simon's folio-2019 turned into plain ES modules (scripts/vendor-toycar.mjs).
test("toy car: every import resolves, bare imports are in the import map, assets exist", () => {
  const root = path.join(PUBLIC, "games/toycar");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  assert.match(html, /<script type="module" src="index\.js"><\/script>/);
  assert.ok(!/googletagmanager|gtag\(/.test(html), "analytics must be stripped");
  // Everything is served by our own host (Cloudflare Worker / Vercel): no CDN, no Google Fonts.
  for (const [k, v] of Object.entries(map)) assert.match(v, /^\.\/vendor\//, `${k} → ${v}`);
  assert.ok(!/<(script|link)[^>]+(src|href)="https?:/.test(html), "external script/stylesheet in index.html");
  for (const f of ["vendor/cannon/cannon.min.js", "vendor/howler/howler.min.js", "vendor/fonts/ComicNeue-Bold.ttf", "relax/perf.js"])
    assert.ok(fs.existsSync(path.join(root, f)), f);

  const mapped = (spec) => spec in map || Object.keys(map).some((k) => k.endsWith("/") && spec.startsWith(k));
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = fs.readFileSync(file, "utf8");
    assert.ok(!/\.(glsl|css)['"]/.test(code.replace(/\.glsl\.js/g, "")), `${file} still imports raw glsl/css`);
    for (const [, spec] of code.matchAll(/(?:\bfrom\s*|^import\s+)['"]([^'"]+)['"]/gm)) {
      if (spec.startsWith(".")) {
        const target = path.resolve(path.dirname(file), spec);
        assert.ok(fs.existsSync(target), `${path.relative(root, file)} → ${spec}`);
        visit(target);
      } else assert.ok(mapped(spec), `bare import not in import map: ${spec}`);
    }
    for (const [, spec] of code.matchAll(/new URL\('([^']+)', import\.meta\.url\)/g))
      assert.ok(fs.existsSync(path.resolve(path.dirname(file), spec)), spec);
    for (const [, p] of code.matchAll(/'\.\/((?:models|sounds)\/[^']+)'/g))
      assert.ok(fs.existsSync(path.join(root, p)), `missing asset ${p}`);
  };
  visit(path.join(root, "index.js"));
  assert.ok(seen.size > 40, `only ${seen.size} modules reachable`);
  for (const f of ["draco_decoder.wasm", "draco_wasm_wrapper.js"]) assert.ok(fs.existsSync(path.join(root, "draco", f)));
  for (const [, u] of fs.readFileSync(path.join(root, "style/main.css"), "utf8").matchAll(/url\('([^']+)'\)/g))
    assert.ok(fs.existsSync(path.resolve(root, "style", u)), u);
});

test("toy car shaders: relative #include lines are inlined, three.js chunks are kept", async () => {
  const { default: frag } = await import("../hub/public/games/toycar/shaders/blur/fragment.glsl.js");
  assert.ok(!/#include\s+\./.test(frag));
  assert.match(frag, /blur9/);
  const { default: matcap } = await import("../hub/public/games/toycar/shaders/matcap/fragment.glsl.js");
  assert.match(matcap, /#include <common>/);
});

// Turbo Kart Rally / Rush (scripts/vendor-games.mjs) and the Free Culture Game: self-contained too.
test("kart games and the Free Culture Game load nothing from other sites", () => {
  for (const dir of ["kartrally", "kartrush"]) {
    const root = path.join(PUBLIC, "games", dir);
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
    assert.ok(!/<(script|link)[^>]+(src|href)="https?:/.test(html), `${dir}: external script/stylesheet`);
    const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
    assert.ok(fs.existsSync(path.join(root, map.three)), `${dir}: ${map.three}`);
    assert.match(html, /touchpad\/touchpad\.js/);
    const seen = new Set();
    const visit = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const [, spec] of fs.readFileSync(file, "utf8").matchAll(/(?:\bfrom\s*|^import\s+)['"]([^'"]+)['"]/gm)) {
        if (spec.startsWith(".")) { const t = path.resolve(path.dirname(file), spec); assert.ok(fs.existsSync(t), `${dir}: ${spec}`); visit(t); }
        else assert.ok(spec === "three" || spec.startsWith("three/addons/") || spec.startsWith("three/examples/jsm/"), `${dir}: bare import ${spec}`);
        if (spec.startsWith("three/")) assert.ok(fs.existsSync(path.join(root, "vendor/three/examples/jsm", spec.replace(/^three\/(addons|examples\/jsm)\//, ""))), spec);
      }
    };
    visit(path.join(root, "src/main.js"));
    assert.ok(seen.size > 5, `${dir}: only ${seen.size} modules`);
  }
  const fc = path.join(PUBLIC, "games/freeculture");
  assert.ok(fs.existsSync(path.join(fc, "freeculturegame-eng.swf")));
  assert.match(fs.readFileSync(path.join(fc, "index.html"), "utf8"), /src="\.\.\/ruffle\/ruffle\.js"/);
  assert.ok(fs.readdirSync(path.join(PUBLIC, "games/ruffle")).some((f) => f.endsWith(".wasm")));
});

// PolyTrack re-upload: kept to Kodub.com's terms (https://www.kodub.com/terms/polytrack, section 4).
test("PolyTrack re-upload follows Kodub's terms", () => {
  const root = path.join(PUBLIC, "games/polytrack");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /window\.polytrackModConfiguration = \{ unblocked: true \};/, "the terms' re-upload tag");
  assert.ok(!/modName/.test(html), "a re-upload must not rename itself as a mod");
  assert.match(html, /<meta name="robots" content="noindex/, "must not compete with the official pages in search");
  assert.match(html, /href="https:\/\/www\.crazygames\.com\/game\/polytrack"/, "clickable link to the official game");
  assert.match(html, /Unofficial re-upload/);
  assert.match(html, /Not affiliated with, endorsed by, or sponsored by Kodub\.com, CrazyGames, Poki or itch\.io/);
  assert.ok(!/googletagmanager|adsbygoogle|pagead/.test(html), "completely non-commercial");
  // unmodified official 0.6.3 web build (sizes match app-polytrack.kodub.com/0.6.3)
  const sizes = { "error_screen.bundle.js": 0x1e58, "simulation_worker.bundle.js": 0x4eea4, "112.bundle.js": 0x1a60e, "535.bundle.js": 0x39d5,
    "604.bundle.js": 0x122e0, "657.bundle.js": 0x49ce, "polytrack_physics.wasm": 0x60ae5, "lib/polytrack_physics.js": 0x1913 };
  for (const [f, n] of Object.entries(sizes)) assert.equal(fs.statSync(path.join(root, f)).size, n, f);
  const main = fs.readFileSync(path.join(root, "main.bundle.js"), "utf8");
  assert.ok(main.includes("kodub.com") && !/__carson|__ptfx|PTFX/.test(main), "main bundle must be the official one");
  const g = GAMES.find((x) => x.id === "polytrack");
  assert.equal(g.url, "games/polytrack/index.html");
  assert.match(g.desc, /unofficial/i);
  assert.equal(g.source, "https://www.crazygames.com/game/polytrack");
});
