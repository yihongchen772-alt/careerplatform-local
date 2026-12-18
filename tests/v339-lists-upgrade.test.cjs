const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

function loadTs(relPath, mocks = {}) {
  const fullPath = path.join(__dirname, "..", relPath);
  const { outputText } = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (spec in mocks) return mocks[spec];
    return require(spec);
  };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, customRequire);
  return mod.exports;
}

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const mdLite = loadTs("src/lib/md-lite.ts");
const listParse = loadTs("src/lib/md-list-parse.ts", { "@/lib/md-lite": mdLite });
const progress = loadTs("src/lib/md-list-progress.ts");

function memoryStore() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    data,
  };
}

test("v3.3.9 md-list-parse: extracts structured items from Markdown tables with h2/h3 groups", () => {
  const md = [
    "# 2026 秋招投递清单",
    "## 大厂校招",
    "### 后端开发",
    "| 公司 | 岗位 | 城市 | 投递链接 | 备注 |",
    "| --- | --- | --- | --- | --- |",
    "| 字节跳动 | 后端研发工程师 | 北京/上海 | [官网投递](https://jobs.bytedance.com/1) | 内推码 ABC |",
    "| 腾讯 | 后台开发 | 深圳 | https://careers.tencent.com/2 | 截止 10 月 |",
    "| 无链接企业 | 后端 | 杭州 | - | 暂未开放 |",
  ].join("\n");

  const blocks = mdLite.parseMarkdown(md);
  const items = listParse.extractListItems(blocks);
  assert.equal(items.length, 2);

  assert.equal(items[0].group, "大厂校招 · 后端开发");
  assert.equal(items[0].title, "字节跳动");
  assert.equal(items[0].subtitle, "后端研发工程师");
  assert.deepEqual(items[0].tags, ["北京/上海"]);
  assert.equal(items[0].note, "内推码 ABC");
  assert.equal(items[0].href, "https://jobs.bytedance.com/1");
  assert.equal(items[0].mdLink.company, "字节跳动");
  assert.equal(items[0].mdLink.inTable, true);

  assert.equal(items[1].title, "腾讯");
  assert.equal(items[1].subtitle, "后台开发");
  assert.deepEqual(items[1].tags, ["深圳"]);
  assert.equal(items[1].note, "截止 10 月");
  assert.equal(items[1].href, "https://careers.tencent.com/2");
});

test("v3.3.9 md-list-parse: extracts structured items from bullet lists and falls back cleanly on linkless docs", () => {
  const md = [
    "## 独角兽",
    "- **星海创新** - 算法工程师 | 上海 | [网申入口](https://starsea.zhiye.com/campus)",
    "- [美团点评 - 后端开发](https://zhaopin.meituan.com/job/1)",
  ].join("\n");

  const items = listParse.extractListItems(mdLite.parseMarkdown(md));
  assert.equal(items.length, 2);
  assert.equal(items[0].group, "独角兽");
  assert.equal(items[0].title, "星海创新");
  assert.equal(items[0].subtitle, "算法工程师");
  assert.deepEqual(items[0].tags, ["上海"]);
  assert.equal(items[0].href, "https://starsea.zhiye.com/campus");

  assert.equal(items[1].title, "美团点评");
  assert.equal(items[1].subtitle, "后端开发");
  assert.equal(items[1].href, "https://zhaopin.meituan.com/job/1");

  const plain = listParse.extractListItems(mdLite.parseMarkdown("# 备忘\n这里没有任何链接。"));
  assert.equal(plain.length, 0);
});

