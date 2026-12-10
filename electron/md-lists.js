const fs = require("fs");
const path = require("path");

// 我的清单: Markdown files the applicant wrote or got (岗位清单, 未投企业精选 …),
// opened inside 求职罗盘 straight from disk, so a list edited elsewhere is read
// fresh each time instead of being pasted in again. Only files the applicant
// picked (or dropped on the page) are ever read; the list of them is kept per
// 用户档案 in md-lists.json next to the database.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 30;
const MD_FILE = /\.(?:md|markdown|mdown|mkd|txt)$/i;

/** UTF-8 as nearly every editor saves it; a file from an old Windows 记事本 (GBK) read as such. */
function decodeText(bytes) {
  const utf8 = bytes.toString("utf8");
  let text = utf8;
  if (utf8.includes("\uFFFD")) {
    try {
      const gbk = new TextDecoder("gb18030").decode(bytes);
      if (!gbk.includes("\uFFFD")) text = gbk;
    } catch {
      // No GBK decoder here: the UTF-8 reading stays.
    }
  }
  return text.replace(/^\uFEFF/, "");
}

function setupMdLists({ ipcMain, dialog, shell, getDataDir, getMainWindow, assertTrusted }) {
  const storeFile = () => path.join(getDataDir(), "md-lists.json");
  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(storeFile(), "utf8"));
      return Array.isArray(data.files) ? data.files.filter((entry) => entry && typeof entry.path === "string" && path.isAbsolute(entry.path)) : [];
    } catch {
      return [];
    }
  }
  function write(files) {
    const file = storeFile();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, files: files.slice(0, MAX_FILES) }));
    fs.renameSync(tmp, file);
  }
  function describe(entry) {
    let stat = null;
    try {
      stat = fs.statSync(entry.path);
    } catch {
      stat = null;
    }
    return {
      path: entry.path,
      name: path.basename(entry.path),
      folder: path.basename(path.dirname(entry.path)),
      addedAt: entry.addedAt || null,
      openedAt: entry.openedAt || null,
      exists: !!stat && stat.isFile(),
      modifiedAt: stat ? stat.mtimeMs : null,
      size: stat ? stat.size : 0,
    };
  }
  const list = () => read().map(describe);
  /** Takes the Markdown files among `paths`; returns the ones added (or moved to the top). */
  function add(paths) {
    const files = read();
    const added = [];
    const skipped = [];
    for (const raw of (Array.isArray(paths) ? paths : []).slice(0, 20)) {
      const filePath = typeof raw === "string" ? path.resolve(raw) : "";
      let stat = null;
      try {
        stat = filePath ? fs.statSync(filePath) : null;
      } catch {
        stat = null;
      }
      if (!filePath || !MD_FILE.test(filePath) || !stat || !stat.isFile()) { skipped.push({ name: path.basename(filePath || String(raw || "")), reason: "不是 Markdown（.md）文件" }); continue; }
      if (stat.size > MAX_BYTES) { skipped.push({ name: path.basename(filePath), reason: "文件超过 2 MB" }); continue; }
      const now = Date.now();
      const existing = files.find((entry) => entry.path === filePath);
      const entry = existing || { path: filePath, addedAt: now };
      entry.openedAt = now;
      if (existing) files.splice(files.indexOf(existing), 1);
      files.unshift(entry);
      added.push(filePath);
    }
    if (added.length) write(files);
    return { added, skipped };
  }

  ipcMain.handle("lists:recent", (event) => {
    assertTrusted(event);
    return list();
  });
  ipcMain.handle("lists:pick", async (event) => {
    assertTrusted(event);
    const window = getMainWindow();
    const options = { title: "打开投递清单（Markdown）", buttonLabel: "打开", properties: ["openFile", "multiSelections"], filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }] };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    if (result.canceled) return { added: [], skipped: [], files: list() };
    return { ...add(result.filePaths), files: list() };
  });
  // Files dropped on the page: the renderer only knows their paths through webUtils.
  ipcMain.handle("lists:add", (event, paths) => {
    assertTrusted(event);
    return { ...add(paths), files: list() };
  });
  ipcMain.handle("lists:read", (event, filePath) => {
    assertTrusted(event);
    const files = read();
    const entry = files.find((item) => item.path === filePath);
    if (!entry) return { ok: false, message: "这个文件不在清单里了，请重新打开" };
    let stat = null;
    try {
      stat = fs.statSync(entry.path);
    } catch {
      return { ok: false, message: "找不到这个文件了：可能被移动、改名或删除。可以在访达里找到后重新打开。" };
    }
    if (!stat.isFile()) return { ok: false, message: "这不是一个文件" };
    if (stat.size > MAX_BYTES) return { ok: false, message: "文件超过 2 MB，太大了" };
    const content = decodeText(fs.readFileSync(entry.path));
    entry.openedAt = Date.now();
    write(files);
    return { ok: true, content, name: path.basename(entry.path), modifiedAt: stat.mtimeMs };
  });
  ipcMain.handle("lists:remove", (event, filePath) => {
    assertTrusted(event);
    write(read().filter((entry) => entry.path !== filePath));
    return list();
  });
  ipcMain.handle("lists:reveal", (event, filePath) => {
    assertTrusted(event);
    if (read().some((entry) => entry.path === filePath)) shell.showItemInFolder(filePath);
  });
}

module.exports = { setupMdLists, decodeText };
