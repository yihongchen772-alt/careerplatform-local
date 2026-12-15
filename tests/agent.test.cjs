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
class UserFacingError extends Error {}
const actionResult = { UserFacingError };
const { runAgent } = loadTs("src/lib/agent/run.ts", { "@/lib/action-result": actionResult });
const decision = (tool, query = "", targetId = "") => ({ tool, query, targetId });
const call = (name, args = {}, id = name) => ({ id, name, args });
const turn = (text, calls = []) => ({ text, calls, raw: { text, calls } });
const describe = (c) => `做 ${c.name}`;

test("agent loop: tool results go back to the model until it answers", async () => {
  const seen = [];
  let round = 0;
  const events = [];
  const result = await runAgent({
    chat: async (request) => {
      seen.push(request.messages.map((m) => m.role).join(","));
      if (round++ === 0) return turn("先查一下", [call("search_records", { query: "腾讯" })]);
      const toolTurn = request.messages.at(-1);
      assert.equal(toolTurn.role, "tool");
      assert.match(toolTurn.results[0].content, /position-123/);
      return turn("腾讯那条在一面");
    },
    request: { config: {}, system: "s", messages: [{ role: "user", text: "腾讯怎么样" }], tools: [{ name: "search_records" }] },
    execute: async () => ({ content: "position-123", label: "查记录：腾讯", summary: "找到 1 条" }),
    describe,
    emit: (event) => events.push(event),
  });
  assert.equal(result.reply, "腾讯那条在一面");
  assert.deepEqual(seen, ["user", "user,assistant,tool"]);
  assert.deepEqual(result.steps.map((step) => [step.label, step.status]), [["查记录：腾讯", "success"]]);
  assert.deepEqual(events.map((event) => event.type === "step" ? event.step.status : event.type), ["note", "running", "success"]);
});
test("agent loop: a failed tool is reported to the model as a failure, not as no results", async () => {
  let round = 0;
  const result = await runAgent({
    chat: async (request) => round++ === 0 ? turn("", [call("research_web", { question: "x" })]) : (assert.match(request.messages.at(-1).results[0].content, /执行失败：未配置搜索 Key/), turn("没查到")),
    request: { config: {}, system: "", messages: [{ role: "user", text: "q" }], tools: [{}] },
    execute: async () => { throw new UserFacingError("未配置搜索 Key"); },
    describe, emit: () => {},
  });
  assert.equal(result.steps[0].status, "error");
});
test("agent loop: an identical call is answered from the first result, not run twice", async () => {
  let executions = 0, round = 0;
  await runAgent({
    chat: async () => round++ < 2 ? turn("", [call("search_records", { query: "百度" }, `c${round}`)]) : turn("好"),
    request: { config: {}, system: "", messages: [{ role: "user", text: "q" }], tools: [{}] },
    execute: async () => { executions++; return { content: "[]", label: "l", summary: "s" }; },
    describe, emit: () => {},
  });
  assert.equal(executions, 1);
});
test("agent loop: after the round budget the model must answer without tools", async () => {
  let toolless = null;
  const result = await runAgent({
    maxRounds: 100,
    chat: async (request) => { if (!request.tools.length) { toolless = request.messages.at(-1).text; return turn("就这些"); } return turn("", [call("search_records", { query: String(Math.random()) })]); },
    request: { config: {}, system: "", messages: [{ role: "user", text: "q" }], tools: [{}] },
    execute: async () => ({ content: "[]", label: "l", summary: "s" }),
    describe, emit: () => {},
  });
  assert.equal(result.steps.length, 12);
  assert.match(toolless, /步数用完/);
  assert.equal(result.reply, "就这些");
});

// Each provider's native tool-calling format, against a recorded-shape fake API.
function llmWith(fetchImpl) {
  const original = global.fetch;
  global.fetch = fetchImpl;
  const mod = loadTs("src/lib/agent/llm.ts", { "@/lib/ai-providers": { OPENAI_COMPATIBLE_BASE_URL: { deepseek: "https://api.deepseek.com/v1" } }, "@/lib/action-result": actionResult, "@/lib/ai-provider-labels": { AI_PROVIDER_OPTIONS: [{ id: "gemini", label: "Google Gemini" }, { id: "deepseek", label: "DeepSeek" }] } });
  return { mod, restore: () => { global.fetch = original; } };
}
const okJson = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const toolSpec = { name: "get_position", description: "d", parameters: { type: "object", properties: { positionId: { type: "string", description: "id" } }, required: ["positionId"] } };

test("Gemini: tools as functionDeclarations, the thought signature goes back unchanged, 429 falls to the next model and stays there", async () => {
  const bodies = [];
  const urls = [];
  const { mod, restore } = llmWith(async (url, init) => {
    urls.push(url);
    bodies.push(JSON.parse(init.body));
    if (urls.length === 1) return { ok: false, status: 429, text: async () => "quota" };
    if (urls.length === 2) return okJson({ candidates: [{ content: { parts: [{ functionCall: { name: "get_position", args: { positionId: "p1" } }, thoughtSignature: "SIG" }] } }] });
    return okJson({ candidates: [{ content: { parts: [{ text: "想法", thought: true }, { text: "结论" }] } }] });
  });
  try {
    const chat = mod.createChat();
    const config = { provider: "gemini", apiKey: "k", model: "m-lite, m-flash" };
    const first = await chat({ config, system: "sys", messages: [{ role: "user", text: "hi" }], tools: [toolSpec] });
    assert.deepEqual(first.calls.map((c) => [c.name, c.args]), [["get_position", { positionId: "p1" }]]);
    assert.equal(bodies[1].tools[0].functionDeclarations[0].parameters.type, "OBJECT");
    assert.equal(bodies[1].tools[0].functionDeclarations[0].parameters.properties.positionId.type, "STRING");
    assert.equal(bodies[1].systemInstruction.parts[0].text, "sys");
    const second = await chat({ config, system: "sys", messages: [{ role: "user", text: "hi" }, { role: "assistant", text: "", calls: first.calls, raw: first.raw }, { role: "tool", results: [{ call: first.calls[0], content: "JD" }] }], tools: [toolSpec] });
    assert.equal(second.text, "结论");
    assert.match(urls[2], /m-flash/);
    assert.equal(bodies[2].contents[1].role, "model");
    assert.equal(bodies[2].contents[1].parts[0].thoughtSignature, "SIG");
    assert.deepEqual(bodies[2].contents[2].parts[0].functionResponse, { name: "get_position", response: { content: "JD" } });
  } finally { restore(); }
});
test("OpenAI-compatible: tool_calls and role tool messages; reasoning_content is sent back", async () => {
  const bodies = [];
  const { mod, restore } = llmWith(async (url, init) => {
    bodies.push(JSON.parse(init.body));
    assert.equal(url, "https://api.deepseek.com/v1/chat/completions");
    return bodies.length === 1
      ? okJson({ choices: [{ message: { role: "assistant", content: null, reasoning_content: "R", tool_calls: [{ id: "call_1", type: "function", function: { name: "get_position", arguments: "{\"positionId\":\"p1\"}" } }] } }] })
      : okJson({ choices: [{ message: { role: "assistant", content: "好的" } }] });
  });
  try {
    const chat = mod.createChat();
    const config = { provider: "deepseek", apiKey: "k", model: "deepseek-chat" };
    const first = await chat({ config, system: "sys", messages: [{ role: "user", text: "hi" }], tools: [toolSpec] });
    assert.deepEqual(first.calls, [{ id: "call_1", name: "get_position", args: { positionId: "p1" } }]);
    assert.equal(bodies[0].tools[0].function.parameters.type, "object");
    await chat({ config, system: "sys", messages: [{ role: "user", text: "hi" }, { role: "assistant", text: "", calls: first.calls, raw: first.raw }, { role: "tool", results: [{ call: first.calls[0], content: "JD" }] }], tools: [toolSpec] });
    assert.deepEqual(bodies[1].messages.map((m) => m.role), ["system", "user", "assistant", "tool"]);
    assert.equal(bodies[1].messages[2].reasoning_content, "R");
    assert.deepEqual(bodies[1].messages[3], { role: "tool", tool_call_id: "call_1", content: "JD" });
  } finally { restore(); }
});
test("Anthropic: tool_use blocks come back as tool_result blocks", async () => {
  const bodies = [];
  const { mod, restore } = llmWith(async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1 ? okJson({ content: [{ type: "text", text: "我看看" }, { type: "tool_use", id: "tu_1", name: "get_position", input: { positionId: "p1" } }] }) : okJson({ content: [{ type: "text", text: "结论" }] });
  });
  try {
    const chat = mod.createChat();
    const config = { provider: "anthropic", apiKey: "k", model: "claude-sonnet-4-6" };
    const first = await chat({ config, system: "sys", messages: [{ role: "user", text: "hi" }], tools: [toolSpec] });
    assert.equal(first.text, "我看看");
    assert.equal(bodies[0].tools[0].input_schema.type, "object");
    await chat({ config, system: "sys", messages: [{ role: "user", text: "hi" }, { role: "assistant", text: first.text, calls: first.calls, raw: first.raw }, { role: "tool", results: [{ call: first.calls[0], content: "JD" }] }], tools: [toolSpec] });
    assert.deepEqual(bodies[1].messages[2].content, [{ type: "tool_result", tool_use_id: "tu_1", content: "JD" }]);
    assert.equal(bodies[1].system, "sys");
  } finally { restore(); }
});
test("history becomes alternating turns that end on a reply", () => {
  const { mod, restore } = llmWith(async () => okJson({}));
  try {
    const messages = mod.historyMessages("anthropic", [{ role: "assistant", content: "欢迎" }, { role: "user", content: "a" }, { role: "user", content: "b" }, { role: "assistant", content: "c" }, { role: "assistant", content: "操作已完成：记了一条投递" }, { role: "user", content: "未答" }]);
    assert.deepEqual(messages.map((m) => [m.role, m.text]), [["user", "a\nb"], ["assistant", "c\n操作已完成：记了一条投递"]]);
    assert.deepEqual(messages[1].raw, [{ type: "text", text: "c\n操作已完成：记了一条投递" }]);
  } finally { restore(); }
});

