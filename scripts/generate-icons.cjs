// Regenerate every raster/desktop icon from the checked-in SVG sources.
// Requires librsvg's rsvg-convert.
//
// Sources (v3.1 icon: a glass compass rose with a north needle):
//   public/icon-source.svg          full-bleed squircle: Windows, web, extension, landing page
//   public/icon-small-source.svg    the same, simplified for 16–32 px
//   public/icon-square-source.svg   no rounding (iOS rounds apple-touch-icon itself)
//   build/icon-mac-source.svg       Apple's grid (an 824 body in 1024, with its shadow) for the .icns
//   build/icon-mac-small-source.svg the same grid, simplified for 16–32 px
//   build/tray-icon-source.svg      the macOS menu-bar template (black + alpha; the system tints it)
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const src = (file) => path.join(root, file);
const full = src("public/icon-source.svg");
const small = src("public/icon-small-source.svg");
const square = src("public/icon-square-source.svg");
const mac = src("build/icon-mac-source.svg");
const macSmall = src("build/icon-mac-small-source.svg");
const tray = src("build/tray-icon-source.svg");
const render = (svg, size, target) => {
  execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size), svg, "-o", target]);
};
/** Below 48 px the detailed art turns to mush: draw the simplified one. */
const pick = (detailed, simplified, size) => (size < 48 ? simplified : detailed);

render(full, 192, src("public/icon-192.png"));
render(full, 512, src("public/icon-512.png"));
render(square, 180, src("public/apple-touch-icon.png"));
render(full, 180, src("src/app/icon.png"));
render(full, 192, src("docs/assets/icon.png"));
for (const size of [16, 32, 48, 128]) render(pick(full, small, size), size, src(`extension/icons/icon-${size}.png`));

// Tray: a 22pt menu-bar template on macOS and a 16px colour icon on Windows,
// each with its high-DPI files beside it (Electron's nativeImage picks up
// name@2x.png on its own). One 44px file alone would be taken as 44pt wide.
const trayDir = src("electron/assets");
fs.mkdirSync(trayDir, { recursive: true });
render(tray, 22, path.join(trayDir, "trayTemplate.png"));
render(tray, 44, path.join(trayDir, "trayTemplate@2x.png"));
render(small, 16, path.join(trayDir, "trayColor.png"));
render(small, 24, path.join(trayDir, "trayColor@1.5x.png"));
render(small, 32, path.join(trayDir, "trayColor@2x.png"));

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "careerplatform-icon-"));
try {
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const frames = icoSizes.map((size) => {
    const target = path.join(temp, `ico-${size}.png`);
    render(pick(full, small, size), size, target);
    return { size, data: fs.readFileSync(target) };
  });
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach(({ size, data }, i) => {
    const entry = 6 + i * 16;
    header[entry] = size === 256 ? 0 : size;
    header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  fs.writeFileSync(src("build/icon.ico"), Buffer.concat([header, ...frames.map((f) => f.data)]));

  // .icns by hand (PNG chunks), so this also runs where iconutil doesn't.
  // Every size and its @2x. (icp6 is 48 px, not 64: the 64 px image is ic12, 32@2x.)
  const icnsFrames = [
    [16, "icp4"], [32, "ic11"], [32, "icp5"], [64, "ic12"], [128, "ic07"],
    [256, "ic13"], [256, "ic08"], [512, "ic14"], [512, "ic09"], [1024, "ic10"],
  ].map(([size, type]) => {
    const target = path.join(temp, `icns-${size}.png`);
    render(pick(mac, macSmall, size), size, target);
    const data = fs.readFileSync(target);
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write(type, 0, "ascii");
    chunkHeader.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([chunkHeader, data]);
  });
  const icnsHeader = Buffer.alloc(8);
  icnsHeader.write("icns", 0, "ascii");
  icnsHeader.writeUInt32BE(8 + icnsFrames.reduce((total, frame) => total + frame.length, 0), 4);
  fs.writeFileSync(src("build/icon.icns"), Buffer.concat([icnsHeader, ...icnsFrames]));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
console.log("icons written");
