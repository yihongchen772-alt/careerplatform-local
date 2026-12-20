// Assembles the Chrome/Edge extension: extension/ as-is, plus the desktop
// app's own autofill engine (electron/autofill-core.js) wrapped for the
// service worker, and the app version stamped into the manifest. The packaged
// app ships the result (Resources/chrome-extension) and copies it next to its
// data for "加载已解压的扩展程序".
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");

const REQUIRED_CORE_EXPORTS = [
  "runAutofillCore",
  "applyAutofillPlan",
  "saveCorrectionsCore",
  "scanFrames",
  "scanPageFields",
  "fillFields",
  "resetAutofillInFrame",
  "undoSingleField",
  "focusFormField",
  "highlightUnfilledFields",
  "pickPageRegion",
  "fieldIdsInRect",
  "iframeOffsets",
  "installFieldInspector",
  "insertIntoLastField",
  "lastFieldFocusAt",
  "attachResumeFile",
  "attachTypedFile",
  "markResumeFileInputs",
  "markTypedFileInputs",
  "showPageStatus",
  "capturePageText",
  "detectApplicationSuccess",
  "collectApplicationFields",
  "readCurrentApplicationFields",
  "watchApplicationFields",
  "portalContext",
  "formSkeleton",
];

function verifyCoreBundle(wrappedSource) {
  const worker = { self: {}, URL, URLSearchParams };
  worker.self = worker;
  vm.runInNewContext(wrappedSource, worker);
  const exported = worker.JobCompassCore || {};
  const missing = REQUIRED_CORE_EXPORTS.filter((name) => typeof exported[name] !== "function");
  if (missing.length) {
    throw new Error(`electron/autofill-core.js missing required extension exports: ${missing.join(", ")}`);
  }
  return Object.keys(exported);
}

function buildExtension(outDir = path.join(projectRoot, ".local-run", "chrome-extension")) {
  const source = path.join(projectRoot, "extension");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.cpSync(source, outDir, { recursive: true });
  const { version } = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  const manifestFile = path.join(outDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.version = version;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  const semantics = fs.readFileSync(path.join(projectRoot, "electron", "autofill-semantics.cjs"), "utf8");
  const core = fs.readFileSync(path.join(projectRoot, "electron", "autofill-core.js"), "utf8");
  const wrappedCore = `// Generated from electron/autofill-semantics.cjs + electron/autofill-core.js by scripts/build-extension.cjs — do not edit.\n(function () {\nconst __semanticsMod = { exports: {} };\n(function (module, exports) {\n${semantics}\n})(__semanticsMod, __semanticsMod.exports);\nself.JobCompassSemantics = __semanticsMod.exports;\nconst module = { exports: {} };\nconst exports = module.exports;\n${core}\nself.JobCompassCore = module.exports;\n})();\n`;
  verifyCoreBundle(wrappedCore);
  fs.mkdirSync(path.join(outDir, "lib"), { recursive: true });
  fs.writeFileSync(path.join(outDir, "lib", "autofill-core.js"), wrappedCore);
  return { outDir, version };
}

module.exports = { buildExtension, REQUIRED_CORE_EXPORTS, verifyCoreBundle };
if (require.main === module) {
  const result = buildExtension(process.argv[2] ? path.resolve(process.argv[2]) : undefined);
  console.log(`Chrome extension ${result.version} → ${result.outDir}`);
}