function toolWithDb(db, extras = {}) {
  return loadTs("src/lib/agent-tools.ts", {
    "@/lib/db": { db },
    "@/lib/resume-context": { getResumeContext: async () => ({ resumeName: "简历", resumeText: "真实摘要" }) },
    "@/lib/ai-file-search": { getSearchKey: async () => null },
    "@/lib/action-result": { UserFacingError: Error },
    "@/lib/career-ops": { findJobs: async () => { throw new Error("no network in tests"); } },
    "@/lib/application-profile": loadTs("src/lib/application-profile.ts"),
    "@/lib/attachment-roles": loadTs("src/lib/attachment-roles.ts"),
    "@/lib/batch-apply": loadTs("src/lib/batch-apply.ts"),
    ...extras,
  }).executeAgentTool;
}
test("database searches scope every category to the current user and bound row count", async () => {
  let calls = 0;
  const model = { findMany: async (args) => { calls++; assert.equal(args.where.userId, "owner"); assert.equal(args.take, 10); return []; } };
  const execute = toolWithDb({
    position: model,
    jobLead: model,
    application: model,
    personalTask: model,
    campusPosting: model,
    attachment: model,
    resumeVersion: model,
    contact: model,
  });
  await execute("owner", decision("search_records", "腾讯"));
  assert.equal(calls, 8);
});
test("application preparation rejects foreign or nonexistent position ids", async () => {
  const execute = toolWithDb({ position: { findFirst: async ({ where }) => { assert.equal(where.userId, "owner"); return null; } } });
  await assert.rejects(execute("owner", decision("prepare_application", "", "other-id")), /未找到/);
});
test("application preparation filters unsafe stored URLs and reports missing fields", async () => {
  const execute = toolWithDb({
    position: { findFirst: async () => ({ id: "p", company: { name: "测试", careerUrl: "javascript:alert(1)" }, title: "工程师", jdUrl: "file:///secret" }) },
    user: { findUnique: async () => ({ name: "我" }) },
    resumeVersion: { findMany: async () => [] },
    attachment: { findMany: async () => [] },
  });
  const result = await execute("owner", decision("prepare_application", "", "p"));
  assert.equal(result.href, "/pool");
  assert.match(result.summary, /真实姓名/);
  assert.match(result.summary, /简历/);
});
test("application preparation assumes https for a scheme-less stored URL instead of dropping it", async () => {
  const execute = toolWithDb({
    position: { findFirst: async () => ({ id: "p", company: { name: "测试", careerUrl: "hr.example.com/careers" }, title: "工程师", jdUrl: null }) },
    user: { findUnique: async () => ({ name: "我" }) },
    resumeVersion: { findMany: async () => [] },
    attachment: { findMany: async () => [] },
  });
  const result = await execute("owner", decision("prepare_application", "", "p"));
  assert.equal(result.href, `/browser?url=${encodeURIComponent("https://hr.example.com/careers")}&positionId=p`);
});
test("missing search credentials fail explicitly without a network call", async () => {
  const execute = toolWithDb({});
  await assert.rejects(execute("owner", decision("research_web", "校招")), /联网研究需要/);
});

test("find_jobs passes the query and the applicant's cities, and reports boards it could not read", async () => {
  let asked = null;
  const execute = toolWithDb({ user: { findUnique: async (args) => { assert.equal(args.where.id, "owner"); return { preferredCities: "上海、杭州" }; } } }, {
    "@/lib/career-ops": { findJobs: async (userId, query, cities) => {
      asked = { userId, query, cities };
      return { jobs: [{ company: "字节跳动", title: "数据分析", location: "上海", url: "https://jobs.bytedance.com/x", postedAt: null, description: "SQL" }], total: 1, searched: [{ name: "字节跳动", found: 40, error: null }, { name: "华为", found: 0, error: "这个网站暂不支持" }] };
    } },
  });
  const result = await execute("owner", decision("find_jobs", "数据分析"));
  assert.deepEqual(asked, { userId: "owner", query: "数据分析", cities: ["上海", "杭州"] });
  assert.match(result.summary, /找到 1 个/);
  assert.match(result.summary, /华为（这个网站暂不支持）/);
  assert.match(result.data, /jobs\.bytedance\.com/);
  await assert.rejects(execute("owner", decision("find_jobs", " ")), /要找什么岗位/);
});

function agentTools(db, cityTools = { MAX_RESEARCH: 4, listCityGaps: async () => ({ content: "", summary: "" }), researchCities: async () => ({ content: "", summary: "", evidence: new Map() }) }) {
  const stageLabels = loadTs("src/lib/stage-labels.ts");
  const appCity = loadTs("src/lib/application-city.ts");
  const interviewSchedule = loadTs("src/lib/interview-schedule.ts", { "@/lib/stage-labels": stageLabels });
  const appFilters = loadTs("src/lib/application-filters.ts", {
    "@/lib/interview-schedule": interviewSchedule,
    "@/lib/stage-labels": stageLabels,
  });
  const companyIndustry = loadTs("src/lib/company-industry.ts");
  const workspaceTools = loadTs("src/lib/agent/workspace-tools.ts", {
    "@/lib/db": { db },
    "@/lib/application-city": appCity,
    "@/lib/application-filters": appFilters,
    "@/lib/application-profile": loadTs("src/lib/application-profile.ts"),
    "@/lib/attachment-roles": loadTs("src/lib/attachment-roles.ts"),
    "@/lib/company-industry": companyIndustry,
    "@/lib/interview-schedule": interviewSchedule,
    "@/lib/pending-mail": { pendingMailRows: () => [] },
    "@/lib/stage-labels": stageLabels,
  });
  return loadTs("src/lib/agent/tools.ts", {
    "@/lib/agent/city-tools": cityTools,
    "@/lib/agent/workspace-tools": workspaceTools,
    "@/lib/application-city": appCity,
    "@/lib/closest-id": loadTs("src/lib/closest-id.ts"),
    "next/cache": { revalidatePath: () => {} },
    "@/lib/db": { db },
    "@/lib/action-result": actionResult,
    "@/lib/agent-tools": { executeAgentTool: async () => ({ data: "{}", summary: "ok" }) },
    "@/lib/fetch-job-page": { fetchJobPage: async () => "<p>x</p>", htmlToText: (html) => html },
    "@/lib/stage-labels": stageLabels,
    "@/lib/validation": { applicationStageValues: ["APPLIED"] },
    "@/lib/assistant-shared": loadTs("src/lib/assistant-shared.ts"),
    "@/lib/stage-order": loadTs("src/lib/stage-order.ts"),
  });
}
test("tools: a city button needs that city in this turn's research; a miscopied ID is fixed", async () => {
  const evidence = new Map([["ckaaa111b222c333d444e5550", "搜索结果：工作地点：江苏省无锡市"], ["ckzzz999y888x777w666v5550", "页面和搜索都没拿到内容"]]);
  const tools = agentTools({}, { MAX_RESEARCH: 4, listCityGaps: async () => ({ content: "", summary: "" }), researchCities: async () => ({ content: "资料", summary: "查了 2 条", evidence }) });
  const proposed = [];
  // Before any research nothing is backed.
  await tools.executeTool("owner", call("propose_actions", { actions: [{ type: "set_city", label: "甲公司 → 无锡", targetId: "ckaaa111b222c333d444e5550", city: "无锡" }] }), proposed);
  assert.equal(proposed.length, 0);
  await tools.executeTool("owner", call("research_cities", { applicationIds: ["ckaaa111b222c333d444e5550", "ckzzz999y888x777w666v5550"] }), proposed);
  const outcome = await tools.executeTool("owner", call("propose_actions", { actions: [
    { type: "set_city", label: "甲公司 → 无锡", targetId: "ckaaa111b222c33d444e5550", city: "无锡" },
    { type: "set_city", label: "另一家 → 杭州", targetId: "ckzzz999y888x777w666v5550", city: "杭州" },
  ] }), proposed);
  assert.equal(proposed.length, 1);
  assert.equal(proposed[0].targetId, "ckaaa111b222c333d444e5550");
  assert.match(outcome.content, /1 个城市在这轮 research_cities 查到的资料里没有出现/);
});

