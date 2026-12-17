// v3.3.3: 小欧「帮我填完」 — the agent asks the browser to run the full fill, then answers what's left.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadTs(relative, mocks = {}) {
  const filename = path.resolve(__dirname, "..", relative);
  const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith("@/")) {
      const candidate = `src/${name.slice(2)}.ts`;
      if (fs.existsSync(path.resolve(__dirname, "..", candidate))) return loadTs(candidate, mocks);
    }
    return original(name);
  };
  mod._compile(compiled, filename);
  return mod.exports;
}

function route(onRun) {
  return loadTs("src/app/api/agent/route.ts", {
    "@/lib/session": { requireUser: async () => ({ id: "u1", name: "测试" }) },
    "@/lib/agent/config": { getAgentConfig: async () => ({ provider: "gemini", model: "test" }) },
    "@/lib/action-result": { UserFacingError: class UserFacingError extends Error {} },
    "@/lib/assistant-context": { MAX_HISTORY_TURNS: 8 },
    "@/lib/agent/llm": { createChat: () => async () => ({}), historyMessages: () => [], summarizeDroppedHistory: () => "" },
    "@/lib/agent/run": { runAgent: onRun },
    "@/lib/actions/application-sync": { syncOpenPortalPage: async () => ({ ok: false, message: "" }) },
    "@/lib/agent/prompt": { buildAgentSystemPrompt: async () => "SYSTEM_BASE" },
    "@/lib/agent/tools": { AGENT_TOOLS: [{ name: "query_positions" }], describeToolCall: () => "", executeTool: async () => ({ content: "" }) },
    "@/lib/agent/refs": { collectRefs: () => {} },
    "@/lib/assistant-shared": {},
  }).POST;
}

const page = { url: "https://campus.example.com/apply", title: "网申", text: "基本信息", formFields: [{ label: "姓名", required: true, filled: false }] };
async function ask(POST, extra = {}) {
  const res = await POST(new Request("http://localhost/api/agent", { method: "POST", body: JSON.stringify({ message: "帮我把这页填完", history: [], page, ...extra }) }));
  const lines = (await res.text()).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return lines.find((event) => event.type === "done");
}

test("「帮我填完」 on an open page: 小欧 can run the fill, and the browser gets one fill_page command", async () => {
  const seen = [];
  const POST = route(async ({ request, execute }) => {
    seen.push(request);
    const out = await execute({ name: "fill_current_page", args: {} });
    await execute({ name: "fill_current_page", args: {} });
    assert.match(out.content, /不会提交/);
    return { reply: "正在帮你填这一页。", steps: [] };
  });
  const done = await ask(POST);
  assert.deepEqual(done.pageCommands, [{ type: "fill_page" }]);
  assert.ok(seen[0].tools.some((tool) => tool.name === "fill_current_page"));
  assert.match(seen[0].system, /fill_current_page/);
});

test("the browser's report back never starts another fill", async () => {
  const seen = [];
  const POST = route(async ({ request, execute }) => {
    seen.push(request);
    await execute({ name: "fill_current_page", args: {} });
    return { reply: "补好了。", steps: [] };
  });
  const done = await ask(POST, { autoFollowUp: true });
  assert.deepEqual(done.pageCommands, []);
  assert.ok(!seen[0].tools.some((tool) => tool.name === "fill_current_page"));
});

test("without an open page there is no fill tool", async () => {
  const seen = [];
  const POST = route(async ({ request }) => { seen.push(request); return { reply: "好", steps: [] }; });
  const res = await POST(new Request("http://localhost/api/agent", { method: "POST", body: JSON.stringify({ message: "帮我填", history: [] }) }));
  await res.text();
  assert.ok(!seen[0].tools.some((tool) => tool.name === "fill_current_page"));
});

