const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const core = require("../electron/autofill-core.js");
const autopilotCjs = require("../electron/autopilot-core.cjs");
const { buildExtension } = require("../scripts/build-extension.cjs");

function loadTsModule(relPath) {
  const full = path.join(__dirname, "..", relPath);
  const src = fs.readFileSync(full, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

// ============================================================================
// 1. Smart Derived & Semantic Values
// ============================================================================

test("v2.5.0: splitChineseName handles standard and compound surnames, while English split-name stays guarded", () => {
  assert.deepEqual(core.splitChineseName("张三"), { surname: "张", givenName: "三" });
  assert.deepEqual(core.splitChineseName("林知远"), { surname: "林", givenName: "知远" });
  assert.deepEqual(core.splitChineseName("欧阳修"), { surname: "欧阳", givenName: "修" });
  assert.deepEqual(core.splitChineseName("司马相如"), { surname: "司马", givenName: "相如" });
  assert.deepEqual(core.splitChineseName("诸葛亮"), { surname: "诸葛", givenName: "亮" });
  assert.equal(core.splitChineseName("Alice Smith"), null);
  assert.equal(core.splitChineseName("林"), null);

  // Pure Chinese split-name labels match deterministically:
  assert.equal(core.isChineseSplitNameField({ label: "姓", placeholder: "" }), "surname");
  assert.equal(core.isChineseSplitNameField({ label: "姓氏", placeholder: "请输入姓氏" }), "surname");
  assert.equal(core.isChineseSplitNameField({ label: "名", placeholder: "" }), "givenName");
  assert.equal(core.isChineseSplitNameField({ label: "名字", placeholder: "请输入名字" }), "givenName");

  // English / Pinyin split-name labels MUST NOT be guessed from Chinese characters:
  assert.equal(core.isChineseSplitNameField({ label: "First Name", placeholder: "" }), null);
  assert.equal(core.isChineseSplitNameField({ label: "Last Name", placeholder: "" }), null);
  assert.equal(core.isChineseSplitNameField({ label: "英文姓", placeholder: "" }), null);
  assert.equal(core.isChineseSplitNameField({ label: "拼音名", placeholder: "" }), null);
});

test("v2.5.0: parseChineseIdCard and enrichProfileWithDerived derive missing facts without overwriting user profile", () => {
  // Valid 18-digit synthetic ID: 310104 (上海) 20010819 (2001-08-19) 002X (even => 女)
  const parsed = core.parseChineseIdCard("31010420010819002X");
  assert.ok(parsed);
  assert.equal(parsed.birthDate, "2001-08-19");
  assert.equal(parsed.gender, "女");
  assert.equal(parsed.province, "上海");

  // Odd 17th digit => 男, 44 => 广东
  const parsedMale = core.parseChineseIdCard("440300200003150011");
  assert.equal(parsedMale.gender, "男");
  assert.equal(parsedMale.birthDate, "2000-03-15");
  assert.equal(parsedMale.province, "广东");

  // Invalid length/month rejected
  assert.equal(core.parseChineseIdCard("12345"), null);
  assert.equal(core.parseChineseIdCard("31010420019999002X"), null);

  // enrichProfileWithDerived fills ONLY missing fields
  const enriched = core.enrichProfileWithDerived({
    name: "林测试",
    idNumber: "31010420010819002X",
    gender: "男", // explicitly set by user — must NOT be overwritten
    birthDate: "",
    hometown: "",
  });
  assert.equal(enriched.gender, "男");
  assert.equal(enriched.birthDate, "2001-08-19");
  assert.equal(enriched.hometown, "上海");
});

test("v2.5.0: GPA format adaptation, graduation cohort guard, major categories, CN/EN synonyms, +86 phone", () => {
  // GPA adaptation: deriveGpaForField(field, rawGpa, rank)
  assert.equal(core.deriveGpaForField({ label: "GPA", placeholder: "如 3.8", type: "text" }, "3.82/4.0"), "3.82");
  assert.equal(core.deriveGpaForField({ label: "GPA", placeholder: "如 3.8/4.0", type: "text" }, "3.82/4.0"), "3.82/4.0");
  assert.equal(core.deriveGpaForField({ label: "绩点满分", placeholder: "", type: "text" }, "3.82/4.0"), "4.0");

  // Cohort rule works for 2026届 AND never breaks 应届/往届 dropdowns!
  const profile2026 = {
    name: "陈测试",
    graduationYear: 2026,
    recruitmentType: "秋招",
    phone: "13800138000",
    education: [{ school: "示例大学", major: "计算机科学与技术", degree: "本科", start: "2022-09", end: "2026-06", gpa: "3.8/4.0" }],
  };
  const cohortFree = core.matchBasicField({ label: "届别", tag: "input", type: "text", options: [] }, profile2026);
  assert.equal(cohortFree, "2026届");

  const cohortYearOpts = core.matchBasicField({ label: "毕业届别", tag: "select", options: ["2025届", "2026届", "2027届"] }, profile2026);
  assert.equal(cohortYearOpts, "2026届");

  const cohortGradStatus = core.matchBasicField({ label: "届别", tag: "select", options: ["应届", "往届"] }, profile2026);
  assert.ok(cohortGradStatus && /应届|往届/.test(cohortGradStatus), `Expected 应届/往届 fallback, got ${JSON.stringify(cohortGradStatus)}`);

  // Track-aware recruitmentType rule
  const trackMatch = core.matchBasicField({ label: "招聘类型", tag: "select", options: ["校园招聘", "实习生招聘", "社会招聘"] }, profile2026);
  assert.equal(trackMatch, "校园招聘");
  assert.equal(core.matchFieldOption({ label: "招聘类型", options: ["校园招聘", "实习生招聘", "社会招聘"] }, "秋招"), "校园招聘");

  // Major category alternatives (50+ taxonomy)
  const csCats = core.majorCategoryAlternatives("计算机科学与技术");
  assert.ok(csCats.includes("工学") && csCats.includes("计算机类"), `Got ${JSON.stringify(csCats)}`);
  const finCats = core.majorCategoryAlternatives("金融学");
  assert.ok(finCats.includes("经济学") && finCats.includes("金融学类"), `Got ${JSON.stringify(finCats)}`);

  // CN/EN semantic synonyms via matchFieldOption
  assert.equal(core.matchFieldOption({ label: "Job Type", options: ["Full-time", "Internship"] }, "秋招"), "Full-time");
  assert.equal(core.matchFieldOption({ label: "Political Status", options: ["CPC Member", "Citizen"] }, "中共党员"), "CPC Member");
  assert.equal(core.matchFieldOption({ label: "Country", options: ["China (Mainland)", "United States"] }, "中国"), "China (Mainland)");

  // +86 phone adaptation: normalizePhone(field, value)
  assert.equal(core.normalizePhone({ label: "手机号", placeholder: "+86 138xxxx" }, "13800138000"), "+8613800138000");
  assert.equal(core.normalizePhone({ label: "手机号", placeholder: "请输入11位手机号" }, "+86-13800138000"), "13800138000");
});

// ============================================================================
// 2. Multi-Select Matching, Checkbox-Group Filling, Agreement Safety & Single-Field Undo
// ============================================================================

test("v2.5.0: matchMultiChoiceField matches multi-value city/skill profiles cleanly", () => {
  const profile = {
    preferredCities: "北京、上海、深圳",
    skills: [{ name: "Python" }, { name: "TypeScript" }, { name: "React" }],
  };
  const cityMatch = core.matchMultiChoiceField(
    { label: "意向工作城市", tag: "checkbox-group", multiple: true, options: ["北京市", "上海市", "广州市", "深圳市", "杭州市"] },
    profile
  );
  assert.ok(cityMatch);
  assert.deepEqual(cityMatch.values, ["北京", "上海", "深圳"]);

  const skillMatch = core.matchMultiChoiceField(
    { label: "掌握技能", tag: "multi-select", multiple: true, options: ["Java", "Python", "React", "Go"] },
    profile
  );
  assert.ok(skillMatch);
  assert.deepEqual(skillMatch.values, ["Python", "TypeScript", "React"]);
});

test("v2.5.0: fillFields fills checkbox-group (-k0) and undoSingleField restores text + checkbox-group", async () => {
  // Build a minimal real-behavior DOM mock for fillFields + undoSingleField
  const makeEl = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const listeners = [];
    const el = {
      tagName: tag.toUpperCase(),
      type: attrs.type || "",
      value: attrs.value || "",
      checked: !!attrs.checked,
      disabled: false,
      readOnly: false,
      isConnected: true,
      textContent: attrs.textContent || "",
      innerText: attrs.textContent || "",
      style: {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, v); },
        removeProperty(k) { this._props.delete(k); },
      },
      classList: {
        _set: new Set((attrs.class || "").split(/\s+/).filter(Boolean)),
        add(...cs) { cs.forEach((c) => this._set.add(c)); },
        remove(...cs) { cs.forEach((c) => this._set.delete(c)); },
        contains(c) { return this._set.has(c); },
      },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      removeAttribute(k) { attrMap.delete(k); },
      hasAttribute(k) { return attrMap.has(k); },
      matches(sel) { return sel.includes(this.tagName.toLowerCase()); },
      closest() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { width: 100, height: 24, top: 10, left: 10 }; },
      getClientRects() { return [{ width: 100, height: 24 }]; },
      focus() {},
      blur() {},
      click() {
        if (this.type === "checkbox") this.checked = !this.checked;
        listeners.forEach((fn) => fn());
      },
      dispatchEvent() { return true; },
      addEventListener(_t, fn) { listeners.push(fn); },
    };
    return el;
  };

  const nameInput = makeEl("input", { type: "text", "data-cp-fill-id": "f-0", "data-cp-fill-label": "姓名" });
  const cbBj = makeEl("input", { type: "checkbox", "data-cp-fill-id": "f-k0:0", value: "北京" });
  const cbSh = makeEl("input", { type: "checkbox", "data-cp-fill-id": "f-k0:1", value: "上海" });
  const cbGz = makeEl("input", { type: "checkbox", "data-cp-fill-id": "f-k0:2", value: "广州" });
  const lblBj = makeEl("label", { textContent: "北京" });
  const lblSh = makeEl("label", { textContent: "上海" });
  const lblGz = makeEl("label", { textContent: "广州" });
  cbBj.closest = (s) => (String(s).includes("label") ? lblBj : null);
  cbSh.closest = (s) => (String(s).includes("label") ? lblSh : null);
  cbGz.closest = (s) => (String(s).includes("label") ? lblGz : null);
  const groupWrap = makeEl("div", { "data-cp-fill-id": "f-k0", "data-cp-fill-label": "意向城市" });
  const allEls = [nameInput, groupWrap, cbBj, cbSh, cbGz];

  const matchSelector = (el, sel) => {
    const starts = /^\[([^=^\]]+)\^="([^"]+)"\]$/.exec(sel.trim());
    if (starts) return String(el.getAttribute(starts[1]) || "").startsWith(starts[2]);
    const eq = /^\[([^=^\]]+)="([^"]+)"\]$/.exec(sel.trim());
    if (eq) return el.getAttribute(eq[1]) === eq[2];
    return false;
  };
  const mockDoc = {
    documentElement: makeEl("html"),
    querySelector(sel) { return allEls.find((e) => matchSelector(e, sel)) || null; },
    querySelectorAll(sel) {
      if (sel === "*") return allEls;
      return allEls.filter((e) => matchSelector(e, sel));
    },
    getElementById() { return null; },
  };
  const mkProto = () => {
    const proto = {};
    Object.defineProperty(proto, "value", {
      configurable: true,
      get() { return this._val ?? ""; },
      set(v) { this._val = String(v ?? ""); },
    });
    return proto;
  };
  const HTMLInputElement = { prototype: mkProto() };
  const HTMLTextAreaElement = { prototype: mkProto() };
  const HTMLSelectElement = { prototype: mkProto() };
  Object.defineProperty(nameInput, "value", {
    configurable: true,
    get() { return this._val ?? ""; },
    set(v) { this._val = String(v ?? ""); },
  });
  const sandbox = {
    document: mockDoc,
    window: {
      HTMLInputElement,
      HTMLTextAreaElement,
      HTMLSelectElement,
      Event: class Event { constructor(t) { this.type = t; } },
      InputEvent: class InputEvent { constructor(t) { this.type = t; } },
      KeyboardEvent: class KeyboardEvent { constructor(t) { this.type = t; } },
      FocusEvent: class FocusEvent { constructor(t) { this.type = t; } },
    },
    Event: class Event { constructor(t) { this.type = t; } },
    InputEvent: class InputEvent { constructor(t) { this.type = t; } },
    KeyboardEvent: class KeyboardEvent { constructor(t) { this.type = t; } },
    FocusEvent: class FocusEvent { constructor(t) { this.type = t; } },
    HTMLInputElement,
    HTMLTextAreaElement,
    HTMLSelectElement,
    CSS: { escape: (s) => s },
    setTimeout,
    clearTimeout,
    Promise,
  };
  vm.createContext(sandbox);

  const fillFn = vm.runInContext(`(${core.fillFields.toString()})`, sandbox);
  const res = await fillFn([
    { id: "f-0", value: "林知远", source: "profile" },
    { id: "f-k0", value: "北京、上海", values: ["北京", "上海"], source: "profile" },
  ]);
  assert.ok(res.filled.includes("f-0"));
  assert.ok(res.filled.includes("f-k0"));
  assert.equal(nameInput.value, "林知远");
  assert.equal(nameInput.getAttribute("data-cp-prev-value"), "");
  assert.equal(cbBj.checked, true);
  assert.equal(cbSh.checked, true);
  assert.equal(cbGz.checked, false);

  // Now test undoSingleField on BOTH the text input and the checkbox-group!
  const undoFn = vm.runInContext(`(${core.undoSingleField.toString()})`, sandbox);
  const undoText = undoFn("f-0");
  assert.equal(undoText.undone, true);
  assert.equal(nameInput.value, "");
  assert.equal(nameInput.getAttribute("data-cp-filled"), null);

  const undoGroup = undoFn("f-k0");
  assert.equal(undoGroup.undone, true);
  assert.equal(cbBj.checked, false);
  assert.equal(cbSh.checked, false);
  assert.equal(cbGz.checked, false);
});