test("tools: proposals are validated (empty strings dropped), never applied, and the model is told they are not done", async () => {
  const tools = agentTools({});
  const proposed = [];
  const outcome = await tools.executeTool("owner", call("propose_actions", { actions: [
    { type: "add_task", label: "加待办：准备腾讯二面", title: "准备腾讯二面", date: "2026-10-20", targetId: "", note: "" },
    { type: "drop_database", label: "x" },
  ] }), proposed);
  assert.equal(proposed.length, 1);
  assert.equal(proposed[0].targetId, undefined);
  assert.match(outcome.content, /1 个格式不对/);
  assert.match(outcome.content, /不能说已经办好/);
});
test("tools: records are read only for the current user; memory is capped", async () => {
  let where = null;
  const tools = agentTools({
    application: { findFirst: async (args) => { where = args.where; return null; } },
    agentMemory: { count: async () => 60, create: async () => assert.fail("over the cap") },
  });
  await assert.rejects(tools.executeTool("owner", call("get_application", { applicationId: "someone-else" }), []), /没找到这条投递/);
  assert.deepEqual(where, { id: "someone-else", userId: "owner" });
  await assert.rejects(tools.executeTool("owner", call("remember", { content: "不考虑外包" }), []), /记忆已满/);
  await assert.rejects(tools.executeTool("owner", call("delete_everything", {}), []), /没有「delete_everything」这个工具/);
});
test("Gemini: an overloaded model is retried, then the next model gets a placeholder signature for the earlier call", async () => {
  const bodies = [];
  const { mod, restore } = llmWith(async (url, init) => {
    bodies.push({ url, body: JSON.parse(init.body) });
    if (bodies.length === 1) return okJson({ candidates: [{ content: { parts: [{ functionCall: { name: "get_position", args: {} }, thoughtSignature: "SIG-A" }] } }] });
    if (/m-a:/.test(url)) return { ok: false, status: 503, text: async () => "overloaded", body: null };
    return okJson({ candidates: [{ content: { parts: [{ text: "好" }] } }] });
  });
  const realTimeout = global.setTimeout;
  global.setTimeout = (fn) => realTimeout(fn, 0);
  try {
    const chat = mod.createChat();
    const config = { provider: "gemini", apiKey: "k", model: "m-a, m-b" };
    const first = await chat({ config, system: "", messages: [{ role: "user", text: "hi" }], tools: [toolSpec] });
    const second = await chat({ config, system: "", messages: [{ role: "user", text: "hi" }, { role: "assistant", text: "", calls: first.calls, raw: first.raw }, { role: "tool", results: [{ call: first.calls[0], content: "x" }] }], tools: [toolSpec] });
    assert.equal(second.text, "好");
    assert.equal(bodies.filter((b) => /m-a:/.test(b.url)).length, 4);
    const last = bodies.at(-1);
    assert.match(last.url, /m-b:/);
    assert.equal(last.body.contents[1].parts[0].thoughtSignature, "skip_thought_signature_validator");
  } finally { global.setTimeout = realTimeout; restore(); }
});
test("Gemini: speech and image models in the configured list are not used for chat", () => {
  const { mod, restore } = llmWith(async () => okJson({}));
  try {
    assert.deepEqual(mod.geminiModels("gemini-3.5-flash-lite, gemini-3.8-flash-lite-tts, gemini-3-pro-image, gemini-3.8-flash"), ["gemini-3.5-flash-lite", "gemini-3.8-flash"]);
  } finally { restore(); }
});
test("agent loop: a reply that fails review goes back to the model once", async () => {
  let round = 0, reviews = 0;
  const result = await runAgent({
    chat: async (request) => {
      round++;
      if (round === 1) return turn("点下面的按钮加入候选池");
      if (round === 2) { assert.match(request.messages.at(-1).text, /还没有调用 propose_actions/); return turn("", [call("propose_actions", { actions: [] })]); }
      return turn("点下面的按钮加入候选池");
    },
    request: { config: {}, system: "", messages: [{ role: "user", text: "q" }], tools: [{}] },
    execute: async () => ({ content: "ok", label: "提出 1 个操作", summary: "" }),
    describe, emit: () => {},
    review: () => { reviews++; return "你在回答里提到了按钮，但还没有调用 propose_actions"; },
  });
  assert.equal(reviews, 1);
  assert.equal(round, 3);
  assert.equal(result.reply, "点下面的按钮加入候选池");
});
test("errors name the provider and model, and a fall-over is reported", async () => {
  const notices = [];
  const { mod, restore } = llmWith(async (url) => /m-a:/.test(url) ? { ok: false, status: 429, text: async () => "" } : { ok: false, status: 401, text: async () => "" });
  try {
    const chat = mod.createChat((text) => notices.push(text));
    await assert.rejects(chat({ config: { provider: "gemini", apiKey: "k", model: "m-a, m-b" }, system: "", messages: [{ role: "user", text: "hi" }], tools: [] }), /Google Gemini · m-b 调用失败（401）：Key 无效/);
    assert.deepEqual(notices, ["m-a 额度用完了，改用 m-b 继续"]);
  } finally { restore(); }
});

test("briefs: the morning one from 5:00; Sunday's review from 17:00 that day, owed until Thursday, not after", () => {
  const brief = loadTs("src/lib/agent/brief.ts", {
    "@/lib/db": { db: {} }, "@/lib/action-result": actionResult, "@/lib/assistant-shared": loadTs("src/lib/assistant-shared.ts"),
    "@/lib/agent/llm": {}, "@/lib/agent/run": {}, "@/lib/agent/tools": {}, "@/lib/agent/prompt": {}, "@/lib/agent/config": {},
  });
  const at = (y, m, d, h) => new Date(y, m - 1, d, h, 0);
  assert.equal(brief.briefPeriod("daily", at(2026, 10, 17, 8)), "2026-10-17");
  assert.equal(brief.briefDue("daily", false, at(2026, 10, 17, 4)), false);
  assert.equal(brief.briefDue("daily", false, at(2026, 10, 17, 8)), true);
  assert.equal(brief.briefDue("daily", true, at(2026, 10, 17, 8)), false);
  // 2026-10-18 is a Sunday.
  assert.equal(brief.briefPeriod("weekly", at(2026, 10, 18, 16)), "2026-10-11");
  assert.equal(brief.briefPeriod("weekly", at(2026, 10, 18, 18)), "2026-10-18");
  assert.equal(brief.briefPeriod("weekly", at(2026, 10, 20, 9)), "2026-10-18");
  assert.equal(brief.briefDue("weekly", false, at(2026, 10, 18, 18)), true);
  assert.equal(brief.briefDue("weekly", false, at(2026, 10, 19, 9)), true);
  assert.equal(brief.briefDue("weekly", false, at(2026, 10, 23, 9)), false);
  assert.equal(brief.briefDue("weekly", false, at(2026, 10, 18, 16)), false);
});
test("agent loop: an answer written beside a tool call is kept when the last reply is only a sign-off", async () => {
  let round = 0;
  const body = "今日简报：".padEnd(160, "要");
  const result = await runAgent({
    chat: async () => round++ === 0 ? turn(body, [call("propose_actions", { actions: [] })]) : turn("简报完毕，按钮在下面"),
    request: { config: {}, system: "", messages: [{ role: "user", text: "q" }], tools: [{}] },
    execute: async () => ({ content: "ok", label: "l", summary: "" }), describe, emit: () => {},
  });
  assert.ok(result.reply.startsWith(body));
  assert.ok(result.reply.endsWith("简报完毕，按钮在下面"));
});

test("workspace tools: filter_applications and get_workspace_overview filter and summarize across all user records", async () => {
  const apps = [
    {
      id: "app-tx-1",
      title: "后端开发",
      currentStage: "INTERVIEW_1",
      currentStageLabel: null,
      currentStageDate: new Date(Date.now() - 12 * 86_400_000),
      appliedDate: new Date(Date.now() - 15 * 86_400_000),
      channel: "官网",
      city: "深圳",
      citySource: "岗位页面",
      salaryMin: 25,
      salaryMax: 30,
      offerAnnualTotal: 42,
      commuteMinutes: 30,
      overtimeNote: "10-9-5",
      growthNote: "核心组",
      offerNote: "16薪",
      company: { name: "腾讯", industry: "互联网", sector: null, aliases: [{ alias: "鹅厂" }] },
      position: { location: "深圳" },
      stageHistory: [
        { id: "st-1", stage: "APPLIED", stageLabel: null, enteredAt: new Date(Date.now() - 15 * 86_400_000), nextDeadline: null, nextDeadlineEnd: null, nextHasTime: false, completedAt: new Date(Date.now() - 12 * 86_400_000), followedUpAt: null, terminatedAtStageLabel: null },
        { id: "st-2", stage: "INTERVIEW_1", stageLabel: null, enteredAt: new Date(Date.now() - 12 * 86_400_000), nextDeadline: null, nextDeadlineEnd: null, nextHasTime: false, completedAt: new Date(Date.now() - 12 * 86_400_000), followedUpAt: null, terminatedAtStageLabel: null },
      ],
    },
    {
      id: "app-ali-2",
      title: "Java开发",
      currentStage: "APPLIED",
      currentStageLabel: null,
      currentStageDate: new Date(),
      appliedDate: new Date(),
      channel: "内推",
      city: "杭州",
      citySource: "公司所在地",
      salaryMin: null,
      salaryMax: null,
      offerAnnualTotal: null,
      commuteMinutes: null,
      overtimeNote: null,
      growthNote: null,
      offerNote: null,
      company: { name: "阿里巴巴", industry: "电商", sector: null, aliases: [{ alias: "淘天" }] },
      position: { location: null },
      stageHistory: [
        { id: "st-3", stage: "APPLIED", stageLabel: null, enteredAt: new Date(), nextDeadline: null, nextDeadlineEnd: null, nextHasTime: false, completedAt: null, followedUpAt: null, terminatedAtStageLabel: null },
      ],
    },
  ];
  const tools = agentTools({
    application: { findMany: async ({ where }) => { assert.equal(where.userId, "owner"); return apps; } },
    stageHistory: { findMany: async () => [] },
    interviewIntelligence: { findUnique: async () => null },
    personalTask: { findMany: async () => [] },
    position: { findMany: async () => [] },
    resumeVersion: { findMany: async () => [] },
    attachment: { findMany: async () => [] },
    postingSource: { findMany: async () => [] },
    campusPosting: { findMany: async () => [] },
    calendarEvent: { findMany: async () => [{ id: "ev-1", title: "秋招双选会", allDay: true, dateKey: "2026-11-05", startsAt: new Date(Date.now() + 86_400_000), meetingInfo: "体育馆" }] },
    contact: { findMany: async () => [{ id: "c-1", name: "张HR", role: "HR", companyName: "腾讯", contactInfo: null, note: null, nextFollowUpAt: null }] },
    journeyEntry: { findMany: async () => [{ id: "j-1", text: "完成一面", mood: "蓄力", about: "腾讯", createdAt: new Date() }] },
    user: { findUnique: async () => ({ name: "陈同学", school: "某大", graduationYear: "2026", targetTrack: "后端", preferredCities: "深圳,杭州", expectedSalaryMin: 25, skills: "Java, Go", applicationProfile: {} }) },
  });

  const byRound = await tools.executeTool("owner", call("filter_applications", { filter: "interviewed", stage: "INTERVIEW_1" }), []);
  assert.match(byRound.content, /app-tx-1/);
  assert.doesNotMatch(byRound.content, /app-ali-2/);

  const byGuessed = await tools.executeTool("owner", call("filter_applications", { filter: "guessed_city" }), []);
  assert.match(byGuessed.content, /app-ali-2/);
  assert.doesNotMatch(byGuessed.content, /app-tx-1/);

  const overview = await tools.executeTool("owner", call("get_workspace_overview", { section: "all" }), []);
  assert.match(overview.content, /Offer 与薪资对比/);
  assert.match(overview.content, /面试统计与面经复盘/);
  assert.match(overview.content, /日程、笔面试排期、自建待办与待确认邮件日程/);
  assert.match(overview.content, /心路历程/);
});

