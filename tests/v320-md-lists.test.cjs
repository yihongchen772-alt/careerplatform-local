// v3.2 我的清单: Markdown 投递清单 opened from disk, links into 网申浏览器, 已投 hints.
// Every company, link and file here is made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ts = require("typescript");

function loadTs(relPath) {
  const fullPath = path.join(__dirname, "..", relPath);
  const { outputText } = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const mod = { exports: {} };
  const requireFn = (specifier) => (specifier.startsWith("@/") ? loadTs(`src/${specifier.slice(2)}.ts`) : require(specifier));
  new Function("module", "exports", "require", outputText)(mod, mod.exports, requireFn);
  return mod.exports;
}

const md = loadTs("src/lib/md-lite.ts");
const match = loadTs("src/lib/md-list-match.ts");

const REPORT = `# 2027届校招·示例城市未投企业精选

> 说明：以下均为虚构示例

## 一、重点企业（共 2 家）

### 1. 星海科技 Starsea ｜ 评分：4.5 分
- **岗位方向**：机器人算法
- **官方网申直达**：[点击进入网申通道](https://starsea.zhiye.com/campus)

### 2. 云帆汽车 ｜ 评分：4.2 分
- 官网：https://careers.yunfan.example.com/campus，记得先看 JD
  - 子项：[内推说明](https://mp.weixin.qq.com/s/abc)

---

| 优先级 | 企业 | 岗位 | 链接 | 说明 |
|---|---|---|---|---|
| P0 | 澄明智能 | 管培生 | [官方岗位列表](https://app.mokahr.com/campus-recruitment/chengming/1234#/jobs) | 含 a\\|b 竖线 |
| P1 | 示例银行 | 金融科技 | <https://job.example-bank.com/> | **已核实** |
`;

test("v3.2 md: headings, lists, tables and links are read; raw HTML stays text", () => {
  const blocks = md.parseMarkdown(REPORT + "\n<script>alert(1)</script>\n");
  const kinds = blocks.map((block) => block.t);
  assert.deepEqual(kinds.slice(0, 4), ["heading", "quote", "heading", "heading"]);
  const table = blocks.find((block) => block.t === "table");
  assert.equal(table.header.length, 5);
  assert.equal(table.rows.length, 2);
  assert.equal(md.plainText(table.rows[0][4]), "含 a|b 竖线");
  const last = blocks[blocks.length - 1];
  assert.equal(last.t, "para");
  assert.equal(md.plainText(last.c), "<script>alert(1)</script>");
  const links = md.collectLinks(blocks);
  assert.deepEqual(links.map((link) => link.href), [
    "https://starsea.zhiye.com/campus",
    "https://careers.yunfan.example.com/campus",
    "https://mp.weixin.qq.com/s/abc",
    "https://app.mokahr.com/campus-recruitment/chengming/1234#/jobs",
    "https://job.example-bank.com/",
  ]);
  // A bare address stops at the Chinese text after it.
  assert.equal(links[1].text, "https://careers.yunfan.example.com/campus");
  // Each link knows its section and its own row or item.
  assert.match(links[0].heading, /星海科技 Starsea/);
  assert.match(links[0].local, /官方网申直达/);
  assert.match(links[3].local, /澄明智能/);
});

test("v3.2 md: a link names its company by site first, then by its row or section", () => {
  assert.equal(match.siteKey("https://starsea.zhiye.com/campus/jobs?x=1"), "starsea.zhiye.com");
  assert.equal(match.siteKey("https://app.mokahr.com/campus-recruitment/ChengMing/1234#/jobs"), "app.mokahr.com/chengming");
  assert.equal(match.siteKey("https://app.mokahr.com/"), null);
  assert.equal(match.siteKey("https://wecruit.hotjob.cn/SU61000000000000000001/pb/school.html"), "wecruit.hotjob.cn/su61000000000000000001");
  assert.equal(match.siteKey("https://mp.weixin.qq.com/s/abc"), null);
  assert.equal(match.siteKey("https://acme.jobs.feishu.cn/campus"), "acme.jobs.feishu.cn");
  assert.ok(match.companyKeys("Starsea 星海创新").includes("starsea"));
  assert.ok(match.companyKeys("示例大陆（北京）科技股份有限公司").includes("示例大陆"));
  assert.ok(!match.companyKeys("北京科技有限公司").includes("北京"));

  const applied = [
    { name: "星海科技有限公司", keys: match.companyKeys("星海科技有限公司"), sites: [], count: 2, stageLabel: "一面", ended: false },
    { name: "澄明", keys: match.companyKeys("澄明"), sites: ["app.mokahr.com/chengming"], count: 1, stageLabel: "已投递", ended: false },
    { name: "云帆", keys: match.companyKeys("云帆"), sites: [], count: 1, stageLabel: "测评", ended: true },
  ];
  const links = md.collectLinks(md.parseMarkdown(REPORT));
  const found = links.map((link) => match.appliedFor(link, applied)?.name ?? null);
  assert.deepEqual(found, ["星海科技有限公司", "云帆", "云帆", "澄明", null]);

  // A table with a 企业 column: that cell says whose row it is, not a 说明 that names someone else.
  const TABLE = `| 企业 | 链接 | 说明 |\n|---|---|---|\n| 示例数据 | [官网](https://jobs.example-data.com/) | 千度搜索具体岗位名称 |\n| 千度（上海） | [官网](https://talent.example-search.com/) | 管培 |\n`;
  const tableLinks = md.collectLinks(md.parseMarkdown(TABLE));
  assert.equal(tableLinks[0].company, "示例数据");
  const withSearch = [{ name: "千度", keys: match.companyKeys("千度"), sites: [], count: 1, stageLabel: "一面", ended: false }];
  assert.deepEqual(tableLinks.map((link) => match.appliedFor(link, withSearch)?.name ?? null), [null, "千度"]);
  // A table without one still reads its whole row.
  assert.equal(md.collectLinks(md.parseMarkdown(REPORT))[3].company, "澄明智能");
  const noColumn = md.collectLinks(md.parseMarkdown(`| 名单 | 链接 |\n|---|---|\n| 千度 | [官网](https://talent.example-search.com/) |\n`));
  assert.equal(noColumn[0].company, undefined);
  assert.equal(match.appliedFor(noColumn[0], withSearch)?.name, "千度");
});