test("v3.3.9 md-list-parse: extracts real company, job title, and JD from hierarchical company/job sections without generic label titles", () => {
  const md = [
    "## 第一部分：高薪私企 — 2 家",
    "### 1A. 人形机器人与具身智能（2 家 · 3 岗）",
    "#### 1. 银河通用 Galbot —— 🔥 S级首选（冲/中/稳兼备）",
    "- **公司简介**：国内头部具身大模型与通用人形机器人独角兽。",
    "- **参考薪酬档位**：行业校招参考约 35–55W/年。",
    "- **校招入口与规则**：Moka 校招站实测在招；**限投 2 次**。 · [官方校招主页直达](https://app.mokahr.com/campus-recruitment/yinhetongyong/165930#/jobs)",
    "- **✅ 简历命中点**：Isaac Sim 4.5 + PPO 策略 Sim-to-Real 部署精准命中。",
    "",
    "##### 岗位 1.1：强化学习算法工程师-工业方向（中偏冲 · 极度对口）",
    "- **工作地点**：江苏·苏州市 · **Job ID**：`a8c37b66`",
    "- **官网直达链接**：[https://app.mokahr.com/campus-recruitment/yinhetongyong/165930#/job/a8c37b66](https://app.mokahr.com/campus-recruitment/yinhetongyong/165930#/job/a8c37b66)",
    "",
    "**【岗位职责与任职要求（官网原文）】**",
    "> 1. 参与机器人操作强化学习算法的研发与优化，实现抓取、装配任务。",
    "> 2. 硕士及以上学历，熟练掌握 Python/C++ 及主流 RL 算法。",
    "",
    "#### 2. 宇树科技 Unitree —— 🔥 S级首选（冲刺）",
    "- **参考薪酬档位**：运控/RL 算法硕约 35–55W/年。",
    "- **多城/补充直链**：注：运动控制算法工程师（校招）另有 [上海链接](https://unitree.zhiye.com/campus/detail?jobAdId=sh1) 与 [杭州链接](https://unitree.zhiye.com/campus/detail?jobAdId=hz1)。",
    "",
    "## 第二部分：在华高薪外企 — 1 家",
    "### 1. NVIDIA 英伟达中国（美资 AI/机器人仿真绝对龙头 · 上海/北京/深圳｜硕士约 55–80W+ RMB）",
    "- **岗位名称**：`NVIDIA 2027 NCG: Autonomous Vehicles and Robotics`",
    "- **Job ID**：`JR2024109` ｜ **实测工作城市**：上海 / 北京 / 深圳",
    "- **官网直达链接**：https://nvidia.wd5.myworkdayjobs.com/job/JR2024109",
    "- **【官网 JD 实测核心原文摘录】**：",
    "  > 基于 Isaac Sim & Isaac Lab 构建物理仿真与 Sim-to-Real 迁移。",
    "",
    "## 第三部分：高薪国企 & 顶级实验室 — 1 家",
    "### 2. 北京通用人工智能研究院 BIGAI（北京市新型研发机构 · 朱松纯院士领衔｜北京｜硕士约 35–50W + 强京户）",
    "- **核验状态与入口**：实测 active ｜ 总入口：https://app.mokahr.com/campus-recruitment/bigai-ai/170593#/jobs",
    "1. **`算法工程师（强化学习）`**｜Job ID：`8696714c`｜城市：**北京**",
    "   - **官网直达**：https://app.mokahr.com/campus-recruitment/bigai-ai/170593#/job/8696714c",
    "   - **实测 JD 核心原文要点**：负责人形运动控制、自研 RL/模仿学习开发训练与奖励函数设计。",
  ].join("\n");

  const items = listParse.extractListItems(mdLite.parseMarkdown(md));
  assert.equal(items.length, 7);

  // Never use generic field labels as card titles
  for (const item of items) {
    assert.doesNotMatch(item.title, /^(?:校招入口与规则|官网直达链接|官网直达|多城\/补充直链|核验状态与入口|校招总入口)/);
  }

  // 1. Galbot portal
  assert.equal(items[0].title, "银河通用 Galbot");
  assert.equal(items[0].subtitle, "官方校招主页");
  assert.equal(items[0].linkKind, "portal");
  assert.ok(items[0].tags.includes("限投2次"));
  assert.ok(items[0].tags.includes("35–55W"));
  assert.match(items[0].jdSummary, /限投 2 次/);

  // 2. Galbot job 1.1 with blockquote JD
  assert.equal(items[1].title, "银河通用 Galbot");
  assert.equal(items[1].subtitle, "强化学习算法工程师-工业方向");
  assert.equal(items[1].linkKind, "job");
  assert.ok(items[1].tags.includes("江苏·苏州市"));
  assert.match(items[1].jdSummary, /参与机器人操作强化学习算法/);
  assert.match(items[1].jdFull, /Python\/C\+\+/);
  assert.equal(items[1].mdLink.company, "银河通用 Galbot");

  // 3 & 4. Unitree multi-city extra links
  assert.equal(items[2].title, "宇树科技 Unitree");
  assert.equal(items[2].subtitle, "运动控制算法工程师（校招） · 上海链接");
  assert.equal(items[2].linkKind, "extra");
  assert.equal(items[3].title, "宇树科技 Unitree");
  assert.equal(items[3].subtitle, "运动控制算法工程师（校招） · 杭州链接");

  // 5. NVIDIA single-job section with cleaned company name & nested quote JD
  assert.equal(items[4].title, "NVIDIA 英伟达中国");
  assert.equal(items[4].subtitle, "NVIDIA 2027 NCG: Autonomous Vehicles and Robotics");
  assert.ok(items[4].tags.includes("上海 / 北京 / 深圳"));
  assert.ok(items[4].tags.includes("55–80W+"));
  assert.match(items[4].jdSummary, /Isaac Sim & Isaac Lab/);

  // 6 & 7. BIGAI portal + numbered job with nested JD bullet
  assert.equal(items[5].title, "北京通用人工智能研究院 BIGAI");
  assert.equal(items[5].subtitle, "官方校招主页");
  assert.equal(items[6].title, "北京通用人工智能研究院 BIGAI");
  assert.equal(items[6].subtitle, "算法工程师（强化学习）");
  assert.ok(items[6].tags.includes("北京"));
  assert.match(items[6].jdSummary, /自研 RL\/模仿学习/);
});