// ============================================================================
// 3. Resume Auto-Parse Guard & Dependent Cascade Re-Fill (runAutofillCore)
// ============================================================================

test("v2.5.0: isAutoParseAtsUrl identifies major auto-parse ATS portals", () => {
  assert.equal(core.isAutoParseAtsUrl("https://app.mokahr.com/campus_apply/bytedance"), true);
  assert.equal(core.isAutoParseAtsUrl("https://company.zhiye.com/campus"), true);
  assert.equal(core.isAutoParseAtsUrl("https://jobs.bytedance.com/campus/position/123"), true);
  assert.equal(core.isAutoParseAtsUrl("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIA"), true);
  assert.equal(core.isAutoParseAtsUrl("https://careers.tencent.com/apply"), true);
  assert.equal(core.isAutoParseAtsUrl("https://talent.alibaba.com/campus"), true);
  assert.equal(core.isAutoParseAtsUrl("https://zhaopin.meituan.com/web/apply"), true);
  assert.equal(core.isAutoParseAtsUrl("https://example.com/custom-form"), false);
});

test("v2.5.0: Resume Auto-Parse Guard uploads first, overrides messy ATS-parsed values, and protects pre-existing user values", async () => {
  const events = [];
  let atsParsedApplied = false;
  const formState = {
    name: "预填姓名", // pre-existing BEFORE resume upload -> MUST stay protected!
    phone: "",       // empty before upload -> ATS populates messy "+86-138 0013 8000" -> clean profile MUST override!
    email: "",       // empty before upload -> filled from profile
  };

  const scanStub = () => [
    { id: "f0-0", mappingKey: "m-name", tag: "input", type: "text", label: "姓名", value: formState.name, hasValue: !!formState.name, userEdited: false, options: [] },
    { id: "f0-1", mappingKey: "m-phone", tag: "input", type: "text", label: "手机号", value: formState.phone, hasValue: !!formState.phone, userEdited: false, options: [] },
    { id: "f0-2", mappingKey: "m-email", tag: "input", type: "text", label: "邮箱", value: formState.email, hasValue: !!formState.email, userEdited: false, options: [] },
  ];

  const adapter = {
    url: () => "https://app.mokahr.com/campus_apply/demo/123",
    stillOnPage: () => true,
    taskId: "t-guard",
    frames: async () => [{ id: 0 }],
    run: async (_frame, fn, args = []) => {
      if (fn === core.scanPageFields) return scanStub();
      if (fn === core.waitForDomQuiet) { events.push("waitForDomQuiet"); return { settled: true, mutations: 3 }; }
      if (fn === core.fillFields) {
        const pairs = args[0] || [];
        const filled = [];
        for (const p of pairs) {
          events.push({ fill: p.id, value: p.value, forceOverwrite: !!p.forceOverwrite });
          if (p.id === "f0-0" && (!formState.name || p.forceOverwrite)) { formState.name = p.value; filled.push(p.id); }
          if (p.id === "f0-1" && (!formState.phone || p.forceOverwrite)) { formState.phone = p.value; filled.push(p.id); }
          if (p.id === "f0-2" && (!formState.email || p.forceOverwrite)) { formState.email = p.value; filled.push(p.id); }
        }
        return { filled, skipped: [], failed: [] };
      }
      if (fn === core.fillCustomSelects) return { filled: [], skipped: [], failed: [] };
      if (fn === core.readBackFilled) return (args[0] || []);
      if (fn === core.validatePageFields) return [];
      if (fn === core.trackUserEdits || fn === core.showPageStatus) return true;
      if (fn === core.scanUploadSlots) return [{ role: "resume", uploaded: atsParsedApplied }];
      return null;
    },
    api: async (name) => ({
      ok: true,
      json: async () => {
        if (name.startsWith("profile")) {
          return {
            name: "林档案",
            phone: "13911112222",
            email: "clean@example.com",
            education: [],
            experiences: [],
            projects: [],
            awards: [],
            fieldMemories: [],
            mappings: [],
          };
        }
        return { answers: [] };
      },
    }),
    status: () => {},
    uploadResume: async () => {
      events.push("uploadResume");
      atsParsedApplied = true;
      // Simulate Moka auto-parsing messy phone right after upload!
      formState.phone = "错误的解析手机号0000";
      return 1;
    },
    uploadAttachments: async () => ({ count: 0, labels: [] }),
    archiveScope: () => "page:v2:moka-demo",
    jobId: () => null,
    getPlan: () => null,
    setPlan: () => {},
    getDrafts: () => [],
    setDrafts: () => {},
    getDraftSignature: () => "",
    setDraftSignature: () => {},
    onFilled: async () => {},
  };

  const result = await core.runAutofillCore(adapter, "res-1", { expandBlocks: false });
  assert.equal(result.phase, "done");
  // Upload MUST happen BEFORE fillFields!
  const uploadIdx = events.indexOf("uploadResume");
  const firstFillIdx = events.findIndex((e) => typeof e === "object" && e.fill);
  assert.ok(uploadIdx !== -1 && firstFillIdx !== -1 && uploadIdx < firstFillIdx, `Expected upload before fill: ${JSON.stringify(events)}`);
  // Pre-existing name BEFORE upload was NOT overwritten:
  assert.equal(formState.name, "预填姓名");
  // Messy ATS auto-parsed phone WAS cleanly overridden by profile with forceOverwrite:
  assert.equal(formState.phone, "13911112222");
  assert.equal(formState.email, "clean@example.com");
});