test("the chat panel hands the fill to the browser, sends the report back once, and fills the drafts", () => {
  const chat = fs.readFileSync(path.join(__dirname, "../src/components/assistant/agent-chat.tsx"), "utf8");
  assert.match(chat, /res\.fillPage && onFillPage/);
  assert.match(chat, /runTurn\(ask, convo, undefined, undefined, true\)/);
  assert.match(chat, /round < 4/);
  assert.match(chat, /async function selfCheck/);
  assert.match(chat, /还剩 \$\{issues\.length\} 项待处理/);
  assert.match(chat, /paused_\(\?:login\|captcha\)/);
  assert.match(chat, /selfCheck\(convo, otp, scopeNote\)/);
  assert.match(chat, /fillDraftEntries\(id, autoEntries\)/);
  const browser = fs.readFileSync(path.join(__dirname, "../src/components/browser/embedded-browser.tsx"), "utf8");
  assert.match(browser, /onFillPage=\{fillPageForAgent\}/);
  assert.match(browser, /onCheckPage=\{checkPageForAgent\}/);
  assert.match(browser, /保持不动\|页面已有内容/);
  assert.match(browser, /openAgent\(ONE_CLICK_ASK, true\)/);
  assert.match(browser, /askSend=\{agentAskSend \|\| agentAsk === ONE_CLICK_ASK\}/);
  assert.match(browser, /agreeTerms,\r?\n/);
  assert.match(browser, /mode: "autorun"[\s\S]*autopilotWaitersRef/);
  assert.match(browser, /"帮我把这份网申填完"/);
});

test("协议也帮我勾: agreement boxes are ticked only with the setting on", async () => {
  const core = require("../electron/autofill-core.js");
  const fields = [{ id: "c0-c0", tag: "checkbox", type: "checkbox", label: "我已阅读并同意隐私政策", placeholder: "", name: "", section: "", hasValue: false, required: true, agreement: true }];
  const run = async (options) => {
    const writes = [];
    const adapter = {
      url: () => "https://careers.example.com/apply", stillOnPage: () => true, frames: async () => ["top"],
      run: async (_frame, fn, args) => {
        if (fn === core.scanPageFields) return fields;
        if (fn === core.fillFields) { writes.push(...args[0]); return { filled: args[0].map((p) => p.id), failed: [] }; }
        return null;
      },
      api: async (name) => ({ ok: true, json: async () => (name.startsWith("profile") ? { name: "测试" } : {}) }),
      status() {}, uploadResume: async () => 0, getDrafts: () => [], setDrafts() {},
    };
    const result = await core.runAutofillCore(adapter, undefined, options);
    return { writes, result };
  };
  const off = await run({});
  assert.equal(off.writes.length, 0);
  const on = await run({ agreeTerms: true });
  assert.equal(on.writes.length, 1);
  assert.equal(on.writes[0].agreementTick, true);
  assert.match(JSON.stringify(on.result.details || []), /已按你的设置勾选/);
});

test("a 验证码 box inside a real form: fill the form first, then pause for the code", () => {
  const { decideNextAutopilotAction } = loadTs("src/lib/autopilot-engine.ts");
  const snapshot = { state: "FORM_STEP", otpKind: "sms", captchaReason: null, stepInfo: null, ctas: {}, fieldStats: { total: 40, emptyRequired: 10, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 }, pageFingerprint: "fp1" };
  const tab = { mode: "autorun", filledFingerprints: [], uploadedFingerprints: [], maxSteps: 30, stepCount: 0 };
  assert.equal(decideNextAutopilotAction(snapshot, tab).type, "FILL_FORM");
  assert.equal(decideNextAutopilotAction(snapshot, { ...tab, filledFingerprints: ["fp1"] }).type, "PAUSE");
  const codeOnly = { ...snapshot, state: "OTP_GATE", fieldStats: { ...snapshot.fieldStats, total: 2 } };
  assert.equal(decideNextAutopilotAction(codeOnly, tab).type, "PAUSE");
});