test("propose_actions and applyAssistantAction: new action types validate and smart target resolution handles miscopied IDs and applicationId-to-step fallback", async () => {
  const tools = agentTools({});
  const proposed = [];
  await tools.executeTool("owner", call("propose_actions", {
    actions: [
      { type: "update_offer", label: "记录腾讯 Offer 薪资", targetId: "app-tx-1", salaryMin: 25, salaryMax: 30, offerAnnualTotal: 42, commuteMinutes: 30, overtimeNote: "10-9-5" },
      { type: "update_position", label: "字节岗位优先级调为 5", targetId: "pos-1", priority: 5, positionStatus: "TO_APPLY" },
      { type: "add_calendar_event", label: "添加宣讲会日程", title: "华为宣讲会", date: "2026-11-05 19:00", category: "CAMPUS_TALK", note: "带纸质简历" },
      { type: "update_profile", label: "更新意向城市", city: "深圳、杭州" },
      { type: "update_company_industry", label: "标记腾讯行业为互联网", companyName: "腾讯", note: "互联网/游戏" },
      { type: "add_journey", label: "记一条心路", title: "拿到第一个一面", note: "继续稳扎稳打", mood: "突破" },
    ],
  }), proposed);
  assert.equal(proposed.length, 6);
  assert.equal(proposed[0].type, "update_offer");
  assert.equal(proposed[0].offerAnnualTotal, 42);
});

test("agent loop: read-only lookups run together, writes stay in order, long results say they were cut", async () => {
  let active = 0, peak = 0, round = 0; const order = [];
  const result = await runAgent({
    chat: async (request) => {
      if (round++ === 0) return turn("", [call("get_application", { id: "a" }), call("get_position", { id: "b" }), call("remember", { text: "x" }), call("search_records", { query: "长" })]);
      const results = request.messages.at(-1).results;
      assert.deepEqual(results.map((r) => r.call.name), ["get_application", "get_position", "remember", "search_records"]);
      assert.match(results[3].content, /被截掉了/);
      assert.doesNotMatch(results[0].content, /被截掉了/);
      return turn("好了");
    },
    request: { config: {}, system: "s", messages: [{ role: "user", text: "q" }], tools: [{ name: "x" }] },
    execute: async (c) => {
      order.push(`start:${c.name}`); active++; peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15)); active--; order.push(`end:${c.name}`);
      return { content: c.name === "search_records" ? "字".repeat(13000) : "ok", label: c.name, summary: "" };
    },
    describe,
    emit: () => {},
  });
  assert.equal(result.reply, "好了");
  assert.equal(peak, 2, "the two lookups overlapped, nothing else did");
  assert.ok(order.indexOf("end:remember") < order.indexOf("start:search_records") && order.indexOf("end:get_position") < order.indexOf("start:remember"));
  assert.equal(result.steps.length, 4);
});

test("records a reply looked up go with it into the next turn", () => {
  const { collectRefs } = loadTs("src/lib/agent/refs.ts", {});
  const refs = new Map();
  collectRefs(refs, "- [投递ID:app1][进度ID:row1] 星河科技 · 后端；阶段：一面\n- [投递ID:app1] 重复\n{\"岗位ID\": \"pos9\"}");
  assert.deepEqual([...refs.keys()], ["app1", "pos9"]);
  const { historyMessages } = loadTs("src/lib/agent/llm.ts", { "@/lib/ai-providers": { OPENAI_COMPATIBLE_BASE_URL: {} }, "@/lib/action-result": actionResult, "@/lib/ai-provider-labels": { AI_PROVIDER_OPTIONS: [] } });
  const messages = historyMessages("deepseek", [{ role: "user", content: "看看星河" }, { role: "assistant", content: "在一面", refs: [...refs.values()].join("\n") }]);
  assert.match(messages[1].text, /在一面[\s\S]*\[投递ID:app1\]/);
});

// Streaming: each provider's server-sent events, split at awkward places on purpose.
function sse(events, cut = 7) {
  const text = events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join("");
  const bytes = new TextEncoder().encode(text);
  return { ok: true, status: 200, body: new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += cut) controller.enqueue(bytes.slice(i, i + cut)); controller.close(); } }) };
}
const streamConfig = (provider, model) => ({ provider, apiKey: "k", model });

test("streaming: OpenAI-compatible text arrives piece by piece; a tool call's arguments are put back together", async () => {
  const bodies = [];
  const { mod, restore } = llmWith(async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return sse([
      { choices: [{ delta: { content: "先查" } }] },
      { choices: [{ delta: { content: "一下" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "get_position", arguments: "{\"posi" } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "tionId\":\"p1\"}" } }] } }] },
      "[DONE]",
    ]);
  });
  try {
    const pieces = [];
    const turn = await mod.createChat()({ config: streamConfig("deepseek", "m"), system: "s", messages: [{ role: "user", text: "q" }], tools: [toolSpec], onText: (t) => pieces.push(t) });
    assert.equal(bodies[0].stream, true);
    assert.deepEqual(pieces, ["先查", "一下"]);
    assert.equal(turn.text, "先查一下");
    assert.deepEqual(turn.calls.map((c) => [c.id, c.name, c.args]), [["c1", "get_position", { positionId: "p1" }]]);
    assert.equal(turn.raw.tool_calls[0].function.arguments, "{\"positionId\":\"p1\"}");
  } finally { restore(); }
});

test("streaming: a provider that refuses stream answers the plain way", async () => {
  let n = 0;
  const { mod, restore } = llmWith(async (url, init) => {
    n++;
    if (JSON.parse(init.body).stream) return { ok: false, status: 400, body: null, text: async () => "no stream" };
    return okJson({ choices: [{ message: { role: "assistant", content: "好的" } }] });
  });
  try {
    const turn = await mod.createChat()({ config: streamConfig("deepseek", "m"), system: "s", messages: [{ role: "user", text: "q" }], tools: [], onText: () => {} });
    assert.equal(turn.text, "好的"); assert.equal(n, 2);
  } finally { restore(); }
});

test("streaming: Gemini parts and Anthropic blocks are rebuilt from the events", async () => {
  const urls = [];
  const gem = llmWith(async (url) => {
    urls.push(url);
    return sse([
      { candidates: [{ content: { parts: [{ text: "想想", thought: true }, { text: "你好" }] } }] },
      { candidates: [{ content: { parts: [{ text: "，小陈" }, { functionCall: { name: "get_position", args: { positionId: "p2" } }, thoughtSignature: "sig" }] }, finishReason: "STOP" }] },
    ]);
  });
  try {
    const pieces = [];
    const turn = await gem.mod.createChat()({ config: streamConfig("gemini", "gemini-x"), system: "s", messages: [{ role: "user", text: "q" }], tools: [toolSpec], onText: (t) => pieces.push(t) });
    assert.match(urls[0], /streamGenerateContent\?alt=sse/);
    assert.deepEqual(pieces, ["你好", "，小陈"]);
    assert.equal(turn.text, "你好，小陈");
    assert.equal(turn.calls[0].args.positionId, "p2");
    assert.equal(turn.raw.parts.find((p) => p.functionCall).thoughtSignature, "sig");
  } finally { gem.restore(); }
  const ant = llmWith(async () => sse([
    { type: "message_start", message: {} },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "查一下" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "tu1", name: "get_position", input: {} } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\"positionId\":" } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "\"p3\"}" } },
    { type: "content_block_stop", index: 1 },
    { type: "message_stop" },
  ]));
  try {
    const pieces = [];
    const turn = await ant.mod.createChat()({ config: streamConfig("anthropic", "claude-x"), system: "s", messages: [{ role: "user", text: "q" }], tools: [toolSpec], onText: (t) => pieces.push(t) });
    assert.deepEqual(pieces, ["查一下"]);
    assert.deepEqual(turn.calls.map((c) => [c.id, c.args]), [["tu1", { positionId: "p3" }]]);
    assert.deepEqual(turn.raw[1].input, { positionId: "p3" });
  } finally { ant.restore(); }
});

test("agent loop: streamed text is forwarded, and each model turn starts over", async () => {
  const events = [];
  let round = 0;
  await runAgent({
    chat: async (request) => {
      if (round++ === 0) { request.onText("先看"); return turn("先看", [call("search_records", { query: "x" })]); }
      request.onText("结论"); return turn("结论");
    },
    request: { config: {}, system: "s", messages: [{ role: "user", text: "q" }], tools: [{ name: "search_records" }] },
    execute: async () => ({ content: "ok", label: "l", summary: "" }),
    describe,
    emit: (event) => events.push(event.type === "delta" ? `delta:${event.text}` : event.type),
    stream: true,
  });
  assert.deepEqual(events.filter((e) => e === "reset" || e.startsWith("delta")), ["reset", "delta:先看", "reset", "delta:结论"]);
});

