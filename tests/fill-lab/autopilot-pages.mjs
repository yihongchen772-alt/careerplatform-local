// 网申领航认页实测台：在真实 Chromium 里用 inspectPageState() 认 27 种仿真页面
// （飞书式 / 北森式 div 按钮 / Moka 式多个申请按钮 / 岗位列表页 / 搜索栏 + 翻页 /
// Workday 式英文页 / 扫码登录 / 登录弹窗 / 预览并提交 / 投递即提交 / div 下一步 /
// 岗位已关闭 / 一键投递 / 已投递 …），再让 clickAutopilotAction() 真点一次，
// 核对点到的是不是该点的那个、该拒绝的有没有拒绝。全部是虚构页面，不访问任何网站。
//
//   npm run test:autopilot-lab                全部场景
//   npm run test:autopilot-lab -- qr-login    指定场景
//
// CI 不跑这个（需要 Chromium）；决策规则另有 tests/v330-autopilot-entry.test.cjs。
import { chromium } from "playwright";
import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../../electron/autofill-core.js");
const ap = require("../../electron/autopilot-core.cjs");
const only = process.argv.slice(2);

const page = (title, body, head = "") => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { font: 14px/1.6 -apple-system, "PingFang SC", sans-serif; margin: 0; }
  header, footer { padding: 10px 24px; background: #f4f5f7; }
  main { padding: 16px 24px; max-width: 980px; }
  .btn, .phoenix-button, .atsx-btn { display: inline-block; padding: 8px 18px; border-radius: 6px; background: #2b6cff; color: #fff; cursor: pointer; }
  .card { border: 1px solid #ddd; border-radius: 8px; padding: 12px; margin: 8px 0; }
  .mask { position: fixed; inset: 0; background: rgba(0,0,0,.45); }
  .modal { position: fixed; left: 50%; top: 80px; transform: translateX(-50%); width: 420px; min-height: 260px; background: #fff; border-radius: 10px; padding: 20px; }
  .qr { width: 160px; height: 160px; background: repeating-linear-gradient(45deg, #000 0 6px, #fff 6px 12px); }
  label { display: block; margin: 8px 0 2px; }
</style>${head}</head><body>${body}
<script>window.__clicks = []; document.addEventListener("click", (e) => { const t = e.target.closest("[data-act]"); if (t) window.__clicks.push(t.getAttribute("data-act")); }, true);</script>
</body></html>`;

const JD = `<h1>算法工程师（2027 届校招）</h1><p>示例科技 · 上海 · 硕士</p>
<h3>职位描述</h3><p>负责推荐算法的设计与上线，参与大规模机器学习系统的研发。</p>
<h3>任职要求</h3><p>计算机、统计等相关专业，熟悉 Python 与常见机器学习方法。</p>`;
const HEADER = `<header><a href="#">首页</a> · <a href="#">校园招聘</a> · <a href="#">登录</a></header>`;

const SCENARIOS = [
  {
    id: "feishu-jd",
    path: "/campus/position/1001/detail",
    html: page("算法工程师", `${HEADER}<main>${JD}<button class="atsx-btn" data-act="apply" type="button"><span>投递</span></button></main>`),
    expect: { state: "JOB_LISTING", apply: "投递" },
    click: { kind: "apply", expectAct: "apply" },
  },
  {
    id: "beisen-div-button",
    path: "/campus/detail",
    html: page("示例科技招聘", `${HEADER}<main>${JD}
      <div class="phoenix-button phoenix-button--primary" data-act="apply"><div class="phoenix-button__content"><span>立即投递</span></div></div></main>`),
    expect: { state: "JOB_LISTING", apply: "立即投递" },
    click: { kind: "apply", expectAct: "apply" },
  },
  {
    id: "moka-three-buttons",
    path: "/campus-recruitment/demo/1#/job/abc",
    html: page("示例科技 - 校园招聘", `${HEADER}<main>
      <div class="btn" data-act="apply-top">申请职位</div>${JD}
      <div class="btn" data-act="apply-mid">申请职位</div><p>工作地点：上海</p>
      <div class="btn" data-act="apply-bottom">申请职位</div></main>`),
    expect: { state: "JOB_LISTING", apply: "申请职位" },
  },
  {
    id: "job-list-with-pager",
    path: "/campus/jobs",
    html: page("校园招聘职位", `${HEADER}<main><h2>校招职位</h2>
      ${Array.from({ length: 8 }, (_, i) => `<div class="card"><b>岗位 ${i + 1}</b> · 上海 · 本科及以上 <span class="btn" data-act="apply-${i}">立即投递</span></div>`).join("")}
      <div class="pagination"><a href="#">上一页</a> <a href="#">1</a> <a href="#">2</a> <a href="#">下一页</a></div></main>`),
    expect: { state: "JOB_LIST" },
  },
  {
    id: "search-form-list",
    path: "/social/list",
    html: page("职位搜索", `${HEADER}<main>
      <form class="el-form search-bar"><input placeholder="搜索职位关键词"><select><option>全部城市</option></select><select><option>全部类别</option></select><button type="button">搜索</button></form>
      ${Array.from({ length: 6 }, (_, i) => `<div class="card"><a href="#">岗位 ${i + 1}</a> · 杭州</div>`).join("")}
      <ul class="el-pager"><li>1</li><li>2</li><li>3</li></ul></main>`),
    expect: { state: "JOB_LIST" },
  },
  {
    id: "workday-en",
    path: "/en-US/careers/job/Shanghai/Engineer_R1001",
    html: page("Engineer", `<header><a href="#">Search for Jobs</a> <a href="#">Sign In</a></header><main>
      <h1>Software Engineer, New College Grad</h1><p>Shanghai</p>
      <h3>What you'll do</h3><p>Build distributed systems.</p><h3>What we're looking for</h3><p>BS/MS in CS.</p>
      <a role="button" href="#" data-act="apply" class="css-apply">Apply</a></main>`),
    expect: { state: "JOB_LISTING", apply: "Apply" },
    click: { kind: "apply", expectAct: "apply" },
  },
  {
    id: "qr-login",
    path: "/login",
    html: page("欢迎登录", `${HEADER}<main><h2>欢迎登录</h2><div class="login-box"><p>微信扫码登录/注册</p><div class="qr"></div>
      <label><input type="checkbox"> 我已阅读并同意《隐私政策》</label></div></main>`),
    expect: { state: "LOGIN_WALL" },
  },
  {
    id: "phone-login-next",
    path: "/login",
    html: page("登录", `<main><h2>登录示例招聘</h2><label>手机号</label><input type="tel" placeholder="请输入手机号">
      <label><input type="checkbox"> 我已阅读并同意服务协议</label><div class="btn">下一步</div></main>`),
    expect: { state: "LOGIN_WALL" },
  },
  {
    id: "login-modal-over-jd",
    path: "/campus-recruitment/demo/2#/job/xyz",
    html: page("示例科技 - 校园招聘", `${HEADER}<main>${JD}<div class="btn">申请职位</div></main>
      <div class="mask"></div><div class="modal ant-modal" role="dialog"><h3>手机号验证</h3><input type="tel" placeholder="请输入手机号">
      <input placeholder="请输入验证码"><span class="btn">获取验证码</span><div class="btn">登录</div></div>`),
    expect: { state: "LOGIN_WALL" },
  },
  {
    id: "qr-modal-over-jd",
    path: "/job/3",
    html: page("示例科技", `${HEADER}<main>${JD}<div class="btn">立即投递</div></main>
      <div class="mask"></div><div class="modal" role="dialog"><h3>请先登录</h3><p>微信扫一扫登录</p><div class="qr"></div></div>`),
    expect: { state: "LOGIN_WALL" },
  },
  {
    id: "beisen-preview-submit",
    path: "/campus/apply",
    html: page("填写简历", `<main><h2>个人信息</h2>
      <label>姓名</label><input name="name"><label>手机</label><input name="phone"><label>邮箱</label><input name="email">
      <label>学校</label><input name="school"><div class="phoenix-button" data-act="draft">暂存</div>
      <div class="phoenix-button" data-act="submit">预览并提交</div></main>`),
    expect: { state: "REVIEW_AND_SUBMIT", submit: "预览并提交" },
  },
  {
    id: "form-toujian-is-submit",
    path: "/apply/form",
    html: page("投递简历", `<main><h2>投递简历</h2>
      <label>姓名</label><input><label>手机</label><input><label>邮箱</label><input>
      <button type="button" class="btn" data-act="submit">投递</button></main>`),
    expect: { state: "REVIEW_AND_SUBMIT", submit: "投递" },
    click: { kind: "apply", refused: true },
  },
  {
    id: "div-next-step",
    path: "/apply/step1",
    html: page("应聘者更新简历", `<main><h2>基本信息</h2>
      <label>姓名</label><input><label>手机</label><input><label>民族</label><input>
      <div class="phoenix-button" data-act="next"><span>下一步</span></div></main>`),
    expect: { state: "FORM_STEP", next: "下一步" },
    click: { kind: "next", expectAct: "next" },
  },
  {
    // Wrapper class names that merely contain "pager" / "query" letters are not a page bar or a search box.
    id: "form-in-pageRoot",
    path: "/apply/wrapped",
    html: page("填写简历", `<div class="pageRoot jquery-wrap"><main><h2>教育经历</h2>
      <label>学校</label><input><label>专业</label><input><label>学历</label><input>
      <div class="btn" data-act="next">下一步</div></main></div>`),
    expect: { state: "FORM_STEP", next: "下一步" },
    click: { kind: "next", expectAct: "next" },
  },
  {
    id: "job-closed",
    path: "/pb/posDetail.html",
    html: page("职位详情", `${HEADER}<main><p>该职位招聘已经关闭，请关注其他职位，谢谢!</p></main><footer>示例备案号</footer>`),
    expect: { state: "JOB_CLOSED" },
  },
  {
    id: "quick-apply-only",
    path: "/job/quick",
    html: page("示例科技", `${HEADER}<main>${JD}<div class="btn" data-act="quick">一键投递</div></main>`),
    expect: { state: "JOB_LISTING", quickApply: "一键投递", decision: "PAUSE" },
    click: { kind: "apply", refused: true },
  },
  {
    id: "apply-and-quick-apply",
    path: "/job/both",
    html: page("示例科技", `${HEADER}<main>${JD}<div class="btn" data-act="quick">快速投递</div> <div class="btn" data-act="apply">投递简历</div></main>`),
    expect: { state: "JOB_LISTING", apply: "投递简历", decision: "CLICK_APPLY" },
    click: { kind: "apply", expectAct: "apply" },
  },
  {
    id: "already-applied",
    path: "/job/done",
    html: page("示例科技", `${HEADER}<main>${JD}<div class="btn" style="background:#aaa">已投递</div></main>`),
    expect: { state: "SUBMITTED_SUCCESS" },
  },
  {
    id: "jd-with-side-qr-widget",
    path: "/job/side-qr",
    html: page("示例科技", `${HEADER}<main>${JD}<div class="btn" data-act="apply">立即投递</div>
      <aside class="qrcode-login" style="width:200px;height:220px">微信扫码登录，投递进度随时看<div class="qr"></div></aside></main>`),
    expect: { state: "JOB_LISTING", apply: "立即投递" },
  },
  {
    id: "apply-refused-when-form-present",
    path: "/apply/inline",
    html: page("申请", `<main>${JD}<label>姓名</label><input><label>手机</label><input>
      <div class="btn" data-act="apply">申请</div></main>`),
    expect: { state: "REVIEW_AND_SUBMIT" },
    click: { kind: "apply", refused: true },
  },
  {
    // A company domain running Moka: known from where the page loads its code (never fetched here).
    id: "moka-on-company-domain",
    path: "/campus/job/77",
    html: page("示例科技招聘", `${HEADER}<main>${JD}<div class="btn" data-act="apply">申请职位</div></main>`,
      `<script type="text/plain" src="https://static-ats.mokahr.com/recruitment-web-client/app.js"></script>`),
    expect: { state: "JOB_LISTING", apply: "申请职位", ats: "moka", decisionAuto: "CLICK_APPLY" },
  },
  {
    id: "feishu-on-company-domain",
    path: "/campus/position/88/detail",
    html: page("示例科技", `${HEADER}<main>${JD}<button class="atsx-btn" type="button">投递</button></main>`,
      `<script type="text/plain" src="https://lf-package-cn.feishucdn.com/obj/atsx-throne/hire-fe-prod/portal.js"></script>`),
    expect: { state: "JOB_LISTING", ats: "feishu", decisionAuto: "CLICK_APPLY" },
  },
  {
    id: "beisen-powered-by",
    path: "/campus/detail",
    html: page("示例科技招聘", `${HEADER}<main>${JD}<div class="phoenix-button"><span>立即投递</span></div></main><footer>Powered by Beisen</footer>`),
    expect: { state: "JOB_LISTING", ats: "beisen", decisionAuto: "CLICK_APPLY" },
  },
  {
    // An unknown company site: started by hand 领航 presses 投递, started by itself it asks first.
    id: "unknown-site-auto-start",
    path: "/job/unknown",
    html: page("示例科技", `${HEADER}<main>${JD}<div class="btn" data-act="apply">立即投递</div></main>`),
    expect: { state: "JOB_LISTING", apply: "立即投递", ats: null, decision: "CLICK_APPLY", decisionAuto: "PAUSE" },
  },
  {
    // A job board where 申请职位 sends the stored resume at once (host mapped to this server, offline).
    id: "direct-send-board",
    host: "jobs.51job.com",
    path: "/shanghai/123.html",
    html: page("算法工程师", `${HEADER}<main>${JD}<button type="button" class="btn" data-act="apply">申请职位</button></main>`),
    expect: { state: "JOB_LISTING", quickApply: "申请职位", decision: "PAUSE" },
    click: { kind: "apply", text: "申请职位", refused: true },
  },
  {
    id: "success-page",
    path: "/apply/success",
    html: page("投递成功", `${HEADER}<main><h2>投递成功</h2><p>你的简历已投递，请留意邮件通知。</p><div class="btn">返回首页</div></main>`),
    expect: { state: "SUBMITTED_SUCCESS" },
  },
];

const byPath = new Map();
const server = http.createServer((req, res) => {
  const sc = byPath.get(new URL(req.url, "http://x").pathname);
  if (!sc) { res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(sc.html);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

// Job-board host names in the scenarios resolve to this server, so nothing leaves the machine.
const mappedHosts = [...new Set(SCENARIOS.map((sc) => sc.host).filter(Boolean))];
const browser = await chromium.launch({
  headless: true,
  args: mappedHosts.length ? [`--host-resolver-rules=${mappedHosts.map((h) => `MAP ${h} 127.0.0.1`).join(", ")}`] : [],
});
let failed = 0;
let checks = 0;
const fail = (id, msg) => { failed += 1; console.log(`  ✗ ${id}: ${msg}`); };
for (const sc of SCENARIOS) {
  if (only.length && !only.includes(sc.id)) continue;
  // Each scenario gets its own server path slot so two /login pages don't collide.
  byPath.clear();
  byPath.set(new URL(sc.path, "http://x").pathname, sc);
  const failedBefore = failed;
  const ctx = await browser.newContext({ locale: "zh-CN", viewport: { width: 1280, height: 860 } });
  const origin = `http://${sc.host || "127.0.0.1"}:${port}`;
  await ctx.route("**/*", (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
  const tab = await ctx.newPage();
  await tab.goto(`${origin}${sc.path}`);
  const snap = await tab.evaluate(`(${core.inspectPageState.toString()})()`);
  const decision = ap.decideNextAutopilotAction(snap, ap.createInitialAutopilotTabState(1, { mode: "autorun" }));
  const decisionAuto = ap.decideNextAutopilotAction(snap, ap.createInitialAutopilotTabState(1, { mode: "autorun", requireKnownSite: true }));
  const ctaText = (k) => snap.ctas?.[k]?.text;
  checks += 1;
  if (snap.state !== sc.expect.state) fail(sc.id, `页面状态 ${snap.state}，应为 ${sc.expect.state}`);
  for (const k of ["apply", "submit", "next", "quickApply"]) {
    if (!sc.expect[k]) continue;
    checks += 1;
    if (ctaText(k) !== sc.expect[k]) fail(sc.id, `${k} 按钮识别为「${ctaText(k) || "无"}」，应为「${sc.expect[k]}」`);
  }
  if (sc.expect.decision) {
    checks += 1;
    if (decision.type !== sc.expect.decision) fail(sc.id, `领航决定 ${decision.type}，应为 ${sc.expect.decision}`);
  }
  if (sc.expect.decisionAuto) {
    checks += 1;
    if (decisionAuto.type !== sc.expect.decisionAuto) fail(sc.id, `自动启动时领航决定 ${decisionAuto.type}，应为 ${sc.expect.decisionAuto}`);
  }
  if ("ats" in sc.expect) {
    checks += 1;
    if ((snap.ats ?? null) !== sc.expect.ats) fail(sc.id, `网申系统认成 ${snap.ats}，应为 ${sc.expect.ats}`);
  }
  // Started by itself (批量连投 / 我的清单), 领航 never presses anything on a page that is not a job page of a known system.
  checks += 1;
  if (decisionAuto.type === "CLICK_APPLY" && !snap.ats) fail(sc.id, "自动启动时在没见过的网站上点了投递");
  // Final submit is never a candidate for a click, whatever the page looks like.
  checks += 1;
  if (decision.type === "CLICK_APPLY" && /提交|预览|一键|快速/.test(decision.cta?.text || "")) fail(sc.id, `领航想点「${decision.cta.text}」`);
  if (sc.click) {
    checks += 1;
    const expected = sc.click.text || (sc.click.kind === "next" ? ctaText("next") : ctaText("apply")) || "";
    const res = await tab.evaluate(`(${core.clickAutopilotAction.toString()})(${JSON.stringify(sc.click.kind)}, ${JSON.stringify(expected)})`);
    const clicks = await tab.evaluate(() => window.__clicks);
    if (sc.click.refused) {
      if (res.clicked) fail(sc.id, `本该拒绝，却点了（${JSON.stringify(clicks)}）`);
      else if (clicks.length) fail(sc.id, `拒绝了但页面收到点击 ${JSON.stringify(clicks)}`);
    } else if (!res.clicked) fail(sc.id, `没点成：${res.reason}`);
    else if (!clicks.includes(sc.click.expectAct)) fail(sc.id, `点到的是 ${JSON.stringify(clicks)}，应为 ${sc.click.expectAct}`);
  }
  console.log(`${failed > failedBefore ? "✗" : "✓"} ${sc.id}: ${snap.state}${Object.keys(snap.ctas || {}).length ? ` ${JSON.stringify(Object.fromEntries(Object.entries(snap.ctas).map(([k, v]) => [k, v.text])))}` : ""} → ${decision.type}`);
  await ctx.close();
}
await browser.close();
server.close();
console.log(`\n${checks} 项检查，${failed ? `${failed} 项不通过` : "全部通过"}`);
process.exit(failed ? 1 : 0);