test("v2.5.0: reconcilePass re-fills pre-existing dependent child <select> whose options change after parent fills", async () => {
  const formState = { province: "", city: "" };
  let cityOptions = ["请先选择省份"];
  let fillCalls = 0;

  const adapter = {
    url: () => "https://custom.example.com/apply",
    stillOnPage: () => true,
    taskId: "t-cascade",
    frames: async () => [{ id: 0 }],
    run: async (_frame, fn, args = []) => {
      if (fn === core.scanPageFields) {
        return [
          { id: "f0-0", mappingKey: "m-prov", tag: "select", type: "select-one", label: "所在省份", value: formState.province, hasValue: !!formState.province, options: ["广东省", "浙江省", "江苏省"] },
          { id: "f0-1", mappingKey: "m-city", tag: "select", type: "select-one", label: "所在城市", value: formState.city, hasValue: !!formState.city, options: [...cityOptions] },
        ];
      }
      if (fn === core.fillFields) {
        fillCalls++;
        const filled = [];
        for (const p of args[0] || []) {
          if (p.id === "f0-0") {
            formState.province = p.value;
            filled.push(p.id);
            // Parent selection triggers dynamic city options!
            cityOptions = ["广州市", "深圳市", "珠海市"];
          } else if (p.id === "f0-1" && cityOptions.includes(p.value)) {
            formState.city = p.value;
            filled.push(p.id);
          }
        }
        return { filled, skipped: [], failed: [] };
      }
      if (fn === core.fillCustomSelects) return { filled: [], skipped: [], failed: [] };
      if (fn === core.readBackFilled) return (args[0] || []);
      if (fn === core.validatePageFields) return [];
      if (fn === core.trackUserEdits || fn === core.showPageStatus) return true;
      return null;
    },
    api: async (name) => ({
      ok: true,
      json: async () => {
        if (name.startsWith("profile")) {
          return {
            currentCity: "广东省深圳市",
            hometown: "广东省深圳市",
            education: [],
            experiences: [],
            projects: [],
            awards: [],
            fieldMemories: [],
            mappings: [],
          };
        }
        return { answers: [] };
      },
    }),
    status: () => {},
    uploadResume: async () => 0,
    uploadAttachments: async () => ({ count: 0, labels: [] }),
    archiveScope: () => "page:v2:cascade",
    jobId: () => null,
    getPlan: () => null,
    setPlan: () => {},
    getDrafts: () => [],
    setDrafts: () => {},
    getDraftSignature: () => "",
    setDraftSignature: () => {},
    onFilled: async () => {},
  };

  const result = await core.runAutofillCore(adapter, undefined, { expandBlocks: false });
  assert.equal(result.phase, "done");
  assert.equal(formState.province, "广东省");
  assert.equal(formState.city, "深圳市");
  assert.ok(fillCalls <= 4, `Expected loop-safe bounded cascade passes, got ${fillCalls}`);
});