test("v80 小欧 overhaul: collectRefs search_records JSON, numeric coercion, Chinese enum labels, parseError feedback, abort, routeContext & rich markdown", async () => {
  const { collectRefs } = loadTs("src/lib/agent/refs.ts");
  const refs = new Map();
  collectRefs(refs, JSON.stringify({
    applications: [{ id: "app_1", company: "字节跳动", title: "后端工程师" }],
    positions: [{ id: "pos_9", company: "腾讯", title: "算法工程师" }],
  }));
  assert.match(refs.get("app_1") || "", /\[投递ID:app_1\].*字节跳动/);
  assert.match(refs.get("pos_9") || "", /\[岗位ID:pos_9\].*腾讯/);

  const { assistantActionSchema } = loadTs("src/lib/assistant-shared.ts");
  const coerced = assistantActionSchema.safeParse({
    type: "update_offer",
    label: "更新年包",
    targetId: "app_1",
    salaryMin: "28.4",
    offerAnnualTotal: 42.6,
  });
  assert.equal(coerced.success, true);
  assert.equal(coerced.data.salaryMin, 28);
  assert.equal(coerced.data.offerAnnualTotal, 43);

  // Malformed tool JSON args produce explicit model feedback instead of silently executing {}
  const seenToolResults = [];
  let round = 0;
  const out = await runAgent({
    chat: async (req) => {
      if (round++ === 0) return turn("", [{ id: "c1", name: "search_records", args: { __parseError: "工具参数 JSON 截断或格式错误" } }]);
      seenToolResults.push(req.messages[req.messages.length - 1].results[0].content);
      return turn("已重试完成");
    },
    request: { config: {}, system: "s", messages: [{ role: "user", text: "q" }], tools: [{ name: "search_records" }] },
    execute: async () => { throw new Error("should not execute broken args"); },
    describe,
    emit: () => {},
  });
  assert.equal(out.reply, "已重试完成");
  assert.match(seenToolResults[0], /工具参数解析失败/);

  // Verify conversation schema raised caps + section, routeContext + preflight, Stop button, and GFM table/code renderer
  const convSrc = fs.readFileSync(path.join(__dirname, "../src/lib/actions/agent-conversation.ts"), "utf8");
  assert.match(convSrc, /section: z\.string\(\)\.max\(80\)\.optional\(\)/);
  assert.match(convSrc, /\.max\(40\)\.optional\(\)/);

  const routeSrc = fs.readFileSync(path.join(__dirname, "../src/app/api/agent/route.ts"), "utf8");
  assert.match(routeSrc, /buildRouteContextSection/);
  assert.match(routeSrc, /abortController\.abort\(\)/);
  assert.match(routeSrc, /preflight/);

  const chatSrc = fs.readFileSync(path.join(__dirname, "../src/components/assistant/agent-chat.tsx"), "utf8");
  assert.match(chatSrc, /stopGenerating/);
  assert.match(chatSrc, /regenerateReply/);
  assert.match(chatSrc, /editUserMessage/);
  assert.match(chatSrc, /DESTRUCTIVE_ACTIONS/);

  const mdSrc = fs.readFileSync(path.join(__dirname, "../src/components/assistant/markdown-text.tsx"), "utf8");
  assert.match(mdSrc, /function CodeBlock/);
  assert.match(mdSrc, /isTableSeparator/);
});

test("v81 小欧 5-upgrade intelligence suite: vision, email search, funnel analytics, expert modes, semantic recall, coaching insights & proactive radar", async () => {
  // 1. Semantic search & domain synonym expansion
  const { expandQueryTerms, expandSqlTerms, scoreTextMatch } = loadTs("src/lib/agent/semantic-search.ts");
  const embodiedTerms = expandSqlTerms("具身智能");
  assert.ok(embodiedTerms.includes("机器人") || embodiedTerms.includes("人形机器人"), "具身智能 should expand to 机器人/人形机器人");
  assert.ok(scoreTextMatch("宇树科技 人形机器人运动控制算法工程师", expandQueryTerms("具身智能")) > 0);
  assert.ok(scoreTextMatch("腾讯秋招笔试通知 测评链接", expandQueryTerms("机考")) > 0);

  // 2. Expert modes & fast/balanced/deep thinking router
  const { buildModePrompt, routeThinkingDepth, AGENT_MODE_LIST } = loadTs("src/lib/agent/modes.ts");
  assert.equal(AGENT_MODE_LIST.length, 5);
  assert.equal(routeThinkingDepth({ message: "今天有什么安排？", mode: "general" }), "fast");
  assert.equal(routeThinkingDepth({ message: "帮我量化对比这两个 Offer", mode: "general" }), "deep");
  assert.equal(routeThinkingDepth({ message: "你好", mode: "mock_interview" }), "deep");
  assert.equal(routeThinkingDepth({ message: "今天有什么安排？", mode: "general", requested: "deep" }), "deep");
  assert.match(buildModePrompt("mock_interview"), /模拟面试官/);
  assert.match(buildModePrompt("resume_tailor"), /简历精修/);
  assert.match(buildModePrompt("offer_coach"), /Offer 量化决策/);

  // 3. Multimodal vision payload + automatic VISION_MODEL switch on qwen + thinking budget
  const llm = loadTs("src/lib/agent/llm.ts", {
    "@/lib/ai-providers": {
      OPENAI_COMPATIBLE_BASE_URL: { qwen: "https://dashscope.example/v1" },
      VISION_MODEL: { qwen: "qwen-vl-plus" },
    },
    "@/lib/action-result": actionResult,
    "@/lib/ai-provider-labels": { AI_PROVIDER_OPTIONS: [{ id: "qwen", label: "Qwen" }, { id: "gemini", label: "Gemini" }, { id: "anthropic", label: "Claude" }] },
  });
  const capturedBodies = [];
  const notices = [];
  const origFetch = global.fetch;
  try {
    global.fetch = async (url, opts) => {
      const parsed = JSON.parse(opts.body);
      capturedBodies.push({ url: String(url), body: parsed });
      if (String(url).includes("generativelanguage")) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "思考中", thought: true }, { text: "图里是字节面试通知" }] } }] }), { status: 200 });
      }
      if (String(url).includes("anthropic")) {
        return new Response(JSON.stringify({ content: [{ type: "text", text: "收到图片" }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "已识图" } }] }), { status: 200 });
    };
    const sampleImg = { dataUrl: "data:image/png;base64,iVBORw0KGgo=", mimeType: "image/png", name: "shot.png" };
    const chat = llm.createChat((n) => notices.push(n));
    const gemTurn = await chat({
      config: { provider: "gemini", apiKey: "k", model: "gemini-2.5-flash" },
      system: "sys",
      messages: [{ role: "user", text: "看图", images: [sampleImg] }],
      tools: [],
      thinking: "deep",
    });
    assert.equal(gemTurn.text, "图里是字节面试通知");
    assert.equal(gemTurn.thought, "思考中");
    assert.equal(capturedBodies[0].body.generationConfig.thinkingConfig.thinkingBudget, 4096);
    assert.equal(capturedBodies[0].body.contents[0].parts[0].inlineData.mimeType, "image/png");

    await chat({
      config: { provider: "qwen", apiKey: "k", model: "qwen-max" },
      system: "sys",
      messages: [{ role: "user", text: "看图", images: [sampleImg] }],
      tools: [],
    });
    assert.equal(capturedBodies[1].body.model, "qwen-vl-plus");
    assert.ok(Array.isArray(capturedBodies[1].body.messages[1].content));
    assert.equal(capturedBodies[1].body.messages[1].content[1].type, "image_url");
    assert.ok(notices.some((n) => n.includes("qwen-vl-plus")));

    await chat({
      config: { provider: "anthropic", apiKey: "k", model: "claude-sonnet" },
      system: "sys",
      messages: [{ role: "user", text: "看图", images: [sampleImg] }],
      tools: [],
    });
    assert.equal(capturedBodies[2].body.messages[0].content[0].type, "image");
    assert.equal(capturedBodies[2].body.messages[0].content[0].source.media_type, "image/png");
  } finally {
    global.fetch = origFetch;
  }

  // 4. search_emails & get_funnel_analytics deterministic accuracy
  const now = new Date("2026-11-22T10:00:00+08:00");
  const mockDb = {
    personalTask: {
      findMany: async () => [
        {
          id: "mt_1",
          title: "腾讯校招笔试邀请",
          note: "请在周日前完成在线编程测评，双机位监考",
          dueDate: new Date("2026-11-23T19:00:00+08:00"),
          done: false,
          mailAppliedAt: null,
          createdAt: now,
          mailEventDraft: {
            companyName: "腾讯",
            subject: "腾讯技术岗在线笔试通知",
            sender: "campus@tencent.com",
            meetingInfo: "https://exam.tencent.com/123",
            accessCode: "TX-8899",
            actionRequired: "提前调试摄像头",
          },
          application: { id: "app_tx", title: "后端开发", company: { name: "腾讯", aliases: [{ alias: "Tencent" }] } },
        },
      ],
    },
    stageHistory: {
      findMany: async (q) => {
        if (q?.where?.stage === "REJECTED") {
          return [
            { terminatedAtStage: "INTERVIEW_1", terminatedAtStageLabel: "一面" },
            { terminatedAtStage: "INTERVIEW_1", terminatedAtStageLabel: "一面" },
            { terminatedAtStage: "OA", terminatedAtStageLabel: "笔试" },
          ];
        }
        return [];
      },
    },
    interviewNoteExtract: {
      findMany: async () => [{ questions: [{ category: "系统设计" }, { category: "系统设计" }, { category: "手撕算法" }] }],
    },
    stagePostmortem: {
      findMany: async () => [{ content: { gaps: ["缺少量化压测指标"] }, stageHistory: { stage: "INTERVIEW_1", application: { company: { name: "字节跳动" } } } }],
    },
    application: {
      findMany: async () => [
        {
          id: "app_1",
          title: "机器人算法",
          city: "上海",
          currentStage: "OFFER",
          currentStageLabel: null,
          currentStageDate: new Date("2026-11-20T10:00:00+08:00"),
          appliedDate: new Date("2026-11-01T10:00:00+08:00"),
          company: { name: "宇树科技", industry: "机器人", sector: null },
          position: { location: "上海" },
          resumeVersion: { id: "r1", name: "机器人精修版" },
          interviewBrief: null,
          stageHistory: [{ stage: "APPLIED", enteredAt: now }, { stage: "INTERVIEW_1", enteredAt: now }, { stage: "INTERVIEW_2", enteredAt: now }, { stage: "OFFER", enteredAt: now }],
        },
        {
          id: "app_2",
          title: "大模型工程师",
          city: "北京",
          currentStage: "INTERVIEW_1",
          currentStageLabel: "一面",
          currentStageDate: new Date("2026-11-01T10:00:00+08:00"),
          appliedDate: new Date("2026-10-25T10:00:00+08:00"),
          company: { name: "字节跳动", industry: "互联网", sector: null },
          position: { location: "北京" },
          resumeVersion: { id: "r2", name: "通用算法版" },
          interviewBrief: null,
          stageHistory: [
            { id: "sh_2", stage: "INTERVIEW_1", stageLabel: "一面", enteredAt: now, nextDeadline: new Date("2026-11-23T14:00:00+08:00"), nextHasTime: true },
          ],
        },
        {
          id: "app_3",
          title: "具身智能算法",
          city: "杭州",
          currentStage: "OFFER",
          currentStageLabel: null,
          currentStageDate: new Date("2026-11-21T10:00:00+08:00"),
          appliedDate: new Date("2026-11-02T10:00:00+08:00"),
          company: { name: "智元机器人", industry: "机器人", sector: null },
          position: { location: "杭州" },
          resumeVersion: { id: "r1", name: "机器人精修版" },
          interviewBrief: { id: "ib_3", updatedAt: now },
          stageHistory: [
            { id: "sh_3", stage: "INTERVIEW_2", stageLabel: "二面", enteredAt: now, nextDeadline: new Date("2026-11-23T14:30:00+08:00"), nextHasTime: true },
            { stage: "OFFER", enteredAt: now },
          ],
        },
      ],
    },
    position: {
      findMany: async () => [
        {
          id: "pos_urgent",
          title: "AI Agent 工程师",
          deadline: new Date("2026-11-23T18:00:00+08:00"),
          company: { name: "阶跃星辰" },
          positionMatches: [{ matchScore: 92 }],
        },
      ],
    },
  };

  const wsTools = loadTs("src/lib/agent/workspace-tools.ts", { "@/lib/db": { db: mockDb } });
  const emailRes = await wsTools.searchEmailsTool("u1", { company: "腾讯", query: "机考" });
  assert.match(emailRes.content, /TX-8899/);
  assert.match(emailRes.content, /提前调试摄像头/);

  const funnelRes = await wsTools.getFunnelAnalyticsTool("u1", { groupBy: "all" });
  assert.match(funnelRes.content, /投递总数：3/);
  assert.match(funnelRes.content, /拿到 Offer：2/);
  assert.match(funnelRes.content, /机器人精修版/);

  // 5. Cross-session coaching insights
  const { buildCoachingInsights } = loadTs("src/lib/agent/insights.ts", { "@/lib/db": { db: mockDb } });
  const insightsText = await buildCoachingInsights("u1", now);
  assert.match(insightsText, /一面 2 次/);
  assert.match(insightsText, /系统设计/);
  assert.match(insightsText, /缺少量化压测指标/);

  // 6. Proactive event-driven radar nudges
  const { computeProactiveNudges } = loadTs("src/lib/agent/proactive.ts", { "@/lib/db": { db: mockDb } });
  const nudges = await computeProactiveNudges("u1", now);
  assert.ok(nudges.some((n) => n.kind === "interview_prep" && n.action.kind === "generate_brief"), "should nudge missing interview brief within 72h");
  assert.ok(nudges.some((n) => n.kind === "offer_decision" && n.action.mode === "offer_coach"), "should nudge multi-offer decision");
  assert.ok(nudges.some((n) => n.kind === "deadline_soon"), "should nudge expiring high-match position");

  // 7. New action types validate & batch save skips destructive actions in UI
  const shared = loadTs("src/lib/assistant-shared.ts");
  assert.equal(shared.assistantActionSchema.safeParse({ type: "generate_interview_brief", label: "生成面试速览", targetId: "app_2" }).success, true);
  assert.equal(shared.assistantActionSchema.safeParse({ type: "save_cover_letter", label: "保存定制自荐信", targetId: "pos_1", note: "这是一段完整的定制求职信正文内容，用于测试校验通过。" }).success, true);
  const chatSrc = fs.readFileSync(path.join(__dirname, "../src/components/assistant/agent-chat.tsx"), "utf8");
  assert.match(chatSrc, /skippedDestructive/);
  assert.match(chatSrc, /captureBrowserScreenshot/);
  assert.match(chatSrc, /AGENT_MODE_LIST/);
});

