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
  assert.match(chat, /runTurn\(ask, history, undefined, undefined, true\)/);
  assert.match(chat, /fillAllDrafts\(id, res\.drafts, \[\]\)/);
  const browser = fs.readFileSync(path.join(__dirname, "../src/components/browser/embedded-browser.tsx"), "utf8");
  assert.match(browser, /onFillPage=\{fillPageForAgent\}/);
  assert.match(browser, /亲自勾选\|敏感/);
});
