const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// v3.1 罗盘：柔光玻璃（柔和 / 通透）、每个模块一种图标颜色、新应用图标和菜单栏图标。

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
function load(file, globals = {}) {
  const mod = { exports: {} };
  const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports: mod.exports, module: mod, require, JSON, Math, Number, String, RegExp, Array, Object, Set, Map, ...globals }, { filename: file });
  return mod.exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const { toneForPath } = load("src/lib/nav-tone.ts");
const compass = read("src/app/compass.css");

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file) {
  const data = fs.readFileSync(path.join(root, file));
  assert.equal(data.subarray(1, 4).toString("ascii"), "PNG", `${file} is a PNG`);
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

test("v3.1: each module's path gets its own tone, the longest prefix winning", () => {
  assert.equal(toneForPath("/dashboard"), "blue");
  assert.equal(toneForPath("/calendar"), "red");
  assert.equal(toneForPath("/calendar/events"), "red", "sub-pages keep the module's tone");
  assert.equal(toneForPath("/applications/abc123/brief"), "indigo");
  assert.equal(toneForPath("/resume-drill"), "orange", "/resume-drill is not /resumes");
  assert.equal(toneForPath("/resumes/tailor"), "teal");
  assert.equal(toneForPath("/settings"), "gray");
  assert.equal(toneForPath("/poolside"), "blue", "a prefix only counts at a path boundary");
  assert.equal(toneForPath("/unknown"), "blue");
});

test("v3.1: every sidebar, 新建 and 工具箱 entry has a tone that compass.css defines", () => {
  const defined = new Set([...compass.matchAll(/\[data-tone="([a-z]+)"\]\s*\{\s*--tone-a/g)].map((m) => m[1]));
  const toneType = read("src/lib/nav-tone.ts").match(/export type Tone =([^;]+);/)[1];
  for (const tone of toneType.match(/"([a-z]+)"/g).map((t) => t.slice(1, -1))) assert.ok(defined.has(tone), `compass.css defines --tone-a/--tone-b for ${tone}`);

  const nav = read("src/components/dashboard/nav.tsx");
  const tools = read("src/lib/nav-tools.ts");
  const hrefs = [...nav.matchAll(/\{\s*href:\s*"(\/[a-z-]+)",\s*label:/g), ...tools.matchAll(/\{\s*href:\s*"(\/[a-z-]+)",\s*label:/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 20, `found the nav and tool links (${hrefs.length})`);
  const mapped = read("src/lib/nav-tone.ts");
  for (const href of hrefs) {
    assert.ok(mapped.includes(`["${href}", "`), `${href} has its own tone rather than falling back to blue`);
    assert.ok(defined.has(toneForPath(href)), `${href} → ${toneForPath(href)} is styled`);
  }
  assert.match(nav, /data-tone=\{toneForPath\(link\.href\)\}/, "sidebar tiles take the tone");
  assert.match(nav, /data-tone=\{item\.tone\}/, "新建 menu tiles take the tone");
  const createTones = [...nav.matchAll(/\{ thing: "[a-z]+", path: "[^"]+",[^}]*tone: "([a-z]+)" \}/g)].map((m) => m[1]);
  assert.equal(createTones.length, 4, "every 新建 item declares a tone");
  for (const tone of createTones) assert.ok(defined.has(tone), `新建 tone ${tone} is styled`);
  const dashboardMain = read("src/components/layout/dashboard-main.tsx");
  assert.match(dashboardMain, /const tone = toneForPath\(pathname\)/, "the page computes the tone from pathname");
  assert.match(dashboardMain, /data-tone=\{tone\}/, "the page title tile takes the tone");
  assert.match(read("src/components/tools/tools-grid.tsx"), /data-tone=\{toneForPath\(tool\.href\)\}/);
});

test("v3.1: glass is soft or clear, stored, applied before paint and by applyTheme", () => {
  const attributes = {};
  const classes = new Set();
  const document = {
    documentElement: {
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      setAttribute: (name, value) => { attributes[name] = value; },
      style: { setProperty() {}, removeProperty() {} },
    },
    querySelector: () => null,
  };
  const theme = load("src/lib/theme.ts", { document });
  assert.equal(theme.THEME_GLASS_KEY, "careerplatform:theme-glass");
  assert.equal(theme.normalizeGlass("clear"), "clear");
  for (const other of ["soft", "", null, undefined, "CLEAR", "frosted"]) assert.equal(theme.normalizeGlass(other), "soft");
  assert.deepEqual(plain(theme.GLASS_MODES.map((m) => [m.id, m.label])), [["soft", "柔和"], ["clear", "通透"]]);

  theme.applyTheme("light", "compass", "compass", "standard", "#1a73e8", "clear");
  assert.equal(attributes["data-glass"], "clear");
  theme.applyTheme("dark", "compass", "compass", "standard", "#1a73e8", "bogus");
  assert.equal(attributes["data-glass"], "soft");
  assert.ok(classes.has("dark"));
  theme.applyTheme("light", "compass", "compass");
  assert.equal(attributes["data-glass"], "soft", "glass defaults to soft");

  const layout = read("src/app/layout.tsx");
  assert.match(layout, /localStorage\.getItem\("careerplatform:theme-glass"\) === "clear" \? "clear" : "soft"/, "no-flash script reads the same key");
  assert.match(layout, /root\.setAttribute\("data-glass", glass\)/);
  assert.match(read("src/components/theme-provider.tsx"), /makeStore<ThemeGlass>\(THEME_GLASS_KEY, "soft"\)/);
  assert.match(read("src/components/settings/appearance-form.tsx"), /玻璃质感/);

  assert.match(compass, /html\[data-style="compass"\]\[data-glass="clear"\]/, "clear glass is styled in light");
  assert.match(compass, /html\.dark\[data-style="compass"\]\[data-glass="clear"\]/, "and in dark");
});

test("v3.1: the menu-bar icon is a 22pt template with its @2x; the Windows tray icon has 1x/1.5x/2x", () => {
  assert.deepEqual(pngSize("electron/assets/trayTemplate.png"), [22, 22], "macOS reads the 1x file's pixels as points: 44px alone made it 44pt wide");
  assert.deepEqual(pngSize("electron/assets/trayTemplate@2x.png"), [44, 44]);
  assert.deepEqual(pngSize("electron/assets/trayColor.png"), [16, 16]);
  assert.deepEqual(pngSize("electron/assets/trayColor@1.5x.png"), [24, 24]);
  assert.deepEqual(pngSize("electron/assets/trayColor@2x.png"), [32, 32]);
  const main = read("electron/main.js");
  assert.match(main, /trayTemplate\.png/);
  assert.match(main, /setTemplateImage\(true\)/);
  const tray = read("build/tray-icon-source.svg");
  assert.doesNotMatch(tray, /fill="#(?!000000)[0-9a-f]{6}"|stroke="#(?!000000)[0-9a-f]{6}"/i, "a template is black + alpha only");
  assert.match(read("scripts/packaging-prepare.cjs"), /copySafe\(path\.join\(projectRoot, "electron", "assets"\)/, "the whole assets folder, @2x files included, ships with the app");
});

test("v3.1: the .icns has every size and its @2x, the .ico 16–256, and the small art below 48px", () => {
  const icns = fs.readFileSync(path.join(root, "build/icon.icns"));
  assert.equal(icns.subarray(0, 4).toString("ascii"), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length, "icns length header matches the file");
  const types = new Map();
  for (let offset = 8; offset < icns.length;) {
    const type = icns.subarray(offset, offset + 4).toString("ascii");
    const length = icns.readUInt32BE(offset + 4);
    assert.ok(length > 8 && offset + length <= icns.length, `${type} chunk fits`);
    const png = icns.subarray(offset + 8, offset + length);
    types.set(type, png.readUInt32BE(16));
    offset += length;
  }
  assert.deepEqual(Object.fromEntries(types), { icp4: 16, ic11: 32, icp5: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 });

  const ico = fs.readFileSync(path.join(root, "build/icon.ico"));
  assert.equal(ico.readUInt16LE(2), 1);
  const count = ico.readUInt16LE(4);
  const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16] || 256);
  assert.deepEqual(sizes, [16, 24, 32, 48, 64, 128, 256]);

  const script = read("scripts/generate-icons.cjs");
  for (const source of ["public/icon-source.svg", "public/icon-small-source.svg", "public/icon-square-source.svg", "build/icon-mac-source.svg", "build/icon-mac-small-source.svg", "build/tray-icon-source.svg"]) {
    assert.ok(script.includes(source), `generate-icons uses ${source}`);
    assert.ok(fs.existsSync(path.join(root, source)), `${source} is checked in`);
  }
  assert.deepEqual(pngSize("public/icon-512.png"), [512, 512]);
  assert.deepEqual(pngSize("public/apple-touch-icon.png"), [180, 180]);
  assert.deepEqual(pngSize("src/app/icon.png"), [180, 180]);
  assert.deepEqual(pngSize("docs/assets/icon.png"), [192, 192]);
  for (const size of [16, 32, 48, 128]) assert.deepEqual(pngSize(`extension/icons/icon-${size}.png`), [size, size]);
});

test("v3.1: the sidebar logo is the new mark with ids unique per render", () => {
  const mark = read("src/components/brand-mark.tsx");
  assert.match(mark, /useId\(\)/, "two marks on one page (sidebar + mobile sheet) don't share gradient ids");
  assert.doesNotMatch(mark, /id="[a-z]/, "no fixed ids");
});

test("v3.1: the application page's section bar leaves room for the cards below it", () => {
  // Tailwind 4's space-y-* puts the gap in margin-bottom; -my-2 on the bar cancelled it and the bar covered the cards' top edge.
  const page = read("src/app/(dashboard)/applications/[id]/page.tsx");
  const bar = page.match(/<nav aria-label="页面分区" className="([^"]+)"/)[1];
  assert.doesNotMatch(bar, /(^|\s)-my-/);
  assert.match(bar, /(^|\s)mb-4(\s|$)/);
});