test("v82 小欧 CareerOps full loop + zero-key live web_search", async () => {
  // 1. Live web search URL decoder & Bing/DuckDuckGo parsers
  const ws = loadTs("src/lib/agent/web-search.ts", {
    "@/lib/city-search": { searchResults: async () => ({ text: "" }) },
  });
  const encoded = Buffer.from("https://jobs.bytedance.com/campus/position/123", "utf8").toString("base64");
  assert.equal(
    ws.resolveSearchUrl(`https://www.bing.com/ck/a?u=a1${encoded}`),
    "https://jobs.bytedance.com/campus/position/123"
  );
  const bingHtml = `
    <li class="b_algo"><h2><a href="https://jobs.example.com/ai">字节跳动 2027 校招算法面经</a></h2><p>主要考察 Transformer 与强化学习</p></li>
    <li class="b_algo"><h2><a href="https://salary.example.com/offer">宇树科技校招薪资爆料</a></h2><p>算法岗总包 40w+</p></li>
  `;
  const parsedBing = ws.parseBingHtml(bingHtml, 5);
  assert.equal(parsedBing.length, 2);
  assert.equal(parsedBing[0].url, "https://jobs.example.com/ai");

  const origFetch = global.fetch;
  try {
    global.fetch = async (url) => {
      if (String(url).includes("cn.bing.com")) {
        return new Response(bingHtml, { status: 200 });
      }
      return new Response("", { status: 404 });
    };
    const res = await ws.webSearchTool("宇树科技 算法", { category: "interview", limit: 5 });
    assert.equal(res.hits.length, 2);
    assert.match(res.content, /https:\/\/jobs\.example\.com\/ai/);
  } finally {
    global.fetch = origFetch;
  }

  // 2. CareerOps 6-dimension batch evaluator (S/A vs D/F)
  const mockDb = {
    user: {
      findUnique: async () => ({
        targetTrack: "机器人算法",
        preferredCities: "上海、杭州",
        skills: "Python, PyTorch, ROS, 强化学习, C++",
        expectedSalaryMin: 25,
        graduationYear: 2027,
      }),
    },
    resumeVersion: {
      findFirst: async () => ({
        id: "res_1",
        name: "机器人主简历",
        extractedText: "熟悉 Python PyTorch ROS 强化学习 C++ 具身智能项目",
        targetTrack: "机器人算法",
      }),
    },
    position: {
      findMany: async () => [
        {
          id: "pos_good",
          title: "具身智能机器人算法工程师（2027届校招）",
          track: "机器人算法",
          location: "上海",
          status: "EVALUATING",
          salaryMin: 28,
          salaryMax: 40,
          deadline: new Date("2026-11-25T23:59:00+08:00"),
          jdUrl: "https://jobs.unitree.example/apply/1",
          jdText: "负责具身智能与人形机器人控制，熟悉 Python、PyTorch、ROS、强化学习、C++，面向 2027 届应届毕业生。",
          company: { name: "宇树科技", careerUrl: "https://unitree.example", industry: "机器人" },
          positionMatches: [{ matchScore: 93, recommendation: "强烈推荐" }],
        },
        {
          id: "pos_bad",
          title: "海外线下销售代表",
          track: "销售",
          location: "哈尔滨",
          status: "EVALUATING",
          salaryMin: 8,
          salaryMax: 12,
          deadline: new Date("2026-11-01T23:59:00+08:00"),
          jdUrl: null,
          jdText: "需要 5年以上社招经验，仅限博士或海外渠道销售背景，2025 届优先。",
          company: { name: "某某贸易", careerUrl: null, industry: "贸易" },
          positionMatches: [{ matchScore: 15, recommendation: "不推荐" }],
        },
      ],
    },
  };
  const co = loadTs("src/lib/agent/career-ops-tools.ts", { "@/lib/db": { db: mockDb } });
  const evalRes = await co.batchEvaluateJobsTool("u1", { limit: 10 }, new Date("2026-11-22T10:00:00+08:00"));
  assert.equal(evalRes.evaluated.length, 2);
  assert.equal(evalRes.evaluated[0].positionId, "pos_good");
  assert.ok(["S", "A"].includes(evalRes.evaluated[0].grade), `expected S/A grade, got ${evalRes.evaluated[0].grade}`);
  assert.ok(["D", "F"].includes(evalRes.evaluated[1].grade), `expected D/F grade, got ${evalRes.evaluated[1].grade}`);
  assert.match(evalRes.content, /launch_batch_apply/);

  // 3. New CareerOps mode + actions validate cleanly
  const { buildModePrompt, routeThinkingDepth } = loadTs("src/lib/agent/modes.ts");
  assert.match(buildModePrompt("career_ops"), /CareerOps/);
  assert.equal(routeThinkingDepth({ message: "搜岗", mode: "career_ops" }), "deep");

  const shared = loadTs("src/lib/assistant-shared.ts");
  assert.equal(shared.assistantActionSchema.safeParse({ type: "tailor_resume_pdf", label: "一键定制PDF简历", targetId: "pos_good" }).success, true);
  assert.equal(shared.assistantActionSchema.safeParse({ type: "launch_batch_apply", label: "批量送入网申预填", targetId: "pos_good,pos_2" }).success, true);

  const chatSrc = fs.readFileSync(path.join(__dirname, "../src/components/assistant/agent-chat.tsx"), "utf8");
  assert.match(chatSrc, /launchBatchApply/);
});