test("v3.3.9 md-list-progress: supports toggleSkipped, unmarkVisited and nextUnvisited skipping", () => {
  const store = memoryStore();
  const file = "/lists/fall.md";
  const a = "https://a.example.invalid";
  const b = "https://b.example.invalid";
  const c = "https://c.example.invalid";

  progress.markOpened(file, a, 1000, store);
  assert.equal(progress.parseProgress(progress.readProgressRaw(store))[file][a], 1000);

  // toggleSkipped persists inside lists:progress:v1 without polluting parseProgress keys
  assert.equal(progress.toggleSkipped(file, b, 2000, store), true);
  const raw = progress.readProgressRaw(store);
  assert.deepEqual(Object.keys(progress.parseProgress(raw)), [file]);
  assert.equal(progress.parseSkipped(raw)[file][b], 2000);

  const links = [
    { href: a, applied: false },
    { href: b, applied: false },
    { href: c, applied: false },
  ];
  const opened = progress.parseProgress(raw)[file];
  const skipped = progress.parseSkipped(raw)[file];
  assert.equal(progress.nextUnvisited(links, opened, a, skipped), c, "skips b because it is marked skipped");

  // unmarkVisited resets a back to unvisited
  progress.unmarkVisited(file, a, store);
  const afterUnmark = progress.readProgressRaw(store);
  assert.equal(progress.parseProgress(afterUnmark)[file], undefined);
  assert.equal(progress.parseSkipped(afterUnmark)[file][b], 2000, "unmarkVisited preserves skipped marks");

  // toggleSkipped again removes the skip mark
  assert.equal(progress.toggleSkipped(file, b, 3000, store), false);
  assert.equal(progress.parseSkipped(progress.readProgressRaw(store))[file], undefined);
});