test("v3.2 md: a list saved as UTF-8, with a BOM, or by an old Windows 记事本 (GBK) reads the same", () => {
  const { decodeText } = require("../electron/md-lists.js");
  assert.equal(decodeText(Buffer.from("# 示例清单\n", "utf8")), "# 示例清单\n");
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("# 示例清单", "utf8")])), "# 示例清单");
  assert.equal(decodeText(Buffer.concat([Buffer.from("# ", "utf8"), Buffer.from("cabec0fdc7e5b5a5", "hex")])), "# 示例清单");
});

test("v3.2 md: a file name saved URL-encoded reads as words", () => {
  assert.equal(match.listDisplayName("%E7%A4%BA%E4%BE%8B%E6%B8%85%E5%8D%95.md"), "示例清单");
  assert.equal(match.listDisplayName("示例清单.markdown"), "示例清单");
  assert.equal(match.listDisplayName("%E7%A4%BA%ZZ.md"), "%E7%A4%BA%ZZ", "a broken one is left as it is");
  assert.equal(match.listDisplayName("100%完成.md"), "100%完成");
});

test("v3.2 md: only files the applicant picked are read, and only Markdown", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-lists-"));
  try {
    const handles = new Map();
    const { setupMdLists } = require("../electron/md-lists.js");
    let revealed = null;
    setupMdLists({
      ipcMain: { handle: (channel, fn) => handles.set(channel, fn) },
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [path.join(dir, "清单.md")] }) },
      shell: { showItemInFolder: (file) => { revealed = file; } },
      getDataDir: () => dir,
      getMainWindow: () => null,
      assertTrusted: (event) => { if (!event.trusted) throw new Error("不受信任的调用来源"); },
    });
    const ok = { trusted: true };
    fs.writeFileSync(path.join(dir, "清单.md"), "﻿# 示例\n[网申](https://starsea.zhiye.com/campus)\n");
    fs.writeFileSync(path.join(dir, "secret.json"), "{}");
    fs.writeFileSync(path.join(dir, "other.md"), "# 没打开过");
    assert.deepEqual(await handles.get("lists:recent")(ok), []);
    const picked = await handles.get("lists:pick")(ok);
    assert.equal(picked.added.length, 1);
    assert.equal(picked.files[0].name, "清单.md");
    const read = await handles.get("lists:read")(ok, path.join(dir, "清单.md"));
    assert.equal(read.ok, true);
    assert.equal(read.content.startsWith("# 示例"), true, "BOM dropped");
    // Not picked: not read. Not Markdown: not taken.
    assert.equal((await handles.get("lists:read")(ok, path.join(dir, "other.md"))).ok, false);
    const dropped = await handles.get("lists:add")(ok, [path.join(dir, "secret.json"), path.join(dir, "other.md")]);
    assert.deepEqual(dropped.added, [path.join(dir, "other.md")]);
    assert.equal(dropped.skipped[0].name, "secret.json");
    assert.equal(dropped.files[0].name, "other.md", "the newest on top");
    await handles.get("lists:reveal")(ok, path.join(dir, "secret.json"));
    assert.equal(revealed, null);
    await handles.get("lists:reveal")(ok, path.join(dir, "other.md"));
    assert.equal(revealed, path.join(dir, "other.md"));
    // A moved file says so instead of failing silently.
    fs.renameSync(path.join(dir, "清单.md"), path.join(dir, "改名了.md"));
    const gone = await handles.get("lists:read")(ok, path.join(dir, "清单.md"));
    assert.equal(gone.ok, false);
    assert.match(gone.message, /找不到这个文件/);
    const after = await handles.get("lists:remove")(ok, path.join(dir, "清单.md"));
    assert.deepEqual(after.map((file) => file.name), ["other.md"]);
    await assert.rejects(async () => handles.get("lists:recent")({ trusted: false }), /不受信任/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