test("v83 v2.0.0 readiness: read_webpage JS fallback + SSRF guard, multi-model failover for OpenAI/Anthropic, direct mode entries & note/markdown export", async () => {
  // 1. parseProviderModels & OpenAI/Anthropic multi-model failover on 429
  const llm = loadTs("src/lib/agent/llm.ts", {
    "@/lib/ai-providers": {
      OPENAI_COMPATIBLE_BASE_URL: { deepseek: "https://deepseek.example/v1" },
      VISION_MODEL: { deepseek: "deepseek-v4-flash-vision-exp" },
    },
    "@/lib/action-result": actionResult,
    "@/lib/ai-provider-labels": { AI_PROVIDER_OPTIONS: [{ id: "deepseek", label: "DeepSeek" }, { id: "anthropic", label: "Claude" }] },
  });
  assert.deepEqual(llm.parseProviderModels("deepseek-chat, deepseek-reasoner, deepseek-chat"), ["deepseek-chat", "deepseek-reasoner"]);

  const seenModels = [];
  const notices = [];
  const origFetch = global.fetch;
  try {
    global.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      seenModels.push(body.model);
      if (body.model === "deepseek-chat" || body.model === "claude-primary") {
        return new Response("quota exceeded", { status: 429 });
      }
      if (String(url).includes("anthropic")) {
        return new Response(JSON.stringify({ content: [{ type: "text", text: "claude fallback ok" }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "deepseek fallback ok" } }] }), { status: 200 });
    };

    const dsChat = llm.createChat((n) => notices.push(n));
    const dsRes = await dsChat({
      config: { provider: "deepseek", apiKey: "k", model: "deepseek-chat, deepseek-reasoner" },
      system: "s",
      messages: [{ role: "user", text: "hi" }],
      tools: [],
    });
    assert.equal(dsRes.text, "deepseek fallback ok");
    assert.deepEqual(seenModels.slice(0, 2), ["deepseek-chat", "deepseek-reasoner"]);
    assert.ok(notices.some((n) => n.includes("deepseek-reasoner")));

    const claudeChat = llm.createChat((n) => notices.push(n));
    const claudeRes = await claudeChat({
      config: { provider: "anthropic", apiKey: "k", model: "claude-primary, claude-backup" },
      system: "s",
      messages: [{ role: "user", text: "hi" }],
      tools: [],
    });
    assert.equal(claudeRes.text, "claude fallback ok");
    assert.deepEqual(seenModels.slice(2, 4), ["claude-primary", "claude-backup"]);
  } finally {
    global.fetch = origFetch;
  }

  // 2. read_webpage falls back to renderPageText for JS SPA pages & blocks private IPs
  const toolsMod = loadTs("src/lib/agent/tools.ts", {
    "next/cache": { revalidatePath: () => {} },
    "@/lib/db": { db: {} },
    "@/lib/action-result": actionResult,
    "@/lib/agent-tools": { executeAgentTool: async () => ({ data: "{}", summary: "ok" }) },
    "@/lib/agent/city-tools": { MAX_RESEARCH: 4, listCityGaps: async () => ({}), researchCities: async () => ({ evidence: new Map() }) },
    "@/lib/agent/workspace-tools": { filterApplicationsTool: async () => ({}), getWorkspaceOverviewTool: async () => ({}), searchEmailsTool: async () => ({}), getFunnelAnalyticsTool: async () => ({}) },
    "@/lib/agent/web-search": { webSearchTool: async () => ({ content: "", summary: "", hits: [] }) },
    "@/lib/agent/career-ops-tools": { batchEvaluateJobsTool: async () => ({ content: "", summary: "", evaluated: [] }) },
    "@/lib/fetch-job-page": { fetchJobPage: async () => "<html><body><div id='app'></div></body></html>", htmlToText: () => "" },
    "@/lib/render-bridge-client": { renderPageText: async () => "宇树科技 2027 校招 具身智能算法工程师（工作地点：上海/杭州）。岗位职责：负责强化学习、VLA 多模态模型与人形机器人运动控制算法研发及真机部署，参与核心项目落地。任职要求：熟练掌握 Python/C++/PyTorch/ROS，有顶会论文或机器人竞赛获奖经历优先。" },
    "node:dns/promises": {
      lookup: async (host) => host === "localhost" ? [{ address: "127.0.0.1", family: 4 }] : [{ address: "93.184.216.34", family: 4 }],
    },
  });
  const spaRes = await toolsMod.executeTool("u1", { id: "c1", name: "read_webpage", args: { url: "https://jobs.example.com/spa/1" } }, []);
  assert.match(spaRes.content, /宇树科技/);
  assert.match(spaRes.summary, /动态渲染/);
  await assert.rejects(
    toolsMod.executeTool("u1", { id: "c2", name: "read_webpage", args: { url: "http://localhost/secret" } }, []),
    /本机或内网/
  );

  // 3. Verify direct entry buttons, note saving & markdown export
  const poolSrc = fs.readFileSync(path.join(__dirname, "../src/components/pool/pool-table.tsx"), "utf8");
  assert.match(poolSrc, /mode: "career_ops"/);
  const appDetailSrc = fs.readFileSync(path.join(__dirname, "../src/app/(dashboard)/applications/[id]/page.tsx"), "utf8");
  assert.match(appDetailSrc, /mode="mock_interview"/);
  const compareSrc = fs.readFileSync(path.join(__dirname, "../src/app/(dashboard)/compare/page.tsx"), "utf8");
  assert.match(compareSrc, /mode="offer_coach"/);
  const chatSrc = fs.readFileSync(path.join(__dirname, "../src/components/assistant/agent-chat.tsx"), "utf8");
  assert.match(chatSrc, /saveToDesktopNote/);
  assert.match(chatSrc, /exportConversationMarkdown/);
});

test("v2.1.0 Public Clean Suite: Cmd+K Command Palette, Referral Vault & Autofill Injection, Offer Net Sandbox (14 cities), Sankey/Heatmap Studio & Encrypted LAN Sync", async () => {
  // 1. Command Palette wired cleanly (without any floating HUD)
  const paletteSrc = fs.readFileSync(path.join(__dirname, "../src/components/layout/command-palette.tsx"), "utf8");
  assert.match(paletteSrc, /\/api\/command-search/);
  assert.match(paletteSrc, /askXiaoOu/);
  assert.equal(/\/desktop\/hud|act:hud/.test(paletteSrc), false, "public build must not expose floating HUD");
  const navSrc = fs.readFileSync(path.join(__dirname, "../src/components/dashboard/nav.tsx"), "utf8");
  assert.match(navSrc, /CommandPalette/);

  // 2. Referral Vault parser, URL/company matcher & autofill profile injection
  const rv = loadTs("src/lib/referral-vault.ts");
  const parsedPost = rv.parseReferralPostText(
    "【字节跳动 2027 届秋招内推】算法/研发全岗位开放！内推码：DSK92A8，投递链接 https://jobs.bytedance.com/campus/position/12345 截止时间 2026-11-30，联系张学长微信可查进度！"
  );
  assert.equal(parsedPost.company, "字节跳动");
  assert.equal(parsedPost.code, "DSK92A8");
  assert.equal(parsedPost.url, "https://jobs.bytedance.com/campus/position/12345");
  assert.equal(parsedPost.deadline, "2026-11-30");

  const vault = rv.readReferralVault({
    referralCodes: [
      { id: "ref_1", company: "字节跳动", code: "DSK92A8", url: "https://jobs.bytedance.com/campus", referrer: "张学长", createdAt: "2026-11-22T00:00:00.000Z" },
      { id: "ref_2", company: "美团", code: "MT2027", url: "https://campus.meituan.com/jobs", createdAt: "2026-11-22T00:00:00.000Z" },
    ],
  });
  assert.equal(rv.matchReferralCodeForPage(vault, { url: "https://jobs.bytedance.com/campus/position/999" })?.code, "DSK92A8");
  assert.equal(rv.matchReferralCodeForPage(vault, { companyName: "美团点评" })?.code, "MT2027");
  const profileApiSrc = fs.readFileSync(path.join(__dirname, "../src/app/api/desktop-browser/profile/route.ts"), "utf8");
  assert.match(profileApiSrc, /matchReferralCodeForPage/);

  // 3. Offer Net Cash & 14-city Talent Subsidy + Optimal Tax Calculator
  const calc = loadTs("src/lib/offer-calculator.ts");
  assert.ok(calc.CITY_LIVING_PRESETS.length >= 14);
  const hz = calc.findCityPreset("杭州市余杭区");
  assert.equal(hz.city, "杭州");
  assert.equal(hz.firstYearSubsidy.master, 40000);
  const econ = calc.calculateOfferEconomics({
    id: "o1",
    companyName: "宇树科技",
    title: "机器人算法",
    city: "杭州",
    monthlyBase: 28000,
    months: 15,
    signOnBonus: 20000,
    housingFundRate: 0.12,
    monthlyDeduction: 1500,
    monthlyRent: 3200,
    talentSubsidy: 40000,
    weeklyHours: 50,
    commuteMinutes: 30,
    decideBy: "2026-11-28",
    penaltyRmb: 5000,
  });
  assert.equal(econ.grossAnnual, 28000 * 15 + 20000);
  assert.ok(econ.realDisposablePlusFund > econ.cashAfterRent);
  assert.ok(econ.effectiveHourlyRate > 80);

  // 4. Sankey Funnel + 18-week Activity Heatmap
  const visuals = loadTs("src/lib/insights-visuals.ts");
  const sankey = visuals.buildSankeyData([
    { currentStage: "APPLIED", appliedDate: "2026-11-10", stageHistory: [{ stage: "APPLIED" }] },
    { currentStage: "OA", appliedDate: "2026-11-12", stageHistory: [{ stage: "APPLIED" }, { stage: "OA" }] },
    { currentStage: "INTERVIEW_1", appliedDate: "2026-11-15", stageHistory: [{ stage: "APPLIED" }, { stage: "INTERVIEW_1" }] },
    { currentStage: "OFFER", appliedDate: "2026-11-18", stageHistory: [{ stage: "APPLIED" }, { stage: "INTERVIEW_1" }, { stage: "INTERVIEW_2" }, { stage: "OFFER" }] },
    { currentStage: "REJECTED", appliedDate: "2026-11-20", stageHistory: [{ stage: "APPLIED" }, { stage: "INTERVIEW_1" }, { stage: "REJECTED" }] },
  ]);
  assert.equal(sankey.total, 5);
  assert.equal(sankey.offerCount, 1);
  const heatmap = visuals.buildActivityHeatmap(
    [
      { appliedDate: new Date("2026-11-22T09:00:00+08:00") },
      { appliedDate: new Date("2026-11-22T11:00:00+08:00") },
      { appliedDate: new Date("2026-11-21T10:00:00+08:00") },
    ],
    18,
    new Date("2026-11-22T12:00:00+08:00")
  );
  assert.equal(heatmap.days.length, 18 * 7);
  assert.equal(heatmap.longestStreak, 2);

  // 5. Cross-Device Encrypted LAN Sync (AES-256-GCM + 6-digit code + lockout)
  const cryptoMod = require("../electron/lan-sync-crypto.js");
  const { createLanSyncController } = require("../electron/lan-sync.js");
  const code = cryptoMod.generatePairingCode();
  const sampleBackup = JSON.stringify({ version: 1, exportedAt: "2026-11-22T16:30:00.000Z", data: { application: [{ id: "app_1" }] }, files: {} });
  const blob = cryptoMod.encryptLanPayload(sampleBackup, code, { hostname: "MacBook", platform: "darwin", files: 0 });
  assert.equal(cryptoMod.decryptLanPayload(blob, code).payload, sampleBackup);
  assert.throws(() => cryptoMod.parsePairingTarget("8.8.8.8:54321#482916"), /私网地址/);

  const receivedImports = [];
  const sender = createLanSyncController({
    bindHost: "127.0.0.1",
    fetchLocalBackup: async () => ({ payload: sampleBackup, files: 0, exportedAt: "2026-11-22T16:30:00.000Z" }),
    postLocalTransfer: async () => ({ ok: true }),
  });
  const receiver = createLanSyncController({
    bindHost: "127.0.0.1",
    fetchLocalBackup: async () => ({ payload: "{}", files: 0, exportedAt: "2026-11-22T16:30:00.000Z" }),
    postLocalTransfer: async (mode, payloadJson) => {
      if (mode === "preview") return { ok: true, data: { exportedAt: "2026-11-22T16:30:00.000Z", counts: [{ label: "投递记录", n: 1 }], files: 0 } };
      receivedImports.push(payloadJson);
      return { ok: true, data: { restored: 1, skipped: 0, filesMigrated: 0, filesFailed: 0 } };
    },
  });
  try {
    const shareInfo = await sender.startShare();
    const pulled = await receiver.pullFromPeer({ address: `127.0.0.1:${shareInfo.port}`, code: shareInfo.code });
    assert.equal(pulled.ok, true);
    const imported = await receiver.confirmImport(pulled.stagingId);
    assert.equal(imported.ok, true);
    assert.equal(receivedImports[0], sampleBackup);
  } finally {
    sender.shutdown();
    receiver.shutdown();
  }
});