// ============================================================================
// 4. Auto-Apply Copilot Hard Safety Invariants (DOM + State Machine Parity)
// ============================================================================

test("v2.5.0: clickAutopilotAction hard-refuses 'submit' and any final-submit / CAPTCHA button", () => {
  let submitClicked = false;
  let nextClicked = false;

  const mkBtn = (text, onClick) => ({
    tagName: "BUTTON",
    type: "button",
    disabled: false,
    innerText: text,
    textContent: text,
    getAttribute(k) { return k === "disabled" ? null : null; },
    closest() { return null; },
    getBoundingClientRect() { return { width: 120, height: 36, top: 20, left: 20 }; },
    getClientRects() { return [{ width: 120, height: 36 }]; },
    scrollIntoView() {},
    focus() {},
    dispatchEvent() { return true; },
    click() { onClick(); },
  });

  const submitBtn = mkBtn("提交申请", () => { submitClicked = true; });
  const nextBtn = mkBtn("下一步", () => { nextClicked = true; });

  const sandbox = {
    document: {
      querySelectorAll(sel) {
        if (sel === "*") return [submitBtn, nextBtn];
        if (sel.includes("button")) return [submitBtn, nextBtn];
        return [];
      },
    },
    getComputedStyle: () => ({ display: "inline-flex", visibility: "visible", opacity: "1", pointerEvents: "auto" }),
    MouseEvent: class MouseEvent { constructor(t) { this.type = t; } },
  };
  vm.createContext(sandbox);
  const clickFn = vm.runInContext(`(${core.clickAutopilotAction.toString()})`, sandbox);

  // HARD INVARIANT 1: actionKind === "submit" is ALWAYS refused!
  const refusedSubmit = clickFn("submit", "提交申请");
  assert.equal(refusedSubmit.clicked, false);
  assert.equal(refusedSubmit.reason, "SAFETY_REFUSED_SUBMIT");
  assert.equal(submitClicked, false);

  // HARD INVARIANT 2: trying to disguise a submit button as "next" MUST NOT click submit!
  const disguised = clickFn("next", "提交申请");
  assert.equal(submitClicked, false, "Must NEVER click a submit-labeled button even when asked as 'next'");

  // Legitimate "next" button works:
  nextClicked = false;
  const okNext = clickFn("next", "下一步");
  assert.equal(okNext.clicked, true);
  assert.equal(nextClicked, true);
  assert.equal(submitClicked, false);
});