test("v3.3.9 browser & lists integration: no auto-start on page open, unified one-click fill, smooth side panel tabs & listTabMap", () => {
  const browser = read("src/components/browser/embedded-browser.tsx");
  const lists = read("src/components/lists/md-lists-client.tsx");

  // Never auto-fill on form detected or auto-start autopilot when opening from lists
  assert.doesNotMatch(browser, /openFromLists[\s\S]{0,400}?autopilotStart/);
  assert.match(browser, /const autoFill = false;/);
  assert.match(browser, /function triggerUnifiedOneClickFill\(\)/);
  assert.match(browser, /function renderSidePanelTabs\(/);
  assert.match(browser, /const \[listTabMap, setListTabMap\]/);
  assert.match(browser, /const \[appliedVersion, setAppliedVersion\]/);

  // openPanel and openAgent do not overwrite listsPanel preference
  const openPanelBody = /function openPanel\([\s\S]*?\n  \}/.exec(browser)?.[0] || "";
  const openAgentBody = /function openAgent\([\s\S]*?\n  \}/.exec(browser)?.[0] || "";
  assert.doesNotMatch(openPanelBody, /setListsPanel\(false\)/);
  assert.doesNotMatch(openAgentBody, /setListsPanel\(false\)/);

  // MdListsPanel supports card/raw toggle, search, filter pills, drag-drop, JD expand/collapse, and tab reuse
  assert.match(lists, /extractListItems/);
  assert.match(lists, /toggleSkipped/);
  assert.match(lists, /unmarkVisited/);
  assert.match(lists, /onSwitchTab/);
  assert.match(lists, /appliedVersion/);
  assert.match(lists, /展开 JD/);
  assert.match(lists, /收起 JD/);
  assert.match(lists, /item\.jdSummary/);
});

test("md-list-parse: 公司标题下加粗的是岗位——标题显示公司，副标题显示岗位，JD 取自下一层", () => {
  const md = [
    "# 校招岗位全集",
    "## 2.3 工业制造私企（2 家 · 3 岗）",
    "### 1. 星海激光 — 最高 **98% (S+)** （共 2 岗）",
    "- **`人力资源专员（校招001）`**（**98% S+** · 广东省·深圳市 · 本科 · ⏰ 截止 `2027-06-30`）：[单岗直达](https://example.com/job/1)",
    "  - **真实 JD 要点**：**职责**：1、负责招聘配置； 2、整理数据；**要求**：1、硕士学历",
    "  - **适配理由**：HR 方向对口",
    "- **`营销专员（校招002）`**（**86% A+** · 深圳）：[单岗直达](https://example.com/job/2)",
    "  - **真实 JD 要点**：**职责**：协助开拓客户",
    "### 2. 远山咨询（外资 · 深圳分所）— **97% (S+)** · WLB ★★★☆☆",
    "- **`Strategy Associate`**（深圳 · 97% S+）：[单岗直达](https://example.com/job/3)",
    "  - **真实 JD**：参与战略项目",
    "- **附：冬季实习**：",
    "  - `公司服务部 - 冬季实习生`（深圳）：[直达](https://example.com/job/4)",
  ].join("\n");
  // Windows 上存的清单是 CRLF 换行，结果要一样
  for (const text of [md, md.replace(/\n/g, "\r\n")]) {
    const items = listParse.extractListItems(mdLite.parseMarkdown(text));
    assert.deepEqual(
      items.map((i) => [i.title, i.subtitle, i.mdLink.company]),
      [
        ["星海激光", "人力资源专员（校招001）", "星海激光"],
        ["星海激光", "营销专员（校招002）", "星海激光"],
        ["远山咨询", "Strategy Associate", "远山咨询"],
        ["远山咨询", "公司服务部 - 冬季实习生", "远山咨询"],
      ],
    );
    assert.deepEqual(items[0].tags, ["98% S+", "广东省·深圳市", "本科", "截止 2027-06-30"]);
    assert.match(items[0].jdSummary, /^1、负责招聘配置/);
    assert.match(items[0].jdFull, /\n要求：1、硕士学历/);
    assert.match(items[0].jdFull, /简历命中点：HR 方向对口/);
    assert.doesNotMatch(items[1].jdFull, /HR 方向对口/);
  }
});

test("md-list-parse: 加粗的是公司时保持原样，带修饰的岗位表头也能认", () => {
  const md = [
    "## 第一梯队",
    "- **星海创新** - 算法工程师 | 上海 | [网申入口](https://example.com/a)",
    "",
    "| 企业名称 | 王牌在招岗位（深圳） | 命中核心亮点 | 真实单岗直达链接 |",
    "| --- | --- | --- | --- |",
    "| 远山科技 | 组织发展 | 专业对口 | [单岗直达](https://example.com/b) |",
  ].join("\n");
  const items = listParse.extractListItems(mdLite.parseMarkdown(md));
  assert.deepEqual(items.map((i) => [i.title, i.subtitle]), [["星海创新", "算法工程师"], ["远山科技", "组织发展"]]);
  assert.equal(items[1].note, "专业对口");
});

test("md-list-parse: normalizeListItem 统一清理 HTML/残留符号、去重并把过长标签下沉到 JD", () => {
  const normalized = listParse.normalizeListItem({
    id: "item-0",
    group: "  第一梯队 ·  ",
    groupId: "g1",
    title: "  **星海科技**&nbsp;<br>｜  ",
    subtitle: "算法工程师（校招）",
    tags: [
      "上海",
      "上 海",
      "算法工程师（校招）",
      "这是一段非常非常长的表格状态说明文字，放进小标签会把侧边栏撑爆",
      "https://example.com/raw",
      "-",
    ],
    note: "",
    jdSummary: "",
    jdFull: "> **职责**：熟悉 Python&amp;C++<br>参与模型训练\n\n\n任职要求：硕士及以上",
    linkKind: "job",
    href: "  https://example.com/job/99  ",
    linkText: "立即投递",
    mdLink: { href: " https://example.com/job/99 ", text: "立即投递", heading: "", local: "", inTable: true, company: "星海科技|" },
    source: "table",
  });
  assert.equal(normalized.group, "第一梯队");
  assert.equal(normalized.title, "星海科技");
  assert.equal(normalized.subtitle, "算法工程师（校招）");
  assert.deepEqual(normalized.tags, ["上海"]);
  assert.equal(normalized.href, "https://example.com/job/99");
  assert.equal(normalized.mdLink.company, "星海科技");
  assert.match(normalized.jdFull, /这是一段非常非常长的表格状态说明文字/);
  assert.match(normalized.jdFull, /熟悉 Python&C\+\+\n参与模型训练/);
  assert.doesNotMatch(normalized.jdFull, /<br>|&amp;|&nbsp;|\*\*/);
  assert.ok(normalized.jdSummary.length <= 150);

  const fallback = listParse.normalizeListItem({
    id: "item-1",
    group: "",
    groupId: "",
    title: "https://careers.example.com/jobs/1",
    subtitle: "",
    tags: [],
    note: "",
    href: "https://careers.example.com/jobs/1",
    linkText: "官网直达",
    mdLink: { href: "https://careers.example.com/jobs/1", text: "官网直达", heading: "", local: "", inTable: false },
    source: "para",
  });
  assert.equal(fallback.title, "careers.example.com");
});