test("v3.3.0 get_activity: 时间段按本地日历切（周一为一周开始），from/to 含首尾两天", () => {
  const activity = loadTs("src/lib/agent/activity.ts");
  const now = new Date(2026, 11, 16, 15, 0); // 周三
  const week = activity.parseActivityRange({ period: "this_week" }, now);
  assert.equal(week.from, "2026-12-14");
  assert.equal(week.to, "2026-12-21");
  assert.match(week.label, /^本周（2026-12-14 ~ 2026-12-20）$/);
  assert.deepEqual([activity.parseActivityRange({ period: "last_week" }, now).from, activity.parseActivityRange({ period: "last_week" }, now).to], ["2026-12-07", "2026-12-14"]);
  assert.deepEqual([activity.parseActivityRange({ period: "last_month" }, now).from, activity.parseActivityRange({ period: "last_month" }, now).to], ["2026-11-01", "2026-12-01"]);
  const sunday = activity.parseActivityRange({ period: "this_week" }, new Date(2026, 11, 20, 23, 0));
  assert.equal(sunday.from, "2026-12-14", "周日还算这一周");
  const span = activity.parseActivityRange({ from: "2026-12-01", to: "2026-12-10" }, now);
  assert.deepEqual([span.from, span.to], ["2026-12-01", "2026-12-11"]);
  assert.deepEqual([activity.parseActivityRange({ from: "2026-11" }, now).from, activity.parseActivityRange({ from: "2026-11" }, now).to], ["2026-11-01", "2026-12-01"]);
  assert.equal(activity.parseActivityRange({ from: "12-3", to: "12月5日" }, now).to, "2026-12-06");
  assert.ok("error" in activity.parseActivityRange({ from: "2026-12-10", to: "2026-12-01" }, now));
  assert.ok("error" in activity.parseActivityRange({ from: "2026-02-30" }, now));
  assert.ok("error" in activity.parseActivityRange({ from: "2024-01-01", to: "2026-12-01" }, now));
  assert.equal(activity.parseActivityRange({ period: "胡写" }, now).from, "2026-12-10", "看不懂的时间段按最近 7 天");
});

test("v3.3.0 get_activity: 投递按家、笔面试按场（已做/还没到），没记时间的按记录日期，不在范围的不算", () => {
  const activity = loadTs("src/lib/agent/activity.ts");
  const now = new Date(2026, 11, 16, 15, 0);
  const at = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m);
  const dateOnly = (d) => new Date(Date.UTC(2026, 11, d));
  const apps = [
    { id: "a1", company: "示例科技", title: "数据分析", appliedDate: dateOnly(14), stages: [
      { id: "s1", stage: "APPLIED", enteredAt: at(14, 9) },
      { id: "s2", stage: "OA", enteredAt: at(14, 10), nextDeadline: dateOnly(15), nextHasTime: false },
      { id: "s3", stage: "INTERVIEW_1", enteredAt: at(15, 10), nextDeadline: at(16, 10, 30), nextHasTime: true },
      { id: "s4", stage: "INTERVIEW_2", stageLabel: "业务面", enteredAt: at(16, 11), nextDeadline: at(18, 14), nextHasTime: true },
    ] },
    { id: "a2", company: "样例智能", title: "算法工程师", appliedDate: dateOnly(2), stages: [
      { id: "t1", stage: "INTERVIEW_1", enteredAt: at(15, 20) },
      { id: "t2", stage: "OFFER", enteredAt: at(16, 9) },
      { id: "t3", stage: "ACCEPTED", enteredAt: at(16, 12) },
    ] },
    { id: "a3", company: "演示汽车", title: "测试开发", appliedDate: dateOnly(15), stages: [{ id: "u1", stage: "REJECTED", enteredAt: at(16, 8) }] },
    { id: "a4", company: "旧公司", title: "前端", appliedDate: dateOnly(1), stages: [{ id: "v1", stage: "INTERVIEW_1", enteredAt: at(2), nextDeadline: at(3, 10), nextHasTime: true }] },
  ];
  const range = activity.parseActivityRange({ period: "this_week" }, now);
  const events = activity.collectActivity(apps, range, now);
  const totals = activity.activityTotals(events);
  assert.equal(totals.applied, 2, "示例科技、演示汽车；样例智能是 12-02 投的");
  assert.equal(totals.exam, 1);
  assert.equal(totals.interview, 3, "示例一面、示例二面、样例一面");
  assert.equal(totals.interviewUpcoming, 1, "18 号的二面还没到");
  assert.equal(totals.offer, 1, "Offer 和接受 Offer 是同一家");
  assert.equal(totals.ended, 1);
  const recorded = events.find((e) => e.applicationId === "a2" && e.kind === "interview");
  assert.equal(recorded.datedByRecord, true);
  assert.equal(recorded.day, "2026-12-15");
  assert.equal(events.find((e) => e.label.startsWith("二面")).label, "二面（业务面）");
  assert.equal(events.find((e) => e.kind === "exam").day, "2026-12-15", "只记日期的笔试按那一天算");
  const out = activity.formatActivity(events, range, { trackLabel: "秋招" });
  assert.match(out.content, /合计：投递 2 家 · 笔试\/测评 1 场 · 面试 3 场（已做 2，还没到 1） · Offer 1 家 · 结束 1 家（被拒）/);
  assert.match(out.content, /招聘轨道：秋招/);
  assert.match(out.content, /12-1[0-9]|2026-12-16 周三/);
  assert.match(out.content, /\[投递ID:a1\]/);
  assert.match(out.content, /不要自己再数/);
  assert.doesNotMatch(out.content, /旧公司/);
  const byCompany = activity.formatActivity(events, range, { groupBy: "company" });
  assert.match(byCompany.content, /\n示例科技（4 条）/);
  const empty = activity.formatActivity([], activity.parseActivityRange({ period: "last_month" }, now));
  assert.match(empty.content, /没有任何投递、笔面试或结果记录/);
});

test("v3.3.0 get_activity: 接进小欧（工具清单、只读并行、步骤文字、提示词）", () => {
  const src = (p) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");
  assert.match(src("src/lib/agent/tools.ts"), /name: "get_activity"/);
  assert.match(src("src/lib/agent/tools.ts"), /case "get_activity"/);
  assert.match(src("src/lib/agent/run.ts"), /"get_activity"/);
  assert.match(src("src/lib/agent/prompt.ts"), /get_activity/);
  assert.match(src("src/lib/agent/workspace-tools.ts"), /export async function getActivityTool/);
  assert.match(src("src/lib/agent/llm.ts"), /visionNoticed/);
});

test("v3.3.0 llm: 连接被断开（不是超时）自动再试一次；看图提示一段对话只说一次", async () => {
  let calls = 0;
  const { mod, restore } = llmWith(async () => {
    calls++;
    if (calls === 1) throw new TypeError("fetch failed");
    return okJson({ choices: [{ message: { role: "assistant", content: "好的" } }] });
  });
  try {
    const turn = await mod.createChat()({ config: { provider: "deepseek", apiKey: "k", model: "m" }, system: "s", messages: [{ role: "user", text: "q" }], tools: [] });
    assert.equal(turn.text, "好的");
    assert.equal(calls, 2);
  } finally { restore(); }
  let failing = 0;
  const down = llmWith(async () => { failing++; throw new TypeError("fetch failed"); });
  try {
    await assert.rejects(down.mod.createChat()({ config: { provider: "deepseek", apiKey: "k", model: "m" }, system: "s", messages: [{ role: "user", text: "q" }], tools: [] }), /没有响应/);
    assert.equal(failing, 2, "只多试一次");
  } finally { down.restore(); }
  const original = global.fetch;
  global.fetch = async () => okJson({ choices: [{ message: { role: "assistant", content: "看到了" } }] });
  try {
    const vision = loadTs("src/lib/agent/llm.ts", { "@/lib/ai-providers": { OPENAI_COMPATIBLE_BASE_URL: { deepseek: "https://api.deepseek.com/v1" }, VISION_MODEL: { deepseek: "vl-demo" } }, "@/lib/action-result": actionResult, "@/lib/ai-provider-labels": { AI_PROVIDER_OPTIONS: [{ id: "deepseek", label: "DeepSeek" }] } });
    const notices = [];
    const chat = vision.createChat((text) => notices.push(text));
    const request = { config: { provider: "deepseek", apiKey: "k", model: "m" }, system: "s", messages: [{ role: "user", text: "看图", images: [{ dataUrl: "data:image/png;base64,AAAA" }] }], tools: [] };
    await chat(request);
    await chat(request);
    await chat(request);
    assert.deepEqual(notices, ["附带了图片，本轮自动切换到视觉模型 vl-demo"]);
  } finally { global.fetch = original; }
});