test("v2.5.0: autopilot-core.cjs and autopilot-engine.ts have 100% decision parity and enforce all safety stops", () => {
  const engineTs = loadTsModule("src/lib/autopilot-engine.ts");

  const scenarios = [
    {
      name: "CAPTCHA_GATE pauses hard even in autorun mode",
      mode: "autorun",
      snapshot: {
        state: "CAPTCHA_GATE",
        otpKind: null,
        captchaReason: "检测到 Cloudflare Turnstile 验证",
        stepInfo: null,
        ctas: { next: { selectorHint: "button", text: "下一步", disabled: false, kind: "next" } },
        fieldStats: { total: 5, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-cap",
      },
      expectType: "PAUSE",
      expectPhase: "paused_captcha",
    },
    {
      name: "OTP_GATE email triggers FETCH_EMAIL_OTP",
      mode: "autorun",
      snapshot: {
        state: "OTP_GATE",
        otpKind: "email",
        captchaReason: null,
        stepInfo: null,
        ctas: {},
        fieldStats: { total: 1, emptyRequired: 1, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-otp-mail",
      },
      expectType: "FETCH_EMAIL_OTP",
      expectPhase: "paused_otp_email",
    },
    {
      name: "OTP_GATE sms pauses for human",
      mode: "autorun",
      snapshot: {
        state: "OTP_GATE",
        otpKind: "sms",
        captchaReason: null,
        stepInfo: null,
        ctas: {},
        fieldStats: { total: 1, emptyRequired: 1, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-otp-sms",
      },
      expectType: "PAUSE",
      expectPhase: "paused_otp_sms",
    },
    {
      name: "LOGIN_WALL pauses as paused_login",
      mode: "autorun",
      snapshot: {
        state: "LOGIN_WALL",
        otpKind: null,
        captchaReason: null,
        stepInfo: null,
        ctas: {},
        fieldStats: { total: 2, emptyRequired: 2, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-login",
      },
      expectType: "PAUSE",
      expectPhase: "paused_login",
    },
    {
      name: "REVIEW_AND_SUBMIT NEVER submits even in autorun mode once filled",
      mode: "autorun",
      filledFingerprints: ["fp-review"],
      snapshot: {
        state: "REVIEW_AND_SUBMIT",
        otpKind: null,
        captchaReason: null,
        stepInfo: { current: 3, total: 3, labels: ["基本", "经历", "核对"] },
        ctas: { submit: { selectorHint: "button", text: "提交申请", disabled: false, kind: "submit" } },
        fieldStats: { total: 5, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-review",
      },
      expectType: "PAUSE",
      expectPhase: "ready_to_submit",
    },
    {
      name: "FORM_STEP with unchecked legal agreement pauses for human",
      mode: "autorun",
      filledFingerprints: ["fp-agree"],
      snapshot: {
        state: "FORM_STEP",
        otpKind: null,
        captchaReason: null,
        stepInfo: null,
        ctas: { next: { selectorHint: "button", text: "下一步", disabled: false, kind: "next" } },
        fieldStats: { total: 6, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 1, uploadMissing: 0 },
        pageFingerprint: "fp-agree",
      },
      expectType: "PAUSE",
      expectPhase: "paused_user_input",
    },
    {
      name: "FORM_STEP filled cleanly asks confirmation in copilot mode",
      mode: "copilot",
      filledFingerprints: ["fp-clean"],
      snapshot: {
        state: "FORM_STEP",
        otpKind: null,
        captchaReason: null,
        stepInfo: null,
        ctas: { next: { selectorHint: "button", text: "下一步", disabled: false, kind: "next" } },
        fieldStats: { total: 6, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-clean",
      },
      expectType: "AWAIT_CONFIRM",
      expectPhase: "awaiting_confirm",
    },
    {
      name: "FORM_STEP filled cleanly advances Next in autorun mode",
      mode: "autorun",
      filledFingerprints: ["fp-clean-auto"],
      snapshot: {
        state: "FORM_STEP",
        otpKind: null,
        captchaReason: null,
        stepInfo: null,
        ctas: { next: { selectorHint: "button", text: "下一步", disabled: false, kind: "next" } },
        fieldStats: { total: 6, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-clean-auto",
      },
      expectType: "CLICK_NEXT",
      expectPhase: "advancing",
    },
    {
      name: "maxSteps cap stops loop safely",
      mode: "autorun",
      stepCount: 12,
      snapshot: {
        state: "FORM_STEP",
        otpKind: null,
        captchaReason: null,
        stepInfo: null,
        ctas: { next: { selectorHint: "button", text: "下一步", disabled: false, kind: "next" } },
        fieldStats: { total: 6, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
        pageFingerprint: "fp-max",
      },
      expectType: "PAUSE",
      expectPhase: "paused_user_input",
    },
  ];

  for (const sc of scenarios) {
    const stateCjs = {
      ...autopilotCjs.createInitialAutopilotTabState(1, { mode: sc.mode }),
      filledFingerprints: sc.filledFingerprints || [],
      stepCount: sc.stepCount || 0,
    };
    const stateTs = {
      ...engineTs.createInitialAutopilotTabState(1, { mode: sc.mode }),
      filledFingerprints: sc.filledFingerprints || [],
      stepCount: sc.stepCount || 0,
    };
    const dCjs = autopilotCjs.decideNextAutopilotAction(sc.snapshot, stateCjs);
    const dTs = engineTs.decideNextAutopilotAction(sc.snapshot, stateTs);

    assert.equal(dCjs.type, sc.expectType, `${sc.name} (cjs)`);
    assert.equal(dCjs.phase, sc.expectPhase, `${sc.name} (cjs phase)`);
    assert.equal(dTs.type, dCjs.type, `${sc.name} (ts/cjs type parity)`);
    assert.equal(dTs.phase, dCjs.phase, `${sc.name} (ts/cjs phase parity)`);
  }

  // Verify 6-stage visual rail computation
  const railReady = engineTs.computeAutopilotRail("ready_to_submit", { filledCount: 10, stepCount: 2 });
  assert.equal(railReady.length, 6);
  assert.equal(railReady[5].id, "review_submit");
  assert.equal(railReady[5].status, "paused");
  assert.equal(railReady[0].status, "done");

  // Verify mergeFrameSnapshots priority: CAPTCHA wins over FORM_STEP
  const merged = autopilotCjs.mergeFrameSnapshots([
    { frameIndex: 0, snapshot: { state: "FORM_STEP", ctas: { next: { text: "下一步", disabled: false, kind: "next" } }, fieldStats: { total: 4, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 }, pageFingerprint: "a" } },
    { frameIndex: 1, snapshot: { state: "CAPTCHA_GATE", captchaReason: "滑块验证", ctas: {}, fieldStats: { total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 }, pageFingerprint: "b" } },
  ]);
  assert.equal(merged.state, "CAPTCHA_GATE");
  assert.equal(merged.captchaReason, "滑块验证");
  assert.equal(merged.ctas.next.frameIndex, 0);
});

// ============================================================================
// 5. Chrome Extension Build & Security Wiring Checks
// ============================================================================

test("v2.5.0: buildExtension bundles upgraded autofill-core with zero require() and exposes all v2.5.0 exports", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "cp-ext-v250-"));
  try {
    buildExtension(out);
    const bundled = fs.readFileSync(path.join(out, "lib/autofill-core.js"), "utf8");
    assert.doesNotMatch(bundled, /\brequire\(/);
    const worker = { self: {}, console, Date, Math, URL, URLSearchParams, Set, Map, RegExp, Array, Object, String, Number, Boolean, JSON, Promise, Error, setTimeout, clearTimeout };
    vm.runInNewContext(bundled, worker);
    const exp = worker.self.JobCompassCore;
    for (const key of [
      "splitChineseName",
      "parseChineseIdCard",
      "enrichProfileWithDerived",
      "deriveGpaForField",
      "deriveGraduationCohort",
      "majorCategoryAlternatives",
      "matchMultiChoiceField",
      "isAutoParseAtsUrl",
      "undoSingleField",
      "installFieldInspector",
      "waitForDomQuiet",
      "scanUploadTriggers",
      "inspectPageState",
      "clickAutopilotAction",
    ]) {
      assert.equal(typeof exp[key], "function", `Missing extension export: ${key}`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test("v2.5.0: Electron HUD nonce guard, CDP file-chooser fallback, and answer-questions schema validation are wired", () => {
  const guestPreload = fs.readFileSync(path.join(__dirname, "../electron/browser-guest-preload.js"), "utf8");
  const browserView = fs.readFileSync(path.join(__dirname, "../electron/browser-view.js"), "utf8");
  const preload = fs.readFileSync(path.join(__dirname, "../electron/preload.js"), "utf8");
  const answerRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/desktop-browser/answer-questions/route.ts"), "utf8");

  assert.match(guestPreload, /browser-guest:inspector-action/);
  assert.match(guestPreload, /ALLOWED_INSPECTOR_ACTIONS/);
  assert.match(browserView, /tab\.inspectorNonce/);
  assert.match(browserView, /Page\.setInterceptFileChooserDialog/);
  assert.match(browserView, /browser:undo-field/);
  assert.match(browserView, /browser:autopilot-start/);
  assert.match(preload, /undoField:/);
  assert.match(preload, /autopilotStart:/);
  assert.match(preload, /onInspectorAction:/);
  assert.match(answerRoute, /validProfileRefs\.has\(rawRef\)/);
  assert.match(answerRoute, /schemaSuggestions/);
});

// ============================================================================
// 6. Stage 2 Browser Upgrades: OAuth Popup, Shadow DOM OTP Disambiguation,
//    Batch Apply Dedupe/Cap 50, Track Visibility, XiaoOu Page-State Context
// ============================================================================

test("v2.5.0: OAuth/SSO popup preservation & batch apply dedupe/cap 50 in browser-view.js", () => {
  const Module = require("node:module");
  const origLoad = Module._load;
  const bvPath = path.join(__dirname, "../electron/browser-view.js");
  delete require.cache[require.resolve(bvPath)];
  Module._load = function (req, parent, isMain) {
    if (req === "electron") {
      return {
        app: { getPath: () => os.tmpdir() },
        ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {} },
        session: { fromPartition: () => ({ on: () => {}, clearStorageData: async () => {}, setUserAgent: () => {} }) },
        clipboard: { writeText: () => {}, readText: () => "" },
        shell: { openExternal: async () => {}, showItemInFolder: () => {}, openPath: async () => "" },
        dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
        Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
        WebContentsView: function () {},
      };
    }
    return origLoad.call(this, req, parent, isMain);
  };
  let bv;
  try {
    bv = require(bvPath);
  } finally {
    Module._load = origLoad;
  }

  const { isOauthSsoPopupUrl, shouldOpenAsPopup, dedupeBatchJobs, MAX_BATCH_TABS } = bv.__test;
  assert.equal(MAX_BATCH_TABS, 50);

  // OAuth/SSO/login popups preserved even when details.features is omitted:
  for (const authUrl of [
    "https://open.weixin.qq.com/connect/qrconnect?appid=123",
    "https://xui.ptlogin2.qq.com/cgi-bin/xlogin",
    "https://login.dingtalk.com/oauth2/auth?client_id=x",
    "https://accounts.feishu.cn/accounts/page/login",
    "https://company.okta.com/app/sso/saml",
    "https://tenant.auth0.com/authorize?client_id=1",
    "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    "https://passport.bytedance.com/login",
    "https://sso.university.edu.cn/cas/login",
  ]) {
    assert.equal(isOauthSsoPopupUrl(authUrl), true, `Expected OAuth/SSO popup: ${authUrl}`);
    assert.equal(shouldOpenAsPopup({ url: authUrl, disposition: "foreground-tab", features: "" }), true);
    assert.equal(shouldOpenAsPopup({ url: authUrl, disposition: "new-window", features: "" }), true);
  }

  // Normal job links on career portals (including *.jobs.feishu.cn and join.qq.com) stay tabs:
  for (const jobUrl of [
    "https://join.qq.com/post_detail.html?postid=123",
    "https://xiaopeng.jobs.feishu.cn/campus/position/7234",
    "https://app.mokahr.com/campus_apply/bytedance/123",
  ]) {
    assert.equal(isOauthSsoPopupUrl(jobUrl), false, `Expected tab (not popup) for job link: ${jobUrl}`);
    assert.equal(shouldOpenAsPopup({ url: jobUrl, disposition: "foreground-tab", features: "" }), false);
  }
  // Explicit features still preserves popup:
  assert.equal(shouldOpenAsPopup({ url: "https://example.com/modal", disposition: "new-window", features: "width=500,height=600" }), true);

  // Batch dedupe against open tabs (including deferred tabs) + within-batch dedupe + 50-tab cap:
  const openTabs = [
    { initialUrl: "https://jobs.example.com/1/", view: { webContents: { getURL: () => "https://jobs.example.com/1" } } },
    { deferredUrl: "https://jobs.example.com/2", view: { webContents: { getURL: () => "about:blank" } } },
  ];
  const incoming = [
    { url: "https://jobs.example.com/1" }, // already open
    { url: "https://jobs.example.com/2/" }, // already deferred open
    { url: "https://jobs.example.com/3" },
    { url: "https://jobs.example.com/3/" }, // duplicate inside incoming batch
    ...Array.from({ length: 60 }, (_, idx) => ({ url: `https://jobs.example.com/item/${idx + 10}` })),
  ];
  const deduped = dedupeBatchJobs(incoming, openTabs);
  assert.equal(deduped.jobs.length, 50);
  assert.equal(deduped.jobs[0].url, "https://jobs.example.com/3");
  assert.equal(deduped.skipped, 3);
  assert.equal(deduped.firstMatchedTab, openTabs[0]);
});

test("v2.5.0: browser-guest-preload disambiguates SMS vs Email OTP including inside Shadow DOM", () => {
  const preloadSrc = fs.readFileSync(path.join(__dirname, "../electron/browser-guest-preload.js"), "utf8");
  const start = preloadSrc.indexOf("const NOT_USERNAME");
  const end = preloadSrc.indexOf("let announced = false;");
  assert.ok(start > 0 && end > start);
  const snippet = preloadSrc.slice(start, end);

  const runDetect = (root) => {
    const sandbox = {
      document: { addEventListener: () => {} },
      getComputedStyle: () => ({ visibility: "visible", display: "block" }),
      Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    };
    vm.createContext(sandbox);
    vm.runInContext(snippet, sandbox);
    return sandbox.detectOtpBox(root);
  };

  const makeInput = (attrs = {}, rowText = "", scope = null) => ({
    tagName: "INPUT",
    isConnected: true,
    name: attrs.name || "",
    id: attrs.id || "",
    placeholder: attrs.placeholder || "",
    maxLength: attrs.maxLength ?? -1,
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    getClientRects: () => [{ width: 120, height: 32 }],
    closest: (sel) => {
      if (scope && String(sel).includes("form")) return scope;
      return { innerText: rowText, textContent: rowText };
    },
    parentElement: { innerText: rowText, textContent: rowText },
    getRootNode: () => ({ host: null }),
  });

  // 1. Pure SMS verification box -> otpKind: "sms", emailLikely: false
  const smsInput = makeInput({ type: "text", placeholder: "请输入短信验证码" }, "手机短信验证码 获取验证码");
  const smsRes = runDetect({ querySelectorAll: (s) => (s === "input" ? [smsInput] : []) });
  assert.deepEqual(JSON.parse(JSON.stringify(smsRes)), { visible: true, emailLikely: false, otpKind: "sms" });

  // 2. Email OTP inside an open Shadow DOM -> otpKind: "email", emailLikely: true
  const shadowEmailInput = makeInput({ type: "text", placeholder: "请输入邮箱验证码" }, "邮箱验证码 已发送至 test@example.com");
  const shadowHost = {
    shadowRoot: {
      querySelectorAll: (s) => (s === "input" ? [shadowEmailInput] : []),
    },
  };
  const shadowRes = runDetect({ querySelectorAll: (s) => (s === "input" ? [] : [shadowHost]) });
  assert.deepEqual(JSON.parse(JSON.stringify(shadowRes)), { visible: true, emailLikely: true, otpKind: "email" });

  // 3. Generic OTP input next to a phone input in the same form -> otpKind: "sms"
  const phoneInput = makeInput({ type: "tel", placeholder: "请输入手机号" }, "手机号");
  const genericOtpScope = {
    innerText: "手机号登录 获取验证码",
    querySelectorAll: (s) => (s === "input" ? [phoneInput, genericOtp] : []),
  };
  const genericOtp = makeInput({ type: "text", autocomplete: "one-time-code", placeholder: "请输入验证码" }, "验证码", genericOtpScope);
  const phoneFormRes = runDetect({ querySelectorAll: (s) => (s === "input" ? [phoneInput, genericOtp] : []) });
  assert.deepEqual(JSON.parse(JSON.stringify(phoneFormRes)), { visible: true, emailLikely: false, otpKind: "sms" });

  // 4. Graphic captcha is ignored
  const captchaInput = makeInput({ type: "text", placeholder: "请输入图形验证码" }, "图形验证码");
  const captchaRes = runDetect({ querySelectorAll: (s) => (s === "input" ? [captchaInput] : []) });
  assert.deepEqual(JSON.parse(JSON.stringify(captchaRes)), { visible: false, emailLikely: false, otpKind: "unknown" });
});

test("v2.5.0: recruitmentType track visibility, SMS OTP guard, and XiaoOu pageState context are wired", () => {
  const browserUi = fs.readFileSync(path.join(__dirname, "../src/components/browser/embedded-browser.tsx"), "utf8");
  const agentRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/agent/route.ts"), "utf8");
  const submittedAction = fs.readFileSync(path.join(__dirname, "../src/lib/actions/submitted-application.ts"), "utf8");

  // SMS OTP shows clean hint instead of triggering IMAP lookup
  assert.match(browserUi, /otpPrompt\?\.otpKind === "sms"/);
  assert.match(browserUi, /不会触发邮箱验证码读取/);

  // Auto-record recruitmentType visibility + toggle + explicit pass-through
  assert.match(browserUi, /aria-label="投递轨道"/);
  assert.match(browserUi, /RECRUITMENT_TYPE_META\[recordedBar\.recruitmentType\]/);
  assert.match(browserUi, /recruitmentType,/);
  assert.match(submittedAction, /recruitmentType:\s*resolvedTrack/);

  // XiaoOu live autopilot / pageState context
  assert.match(browserUi, /autopilotInspect/);
  assert.match(browserUi, /emptyRequired:\s*inspected\.fieldStats\.emptyRequired/);
  assert.match(agentRoute, /pageState:/);
  assert.match(agentRoute, /当前网申流程状态/);
});
