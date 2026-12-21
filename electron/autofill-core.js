// Shared 网申 autofill engine: used by the desktop app's embedded browser
// (electron/browser-view.js) and bundled into the Chrome extension
// (scripts/build-extension.cjs), so both fill forms exactly the same way.
// Plain JavaScript with no module imports: the extension loads this file as-is.

function getSemantics() {
  return (typeof globalThis !== "undefined" && globalThis.JobCompassSemantics) ||
    (typeof self !== "undefined" && self.JobCompassSemantics) ||
    null;
}

// Pure, self-contained functions — these get stringified and injected into
// the visited page (every frame of it) via executeJavaScript, so they can't
// close over anything from this module. Keep them free of outside references.

// `prefix` namespaces the field ids per frame: 网申 forms on 北森/Moka-style
// portals commonly live inside an iframe, and ids must stay unique across
// all frames so the fill step can route each value back to the right one.
function scanPageFields(prefix, readOnly = false, preserveIds = false, lightweight = false) {
  const results = [];
  const nodes = new Map();
  const host = typeof location !== "undefined" ? location.hostname : "";
  const pathname = typeof location !== "undefined" ? location.pathname : "";
  // Portal families keep their own wrappers; common DOM rules remain the fallback.
  const portal = /(^|\.)mokahr\.com$/.test(host) ? { name: "Moka", wrapper: /question|formItem|form-item|apply-field/i, label: "[class*='title-'], [class*='questionTitle'], [class*='label'], label" }
    : /(^|\.)(zhiye\.com|beisen\.com|italent\.cn)$/.test(host) ? { name: "北森", wrapper: /resume-item|form-item|field|question/i, label: "[class*='field-name'], [class*='label'], label" }
    : /(^|\.)(dayee\.com|hotjob\.cn)$/.test(host) || (/\/SU[a-f0-9]{16,40}(?:\/|$)/i.test(pathname) && /\/(?:pb|wecruit)\//i.test(pathname)) ? { name: "大易", wrapper: /form-group|resume-item|field|item-row/i, label: "[class*='title'], [class*='label'], label" }
    : /(^|\.)(talent\.alibaba\.com|careers\.alibaba\.com|alibaba-inc\.com|alibabagroup\.com|taotian\.com|antgroup\.com)$/.test(host) ? { name: "阿里", wrapper: /next-form-item|form-item|field/i, label: ".next-form-item-label, [class*='label'], label" }
    : /(^|\.)(careers\.tencent\.com|join\.qq\.com)$/.test(host) ? { name: "腾讯", wrapper: /form-item|resume-item|field-item/i, label: "[class*='label'], [class*='title'], label" }
    : /(^|\.)career\.huawei\.com$/.test(host) ? { name: "华为", wrapper: /form-item|el-form-item|field/i, label: ".el-form-item__label, [class*='label'], label" }
    : /(^|\.)zhaopin\.meituan\.com$/.test(host) ? { name: "美团", wrapper: /mtd-form-item|form-item|field/i, label: ".mtd-form-item-label, [class*='label'], label" }
    : /(^|\.)(feishu\.cn|larksuite\.com|jobs\.bytedance\.com|jobs\.toutiao\.com)$/.test(host) ? { name: "飞书", wrapper: /atsx-form-item|ud__form-item|ud-formily-item|form-item|field/i, label: ".atsx-form-item-label, .ud__form-item__label, .ud-formily-item-label, [data-form-field-i18n-name], [class*='label'], label" }
    : /(^|\.)(myworkdayjobs\.com|workdayjobs\.com|myworkdaysite\.com)$/.test(host) ? { name: "Workday", wrapper: /formField|css-|field/i, label: "[data-automation-id*='formLabel'], label" }
    : /(^|\.)greenhouse\.io$/.test(host) ? { name: "Greenhouse", wrapper: /field|application-field/i, label: "label, [class*='label']" }
    : /(^|\.)lever\.co$/.test(host) ? { name: "Lever", wrapper: /application-question|posting-field/i, label: ".application-label, label" }
    : /(^|\.)ashbyhq\.com$/.test(host) ? { name: "Ashby", wrapper: /fieldEntry|_field_/i, label: "label, [class*='label']" }
    : /(^|\.)zhaopin\.com$/.test(host) ? { name: "智联", wrapper: /profileLib__item|profile-edit-item|job-target-edit__item|edu-edit-ul|project-exp-edit|form-item/i, label: ".profileLib__item-label, .profile-edit-item-label, .job-target-edit__lab, .edu-edit-title, [class*='label'], label" }
    : /(^|\.)(successfactors\.(?:com|eu|cn)|sapsf\.(?:com|eu|cn))$/.test(host) ? { name: "SuccessFactors", wrapper: /sapUiForm|sapMInputBase|field/i, label: ".sapMLabel, label" } : null;
  let counter = 0;
  const seenRadioGroups = new Map();
  const radioMembers = new Map();
  const customContainers = new Set();
  // Web-component portals keep their inputs in open shadow roots; those are
  // searched like the page itself, and `order` keeps every control in the
  // order it appears on screen across them.
  const roots = [document];
  const order = new Map();
  let seq = 0;
  (function walk(root) {
    for (const node of root.querySelectorAll("*")) {
      order.set(node, seq++);
      if (node.shadowRoot) { roots.push(node.shadowRoot); walk(node.shadowRoot); }
    }
  })(document);
  const queryAll = (selector) => roots.flatMap((root) => Array.from(root.querySelectorAll(selector)));
  const parentOf = (node) => node.parentElement || (node.parentNode && node.parentNode.host) || null;
  const rootOf = (node) => (node.getRootNode ? node.getRootNode() : document);
  const inside = (ancestor, node) => {
    if (rootOf(ancestor) === rootOf(node) && typeof ancestor.contains === "function") return ancestor.contains(node);
    for (let current = node; current; current = parentOf(current)) if (current === ancestor) return true;
    return false;
  };
  // "姓　　名" (aligned with ideographic spaces on older portals) reads as 姓名.
  const clean = (text) => String(text || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").replace(/([㐀-鿿]) (?=[㐀-鿿])/g, "$1").trim();
  // ud__picker / atsx-date-picker: 飞书招聘日期框；.semi-datepicker / .next-date-picker / .mtd-datepicker: Semi/阿里Fusion/美团。
  const PICKER = ".ant-picker, .el-date-editor, .el-range-editor, .arco-picker, .semi-datepicker, .ivu-date-picker, .t-date-picker, .ud__picker, .ud__picker-range, .throne-biz-date-range-picker-wrapper, .atsx-date-picker, .atsx-date-picker-period-month, .next-date-picker, .next-month-picker, .next-range-picker, .mtd-datepicker";
  const DATE_PART_WORD = { 年: "year", 年份: "year", 月: "month", 月份: "month", 日: "day", YYYY: "year", MM: "month", DD: "day" };
  const GENERIC_SELECT = /(?:^|[\s_-])(?:select|selector|combo-?box|drop-?down|drop-?list)(?:$|[\s_-])/i;
  const GENERIC_SELECT_NOT = /date|time|calendar|picker|upload|checkbox|radio|selection-|cascader|autocomplete|auto-complete|option|menu/i;
  const SITE_CHROME = "header, nav, footer, [role='banner'], [role='navigation'], [role='contentinfo'], [role='menubar'], [role='toolbar'], .zp-right-container";
  const OPTION_HOLDER = "[role='radio'], [role='checkbox'], [role='option'], [role='listbox'], [role='radiogroup'], .el-radio-group, .ant-radio-group, .next-radio-group, .mtd-radio-group, .el-checkbox-group, .ant-checkbox-group, .arco-checkbox-group, .semi-checkbox-group, .next-checkbox-group, .t-checkbox-group, .mtd-checkbox-group, .el-select-dropdown, .ant-select-dropdown, .ant-select-dropdown-menu, .atsx-select-dropdown, .semi-select-option-list, .arco-select-popup, .next-menu, .mtd-dropdown-menu, .select__menu";
  // Wizard pages keep earlier steps in the DOM, hidden. Their ids from the
  // last scan would collide with this scan's and querySelector would hand
  // the value to the hidden old field — clear them on a fresh scan.
  if (!readOnly && !preserveIds) queryAll("[data-cp-fill-id]").forEach((el) => el.removeAttribute("data-cp-fill-id"));
  const assignId = (node, kindPrefix) => {
    const existing = preserveIds ? (node.getAttribute("data-cp-fill-id") || "").replace(/:\d+$/, "") : "";
    if (existing && !nodes.has(existing)) {
      nodes.set(existing, node);
      return existing;
    }
    const id = prefix + kindPrefix + counter++;
    nodes.set(id, node);
    if (!readOnly) node.setAttribute("data-cp-fill-id", id);
    return id;
  };
  const elements = queryAll(
    'input[type="text"], input[type="tel"], input[type="email"], input[type="number"], input[type="date"], input[type="month"], input[type="url"], input[type="radio"], input[role="spinbutton"], input:not([type]), .ant-select-auto-complete input[type="search"], textarea, select'
  );

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }

  // Styled radio "pills" hide the native input and show its label instead.
  function controlVisible(el) {
    if (isVisible(el)) return true;
    if (el.type !== "radio") return false;
    const label = el.closest("label") || (el.id ? rootOf(el).querySelector('label[for="' + CSS.escape(el.id) + '"]') : null) || el.nextElementSibling;
    return isVisible(label);
  }

  // A radio's own text: its wrapping label, a label[for], or the text right after it.
  function optionLabel(radio) {
    const wrap = radio.closest("label");
    if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
    const byFor = radio.id ? rootOf(radio).querySelector('label[for="' + CSS.escape(radio.id) + '"]') : null;
    if (byFor && clean(byFor.textContent)) return clean(byFor.textContent);
    for (let node = radio.nextSibling; node; node = node.nextSibling) {
      if (node.nodeType === 1 && (node.matches("input, select, textarea") || node.querySelector("input, select, textarea"))) break;
      const text = clean(node.textContent);
      if (text) return text;
    }
    return clean(radio.value);
  }

  // Text that belongs to an option (a radio's "男", a dropdown item) is never
  // the question's label.
  function isOptionText(node) {
    return !!node.closest(OPTION_HOLDER) || !!node.closest("label")?.querySelector("input, select, textarea");
  }

  // Component-library forms (Ant Design, Element, and most Chinese
  // enterprise recruiting portals are built on one of these) put the input
  // several DOM levels below its label, as a sibling deep inside a shared
  // "form item" wrapper — a plain previous-sibling walk almost never finds
  // it. Walk up looking for that wrapper, then take the first text-bearing
  // node inside it that isn't the input itself.
  // A 「必填」 validation message or a 「0/2000」 character counter sits inside the
  // same form item as the box and is not its name. (A real label stays, even
  // when the portal marks it red.)
  const MESSAGE_CLASS = /(?:^|[_\s-])(?:error|err-msg|error-msg|explain|feedback|bottombar|baritem|currentcount|counter|Input-message)(?![a-z])/i;
  const VALIDATION_TEXT = /^(?:此项|该项|本项)?必填(?:项)?(?:未填写|不能为空)?$|^(?:不能为空|格式不正确|格式错误|务必填写(?:此项|该项|本项)?|请填写此项|此项为必填)$/;
  const GENERIC_ARIA_LABEL = /^(?:radio-?group|checkbox-?group|radiogroup|group|select|combobox|listbox)$/i;
  function isValidationOrCounter(node, container) {
    const txt = clean(node.textContent);
    if (/^\d+\s*\/\s*\d+$|^\d+$/.test(txt) || VALIDATION_TEXT.test(txt)) return true;
    if (node.matches?.("label, [class*='label']")) return false;
    for (let current = node; current && current !== container; current = parentOf(current)) {
      if (MESSAGE_CLASS.test((current.className || "").toString()) || current.getAttribute?.("role") === "alert") return true;
    }
    return false;
  }

  const NON_LABEL_TOKEN = /^(?:\+?\d{1,4}|中国大陆|中国香港|中国澳门|中国台湾|至|到|~|-|—|–|\/|\d{4}[-./年]\d{1,2}(?:[-./月]\d{1,2}日?)?|invalid\s*date)$/i;
  const CONTROL_SLOT = ".ant-form-item-control, .ant-form-item-control-wrapper, .el-form-item__content, .atsx-form-item-control, .atsx-form-item-control-wrapper, .ud__form-item-control, .ud-formily-item-control, .arco-form-item-wrapper, .semi-form-field-main, .t-form__controls, .next-form-item-control, .mtd-form-item-content, [class*='form-item__control'], [class*='form-control-wrap']";
  function labelFromFormItem(el) {
    let container = parentOf(el);
    let depth = 0;
    // A dropdown's own text — its 「请选择」 placeholder, or the value it shows —
    // is never the question. 北森 zhiye puts that dropdown inside a
    // `form-item__control` that is the first "form item" wrapper met on the
    // way up, with the real title one level higher.
    const ownWidget = el.closest?.(".phoenix-select, .ant-select, .atsx-select, .atsx-date-picker-period-month, .el-select, .el-cascader, .arco-cascader, .semi-cascader, .t-cascader, .n-cascader, .next-select, .next-cascader, .mtd-select, .mtd-cascader, .ud__select__selector, .semi-select, .arco-select, .n-select, .t-select, .ivu-select, .select-input, .select__control, .sapMSelect, .sapMComboBox, [data-automation-id='selectWidget'], [data-automation-id='multiSelectContainer'], [class*='sd-Select-container'], [data-cp-generic-select]");
    // 智联教育经历 .edu-edit-ul > li：每个 li 自带 .edu-edit-title，优先读当前 li 的标题，避免爬到整个 ul 串行。
    const eduLi = el.closest?.(".edu-edit-ul > li");
    if (eduLi) {
      const eduLabel = eduLi.querySelector(".edu-edit-title, .profileLib__item-label, .profile-edit-item-label, [class*='label'], label");
      if (eduLabel && !eduLabel.contains(el) && !eduLabel.querySelector("input, select, textarea") && !ownWidget?.contains(eduLabel)) {
        const text = clean(eduLabel.textContent).replace(/([*＊])\s*[?？]$/, "$1");
        if (text && text.length < 90 && !NON_LABEL_TOKEN.test(text)) return text;
      }
    }
    // 10, not fewer: an AntD date picker with a "至今" checkbox beside it sits
    // seven wrappers below its .ant-form-item-label, 飞书招聘's date range nine.
    while (container && depth < 10) {
      const cls = (container.className || "").toString().toLowerCase();
      const isControlSlotOnly = /(?:form-item__control|form-control-wrap|ant-form-item-control|atsx-form-item-control|ud__form-item-control|arco-form-item-wrapper|semi-form-field-main|t-form__controls|el-form-item__content|next-form-item-control|mtd-form-item-content)/.test(cls) && !Array.from(container.querySelectorAll("label, [class*='label']")).some((n) => !ownWidget?.contains(n) && !el.contains?.(n));
      if (!isControlSlotOnly && (/form-item|formily-item(?![-\w])|form-group|field|form-row|input-group|form-cell|el-form|next-form-item|mtd-form-item/.test(cls) || container.hasAttribute?.("data-automation-id") && /formField/i.test(container.getAttribute("data-automation-id") || "") || portal?.wrapper.test(cls))) {
        // A label wrapping its own checkbox ("至今") belongs to that checkbox.
        const explicit = Array.from(container.querySelectorAll(portal?.label || "label, .ant-form-item-label, .atsx-form-item-label, .el-form-item__label, .semi-form-field-label, .arco-form-item-label-col, .next-form-item-label, .mtd-form-item-label, [data-automation-id*='formLabel'], [class*='label']"))
          .find((node) => !node.contains(el) && !el.contains?.(node) && !node.querySelector("input, select, textarea") && !isOptionText(node) && !ownWidget?.contains(node) && !isValidationOrCounter(node, container));
        if (explicit) {
          // 「毕业时间*?」: the 「?」 is a help icon after the required mark, not a question.
          let text = clean(explicit.textContent).replace(/([*＊])\s*[?？]$/, "$1");
          if (/[.…⋯]{1,3}[*＊]?$/.test(text)) {
            const titled = explicit.matches("[title], [data-title], [aria-label]") ? explicit : explicit.querySelector("[title], [data-title], [aria-label]");
            const fullAttr = clean(titled?.getAttribute("title") || titled?.getAttribute("aria-label") || titled?.getAttribute("data-title") || "");
            if (fullAttr && fullAttr.length < 90 && !NON_LABEL_TOKEN.test(fullAttr)) text = fullAttr;
          }
          if (text && text.length < 90 && !NON_LABEL_TOKEN.test(text)) return text;
        }
        const candidates = container.querySelectorAll("label, span, div, p");
        for (const node of candidates) {
          if (node === el || node.contains(el) || el.contains(node)) continue;
          // Skip other controls' own text: a "至今" checkbox, a range "-", or "+86" inside control wrapper.
          if (node.querySelector("input, select, textarea") || isOptionText(node) || ownWidget?.contains(node) || isValidationOrCounter(node, container)) continue;
          if (!node.matches("label, [class*='label']") && node.closest?.(CONTROL_SLOT)) continue;
          // A wrapper holding a dropdown or button (a phone box with its 「中国大陆」
          // area-code) must not lend that text as its own.
          if (node.closest?.("button, [role='button'], .phoenix-button")) continue;
          const text = node.querySelector(".phoenix-select, .phoenix-button") ? labelText(node) : clean(node.textContent);
          if (text && text.length < 60 && !NON_LABEL_TOKEN.test(text) && !/^[.…⋯]+[*＊]?$/.test(text) && /[\p{L}\p{N}]/u.test(text)) return text;
        }
      }
      container = parentOf(container);
      depth++;
    }
    return "";
  }

  // Table-layout forms (still common on older 官网 and 央国企 portals):
  // 1) Key-value grid: the label is in the cell immediately to the left (stopping at any cell holding another control);
  // 2) Horizontal matrix table (教育/工作/家庭成员横表): the label is in the column's <th> / header <tr> at the same visual column index.
  function labelFromTable(el) {
    const cell = el.closest("td, th");
    if (!cell) {
      // ARIA grid/table fallback: match [role='gridcell']/[role='cell'] to its [role='columnheader'].
      const ariaCell = el.closest("[role='gridcell'], [role='cell']");
      const ariaRow = ariaCell?.closest("[role='row']");
      const ariaTable = ariaRow?.closest("[role='table'], [role='grid']");
      if (ariaCell && ariaRow && ariaTable) {
        let prevCell = ariaCell.previousElementSibling;
        while (prevCell) {
          if (prevCell.querySelector?.("input:not([type='hidden']), select, textarea, [role='combobox']")) break;
          const txt = clean(prevCell.textContent);
          if (txt && txt.length < 40 && !NON_LABEL_TOKEN.test(txt)) return txt;
          prevCell = prevCell.previousElementSibling;
        }
        const cells = Array.from(ariaRow.querySelectorAll(":scope > [role='gridcell'], :scope > [role='cell']"));
        const colIdx = cells.indexOf(ariaCell);
        if (colIdx >= 0) {
          const headers = Array.from(ariaTable.querySelectorAll("[role='columnheader']"));
          const header = headers[colIdx];
          if (header && !header.querySelector?.("input:not([type='hidden']), select, textarea")) {
            const hText = clean(header.textContent);
            if (hText && hText.length < 40 && !NON_LABEL_TOKEN.test(hText)) return hText;
          }
        }
      }
      return "";
    }
    let prev = cell.previousElementSibling;
    while (prev) {
      if (prev.querySelector && prev.querySelector("input:not([type='hidden']), select, textarea, [role='combobox']")) break;
      const text = clean(prev.textContent);
      if (text && text.length < 40) return text;
      prev = prev.previousElementSibling;
    }
    const row = cell.parentElement;
    const table = cell.closest("table");
    if (row && table) {
      const colOf = (targetCell, tr) => {
        let col = 0;
        for (const c of Array.from(tr.children || [])) {
          if (c === targetCell) return col;
          col += Math.max(1, Number(c.colSpan) || 1);
        }
        return -1;
      };
      const cellAtCol = (tr, wantCol) => {
        let col = 0;
        for (const c of Array.from(tr.children || [])) {
          const span = Math.max(1, Number(c.colSpan) || 1);
          if (wantCol >= col && wantCol < col + span) return c;
          col += span;
        }
        return null;
      };
      const targetCol = colOf(cell, row);
      if (targetCol >= 0) {
        const theadRows = table.querySelectorAll ? Array.from(table.querySelectorAll("thead tr")) : [];
        const allRows = table.querySelectorAll ? Array.from(table.querySelectorAll("tr")) : [];
        const headerRow = theadRows[theadRows.length - 1] || (allRows[0] && allRows[0] !== row ? allRows[0] : null);
        if (headerRow && headerRow !== row) {
          const hCell = cellAtCol(headerRow, targetCol);
          if (hCell && !(hCell.querySelector && hCell.querySelector("input:not([type='hidden']), select, textarea"))) {
            const hText = clean(hCell.textContent);
            if (hText && hText.length < 40 && !NON_LABEL_TOKEN.test(hText)) return hText;
          }
        }
      }
    }
    return "";
  }

  function labelText(node) {
    const copy = node.cloneNode(true);
    copy.querySelectorAll("input, select, textarea, button, [role='combobox'], .ant-select, .el-select, .phoenix-select, .phoenix-button, [class*='sd-Select-container']").forEach((control) => control.remove());
    // A help icon after the caption (智联 hotjob's 「毕业时间*?」) is not part of it:
    // left in, the box reads as an open question and nothing fills it.
    copy.querySelectorAll("*").forEach((child) => { if (!child.children.length && /^[?？ⓘ]$/.test(clean(child.textContent))) child.remove(); });
    return clean(copy.textContent);
  }

  // "<div class=row><div class=title>姓名</div><div class=content><input>":
  // climb while the wrapper only holds this control (or a small 年/月 group)
  // and take the short text right before it.
  function labelFromSiblingRow(el) {
    let node = el;
    for (let depth = 0; node && depth < 4; depth++) {
      for (let sibling = node.previousElementSibling, hops = 0; sibling && hops < 2; sibling = sibling.previousElementSibling, hops++) {
        if (sibling.matches("input, select, textarea, button, script, style") || sibling.querySelector("input, select, textarea, button")) break;
        const text = labelText(sibling);
        // A block heading (<h3>教育经历</h3>) titles the section, not this box.
        if (text && text.length <= 30 && !NON_LABEL_TOKEN.test(text) && !VALIDATION_TEXT.test(text) && /[\p{L}\p{N}]/u.test(text)) return /^(?:H[1-6]|LEGEND)$/.test(sibling.tagName) ? "" : text;
        if (text && !NON_LABEL_TOKEN.test(text) && !VALIDATION_TEXT.test(text)) break;
      }
      const parent = parentOf(node);
      if (!parent || parent === document.body) break;
      // A radio group counts once: 海康威视's 意向工作地 row is 国内任意 / 全球任意 / 自填 plus the 自填 box.
      const controls = new Set(Array.from(parent.querySelectorAll("input:not([type='hidden']), select, textarea, [contenteditable='true'], [role='combobox'], [role='radiogroup']")).map((control) => control.type === "radio" && control.name ? "radio:" + control.name : control));
      if (controls.size > 3) break;
      node = parent;
    }
    return "";
  }

  // Strict allow-list semantic inference from data-testid / data-automation-id / data-field / name
  // ONLY when visual labels are absent or truncated ("…"), strictly scoped to the control or its
  // single-control wrapper so sibling fields never cross-contaminate.
  const ATTR_LABEL_HINTS = [
    [/linkedin/i, "LinkedIn"],
    [/github/i, "GitHub"],
    [/portfolio|personal[_-]?website|homepage/i, "个人主页"],
    [/school|university|college|institution/i, "学校名称"],
    [/major|field[_-]?of[_-]?study|discipline/i, "专业名称"],
    [/degree|education[_-]?level/i, "学历"],
    [/\bgpa\b|grade[_-]?point/i, "GPA"],
    [/company|employer|organi[sz]ation/i, "公司名称"],
    [/job[_-]?title|position|role[_-]?title/i, "职位名称"],
    [/department|faculty/i, "部门"],
    [/project[_-]?(?:name|title)/i, "项目名称"],
    [/paper[_-]?(?:name|title)|publication[_-]?title/i, "论文名称"],
    [/journal|conference|venue|publisher/i, "所属期刊"],
    [/author[_-]?(?:order|rank)/i, "作者顺序"],
    [/certificat(?:e|ion)[_-]?(?:name|title)/i, "证书名称"],
    [/issuing[_-]?org|issuer|authority/i, "颁发机构"],
    [/start[_-]?date|from[_-]?date/i, "开始时间"],
    [/end[_-]?date|to[_-]?date|graduation[_-]?date/i, "结束时间"],
    [/email/i, "邮箱"],
    [/phone|mobile|tel(?:ephone)?/i, "手机号"],
    [/full[_-]?name|legal[_-]?name|candidate[_-]?name/i, "姓名"],
    [/gender|sex/i, "性别"],
    [/birth[_-]?date|date[_-]?of[_-]?birth|\bdob\b/i, "出生日期"],
    [/current[_-]?city|location|city/i, "所在城市"],
    [/expected[_-]?salary|desired[_-]?salary/i, "期望薪资"],
    [/current[_-]?salary/i, "目前薪资"],
    [/self[_-]?(?:intro|eval|summary)|about[_-]?me/i, "自我评价"],
  ];
  const CONTROL_COUNT_SEL = "input:not([type='hidden']):not(.atsx-date-picker-period-hidden-input), select, textarea, [contenteditable='true'], [role='combobox'], [role='radiogroup']";
  function inferLabelFromContext(el) {
    const resolveAriaBy = (node) => {
      const ids = node?.getAttribute?.("aria-labelledby");
      if (!ids) return "";
      const text = clean(ids.split(/\s+/).map((id) => rootOf(el).getElementById?.(id) || document.getElementById(id)).filter((ref) => ref && ref !== el && !ref.contains(el) && !isOptionText(ref)).map(labelText).filter(Boolean).join(" "));
      return text && text.length < 80 && !NON_LABEL_TOKEN.test(text) && !/^[.…⋯]+[*＊]?$/.test(text) ? text : "";
    };
    const isSingleControlWrap = (node) => {
      if (!node || node === document.body) return false;
      const controls = Array.from(node.querySelectorAll(CONTROL_COUNT_SEL)).filter((c) => !c.closest?.(".resumeEditForm-hiddenField"));
      return controls.length > 0 && controls.length <= 2;
    };
    // 1. Check aria-labelledby / non-generic aria-label / title on immediate single-control ancestors.
    let cur = parentOf(el);
    for (let d = 0; cur && cur !== document.body && d < 4; d++, cur = parentOf(cur)) {
      if (!isSingleControlWrap(cur)) break;
      const fromBy = resolveAriaBy(cur);
      if (fromBy) return fromBy;
      const aria = clean(cur.getAttribute?.("aria-label"));
      if (aria && aria.length < 60 && !GENERIC_ARIA_LABEL.test(aria) && !NON_LABEL_TOKEN.test(aria) && !/^[.…⋯]+[*＊]?$/.test(aria)) return aria;
    }
    // 2. Check unambiguous semantic attributes (data-testid / data-automation-id / data-field / name) on el or single-control parent.
    const attrTokens = [];
    const pushAttrs = (node) => {
      if (!node?.getAttribute) return;
      for (const attr of ["data-testid", "data-automation-id", "data-field", "data-field-key", "data-name", "name"]) {
        const val = clean(node.getAttribute(attr));
        if (val && !/^(?:id|input|field|value|text|select|formControlChangeFlag)$/i.test(val)) attrTokens.push(val);
      }
    };
    pushAttrs(el);
    cur = parentOf(el);
    for (let d = 0; cur && cur !== document.body && d < 3; d++, cur = parentOf(cur)) {
      if (!isSingleControlWrap(cur)) break;
      pushAttrs(cur);
    }
    const tokenStr = attrTokens.join(" ");
    // 「emergencyContactPhone」 is someone else's phone: no label from it, so the box stays 他人信息 / 手填.
    // Plain 「contactPhone / contactMobile / contact_tel」 is the applicant's own phone on many Chinese ATS forms.
    const isThirdPartyToken = /emergency|family|parent|father|mother|spouse|guardian|referr|relative|sibling|kin\b|urgent|friend|colleague|contact[_-]?(?:person|name|man|user)/i.test(tokenStr);
    if (tokenStr && !isThirdPartyToken) {
      for (const [re, mapped] of ATTR_LABEL_HINTS) {
        if (re.test(tokenStr)) return mapped;
      }
    }
    const autoAttr = clean(el.getAttribute?.("autocomplete") || "");
    if (!isThirdPartyToken && /^(?:(?:billing|shipping|home|mobile)\s+)?tel(?:-national)?$/i.test(autoAttr)) {
      return "手机号";
    }
    if (el.tagName === "INPUT" && String(el.type || "").toLowerCase() === "tel" && !isThirdPartyToken && !/otp|captcha|code|verify|pass|landline|fax|ext|area/i.test(tokenStr)) {
      return "手机号";
    }
    // 3. Concrete placeholder carrying explicit field noun (e.g. "请选择语言" / "请输入内推码").
    const ph = clean(el.getAttribute("placeholder") || el.getAttribute("data-placeholder") || el.querySelector?.("input")?.getAttribute("placeholder") || "");
    if (ph && !/^(?:请|点击)?(?:选择|选取|输入|填写|搜索)|^(?:select|choose|enter|search|yyyy|mm|dd|请输入内容|请填写内容|请简要描述|简要描述相关内容)$/i.test(ph)) {
      // keep explicit placeholder handling below for concrete "请选择X" / "请输入X"
    }
    const concretePh = /^(?:请|点击)?(?:选择|选取|输入|填写)(.+)$/.exec(ph)?.[1]?.replace(/[（(][^）)]*[）)]/g, "").trim() || "";
    if (concretePh && concretePh.length >= 2 && concretePh.length <= 16 && !/^(?:内容|信息|选项|此处|这里|日期|时间)$/.test(concretePh) && !NON_LABEL_TOKEN.test(concretePh) && !SEARCH_BOX_SCAN.test(ph)) {
      return concretePh;
    }
    // 4. Lone control (e.g. single textarea or input) directly under a titled container (e.g. 自我评价 / 论文发表).
    cur = parentOf(el);
    for (let d = 0; cur && cur !== document.body && d < 4; d++, cur = parentOf(cur)) {
      const controls = Array.from(cur.querySelectorAll(CONTROL_COUNT_SEL)).filter((c) => !c.closest?.(".resumeEditForm-hiddenField"));
      if (controls.length !== 1) break;
      const heading = cur.querySelector(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > legend, :scope > [class*='title'], :scope > [class*='Title'], :scope > [class*='label'], :scope > [class*='Label']");
      if (heading && !heading.contains(el) && !heading.querySelector("input, select, textarea")) {
        const hText = labelText(heading);
        if (hText && hText.length >= 2 && hText.length <= 40 && !NON_LABEL_TOKEN.test(hText) && !VALIDATION_TEXT.test(hText) && !NAV_HEADING_NOISE.test(hText)) return hText;
      }
    }
    return "";
  }
  const SEARCH_BOX_SCAN = /搜索|查询|关键词|关键字|search|keyword/i;

  function labelFor(el) {
    // React Aria / HeroUI date pickers show 年/月/日 segments; the only real
    // <input type=date> is an unlabeled twin hidden beside them (for browser
    // autofill). The visible group's aria-label ("请选择开始时间") names it.
    if (el.type === "date" && !el.getAttribute("aria-label")) {
      const twin = el.closest("[data-testid='hidden-dateinput-container']");
      const group = twin?.parentElement?.querySelector("[role='group'][aria-label]");
      const named = clean(group?.getAttribute("aria-label")).replace(/^请(?:选择|输入|填写)?/, "");
      if (named) return named;
    }
    if (el.id) {
      const byFor = rootOf(el).querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (byFor && labelText(byFor)) return labelText(byFor);
    }
    // Moka 的输入框外面就是一个 <label>，里面写的是选中的值，不是题目。
    const wrapping = el.closest("label");
    if (wrapping && !/sd-Input-container/.test(wrapping.className || "") && labelText(wrapping)) return labelText(wrapping);
    const ariaLabel = clean(el.getAttribute("aria-label"));
    if (ariaLabel && !GENERIC_ARIA_LABEL.test(ariaLabel)) return ariaLabel;
    const ariaLabelledby = el.getAttribute("aria-labelledby");
    if (ariaLabelledby) {
      const text = clean(ariaLabelledby.split(/\s+/).map((id) => rootOf(el).getElementById?.(id) || document.getElementById(id)).filter((node) => node && node !== el).map(labelText).filter(Boolean).join(" "));
      if (text) return text;
    }
    const fromFormItem = labelFromFormItem(el);
    // 飞书招聘 tags every box (or its form item) with its field's name; it wins over a
    // caption that is only 「…」 (a long one cut short, as 网申样本 store them).
    const fieldName = clean(el.getAttribute("data-form-field-i18n-name") || el.closest("[data-form-field-i18n-name]")?.getAttribute("data-form-field-i18n-name"));
    const isEllipsis = (s) => /^[.…⋯]+[*＊]?$/.test(s || "");
    if (fromFormItem && !isEllipsis(fromFormItem)) return fromFormItem;
    if (fieldName) return fieldName;
    const fromTable = labelFromTable(el);
    if (fromTable && !isEllipsis(fromTable)) return fromTable;
    const fromRow = labelFromSiblingRow(el);
    // "基本信息" above a box whose placeholder says 姓名: the placeholder is the label.
    const placeholder = clean(el.getAttribute("placeholder") || el.getAttribute("data-placeholder"));
    if (fromRow && !isEllipsis(fromRow) && !(SECTION_HEADING.test(fromRow) && placeholder && !/^请(?:输入|选择|填写)?$/.test(placeholder))) return fromRow;
    let node = el.previousElementSibling;
    let hops = 0;
    while (node && hops < 3) {
      // Another control's text (a 年 dropdown before a 月 one) is not this label.
      if (node.matches("input, select, textarea, button") || node.querySelector("input, select, textarea")) break;
      const text = clean(node.textContent);
      if (text && !NON_LABEL_TOKEN.test(text) && !VALIDATION_TEXT.test(text) && !isEllipsis(text)) return text.slice(0, 60);
      node = node.previousElementSibling;
      hops++;
    }
    const inferred = inferLabelFromContext(el);
    if (inferred) return inferred;
    return fromFormItem && !isEllipsis(fromFormItem) ? fromFormItem : "";
  }

  // Text right after a control in its own cell or form item — where older
  // portals print "格式：2026-07-01" or "如 2020.09" — for date formatting.
  function hintFor(el) {
    const bits = [];
    for (let node = el.nextSibling; node && bits.join(" ").length < 60; node = node.nextSibling) {
      if (node.nodeType === 1 && (node.matches("input, select, textarea, button") || node.querySelector("input, select, textarea"))) break;
      const text = clean(node.textContent);
      if (text) bits.push(text);
    }
    const extra = el.closest(".ant-form-item")?.querySelector(".ant-form-item-extra");
    if (extra) bits.push(clean(extra.textContent));
    return bits.join(" ").slice(0, 80);
  }

  // Repeated blocks (教育经历 ×2, 实习经历 ×3…) reuse the same "学校"/"开始时间"
  // labels; the nearest block heading tells the matcher which list and, for
  // "本科阶段"/"硕士阶段" style headings, which row. Sibling blocks that contain
  // their own inputs are skipped so row two never inherits row one's heading.
  // 家庭成员 / 紧急联系人 headings matter as much: those fields are about
  // someone else and must never receive the applicant's own details.
  const SECTION_HEADING = /基本信息|个人信息|联系方式|求职意向|开放题|问答|补充信息|其他信息|其它信息|附加信息|自我评价|教育|高等教育|学习经历|本科|硕士|研究生|博士|大专|专科|实习|校外实习|工作经历|工作经验|专业经验|实践经历|社会实践|过往经历|从业经历|职业经历|项目|课题|获奖|荣誉|奖项|奖励|校园活动|校园经历|校内经历|在校经历|任职经历|组织经历|校内任职|校内实践|在校实践|学生会|社团经历|社团活动|学生工作|学生干部|语言能力|外语能力|专业技能|技能特长|资格证书|证书情况|获得证书|职业证书|技能证书|职业资格|培训经历|论文|专著|著作|出版物|学术成果|科研成果|发明成果|专利|作品集|作品展示|家庭成员|家庭情况|家庭信息|家庭关系|家庭主要成员|主要家庭成员|紧急联系人|联系人信息|推荐人|证明人|社会关系|亲属|第\s*[一二三四五六七八九十\d]+\s*段|(?<![\u4e00-\u9fa5/／])(?:证书|技能)(?![\u4e00-\u9fa5])|personal information|contact information|questions|education|academic|internship|employment|work experience|project|award|honou?r|publications?|papers?|patents?|certifications?|certificates?|licenses?|emergency contact|family members?|family information|referees?|references/i;
  // Site navigation bars ("公司简介荣誉资质企业文化…") are not section headings.
  const NAV_HEADING_NOISE = /公司简介|企业文化|招贤纳士|联系我们|关于我们|合作伙伴|研发实力|隐私政策|用户协议/;
  // A header row holding the title, a one-line description and an 「添加」
  // link reads too long as a whole; its title element is the heading.
  // "项目职务" / "单位名称" beside its box is the box's caption, not a module title.
  const CAPTION_LIKE = /(?:名称|职务|职位|角色|时间|日期|描述|内容|地点|类别|级别|排名|单位|方向|类型|专业|电话|邮箱|链接|网址)[*＊?？：:\s]*$|^是否|[?？]/;
  // …except module titles that end like a caption (上海微电子's 「在校职务」).
  const CAPTION_TITLE = /^(?:在校职务|校内职务|学生职务|毕业论文\/设计\/作品|毕业论文|课题项目经验|在校实践)$/;
  const GUIDANCE_HEADING = /请填写|填写.{0,12}(?:经历|信息|情况|内容)|若有|如有|必填信息集|何时在何刊物|添加新的|按时间|从最高学历/;
  const isHeadingText = (text) => {
    if (!text || NAV_HEADING_NOISE.test(text)) return false;
    if (CAPTION_TITLE.test(text)) return true;
    const maxLen = GUIDANCE_HEADING.test(text) ? 64 : 32;
    return text.length <= maxLen && SECTION_HEADING.test(text) && !CAPTION_LIKE.test(text);
  };
  // 海康威视's title carries a 「必填」 badge and a long tip inside itself
  // ("教育经历 必填 从最高学历开始…"); its own text nodes are the title.
  const directText = (el) => clean(Array.from(el.childNodes).filter((child) => child.nodeType === 3).map((child) => child.textContent).join(" "));
  function headerTitle(node, text) {
    if (!text || text.length > 200) return "";
    const isTitle = isHeadingText;
    const titles = Array.from(node.querySelectorAll("h1, h2, h3, h4, h5, h6, strong, b, [class*='title'], [class*='Title'], [class*='name'], [class*='head']"));
    const cleanHeading = (el) => {
      if (typeof el.cloneNode !== "function") return clean(el.textContent);
      const copy = el.cloneNode(true);
      copy.querySelectorAll("button, [role='button'], [data-automation-id*='DELETE' i], [data-automation-id*='EDIT' i], [data-automation-id*='ADD' i]").forEach((b) => b.remove());
      return clean(copy.textContent).replace(/\s*[+＋]?\s*(?:删除|移除|编辑|修改|添加|新增|remove|delete|edit|add)\s*$/i, "").trim();
    };
    return titles.map(cleanHeading).find(isTitle) || titles.map(directText).find(isTitle) || "";
  }
  // Entries the site already saved in this module, shown as text cards next
  // to the one empty form (portals that take one 经历 / 证书 / 语言 at a time).
  // Same walk as sectionFor, but it stops at the module's own heading, so
  // other modules and the page header never count; no heading, no entries.
  const ACTION_ONLY = /^(?:[+＋]?\s*(?:编辑|删除|修改|保存|取消|添加|新增|收起|展开|删除本条记录|删除此条|上移|下移|edit|delete|remove|save|cancel|add)\s*)+$/i;
  function savedEntriesFor(el, captions) {
    const entries = [];
    const look = (sibling) => {
      if (sibling.matches("input, select, textarea, button, label, script, style") || sibling.querySelector("input, select, textarea")) return "";
      // A dropdown's hidden option list is not something the site saved.
      if (sibling.hidden || sibling.matches("[role='listbox'], [role='option'], [role='menu'], [role='tooltip'], [aria-hidden='true'], datalist, template") || !isVisible(sibling)) return "";
      const text = clean(sibling.textContent);
      // A form item's own caption ("证书名称") is neither a heading nor an entry.
      if (!text || captions.has(text.replace(/[*＊：:]/g, ""))) return "";
      if (isHeadingText(text) || headerTitle(sibling, text)) return "heading";
      // Only a saved entry carries its own 编辑 / 删除: that tells it apart
      // from a module's description or tips (disabled empty icons are excluded).
      const activeEditIcon = Array.from(sibling.querySelectorAll("[class*='edit' i], [class*='delete' i], [class*='remove' i], [title*='编辑'], [title*='删除'], [aria-label*='编辑'], [aria-label*='删除'], [aria-label*='edit' i], [aria-label*='delete' i]"))
        .some((icon) => !icon.disabled && icon.getAttribute("aria-disabled") !== "true" && !/disabled/i.test(icon.className || ""));
      const editable = /编辑|删除|修改|edit|delete|remove/i.test(text) || activeEditIcon;
      const data = text.replace(/删除本条记录|删除此条|编辑|删除|修改|上移|下移/g, " ").replace(/\s+/g, " ").trim();
      if (editable && data.length >= 2 && text.length <= 400 && !ACTION_ONLY.test(text)) entries.push(data);
      return "";
    };
    let node = el;
    for (let depth = 0; node && node !== document.body && depth < 12; depth++, node = parentOf(node)) {
      let heading = false;
      for (let sibling = node.previousElementSibling, scanned = 0; sibling && scanned < 40; sibling = sibling.previousElementSibling, scanned++) {
        if (look(sibling) === "heading") { heading = true; break; }
      }
      // Some portals list the saved ones below the form, up to the next module.
      for (let sibling = node.nextElementSibling, scanned = 0; sibling && scanned < 40; sibling = sibling.nextElementSibling, scanned++) {
        if (look(sibling) === "heading") break;
      }
      if (heading) return entries;
    }
    return [];
  }
  const FORM_ITEM_LABEL_WRAP = ".form-item__title, .ant-form-item-label, .atsx-form-item-label, .el-form-item__label, .semi-form-field-label, .arco-form-item-label-col, .t-form__label, .ud__form-item-label, .ud-formily-item-label";
  function sectionFor(el) {
    let node = el;
    let depth = 0;
    // 20: 飞书招聘's 教育经历 box sits 17 wrappers below its module title.
    while (node && node !== document.body && depth < 20) {
      let sibling = node.previousElementSibling;
      let textHops = 0;
      let scanned = 0;
      // Sibling field rows don't count toward the hop budget: a heading can
      // sit above eight form items in the same block.
      // Moka section headers may carry an inline 「添加」 button inside the same header row.
      const stripSectionTail = (s) => String(s || "").replace(/\s*[+＋]?\s*(?:删除|移除|编辑|修改|添加|新增|remove|delete|edit|add)\s*$/i, "").trim();
      const isSavedCardNode = (el, text) => {
        if (!el || !text || el.matches("h1, h2, h3, h4, h5, h6") || el.querySelector("h1, h2, h3, h4, h5, h6")) return false;
        if (/(?:19|20)\d{2}\s*[-./年]\s*\d{1,2}\s*[-–—~至到]\s*(?:(?:19|20)\d{2}\s*[-./年]\s*\d{1,2}|至今|现在|目前|present|current)/i.test(text)) return true;
        return /[|｜]/.test(text) && /(?:编辑|删除|移除|修改|\bedit\b|\bdelete\b|\bremove\b)/i.test(text) && !/必填|选填|请填写|从最高学历|按时间/.test(text);
      };
      while (sibling && textHops < 4 && scanned < 40) {
        if (!sibling.matches("input, select, textarea, button, label, .edu-edit-tip, .wanna-title__list") && !sibling.matches(FORM_ITEM_LABEL_WRAP) && !sibling.querySelector("input, select, textarea, .ivu-select, .ant-select, .el-select, .phoenix-select, .select-input, [class*='sd-Select-container']")) {
          const rawText = clean(sibling.textContent);
          if (isSavedCardNode(sibling, rawText)) {
            sibling = sibling.previousElementSibling;
            scanned++;
            continue;
          }
          if (isHeadingText(rawText)) return stripSectionTail(rawText);
          const title = stripSectionTail(headerTitle(sibling, rawText));
          if (title) return title;
          const stripped = stripSectionTail(rawText);
          if (stripped && stripped !== rawText && stripped.length <= 16 && isHeadingText(stripped)) return stripped;
          if (rawText) textHops++;
        }
        sibling = sibling.previousElementSibling;
        scanned++;
      }
      node = parentOf(node);
      depth++;
    }
    return "";
  }

  function commonAncestor(list) {
    let node = parentOf(list[0]);
    while (node && !list.every((item) => inside(node, item))) node = parentOf(node);
    return node || list[0];
  }

  // 性别/政治面貌/是否服从调剂 are radio groups far more often than <select>s
  // on Chinese 网申 forms. One entry per group, options = each radio's own
  // label, filled later by clicking the matching one. Component libraries
  // (Ant Design's Radio.Group) often leave the inputs without a name: those
  // are grouped by their radio-group wrapper instead.
  function radioGroup(el) {
    const name = el.getAttribute("name");
    const box = el.closest("[role='radiogroup'], .ant-radio-group, .el-radio-group, .ivu-radio-group, .arco-radio-group, .t-radio-group, [class*='radio-group'], [class*='radioGroup'], [class*='RadioGroup']");
    const scope = name ? (el.form || rootOf(el)) : box;
    if (!scope) return null;
    if (!seenRadioGroups.has(scope)) seenRadioGroups.set(scope, new Set());
    if (seenRadioGroups.get(scope).has(name || "")) return null;
    seenRadioGroups.get(scope).add(name || "");
    const radios = Array.from(scope.querySelectorAll('input[type="radio"]')).filter((r) => (name ? r.getAttribute("name") === name : !r.getAttribute("name")) && controlVisible(r));
    if (!radios.length) return null;
    const options = radios.map(optionLabel);
    if (options.filter(Boolean).length < 2) return null;
    let label = "";
    const group = box || radios[0].closest("[role='radiogroup']");
    const labelledBy = group?.getAttribute("aria-labelledby");
    if (labelledBy) label = clean(labelledBy.split(/\s+/).map((id) => rootOf(group).getElementById?.(id) || document.getElementById(id)).filter((node) => node && !inside(group, node)).map(labelText).join(" "));
    const groupAria = clean(group?.getAttribute("aria-label"));
    if (!label && groupAria && !GENERIC_ARIA_LABEL.test(groupAria)) label = groupAria;
    // The group's own label: the shared form item, or the text before the first radio.
    if (!label) label = labelFromFormItem(radios[0]) || labelFromTable(radios[0]);
    if (!label) {
      const legend = radios[0].closest("fieldset")?.querySelector("legend") || radios[0].closest("div, td, li")?.querySelector("legend");
      if (legend) label = clean(legend.textContent);
    }
    // A caption sitting beside the options in the same row ("是否学生干部* ○是 ○否").
    if (!label) {
      const box = commonAncestor(radios);
      const lead = Array.from(box.children || []).find((child) => !radios.some((radio) => inside(child, radio)) && clean(child.textContent));
      if (lead && clean(lead.textContent).length <= 40) label = clean(lead.textContent);
    }
    if (!label) label = labelFromSiblingRow(commonAncestor(radios));
    return { radios, options, label, hasValue: radios.some((r) => r.checked) };
  }

  // What a component-library dropdown currently shows. Element Plus 2.x puts
  // the chosen label in its (no longer transparent) placeholder; Element UI
  // and cascaders in a read-only input; a plain listbox button in its text.
  const PLACEHOLDER_EXACT_RE = /^(?:[-—–_./\\*·•\s]+|n\/?a|null|undefined|none|nil|tbd|暂无|暂未填写|暂未选择|未填写|未填|未选择|未选|未知|不限|全部|无数据|无选项|无匹配|无结果|待填写|待选择|待完善|待补充|待定|空|请选择|请填写|请输入|请选取|请搜索|请勾选|选择|选取|输入|填写|搜索|勾选|点选|select|choose|pick|search|enter|input|type|invalid\s*date|nan|0{4}[-/.]0{1,2}[-/.]0{1,2}(?:[t\s]0{1,2}:0{1,2}(?::0{1,2})?)?|1900[-/.]0?1[-/.]0?1|1970[-/.]0?1[-/.]0?1|yyyy[-/.]mm(?:[-/.]dd)?|mm[-/.]dd[-/.]yyyy|年\s*[-/]\s*月(?:\s*[-/]\s*日)?)$/i;
  const PLACEHOLDER_PREFIX_RE = /^(?:[-—–\s]*(?:请|点击|點擊|先|麻煩|麻烦)\s*(?:先|您|点击|點擊)?\s*(?:选择|选取|選擇|选填|输入|輸入|填写|填寫|搜索|勾选|点选|上传|完善|补充|提供|指定)|(?:输入|填写)(?:您的|工作|公司|单位|学校|专业|姓名|名称|部门|职位|岗位|内容|信息|文字|关键词|关键字|证明人)|(?:选择|选取|输入|填写|搜索|勾选|点选)\s*(?:一项|选项|内容|这里|此处|关键词|关键字|\.{2,}|…)|[-—–\s]*please\s+(?:select|choose|pick|enter|input|type|fill|search|specify|provide)\b|[-—–\s]*(?:select|choose|pick)\s*(?:an?\b|one\b|your\b|the\b|option\b|item\b|from\b|\.{2,}|…)|search(?:\s*\.{2,}|\s*…|\s+here$)|(?:enter|input|type)\s+(?:here\b|your\b|an?\b|text\b|\.{2,}|…))|^(?:此项|该项|本项)?必填|未填写$|不能为空$|^(?:this field is )?required\b/i;
  const isPlaceholderVal = (value) => {
    const raw = String(value ?? "").normalize("NFKC").trim();
    if (!raw) return true;
    const stripped = raw.replace(/^[「“"'(\[（【\s]+|[」”"')\]）】\s。！!？?]+$/g, "").trim();
    if (!stripped) return true;
    return PLACEHOLDER_EXACT_RE.test(raw) || PLACEHOLDER_EXACT_RE.test(stripped) || PLACEHOLDER_PREFIX_RE.test(raw) || PLACEHOLDER_PREFIX_RE.test(stripped);
  };
  const PLACEHOLDER_TEXT = { test: isPlaceholderVal };
  function ownText(node) {
    if (typeof node.cloneNode !== "function") return "";
    const copy = node.cloneNode(true);
    copy.querySelectorAll("[role='listbox'], [role='option'], [hidden], [aria-hidden='true'], ul, ol, svg, i, style, [class*='placeholder']:not(.el-select__placeholder), .el-select__placeholder.is-transparent, .el-select-dropdown, .el-popper, .ant-select-dropdown, [class*='dropdown__empty'], [class*='dropdown-empty'], [style*='display: none'], [style*='display:none']").forEach((child) => child.remove());
    const text = clean(copy.textContent);
    // A list's empty note left in the box (「无数据」「No data」) is no choice.
    return /^(?:暂无|无|没有)(?:数据|匹配(?:数据|项|结果)?|搜索结果|结果)$|^no\s*(?:data|matching\s*data|results?|options?)$/i.test(text) ? "" : text;
  }
  function selectedText(container) {
    // Multi-select tag lists: join all selected tags cleanly.
    const multiTags = typeof container.querySelectorAll === "function"
      ? Array.from(container.querySelectorAll(".ant-select-multiple .ant-select-selection-item-content, .ant-select-multiple .ant-select-selection-item, .atsx-select-multiple .atsx-select-selection-item, .el-select__tags .el-select__tags-text, .semi-select-multiple .semi-tag-content, .arco-select-view-multiple .arco-tag-content, .next-select-multiple .next-tag-body, .mtd-select-multiple .mtd-tag-text, .select__multi-value__label, .phoenix-select__tag, .phoenix-select__multiTag, .phoenix-select__content > li:not(.phoenix-select__inputWrapper), .ud__select__tag")).map((n) => clean(n.textContent)).filter((t) => t && !PLACEHOLDER_TEXT.test(t))
      : [];
    if (multiTags.length) return [...new Set(multiTags)].join("、");
    const primaryShown = container.querySelector(".ant-select-selection-item, .atsx-select-selection-item, .ant-select-selection-selected-value, .atsx-select-selection-selected-value, .sd-Select-singleValue, [class*='singleValue'], .ud__select__selector__selectItem, .ud__select__tag, .phoenix-select__tipEle, .semi-select-selection-text, .arco-select-view-value, .n-base-selection-input__content, .n-base-selection-tag-wrapper, .t-select__single, .next-select-values em, .next-select-values, .mtd-select-tags-text, .select__single-value, .select-input__item, .sapMSelectListItemText, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__placeholder):not(.el-select__input-wrapper), .el-select__placeholder:not(.is-transparent), .el-select__tags-text, .el-cascader__tags, .select2-selection__rendered, .chosen-single span");
    // Some portals print their prompt ("输入工作单位名称") where the choice goes.
    if (primaryShown) {
      const val = clean(primaryShown.textContent || primaryShown.getAttribute?.("title"));
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const rendered = container.querySelector(".ant-select-selection__rendered");
    if (rendered) {
      const val = ownText(rendered);
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const ariaSel = container.querySelector("[aria-selected='true']:not([role='option'])");
    if (ariaSel) {
      const val = clean(ariaSel.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const titleSpan = container.querySelector("span[title]:not([class*='clear']):not([class*='arrow']):not([aria-hidden='true'])");
    if (titleSpan && !titleSpan.closest?.("[role='listbox'], [role='option'], ul, ol")) {
      const val = clean(titleSpan.getAttribute("title") || titleSpan.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val) && !/^(?:clear|close|remove|delete|清除|清空|关闭|删除|取消)$/i.test(val)) return val;
    }
    // Element UI and cascaders show the choice in a read-only input; Arco,
    // Semi or Fusion keep the input for searching and show it as text.
    const input = container.matches("input") ? container : container.querySelector("input:not([type='hidden'])");
    if (input && clean(input.value) && !PLACEHOLDER_TEXT.test(clean(input.value))) return clean(input.value);
    if (container.matches("input")) return "";
    const text = ownText(container);
    return !/[\p{L}\p{N}]/u.test(text) || PLACEHOLDER_TEXT.test(text) || text === clean(container.getAttribute("placeholder")) || text === clean(input?.getAttribute("placeholder")) ? "" : text;
  }

  // 选过之后占位字没了，年 / 月 看它在这一行里排第几个。
  function sdDatePart(container) {
    const row = container.closest?.("[class*='month-range-select'], [class*='date_info']");
    if (!row) return undefined;
    const boxes = Array.from(row.querySelectorAll("[class*='sd-Select-container']"));
    if (boxes.length !== 2 && boxes.length !== 4) return undefined;
    return boxes.indexOf(container) % 2 ? "month" : "year";
  }

  // Component-library dropdowns: a div that only becomes a list when
  // clicked (Ant Design .ant-select, Element .el-select, cascaders, and
  // anything using the ARIA combobox/listbox pattern). No options are read
  // here — the fill step opens each one and picks the closest match.
  // [class*='sd-Select-container']: Moka 自研组件（性别、学历、学校、以及年 / 月各一个的时间框），文字写进它的输入框只是在搜索，点选了才算数。
  // .ud__select__selector：飞书可搜索的下拉（所在地点、家乡），输入框是 type=search，不写这条就整个扫不到。
  const customSelectors = ".ant-select, .atsx-select, .el-select, .el-cascader, .arco-cascader, .semi-cascader, .t-cascader, .n-cascader, .next-select, .next-cascader, .mtd-select, .mtd-cascader, .phoenix-select, .ud__select__selector, .semi-select, .arco-select, .n-select, .t-select, .ivu-select, .select-input, .layui-form-select, .select2-container, .chosen-container, .mini-buttonedit, .mini-combobox, .select__control, .sapMSelect, .sapMComboBox, [data-uxi-widget-type='multiselect'], [data-automation-id='selectWidget'], [data-automation-id='multiSelectContainer'], [class*='sd-Select-container'], [role='combobox']:not(input):not(select), input[role='combobox'][readonly], input[aria-haspopup='listbox'], button[aria-haspopup='listbox'], [role='button'][aria-haspopup='listbox']";
  queryAll(customSelectors).forEach((el) => {
    // Element Plus date inputs are read-only comboboxes too; they're typed into.
    // A language switcher or site search in the page header is not the form.
    if (el.closest(PICKER) || el.closest(SITE_CHROME)) return;
    const container = el.closest(".ant-select, .atsx-select, .el-select, .el-cascader, .arco-cascader, .semi-cascader, .t-cascader, .n-cascader, .next-select, .next-cascader, .mtd-select, .mtd-cascader, .ud__select__selector, .phoenix-select, .semi-select, .arco-select, .n-select, .t-select, .ivu-select, .select-input, .layui-form-select, .select2-container, .chosen-container, .mini-buttonedit, .mini-combobox, .select__control, .sapMSelect, .sapMComboBox, [data-uxi-widget-type='multiselect'], [data-automation-id='selectWidget'], [data-automation-id='multiSelectContainer'], [class*='sd-Select-container']") || el;
    // An AutoComplete accepts free text: its input is filled like any other.
    if (customContainers.has(container) || container.classList.contains("ant-select-auto-complete") || container.classList.contains("atsx-select-auto-complete")) return;
    if (!isVisible(container)) return;
    if (container.classList.contains("ant-select-disabled") || container.classList.contains("atsx-select-disabled") || container.classList.contains("is-disabled") || container.classList.contains("phoenix-select--disabled") || container.classList.contains("next-disabled") || container.classList.contains("mtd-select-disabled") || /sd-Input-disabled/.test(container.className || "") || container.getAttribute("aria-disabled") === "true" || container.disabled) return;
    const multiple = container.classList.contains("ant-select-multiple") || container.classList.contains("atsx-select-multiple") || container.classList.contains("el-select--multiple") || container.classList.contains("semi-select-multiple") || container.classList.contains("arco-select-view-multiple") || container.classList.contains("n-base-selection--multiple") || container.classList.contains("next-select-multiple") || container.classList.contains("mtd-select-multiple") || container.classList.contains("phoenix-select--multiple") || container.classList.contains("phoenix-select--multi") || ((container.classList.contains("t-select__wrap") || container.classList.contains("t-select")) && container.classList.contains("is-multiple")) || container.getAttribute("aria-multiselectable") === "true" || container.getAttribute("data-uxi-widget-type") === "multiselect" || container.getAttribute("data-automation-id") === "multiSelectContainer" || !!container.querySelector(".el-select__tags, .el-cascader__tags, .phoenix-select__tag, .n-base-selection--multiple, .semi-select-multiple, .arco-select-view-multiple, .t-select__wrap.is-multiple, .next-select-multiple, .select__value-container--is-multi") || container.classList.contains("phoenix-select--exsitMultiValue") || container.classList.contains("phoenix-select--showCountTag");
    const innerInput = container.matches("input") ? container : container.querySelector("input:not([type='hidden'])");
    const id = assignId(container, "s");
    customContainers.add(container);
    if (multiple) {
      if (!lightweight) {
        results.push({
          id,
          tag: "multi-select",
          type: "",
          label: labelFor(innerInput || container) || labelFor(container),
          placeholder: clean((innerInput && innerInput.getAttribute("placeholder")) || (container.querySelector(".ant-select-selection-placeholder, .el-select__placeholder, .semi-select-selection-placeholder, .arco-select-view-placeholder, .next-select-placeholder, .select__placeholder") || {}).textContent || ""),
          name: (innerInput && innerInput.getAttribute("name")) || container.id || "",
          section: sectionFor(container),
          hasValue: !!selectedText(container) || !!container.querySelector(".ant-select-selection-item, .el-tag, .semi-tag, .arco-tag, .next-tag, .mtd-tag, .select__multi-value, .phoenix-select__tag"),
          multiple: true,
        });
      }
      return;
    }
    results.push({
      id,
      tag: "custom-select",
      type: "",
      label: labelFor(innerInput || container) || labelFor(container),
      // 北森 / 欣旺达 put the chosen option in the placeholder slot: 「全国普通高等院校全日制」 there
      // read as a 院校 box, so a placeholder that is the shown value is no placeholder.
      placeholder: ((ph) => (ph && ph === clean(selectedText(container)) ? "" : ph))(clean((innerInput && innerInput.getAttribute("placeholder")) || (container.querySelector(".ant-select-selection-placeholder, .atsx-select-selection__placeholder, .el-select__placeholder, .phoenix-select__placeHolder, .semi-select-selection-placeholder, .arco-select-view-placeholder, .n-base-selection-placeholder, .next-select-placeholder, .mtd-select-placeholder, .select__placeholder, .select-input__placeholder") || {}).textContent || "")),
      name: (innerInput && innerInput.getAttribute("name")) || container.id || "",
      section: sectionFor(container),
      hasValue: !!selectedText(container),
      cascader: container.classList.contains("ant-cascader") || container.classList.contains("el-cascader") || container.classList.contains("arco-cascader") || container.classList.contains("semi-cascader") || container.classList.contains("t-cascader") || container.classList.contains("n-cascader") || container.classList.contains("next-cascader") || container.classList.contains("mtd-cascader"),
      // Moka 的时间：年、月各是一个下拉，占位字就是「年」「月」。
      datePart: DATE_PART_WORD[clean((innerInput && innerInput.getAttribute("placeholder")) || "")] || sdDatePart(container),
    });
  });

  // 没见过的组件库：外层 class 写着 select / dropdown，里面是一个输入框，右边一个小箭头。
  // 把文字写进去网站并不收，所以当下拉处理：填的时候点开看页面新冒出来的列表，
  // 什么都没冒出来才退回当普通输入框。
  queryAll('input[type="text"], input:not([type])').forEach((el) => {
    if (!isVisible(el) || el.disabled || el.closest(SITE_CHROME) || el.closest(PICKER) || el.closest(".ant-calendar-picker, .atsx-calendar-picker") || (el.readOnly && el.closest("[class*='sd-Dropdown-container']"))) return;
    if ([...customContainers].some((container) => container === el || inside(container, el))) return;
    let box = null;
    for (let node = parentOf(el), depth = 0; node && depth < 3 && !box; node = parentOf(node), depth++) {
      const cls = (node.className || "").toString();
      if (!GENERIC_SELECT.test(cls) || GENERIC_SELECT_NOT.test(cls)) continue;
      if (node.querySelectorAll("input:not([type='hidden']), textarea").length !== 1) break;
      box = node;
    }
    // 一个只读框加小箭头，没写 class 也是下拉。
    if (!box && el.readOnly && !/日期|时间|年月|生日|date|birth|calendar/i.test(`${el.getAttribute("placeholder") || ""} ${labelFor(el)}`) && PLACEHOLDER_TEXT.test(clean(el.getAttribute("placeholder")))) {
      const wrap = parentOf(el);
      if (wrap && wrap.querySelectorAll("input:not([type='hidden']), textarea").length === 1 && wrap.querySelector("svg, i, [class*='arrow' i], [class*='caret' i], [class*='icon' i]")) box = wrap;
    }
    // Wind-style jQuery custom dropdowns pair <input id="gender"> with #<id>-area-info ul li.
    if (!box && el.id) {
      const escapedId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(el.id) : el.id;
      const areaMenu = rootOf(el).querySelector(`#${escapedId}-area-info ul li`);
      if (areaMenu) box = parentOf(el) || el;
    }
    if (!box) return;
    const id = assignId(box, "s");
    customContainers.add(box);
    if (!readOnly) box.setAttribute("data-cp-generic-select", "1");
    results.push({ id, tag: "custom-select", type: "", label: labelFor(el) || labelFor(box), placeholder: clean(el.getAttribute("placeholder")), name: el.getAttribute("name") || box.id || "", section: sectionFor(box), hasValue: !!selectedText(box), generic: true, datePart: DATE_PART_WORD[clean(el.getAttribute("placeholder"))] });
  });

  // ARIA radio groups, 北森 Phoenix radio groups & 智联 .zp-radio pill groups drawn without native inputs.
  queryAll("[role='radiogroup'], .phoenix-radio-group, .zp-radio").forEach((group) => {
    if (group.querySelector('input[type="radio"]') || !isVisible(group) || group.closest(SITE_CHROME)) return;
    const isPhoenix = group.classList.contains("phoenix-radio-group");
    const isZpRadio = group.classList.contains("zp-radio");
    const choices = Array.from(group.querySelectorAll(isPhoenix ? ".phoenix-radio" : isZpRadio ? ".zp-radio__item" : "[role='radio']")).filter(isVisible);
    if (choices.length < 2) return;
    const isChecked = (choice) => isPhoenix
      ? (choice.classList.contains("phoenix-radio--checked") || !!choice.querySelector(".phoenix-radio__circle--checked, .phoenix-radio__dot--checked"))
      : isZpRadio
        ? choice.classList.contains("zp-radio__item-bg")
        : choice.getAttribute("aria-checked") === "true";
    const choiceText = (choice) => clean((isPhoenix ? choice.querySelector(".phoenix-radio__radio-text") || choice : choice).textContent);
    const id = assignId(group, "g");
    results.push({ id, tag: "radio", type: "radio", label: labelFor(group) || labelFromSiblingRow(group), placeholder: "", name: group.getAttribute("name") || group.id || "", section: sectionFor(group), options: choices.map(choiceText), hasValue: choices.some(isChecked) });
  });

  // Rich-text boxes (Quill, wangEditor, CKEditor…) for 自我评价 and essays.
  queryAll("[contenteditable='true'], [contenteditable='']").forEach((el) => {
    if (!el.isContentEditable || parentOf(el)?.closest?.("[contenteditable='true'], [contenteditable='']") || !isVisible(el) || el.getBoundingClientRect().height < 20) return;
    const id = assignId(el, "f");
    results.push({ id, tag: "richtext", type: "", label: labelFor(el), placeholder: clean(el.getAttribute("data-placeholder") || el.getAttribute("placeholder") || el.getAttribute("aria-placeholder") || ""), name: el.getAttribute("name") || "", section: sectionFor(el), hasValue: !!clean(el.innerText) });
  });

  // Non-agreement multi-choice Checkbox Groups (意向城市、技能、语言、获知渠道等).
  // Strictly excludes agreement/consent checkboxes and "至今" toggles.
  const checkboxGroupMembers = new Map();
  const seenCheckboxesInGroups = new Set();
  const AGREEMENT_TEXT_RE = /同意|阅读|承诺|隐私|协议|声明|知情|授权|确认以上|本人保证|agree|consent|terms|privacy/i;
  const UNTIL_NOW_CHECK_RE = /至今|目前|在读|在职|present|current/i;
  if (!lightweight) {
    const isCheckboxShown = (cb) => isVisible(cb) || isVisible(cb.closest("label") || cb.parentElement);
    const registerCheckboxGroup = (groupNode, boxes) => {
      const valid = boxes.filter((cb) => !cb.disabled && !cb.closest(SITE_CHROME) && !cb.closest(PICKER) && !seenCheckboxesInGroups.has(cb) && isCheckboxShown(cb));
      if (valid.length < 2) return;
      const optTexts = valid.map(optionLabel);
      if (optTexts.filter(Boolean).length < 2) return;
      const groupLabel = (groupNode && !GENERIC_ARIA_LABEL.test(clean(groupNode.getAttribute?.("aria-label"))) ? clean(groupNode.getAttribute?.("aria-label")) : "") || labelFromFormItem(valid[0]) || labelFromTable(valid[0]) || (groupNode?.closest?.("fieldset")?.querySelector("legend") ? clean(groupNode.closest("fieldset").querySelector("legend").textContent) : "") || labelFromSiblingRow(groupNode || commonAncestor(valid));
      if (AGREEMENT_TEXT_RE.test(groupLabel) || optTexts.some((t) => AGREEMENT_TEXT_RE.test(t) || UNTIL_NOW_CHECK_RE.test(t))) return;
      const anchor = groupNode || commonAncestor(valid);
      const id = assignId(anchor, "k");
      checkboxGroupMembers.set(id, valid);
      valid.forEach((cb, i) => {
        seenCheckboxesInGroups.add(cb);
        if (!readOnly) cb.setAttribute("data-cp-fill-id", `${id}:${i}`);
      });
      results.push({
        id,
        tag: "checkbox-group",
        type: "checkbox",
        label: groupLabel,
        placeholder: "",
        name: valid[0].getAttribute("name") || anchor?.id || "",
        section: sectionFor(valid[0]),
        options: optTexts,
        hasValue: valid.some((cb) => cb.checked),
        multiple: true,
      });
    };
    queryAll(".ant-checkbox-group, .el-checkbox-group, .arco-checkbox-group, .semi-checkbox-group, .next-checkbox-group, .t-checkbox-group, .mtd-checkbox-group, .ivu-checkbox-group, [role='group'], fieldset").forEach((groupNode) => {
      if (!isVisible(groupNode) || groupNode.closest(SITE_CHROME) || groupNode.closest(PICKER)) return;
      const boxes = Array.from(groupNode.querySelectorAll('input[type="checkbox"]'));
      if (boxes.length >= 2) registerCheckboxGroup(groupNode, boxes);
    });
    // Sibling checkboxes sharing a `name` attribute outside an explicit UI-kit wrapper.
    const byName = new Map();
    queryAll('input[type="checkbox"][name]').forEach((cb) => {
      if (seenCheckboxesInGroups.has(cb) || cb.disabled || cb.closest(SITE_CHROME) || cb.closest(PICKER)) return;
      const key = `${cb.getAttribute("name")}`;
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(cb);
    });
    for (const boxes of byName.values()) {
      if (boxes.length >= 2) registerCheckboxGroup(commonAncestor(boxes), boxes);
    }
  }

  // Mandatory privacy/commitment checkboxes: never auto-checked, but surfaced in
  // 3 秒核对清单 and 提交前体检 so unchecked agreements never get a false-green check.
  if (!lightweight) {
    queryAll('input[type="checkbox"]').forEach((el) => {
      if (seenCheckboxesInGroups.has(el) || el.disabled || el.closest(SITE_CHROME) || el.closest(PICKER)) return;
      const wrap = el.closest("label") || el.parentElement;
      if (!controlVisible(el) && !(wrap && isVisible(wrap))) return;
      const text = clean((wrap && wrap.textContent) || labelFor(el));
      if (!text || UNTIL_NOW_CHECK_RE.test(text)) return;
      if (!AGREEMENT_TEXT_RE.test(text)) return;
      const id = assignId(el, "c");
      results.push({
        id,
        tag: "checkbox",
        type: "checkbox",
        label: text.slice(0, 60),
        placeholder: "",
        name: el.getAttribute("name") || "",
        section: sectionFor(el),
        hasValue: !!el.checked,
        required: true,
        agreement: true,
      });
    });
  }

  elements.forEach((el) => {
    if (el.type === "password" || !controlVisible(el) || el.closest(SITE_CHROME)) return;
    // Skip Feishu ATSX hidden state/proxy inputs that are never user-editable fields.
    if (el.classList?.contains("atsx-date-picker-period-hidden-input") || el.closest?.(".resumeEditForm-hiddenField")) return;
    if (/^(?:id|formControlChangeFlag)$/.test(el.id || "") && !el.name && !el.getAttribute("placeholder") && !el.getAttribute("aria-label")) return;
    // The site's own job search, in a header not marked as one: not a question on the form.
    if (/(?:职位|岗位).{0,3}关键[字词]|关键[字词].{0,3}(?:职位|岗位)|搜索.{0,3}(?:职位|岗位)|(?:职位|岗位).{0,3}搜索/.test(el.getAttribute("placeholder") || "")) return;
    const hasValue = !!(el.value && String(el.value).trim() && !isPlaceholderVal(el.value));
    if (el.disabled && !hasValue) return;
    // Inner inputs of custom selects (and skipped multi-select search boxes) were handled above.
    if ([...customContainers].some((container) => container === el || inside(container, el))) return;
    if (el.matches(".ant-select-search__field, .atsx-select-search__field, .el-select__input") || el.closest(".ant-select-multiple, .atsx-select-multiple, .el-select--multiple, [aria-multiselectable='true']")) return;
    if (el.type === "radio") {
      const group = radioGroup(el);
      if (!group) return;
      const existing = preserveIds ? (group.radios[0].getAttribute("data-cp-fill-id") || "").replace(/:\d+$/, "") : "";
      const id = existing && !nodes.has(existing) ? existing : prefix + "r" + counter++;
      nodes.set(id, group.radios[0]);
      radioMembers.set(id, group.radios);
      if (!readOnly && (!preserveIds || !existing || existing !== id)) group.radios.forEach((r, i) => r.setAttribute("data-cp-fill-id", id + ":" + i));
      results.push({ id, tag: "radio", type: "radio", label: group.label, placeholder: "", name: el.getAttribute("name") || "", section: sectionFor(group.radios[0]), options: group.options, hasValue: group.hasValue });
      return;
    }
    const pickerBox = el.tagName === "INPUT" ? el.closest(PICKER) : null;
    const entry = {
      id: "",
      tag: el.tagName.toLowerCase(),
      type: el.type || "",
      label: labelFor(el),
      placeholder: clean(el.getAttribute("placeholder")),
      name: el.getAttribute("name") || "",
      ...(clean(el.getAttribute("autocomplete") || "") ? { autocomplete: clean(el.getAttribute("autocomplete") || "") } : {}),
      section: sectionFor(el),
      // Already has something in it — the user (or the site) filled it; the
      // autofill leaves those alone rather than overwriting.
      hasValue,
    };
    // Moka 的出生日期：只读框，点开是它自己的日历，engine 能点。
    const sdCalendar = el.readOnly && !!el.closest("[class*='sd-Dropdown-container']") && !el.closest("[class*='sd-Select-container']");
    if (sdCalendar) {
      entry.sdCalendar = true;
      if (el.closest("[class*='day_info']") || /年月日/.test(entry.placeholder || "")) entry.pickerType = "date";
    }
    // 老版 Ant Design（Vue 1.x / React 3.x / atsx）的日历：只读框，点开的日历 engine 会操作。
    const antCalendar = el.readOnly && !!el.closest(".ant-calendar-picker, .atsx-calendar-picker");
    if (antCalendar) entry.antCalendar = true;
    if (el.readOnly && !hasValue && !pickerBox && !sdCalendar && !antCalendar) {
      // A read-only box that opens the site's own calendar can't be typed
      // into; it is still listed so the result says "pick it on the page".
      if (!/日期|时间|年月|生日|date|birth|calendar/i.test(`${entry.label} ${entry.placeholder} ${entry.name}`)) return;
      entry.readonlyPicker = true;
    }
    if (pickerBox) {
      const kind = /(?:el-date-editor|ant-picker|next-date-picker|semi-datepicker|mtd-datepicker)--?(\w+)/.exec(pickerBox.className || "");
      if (kind) entry.pickerType = kind[1];
    }
    // Workday split spinbutton date inputs (MM / DD / YYYY segments).
    const autoId = el.getAttribute("data-automation-id") || "";
    const ariaLab = el.getAttribute("aria-label") || "";
    const isSpinbutton = el.getAttribute("role") === "spinbutton" || /^dateSection(?:Year|Month|Day)/i.test(autoId);
    if (isSpinbutton) {
      const token = `${autoId} ${ariaLab} ${entry.placeholder}`.toLowerCase();
      if (/year|yyyy|年份?/.test(token)) entry.datePart = "year";
      else if (/month|mm|月份?/.test(token)) entry.datePart = "month";
      else if (/day|dd|日期?/.test(token)) entry.datePart = "day";
      if (entry.datePart) {
        entry.spinbutton = true;
        // Parent group holds the real date question label (e.g. "Date of Birth" / "Start Date" / "自*"), not "Month" / "月份".
        if (!entry.label || /^(?:year|month|day|yyyy|mm|dd|年|月|日|年份|月份|日期)$/i.test(entry.label)) {
          const parentLbl = labelFromFormItem(el.parentElement || el) || labelFromTable(el);
          if (parentLbl) entry.label = parentLbl;
        }
      }
    }
    entry.hint = hintFor(el);
    const id = assignId(el, "f");
    entry.id = id;
    if (entry.tag === "select") {
      const selected = el.options[el.selectedIndex];
      const placeholder = !selected?.value || isPlaceholderVal(clean(selected?.textContent));
      entry.hasValue = !placeholder;
      entry.options = Array.from(el.options)
        .filter((o) => !o.disabled && !!o.value && !isPlaceholderVal(clean(o.textContent)))
        .map((o) => clean(o.textContent))
        .filter(Boolean);
      // 出生年月 / 毕业时间 split into 年 / 月 / 日 dropdowns.
      const numbers = entry.options.map((option) => /^(\d{1,4})\s*[年月日号]?$/.exec(option));
      if (entry.options.length >= 2 && numbers.every(Boolean)) {
        const values = numbers.map((match) => Number(match[1]));
        if (values.every((v) => v >= 1900 && v <= 2100)) entry.datePart = "year";
        else if (values.every((v) => v >= 1 && v <= 12) && values.length <= 13) entry.datePart = "month";
        else if (values.every((v) => v >= 1 && v <= 31) && values.length >= 28) entry.datePart = "day";
      }
    }
    results.push(entry);
  });

  // 飞书新版 .atsx-date-picker-period-month 无可见 <input>，起止年月由两个 .atsx-date-picker-period-month-label 展示。
  const readPeriodLabel = (node) => {
    const yEl = node.querySelector?.("[data-cy='year']");
    const mEl = node.querySelector?.("[data-cy='month']");
    if (yEl || mEl) {
      const y = clean(yEl?.textContent);
      const mo = clean(mEl?.textContent);
      if (/^\d{4}$/.test(y) && /^(?:0?[1-9]|1[0-2])$/.test(mo)) return `${y}-${mo.padStart(2, "0")}`;
      const raw = clean(node.textContent);
      if (/^(?:至今|现在|目前|present|now|current)$/i.test(raw)) return "至今";
      return "";
    }
    const raw = clean(node.textContent);
    if (!raw || /^(?:开始|结束|起始|截止|起止)(?:时间|日期|年月)?$|^yyyy\s*[-/.年]\s*mm(?:\s*[-/.月]\s*dd)?$/i.test(raw) || isPlaceholderVal(raw)) return "";
    if (/^(?:至今|现在|目前|present|now|current)$/i.test(raw)) return "至今";
    const m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})/.exec(raw);
    return m ? `${m[1]}-${m[2].padStart(2, "0")}` : "";
  };
  queryAll(".atsx-date-picker-period-month").forEach((box) => {
    if (!isVisible(box) || box.closest(SITE_CHROME)) return;
    const realInputs = Array.from(box.querySelectorAll("input:not([type='hidden']):not(.atsx-date-picker-period-hidden-input)")).filter(controlVisible);
    if (realInputs.length) return;
    const labels = Array.from(box.querySelectorAll(".atsx-date-picker-period-month-label")).filter(isVisible);
    if (!labels.length) return;
    const baseLabel = labelFor(box);
    const baseSection = sectionFor(box);
    labels.slice(0, 2).forEach((lbl, idx) => {
      const val = readPeriodLabel(lbl);
      const id = assignId(lbl, "f");
      results.push({
        id,
        tag: "custom-date",
        type: "period-month",
        pickerType: "month",
        rangePart: labels.length >= 2 ? (idx === 0 ? "start" : "end") : undefined,
        label: baseLabel,
        placeholder: idx === 0 ? "YYYY-MM" : "YYYY-MM",
        name: box.id || "",
        section: baseSection,
        hasValue: !!val,
        currentValue: val,
      });
    });
  });

  // Dropdowns and text inputs must share DOM order. Per-kind counters were
  // previously mixing rows whenever a dropdown preceded ordinary inputs.
  results.sort((a, b) => (order.get(nodes.get(a.id)) ?? 0) - (order.get(nodes.get(b.id)) ?? 0));
  const groupFor = (field) => {
    const section = field.section || "";
    const text = section || field.label || "";
    if (/校园经历|校内经历|在校经历|学生工作|学生干部|学生职务|社团|校内(?:任职|职务|实践)|在校(?:任职|职务|实践)|任职经历|组织经历|学生会|校园活动/.test(text)) return "campus";
    if (/论文|专著|专利|学术成果|科研成果|发表成果|出版物|著作|论文发表|发明成果|publications?|papers?|patents?/i.test(section)) return "paper";
    if ((/技能证书|资格证书|职业资格|职业证书|资质证书|获得证书|证书情况|专业证书|^(?:证书|资格|资质)(?:信息|情况|经历|列表|添加)?$|certifications?|certificates?|licenses?/i.test(section) || (!section && /资格证书|技能证书|证书名称|发证机构|证书编号|certificat/i.test(field.label || ""))) && !/语言|外语|英语|language/i.test(text)) return "certification";
    if (/获奖|荣誉|奖项|奖励|奖学金|评优|表彰|award|honou?r/i.test(text)) return "award";
    if (/(?<!语言|外语)技能(?!证书)|专业特长|(?:^|\W)skills?(?:\W|$)/i.test(text) && !/语言|外语|language/i.test(text)) return "skill";
    if (/项目|课题|科研|project/i.test(text) && !/教育背景|教育经历/.test(section)) return "project";
    if (/实习|校外实习|工作经历|工作经验|专业经验|实践经历|过往经历|从业经历|职业经历|工作履历|职业履历|任职履历|internship|employment|work experience/i.test(text)) return "experience";
    if (/教育|高等教育|学习经历|本科|硕士|研究生|博士|大专|学校|专业|学历|学位|院系|绩点|gpa|入学|毕业|education|academic/i.test(text)) return "education";
    if (/语言(?:能力|成绩|水平|证书|技能|考试)|外语(?:能力|水平|成绩|证书|技能|考试)|英语(?:能力|水平|成绩|考试)(?:情况)?$|^(?:外语|语言)$|language(?:s|\s*skills?|\s*proficiency|\s*tests?)?$/i.test(text)) return "language";
    return null;
  };
  const isAnchor = (field, group) => {
    const text = field.label || field.placeholder || "";
    return group === "project" ? /^(?:项目)?(?:名称|名)|project[ _-]*(?:name|title)|^name$/i.test(text)
      : group === "experience" ? /公司|单位|企业|机构|company|employer/i.test(text) && !/描述|介绍|职责|行业|性质|规模|类型|地址|城市|电话|部门/.test(text)
      : group === "award" ? /(?:奖项|获奖|荣誉|奖励|奖学金|竞赛)名称|荣誉称号|^(?:名称|奖项|荣誉|奖励|name)$|^(?:获奖项目?|所获奖项|获得奖项)$|award[ _-]*(?:name|title)/i.test(text)
      : group === "campus" ? (/组织|社团|团体|协会|学生会|^(?:名称|单位)$/.test(text) || /^实践(?:名称|项目|单位)$/.test(text)) && !/职务|级别|层级|描述/.test(text)
      : group === "skill" ? /技能(?:名称|名)|^技能$|^名称$|skill/i.test(text) && !/程度|类别|类型|等级|水平|描述|level|category/i.test(text)
      : group === "language" ? /考试|证书|exam|test|certificat/i.test(text) && !/分数|成绩|时间|日期|score|date/i.test(text)
      : group === "paper" ? /(?:论文|专利|专著|成果|出版物)(?:名称|题目|标题|名)|^(?:名称|题目|标题|name|title)$|(?:paper|publication|patent)[ _-]*(?:name|title)/i.test(text) && !/类型|级别|期刊|刊物|时间|日期|作者|简介|描述/i.test(text)
      : group === "certification" ? /(?:资格|技能|职业)?证书(?:名称|名)|^(?:名称|证书|资质名称|资格名称|name)$|certificat[a-z]*[ _-]*(?:name|title)/i.test(text) && !/种类|类型|类别|机构|单位|时间|日期|编号|成绩|分数|等级|级别|描述|说明|其他|其它/i.test(text)
      : /学校|院校|school|university|institution/i.test(text) && !/城市|性质|排名|其他|其它/.test(text);
  };
  const findGroupCandidate = (el, group, anchorFn) => {
    let candidate = null;
    for (let node = parentOf(el), depth = 0; node && node !== document.body && depth < 60; node = parentOf(node), depth++) {
      const children = results.filter((item) => inside(node, nodes.get(item.id)));
      if (children.some((item) => groupFor(item) !== group)) break;
      const anchors = children.filter((item) => anchorFn(item, group));
      if (anchors.length > 1) break;
      if (anchors.length === 1 && children.length > 1) candidate = node;
    }
    return candidate;
  };
  const blockKeyCache = new WeakMap();
  if (!lightweight) for (const field of results) {
    const group = groupFor(field), el = nodes.get(field.id);
    if (!group || !el) continue;
    // 飞书招聘 puts a date range 13 wrappers below the block that holds its 学校. No small limit here: on 北森
    // a dropdown sits one level deeper than a text box, so with one limit they stopped on different wrappers
    // and 学校 and 开始时间 of one block counted as two (dates of the second row beside the first school).
    // Meeting another module's field ends the climb anyway.
    let candidate = findGroupCandidate(el, group, isAnchor);
    if (!candidate && group === "campus") {
      candidate = findGroupCandidate(el, group, (item) => /^(?:在校|校内|担任)?职务(?:名称)?$/.test(item.label || item.placeholder || ""));
    }
    if (!candidate && group === "award") {
      candidate = findGroupCandidate(el, group, (item) => /^(?:获奖|奖项|荣誉)?描述$|^竞赛名称$/.test(item.label || item.placeholder || ""));
    }
    if (!candidate && group === "project") {
      candidate = findGroupCandidate(el, group, (item) => /^(?:项目)?描述$/.test(item.label || item.placeholder || ""));
    }
    if (candidate) {
      let key = candidate.getAttribute("data-cp-block-key") || blockKeyCache.get(candidate);
      if (!key) { key = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2); blockKeyCache.set(candidate, key); if (!readOnly) candidate.setAttribute("data-cp-block-key", key); }
      field.blockKey = group + ":" + key;
    }
  }
  const occurrences = new Map();
  for (const field of results) {
    const el = nodes.get(field.id);
    if (el) {
      const members = radioMembers.get(field.id);
      field.required = !!field.required || !!el.required || el.getAttribute("aria-required") === "true" || !!el.closest(".ant-form-item-required, .atsx-form-item-required, .is-required, .next-form-item-required") || !!el.closest(".form-item, .ant-form-item, .atsx-form-item, .el-form-item, .next-form-item, .arco-form-item, .semi-form-field, .mtd-form-item, [class*='apply-field']")?.querySelector(".ant-form-item-required, .atsx-form-item-required, .form-item__required, .icon-cus-bitian, .next-form-item-required, .arco-form-item-symbol, .semi-form-field-label-required, [class*='required-asterisk']");
      field.maxLength = el.maxLength > 0 ? el.maxLength : null;
      field.pattern = el.getAttribute("pattern") || "";
      // 「时间 [日历] 至 [日历]」：两个老版 Ant Design / atsx 日历并排是一段时间；「至」后那个用这一行的标签。
      const calendar = el.matches("input") ? el.closest(".ant-calendar-picker, .atsx-calendar-picker") : null;
      const pair = calendar?.parentElement ? Array.from(calendar.parentElement.children).filter((node) => node.matches(".ant-calendar-picker, .atsx-calendar-picker")) : [];
      if (pair.length === 2) {
        field.rangePart = pair[0] === calendar ? "start" : "end";
        if (field.rangePart === "end" && (!field.label || /^(?:至|到|~|-|—|–)$/.test(field.label))) {
          const first = pair[0].querySelector("input");
          const start = results.find((other) => nodes.get(other.id) === first);
          if (start) field.label = start.label;
        }
      }
      // 飞书招聘's 起止时间: two plain boxes in one range picker, no 开始 / 结束 placeholders.
      else if (el.matches("input") && !/开始|结束|起|止|start|end|from|to/i.test(field.placeholder || "")) {
        const rangeSelector = "[class*='range-picker' i], [class*='date-range' i], [class*='daterange' i], .atsx-date-picker-period-month, .ant-picker-range, .el-range-editor, .arco-picker-range, .semi-datepicker-range, .next-range-picker, .mtd-date-picker-range";
        // The nearest wrapper holds one box; the range picker is the first one around two.
        for (let box = el.closest(rangeSelector); box; box = box.parentElement?.closest(rangeSelector)) {
          const boxes = Array.from(box.querySelectorAll("input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not(.atsx-date-picker-period-hidden-input)"));
          if (boxes.length === 2) { field.rangePart = boxes[0] === el ? "start" : "end"; break; }
          if (boxes.length > 2) break;
        }
      }
      // 智联教育经历等配对 .ivu-date-picker（同一父项下并排两个日期框）：自动标 start / end。
      else if (el.matches("input") && el.closest(".ivu-date-picker")) {
        const ivu = el.closest(".ivu-date-picker");
        const holder = ivu.closest(".edu-edit-ul > li, .profileLib__item, .profile-edit-item, .project-exp-edit") || ivu.parentElement;
        const ivuPair = holder ? Array.from(holder.querySelectorAll(".ivu-date-picker")).filter(isVisible) : [];
        if (ivuPair.length === 2) {
          field.rangePart = ivuPair[0] === ivu ? "start" : "end";
          if (field.rangePart === "end" && (!field.label || /^(?:至|到|~|-|—|–)$/.test(field.label))) {
            const firstInput = ivuPair[0].querySelector("input");
            const startField = results.find((other) => nodes.get(other.id) === firstInput);
            if (startField) field.label = startField.label;
          }
        }
      }
      // Element UI / Plus 并排两个 .el-date-editor（如 51job「开始 [月] 至 [月]」）：自动标 start / end。
      if (!field.rangePart && el.matches("input") && el.closest(".el-date-editor")) {
        const ed = el.closest(".el-date-editor");
        const holder = ed.parentElement;
        const edPair = holder ? Array.from(holder.children).filter((node) => node.matches?.(".el-date-editor") && isVisible(node)) : [];
        if (edPair.length === 2 && /(?:至|到|~|—|–|-)/.test(clean(holder.textContent))) {
          field.rangePart = edPair[0] === ed ? "start" : "end";
        }
      }
      // 飞书招聘并排两个独立的 .ud__picker / .atsx-date-picker（「项目时间 [YYYY-MM] 至 [YYYY-MM]」）：自动标 start / end。
      if (!field.rangePart && el.matches("input") && el.closest(".ud__picker, .atsx-date-picker") && !el.closest(".atsx-date-picker-period-month")) {
        const pk = el.closest(".ud__picker, .atsx-date-picker");
        const holder = pk.parentElement;
        const pkPair = holder ? Array.from(holder.children).filter((node) => node.matches?.(".ud__picker, .atsx-date-picker") && isVisible(node)) : [];
        if (pkPair.length === 2 && /(?:至|到|~|—|–|-)/.test(clean(holder.textContent))) {
          field.rangePart = pkPair[0] === pk ? "start" : "end";
          if (field.rangePart === "end" && (!field.label || /^(?:至|到|~|-|—|–)$/.test(field.label))) {
            const firstInput = pkPair[0].querySelector("input:not([type='hidden'])");
            const startField = results.find((other) => nodes.get(other.id) === firstInput);
            if (startField) field.label = startField.label;
          }
        }
      }
      field.min = el.getAttribute("min"); field.max = el.getAttribute("max");
      const checkedAria = field.tag === "radio" && !members
        ? (el.classList?.contains("phoenix-radio-group")
          ? Array.from(el.querySelectorAll(".phoenix-radio")).find((choice) => choice.classList.contains("phoenix-radio--checked") || !!choice.querySelector(".phoenix-radio__circle--checked, .phoenix-radio__dot--checked"))
          : el.classList?.contains("zp-radio")
            ? Array.from(el.querySelectorAll(".zp-radio__item")).find((choice) => choice.classList.contains("zp-radio__item-bg"))
            : Array.from(el.querySelectorAll("[role='radio']")).find((choice) => choice.getAttribute("aria-checked") === "true"))
        : null;
      field.currentValue = field.tag === "custom-date" ? readPeriodLabel(el)
        : field.hasValue ? (field.tag === "select" ? clean(el.options[el.selectedIndex]?.textContent)
        : field.tag === "custom-select" || field.tag === "multi-select" ? selectedText(el)
        : field.tag === "richtext" ? clean(el.innerText)
        : field.tag === "checkbox-group" ? (checkboxGroupMembers.get(field.id) || []).filter((cb) => cb.checked).map(optionLabel).join("、")
        : field.tag === "radio" ? (members ? optionLabel(members.find((item) => item.checked) || members[0]) : clean((checkedAria?.querySelector?.(".phoenix-radio__radio-text") || checkedAria)?.textContent))
        : String(el.value || "").trim()).slice(0, 20000) : "";
      const cbMembers = checkboxGroupMembers.get(field.id);
      field.userEdited = members ? members.some((item) => item.getAttribute("data-cp-user-edited") === "1")
        : cbMembers ? cbMembers.some((item) => item.getAttribute("data-cp-user-edited") === "1")
        : el.getAttribute("data-cp-user-edited") === "1" || !!el.querySelector('[data-cp-user-edited="1"]');
      field.portal = portal?.name || "通用表单";
      const key = [field.section, field.label || field.placeholder || field.name, field.tag, field.name].join("|");
      const count = occurrences.get(key) || 0; occurrences.set(key, count + 1);
      field.mappingKey = `${key}|${count}`;
    }
  }
  // 年 月 年 月 四个下拉是一段时间：前两个是开始，后两个是结束。
  for (let i = 0; i + 3 < results.length; i++) {
    const row = results.slice(i, i + 4);
    if (row.map((field) => field.datePart || "").join() !== "year,month,year,month" || row.some((field) => field.label !== row[0].label || field.section !== row[0].section)) continue;
    row.forEach((field, at) => { field.rangePart = at < 2 ? "start" : "end"; });
  }
  const captions = new Set(results.flatMap((field) => [field.label, field.placeholder]).map((text) => clean(text).replace(/[*＊：:]/g, "")).filter(Boolean));
  for (const field of results) {
    const el = nodes.get(field.id);
    if (!el) continue;
    const entries = [...new Set(savedEntriesFor(el, captions))].slice(0, 8).map((text) => text.slice(0, 200));
    if (entries.length) field.savedEntries = entries;
  }
  // A read-only look still says which boxes an earlier scan already saw.
  if (readOnly) for (const field of results) {
    const key = nodes.get(field.id)?.getAttribute("data-cp-result-key");
    if (key) field.resultKey = key;
  }
  if (!readOnly) for (const field of results) {
    const el = nodes.get(field.id);
    if (el) {
      el.setAttribute("data-cp-fill-label", field.label || field.placeholder || field.name || "字段");
      if (field.mappingKey) el.setAttribute("data-cp-mapping-key", field.mappingKey);
      if (!el.hasAttribute("data-cp-result-key")) el.setAttribute("data-cp-result-key", (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : prefix + Date.now().toString(36) + Math.random().toString(36).slice(2)));
      field.resultKey = el.getAttribute("data-cp-result-key");
    }
  }
  return results;
}

// Visible text of the page the user is looking at, for "收藏这个岗位" —
// innerText (not textContent) so hidden nav menus, <script> bodies and
// collapsed panels don't drown the actual posting. Capped because job
// boards render huge sidebars of "recommended jobs" below the real JD.
// Injected: a copy of this frame's DOM with every personal value removed, for
// turning "this site fills wrong" into a regression fixture. Field values and
// checked/selected state are dropped, links and media are blanked, and any
// text or attribute containing one of `secrets` (the user's own profile
// values) or an email/phone/ID-shaped number is replaced.
function snapshotFormStructure(secrets) {
  const needles = (secrets || []).filter(Boolean).sort((a, b) => b.length - a.length);
  const redact = (value) => {
    let out = String(value);
    for (const needle of needles) out = out.split(needle).join("[已隐藏]");
    return out
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[邮箱]")
      .replace(/\d{17}[\dXx]/g, "[证件号]")
      .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, "[手机号]");
  };
  const clone = document.body.cloneNode(true);
  clone.querySelectorAll("script, style, noscript, svg, img, video, audio, canvas, link, iframe, object, embed").forEach((node) => {
    node.replaceWith(document.createComment(" removed " + node.tagName.toLowerCase() + " "));
  });
  clone.querySelectorAll("input, textarea, option").forEach((el) => {
    el.removeAttribute("value");
    el.removeAttribute("checked");
    el.removeAttribute("selected");
    if (el.tagName === "TEXTAREA") el.textContent = "";
  });
  // Component-library dropdowns show the chosen value as plain text.
  clone.querySelectorAll(".ant-select-selection-item, .ud__select__selector__selectItem, .phoenix-select__tipEle, [class*='sd-Input-display-value'], .el-select__selected-item, .ant-select-selection-item-content, .el-tag, .ant-upload-list").forEach((el) => { el.textContent = "[已选内容]"; });
  clone.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name) || (attr.name.startsWith("data-cp-") && attr.name !== "data-cp-fill-id")) el.removeAttribute(attr.name);
      else if (/^(?:href|src|srcset|action|poster)$/i.test(attr.name)) el.setAttribute(attr.name, "#");
      else if (attr.name === "style") el.setAttribute("style", attr.value.replace(/url\([^)]*\)/gi, "none"));
      else el.setAttribute(attr.name, redact(attr.value));
    }
  });
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) node.nodeValue = redact(node.nodeValue);
  return { url: location.origin + location.pathname, title: redact(document.title), html: clone.innerHTML.slice(0, 3000000) };
}

// Every profile value worth hiding in a shared snapshot. Short generic words
// (本科, 男, 汉族) stay: they're option lists the fixture needs, not identity.
function profileSecrets(profile) {
  const values = new Set();
  const add = (value, force) => {
    const text = String(value || "").trim();
    if (text && (force || text.length >= 4) && text.length <= 300) values.add(text);
  };
  add(profile.name, true);
  add(profile.phone, true);
  add(profile.email, true);
  for (const key of ["birthDate", "school", "hometown", "currentCity", "major", "english", "latestCompany", "latestRole"]) add(profile[key]);
  for (const row of [...(profile.education || []), ...(profile.experiences || []), ...(profile.projects || []), ...(profile.awards || []), ...(profile.papers || []), ...(profile.certifications || [])]) {
    for (const value of Object.values(row || {})) add(value);
  }
  for (const memory of profile.fieldMemories || []) add(memory.answer);
  return [...values];
}

function capturePageText() {
  const text = (document.body && document.body.innerText) || "";
  return text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 12000);
}

// Conservative success-page detection. This only proposes creating a local
// application record; the user still confirms it in our own UI. Requiring a
// strong phrase and a mostly-finished page avoids firing on buttons such as
// “提交申请” before they are clicked.
function detectApplicationSuccess() {
  const text = ((document.body && document.body.innerText) || "").replace(/\s+/g, " ").trim();
  const phrases = [
    "投递成功", "成功投递", "申请成功", "报名成功", "提交成功", "简历已投递", "申请已提交",
    "投递已完成", "投递完成", "感谢您的申请", "thank you for applying", "application submitted",
    "application has been submitted", "successfully applied",
  ];
  const lower = text.toLowerCase();
  const evidence = phrases.find((p) => lower.includes(p.toLowerCase()));
  if (!evidence) return null;
  if ((evidence === "提交成功" || evidence === "申请成功" || evidence === "报名成功") && !/岗位|职位|招聘|简历|投递|求职|job|career|application/i.test(text)) {
    return null;
  }
  const visibleEditable = Array.from(document.querySelectorAll("input, textarea, select")).filter((el) => {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return !el.disabled && r.width > 0 && r.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  }).length;
  if (visibleEditable > 2) return null;
  return { evidence, url: location.href, title: document.title || "" };
}

function markResumeFileInputs(options = {}) {
  const isEnglishResume = !!(options && typeof options === "object" && options.isEnglishResume);
  const inputs = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll('input[type="file"]')) inputs.push(node);
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) walk(node.shadowRoot);
  };
  walk(document);
  inputs.forEach((el) => el.removeAttribute("data-cp-resume-upload"));
  const PARSE_RE = /快速解析|一键解析|解析简历|智能解析|自动解析|简历解析|帮(?:你|您|我)快速(?:解析|填写|填充)|自动填充|自动填写|一键(?:填充|填写|导入)|导入简历|识别简历|解析(?:并|后)?(?:自动)?(?:填充|填写)|拖拽.{0,12}解析|upload.{0,24}parse|parse.{0,24}(?:resume|cv)|auto[\s-]*(?:fill|populate).{0,24}(?:resume|cv)|autofill\s+with\s+(?:resume|cv)|import.{0,16}(?:resume|cv)/i;
  const EXPLICIT_ATTACHMENT_RE = /简历附件|附件简历|个人简历附件|上传附件简历|必填|resume\s*attachment|attach\s*(?:your\s*)?(?:resume|cv)/i;
  const REUPLOAD_RE = /(?:重新上传|替换文件|更换简历|替换简历|\bre-?upload\b)/i;
  const DONE_SELECTOR = ".ant-upload-list-item-done, .atsx-upload-list-item-done, .el-upload-list__item.is-success, .el-upload-list__item:not(.is-fail):not(.is-error) .el-upload-list__item-name, .ant-upload-list-item:not(.ant-upload-list-item-error) .ant-upload-list-item-name, .semi-upload-file-list-item:not(.semi-upload-file-list-item-error), .arco-upload-list-item-done, .n-upload-file--success-status, .t-upload__single-display-text";
  let marked = 0;
  for (const el of inputs) {
    if (el.disabled || el.files?.length) continue;
    const label = el.id ? (el.getRootNode?.() || document).querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    const formItem = el.closest("label, .form-item, .atsx-form-item, .ant-form-item, .el-form-item, .semi-form-field, [class*='form-item' i]:not([class*='form-item__']):not([class*='form-item-control']), [class*='field' i]:not([class*='field__control']):not([class*='field-control']), tr");
    const uploadWrap = el.closest("[class*='upload']");
    const fallbackWrap = (el.parentElement && (el.parentElement.textContent || "").trim()) ? el.parentElement : el.parentElement?.parentElement;
    const nearby = formItem || uploadWrap || fallbackWrap;
    const uploadArea = el.closest(".form-item, .ant-form-item, .el-form-item, .atsx-form-item, .semi-form-field, .arco-form-item, .n-form-item, .t-form__item") || uploadWrap || nearby;
    const areaText = String(uploadArea?.textContent || "").replace(/\s+/g, " ").trim();
    const alreadyUploaded = !!uploadArea?.querySelector(DONE_SELECTOR) || (REUPLOAD_RE.test(areaText) && !/点击或重新上传|或重新上传/.test(areaText));
    if (alreadyUploaded) continue;
    const description = [
      el.name, el.id, el.getAttribute("aria-label"), el.getAttribute("title"),
      label && label.textContent, nearby && nearby.textContent,
    ].filter(Boolean).join(" ");
    // Gather slightly wider banner text when not inside a structured form-item (e.g. top-of-page "上传简历快速解析" dropzone).
    let parseContext = description;
    if (!formItem && nearby) {
      let cur = nearby.parentElement;
      for (let depth = 0; depth < 2 && cur; depth++, cur = cur.parentElement) {
        const txt = String(cur.textContent || "").replace(/\s+/g, " ").trim();
        if (txt && txt.length <= 320) parseContext += " " + txt;
      }
    }
    const labelText = String(label?.textContent || el.getAttribute("aria-label") || "").trim();
    const isRequiredField = !!(el.required || el.getAttribute("aria-required") === "true" || /必填/.test(description) || (formItem && formItem.querySelector && formItem.querySelector(".ant-form-item-required, .is-required, [aria-required='true']")));
    const isExplicitAttachment = EXPLICIT_ATTACHMENT_RE.test(description) || (isRequiredField && !!formItem && !/解析简历|快速解析|一键解析/.test(labelText));
    if (PARSE_RE.test(parseContext) && !isExplicitAttachment) continue;
    const accept = (el.getAttribute("accept") || "").toLowerCase();
    // Skip English-only resume slots unless the selected resume version itself is English.
    if (!isEnglishResume && /英文简历|english\s*(?:resume|cv)\b/i.test(description) && !/中英文|中文/.test(description)) continue;
    const docInputs = inputs.filter((inp) => {
      const acc = (inp.getAttribute("accept") || "").toLowerCase();
      return !inp.disabled && (!acc || /pdf|doc|document|word/.test(acc));
    });
    const looksLikeResume = /简历|履历|resume|curriculum|\bcv\b/i.test(description);
    const notTypedAttachment = !/证件照|个人照片|一寸照|二寸照|头像|照片|photo|avatar|成绩单|transcript|在读证明|证书|award|certificate|作品集|portfolio/i.test(description);
    const soleDocumentUpload = (inputs.length === 1 || (docInputs.length === 1 && docInputs[0] === el && notTypedAttachment)) && (!accept || /pdf|doc|document|word/.test(accept));
    if (!looksLikeResume && !soleDocumentUpload) continue;
    el.setAttribute("data-cp-resume-upload", "1");
    marked++;
  }
  return marked;
}

// Read-only inventory of every file upload slot on the page, for 小欧 and preflight checks.
function scanUploadSlots() {
  const inputs = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll('input[type="file"]')) inputs.push(node);
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) walk(node.shadowRoot);
  };
  walk(document);
  const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
  const PARSE_RE = /快速解析|一键解析|解析简历|智能解析|自动解析|简历解析|帮(?:你|您|我)快速(?:解析|填写|填充)|自动填充|自动填写|一键(?:填充|填写|导入)|导入简历|识别简历|解析(?:并|后)?(?:自动)?(?:填充|填写)|拖拽.{0,12}解析|upload.{0,24}parse|parse.{0,24}(?:resume|cv)|auto[\s-]*(?:fill|populate).{0,24}(?:resume|cv)|autofill\s+with\s+(?:resume|cv)|import.{0,16}(?:resume|cv)/i;
  const EXPLICIT_ATTACHMENT_RE = /简历附件|附件简历|个人简历附件|上传附件简历|必填|resume\s*attachment|attach\s*(?:your\s*)?(?:resume|cv)/i;
  const REUPLOAD_RE = /(?:重新上传|替换文件|更换简历|替换简历|\bre-?upload\b)/i;
  const DONE_SELECTOR = ".ant-upload-list-item-done, .atsx-upload-list-item-done, .el-upload-list__item.is-success, .el-upload-list__item:not(.is-fail):not(.is-error) .el-upload-list__item-name, .ant-upload-list-item:not(.ant-upload-list-item-error) .ant-upload-list-item-name, .semi-upload-file-list-item:not(.semi-upload-file-list-item-error), .arco-upload-list-item-done, .n-upload-file--success-status, .t-upload__single-display-text";
  const slots = [];
  for (const el of inputs.slice(0, 20)) {
    if (el.disabled) continue;
    const labelEl = el.id ? (el.getRootNode?.() || document).querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    const formItem = el.closest("label, .form-item, .atsx-form-item, .ant-form-item, .el-form-item, .semi-form-field, [class*='form-item' i]:not([class*='form-item__']):not([class*='form-item-control']), [class*='field' i]:not([class*='field__control']):not([class*='field-control']), tr");
    const uploadWrap = el.closest("[class*='upload']");
    const fallbackWrap = (el.parentElement && (el.parentElement.textContent || "").trim()) ? el.parentElement : el.parentElement?.parentElement;
    const nearby = formItem || uploadWrap || fallbackWrap;
    const uploadArea = el.closest(".form-item, .ant-form-item, .el-form-item, .atsx-form-item, .semi-form-field, .arco-form-item, .n-form-item, .t-form__item") || uploadWrap || nearby;
    const description = clean([
      el.getAttribute("aria-label"), el.getAttribute("title"),
      labelEl && labelEl.textContent, nearby && nearby.textContent, el.name, el.id,
    ].filter(Boolean).join(" "));
    let parseContext = description;
    if (!formItem && nearby) {
      let cur = nearby.parentElement;
      for (let depth = 0; depth < 2 && cur; depth++, cur = cur.parentElement) {
        const txt = clean(cur.textContent);
        if (txt && txt.length <= 320) parseContext += " " + txt;
      }
    }
    const labelText = clean(labelEl?.textContent || el.getAttribute("aria-label") || "");
    const isRequiredField = !!(el.required || el.getAttribute("aria-required") === "true" || /必填/.test(description) || (formItem && formItem.querySelector && formItem.querySelector(".ant-form-item-required, .is-required, [aria-required='true']")));
    const isExplicitAttachment = EXPLICIT_ATTACHMENT_RE.test(description) || (isRequiredField && !!formItem && !/解析简历|快速解析|一键解析/.test(labelText));
    const isParserBox = PARSE_RE.test(parseContext) && !isExplicitAttachment;
    const accept = (el.getAttribute("accept") || "").toLowerCase();
    const areaText = clean(uploadArea?.textContent || "");
    const hasReuploadText = REUPLOAD_RE.test(areaText) && !/点击或重新上传|或重新上传/.test(areaText);
    const uploaded = !!(el.files && el.files.length) || hasReuploadText || !!uploadArea?.querySelector(DONE_SELECTOR);
    const errNode = uploadArea?.querySelector(".ant-upload-list-item-error, .el-upload-list__item.is-fail, .el-upload-list__item.is-error, .ant-form-item-explain-error, .el-form-item__error");
    let fileKind = "attachment";
    if (isParserBox) fileKind = "resume_parse";
    else if (/英文简历|english\s*(?:resume|cv)\b/i.test(description) && !/中英文|中文/.test(description)) fileKind = "english_resume";
    else if (/简历|履历|resume|curriculum|\bcv\b/i.test(description)) fileKind = "resume";
    else if (/证件照|个人照片|一寸照|二寸照|免冠照|头像|照片|photo|avatar|portrait/i.test(description)) fileKind = "photo";
    else if (/成绩单|成绩证明|transcript/i.test(description)) fileKind = "transcript";
    else if (/四六级|四级|六级|英语证书|雅思|托福|\bcet\b|ielts|toefl/i.test(description)) fileKind = "language";
    else if (/作品集|portfolio/i.test(description)) fileKind = "portfolio";
    else if (/在读证明|学籍证明|学生证|enrollment/i.test(description)) fileKind = "enrollment";
    else if (/获奖|资格证|荣誉证|证书|certificate|award/i.test(description)) fileKind = "certificate";
    slots.push({
      label: (clean(labelEl?.textContent || el.getAttribute("aria-label") || description) || fileKind).slice(0, 80),
      fileKind,
      accept: accept.slice(0, 120),
      uploaded,
      ...(errNode ? { errorText: clean(errNode.textContent).slice(0, 120) } : {}),
    });
  }
  return slots;
}

function markTypedFileInputs(wantedRoles) {
  const inputs = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll('input[type="file"]')) inputs.push(node);
    for (const node of root.querySelectorAll("*")) if (node.shadowRoot) walk(node.shadowRoot);
  };
  walk(document);
  inputs.forEach((el) => el.removeAttribute("data-cp-upload-role"));
  const want = new Set(Array.isArray(wantedRoles) ? wantedRoles : []);
  if (!want.size) return [];
  const found = [];
  for (const el of inputs) {
    if (el.disabled || el.files?.length) continue;
    if (el.getAttribute("data-cp-resume-upload") === "1") continue;
    const label = el.id ? (el.getRootNode?.() || document).querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    const formItem = el.closest("label, .form-item, .atsx-form-item, .ant-form-item, .el-form-item, .semi-form-field, [class*='form-item' i]:not([class*='form-item__']):not([class*='form-item-control']), [class*='field' i]:not([class*='field__control']):not([class*='field-control']), tr");
    const uploadWrap = el.closest("[class*='upload']");
    const fallbackWrap = (el.parentElement && (el.parentElement.textContent || "").trim()) ? el.parentElement : el.parentElement?.parentElement;
    const nearby = formItem || uploadWrap || fallbackWrap;
    const uploadArea = el.closest(".form-item, .ant-form-item, .el-form-item, .atsx-form-item, .semi-form-field, .arco-form-item, .n-form-item, .t-form__item") || uploadWrap || nearby;
    const areaText = String(uploadArea?.textContent || "").replace(/\s+/g, " ").trim();
    const alreadyUploaded = !!uploadArea?.querySelector(".ant-upload-list-item-done, .atsx-upload-list-item-done, .el-upload-list__item.is-success, .el-upload-list__item:not(.is-fail):not(.is-error) .el-upload-list__item-name, .ant-upload-list-item:not(.ant-upload-list-item-error) .ant-upload-list-item-name, .semi-upload-file-list-item:not(.semi-upload-file-list-item-error), .arco-upload-list-item-done, .n-upload-file--success-status, .t-upload__single-display-text") || (/(?:重新上传|替换文件|更换文件|\bre-?upload\b)/i.test(areaText) && !/点击或重新上传|或重新上传/.test(areaText));
    if (alreadyUploaded) continue;
    const description = [
      el.name, el.id, el.getAttribute("aria-label"), el.getAttribute("title"),
      label && label.textContent, nearby && nearby.textContent,
    ].filter(Boolean).join(" ");
    if (/简历|履历|resume|curriculum|\bcv\b/i.test(description) && !/证件照|照片|成绩单|作品集/.test(description)) continue;
    const accept = (el.getAttribute("accept") || "").toLowerCase();
    let role = null;
    if (/证件照|个人照片|一寸照|二寸照|免冠照|正面照|生活照|头像|照片|photo|avatar|headshot|portrait/i.test(description)) {
      role = "photo";
    } else if (/四六级|四级|六级|英语证书|外语证书|雅思|托福|\bcet\b|ielts|toefl|english\s*cert/i.test(description)) {
      role = "language";
    } else if (/成绩单|成绩证明|学分绩|gpa证明|transcript|academic\s*record/i.test(description)) {
      role = "transcript";
    } else if (/作品集|个人作品|设计作品|portfolio|work\s*sample/i.test(description)) {
      role = "portfolio";
    } else if (/在读证明|学籍证明|学籍认证|学生证|enrollment|student\s*status/i.test(description)) {
      role = "enrollment";
    } else if (/获奖|资格证|荣誉证|技能证|证明材料|补充材料|其他附件|相关证明|certificate|award|supporting/i.test(description)) {
      role = "certificate";
    } else if (inputs.length > 1 && (/^image\//.test(accept) || /\.(?:jpe?g|png|webp)\b/i.test(accept)) && !/证书|成绩|证明|简历/.test(description)) {
      role = "photo";
    }
    if (!role || !want.has(role)) continue;
    el.setAttribute("data-cp-upload-role", role);
    if (!found.includes(role)) found.push(role);
  }
  return found;
}

// AI's honest "couldn't find this in the resume" answer for a short/choice
// field — distinct from a real value so it never gets written into the page
// (a sentence dropped into a 性别 dropdown would be worse than leaving it
// blank). Deliberately an unambiguous English sentinel, not matched against
// any wording the AI might naturally produce.
const NEEDS_MANUAL_INPUT = "NEEDS_MANUAL_INPUT";

async function fillFields(pairs, taskId) {
  const assertActive = () => {
    if (taskId && document.documentElement.getAttribute("data-cp-task") !== taskId) throw new Error("填写已停止");
  };
  const filled = [];
  const failed = [];
  const skipped = [];
  // 找不到元素：网站重建了表单（北森每填一格就重建），不是填不上，由外层重新扫描后接着填。
  const missing = [];
  // Why a box was not written, when there is more to say than 「写入没成功」.
  const reasons = {};
  // Most 网申 forms are React/Vue-controlled: writing `el.value = x` directly
  // gets silently ignored, because those frameworks override the native
  // value property's setter to track changes themselves — an event fired
  // after a raw assignment never reaches their internal state. Calling the
  // *native* prototype setter first, then dispatching input/change, is the
  // standard bypass (same trick browser automation tools use).
  const nativeInputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  const nativeTextareaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Fields inside open shadow roots carry the same data-cp-fill-id markers.
  const roots = [document];
  const refreshRoots = () => {
    roots.length = 1;
    for (let i = 0; i < roots.length; i++) {
      const list = roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : [];
      for (let j = 0; j < list.length; j++) if (list[j].shadowRoot) roots.push(list[j].shadowRoot);
    }
    return roots;
  };
  refreshRoots();
  const hasShadowRoots = roots.length > 1;
  const qAll = (selector) => {
    if (roots.length === 1) return Array.from(document.querySelectorAll(selector));
    const out = [];
    for (const root of roots) if (root.querySelectorAll) out.push(...root.querySelectorAll(selector));
    return out;
  };
  const findById = (id) => {
    for (const root of roots) {
      const hit = root.getElementById ? root.getElementById(id) : root.querySelector?.(`#${CSS.escape(id)}`);
      if (hit) return hit;
    }
    return null;
  };
  const find = (selector) => {
    for (const root of roots) {
      const hit = root.querySelector(selector);
      if (hit) return hit;
    }
    if (hasShadowRoots) {
      refreshRoots();
      for (const root of roots) {
        const hit = root.querySelector(selector);
        if (hit) return hit;
      }
    }
    return null;
  };
  const findAll = (selector) => roots.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(selector) : []));
  const clean = (text) => String(text || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").replace(/([㐀-鿿]) (?=[㐀-鿿])/g, "$1").trim();
  // Same reading as scanPageFields, so a matched option text compares equal.
  function optionLabel(radio) {
    const wrap = radio.closest("label");
    if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
    const byFor = radio.id ? radio.getRootNode().querySelector('label[for="' + CSS.escape(radio.id) + '"]') : null;
    if (byFor && clean(byFor.textContent)) return clean(byFor.textContent);
    for (let node = radio.nextSibling; node; node = node.nextSibling) {
      if (node.nodeType === 1 && (node.matches("input, select, textarea") || node.querySelector("input, select, textarea"))) break;
      const text = clean(node.textContent);
      if (text) return text;
    }
    return clean(radio.value);
  }

  // Date inputs only accept ISO; profiles and resumes write dates every
  // which way (2003/5/1, 2003.05.01, 2003年5月1日). Normalise, and cut to
  // yyyy-MM for <input type=month>.
  function normalizeDate(value, type) {
    const m = String(value).match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/);
    if (!m) return value;
    const y = m[1];
    const mo = m[2].padStart(2, "0");
    const d = (m[3] || "01").padStart(2, "0");
    return type === "month" ? y + "-" + mo : y + "-" + mo + "-" + d;
  }

  // A visible marker on everything the autofill touched, so "提交前自己检查
  // 一遍" means scanning for purple outlines rather than re-reading the
  // whole form. Two tones: profile facts vs. AI-generated text.
  function mark(el, source, answerId) {
    el.setAttribute("data-cp-filled", source);
    if (answerId) el.setAttribute("data-cp-answer-id", answerId);
    if (source === "profile") el.setAttribute("data-cp-profile-filled", "1");
    el.style.setProperty("outline", (source === "ai" ? "2px solid #d946ef" : source === "remembered" ? "2px solid #16a34a" : "2px solid #8b5cf6"), "important");
    el.style.setProperty("outline-offset", "1px", "important");
  }
  function rememberPrev(el, prevVal) {
    if (el && typeof el.getAttribute === "function" && typeof el.setAttribute === "function" && el.getAttribute("data-cp-prev-value") == null) {
      el.setAttribute("data-cp-prev-value", String(prevVal ?? "").slice(0, 4000));
    }
  }
  function confirmManual(el, p) {
    if (!p.manualConfirmed) return;
    el.setAttribute("data-cp-user-edited", "1");
    el.setAttribute("data-cp-user-edited-at", String(Date.now()));
    el.setAttribute("data-cp-memory-pending", "1");
  }

  // Component-library date pickers keep the typed text only once they
  // commit it: Enter plus a real blur (React listens for focusout, which a
  // synthetic "blur" event never produces). Their inputs may be read-only
  // (no free typing), yet still parse a value set through these events.
  // 飞书's Universe Design box (ud__picker) only keeps a typed date once it is committed the same way.
  const PICKER = ".ant-picker, .ant-picker-range, .el-date-editor, .el-range-editor, .arco-picker, .semi-datepicker, .ivu-date-picker, .t-date-picker, .ud__picker, .ud__picker-range, .throne-biz-date-range-picker-wrapper, .atsx-date-picker, .atsx-date-picker-period-month, .next-date-picker, .next-month-picker, .next-range-picker, .mtd-datepicker, [class*='date-picker'], [class*='datepicker']";
  const LIBRARY_PICKER = ".ant-picker, .ant-picker-range, .el-date-editor, .el-range-editor, .arco-picker, .semi-datepicker, .ivu-date-picker, .t-date-picker, .ud__picker, .ud__picker-range, .throne-biz-date-range-picker-wrapper, .atsx-date-picker, .atsx-date-picker-period-month, .next-date-picker, .next-month-picker, .next-range-picker, .mtd-datepicker";
  const MODERN_PANEL_SEL =
    ".ant-picker-dropdown:not(.ant-picker-dropdown-hidden), " +
    ".el-picker-panel.el-date-picker, .el-picker-panel.el-date-range-picker, .el-picker-panel, " +
    ".arco-picker-container, .arco-trigger-popup .arco-panel-date, .arco-trigger-popup .arco-panel-month, " +
    ".semi-datepicker-popover, .semi-datepicker-panel, " +
    ".t-date-picker__panel, .t-popup .t-date-picker__panel-date, .t-popup .t-date-picker__panel-month, " +
    ".next-date-picker-panel, .next-calendar, .next-calendar2, .next-calendar-panel, " +
    ".ud__picker__panel, .ud__picker-panel, .ud__picker-dropdown:not(.ud__picker-dropdown-hidden), .ud__picker-panel-container, .ud__calendar, " +
    ".atsx-date-picker-panel, .atsx-date-picker-dropdown:not(.atsx-date-picker-dropdown-hidden), .atsx-date-picker-period-panel, .atsx-date-picker-period-month-panel, .atsx-date-picker-period-month-dropdown:not(.atsx-date-picker-period-month-dropdown-hidden), .atsx-calendar-picker-container:not(.atsx-calendar-picker-hidden), .atsx-calendar, " +
    ".ivu-picker-panel-body, " +
    ".mtd-date-picker-panel";
  const setControlValue = (node, value, setter) => {
    const prev = node.value;
    setter.call(node, value);
    if (node._valueTracker && typeof node._valueTracker.setValue === "function") node._valueTracker.setValue(prev);
  };
  const UNTIL_NOW_TEXT = /至今|目前|在读|在职|present|current|till now|to date/i;
  const pickerDone = new Set();

  // "至今" on an end date is almost always a checkbox/switch beside it, not
  // text the picker would accept. Nearest wrapper first, so a second block's
  // end date never ticks the first block's box.
  async function tickUntilNow(el, source) {
    const blockHost = el.closest?.("[data-cp-block-key], .resumeEditForm-item, .apply-form-array-card");
    let scope = el.parentElement;
    for (let depth = 0; scope && depth < 5; depth++, scope = scope.parentElement) {
      // Never cross out of this experience/project block to steal another row's "至今" checkbox.
      if (scope.querySelectorAll?.("[data-cp-block-key], .resumeEditForm-item, .apply-form-array-card").length > 1) break;
      const toggles = Array.from(scope.querySelectorAll('input[type="checkbox"], [role="checkbox"], [role="switch"]'));
      const toggle = toggles.find((node) => UNTIL_NOW_TEXT.test(((node.closest("label, .phoenix-checkbox, .ant-checkbox-wrapper, .el-checkbox, .ud__checkbox-wrapper, .atsx-checkbox-wrapper") || node.parentElement || node).textContent || "") + " " + (node.getAttribute("aria-label") || "")));
      if (toggle) {
        const box = toggle.closest("label, .phoenix-checkbox, .ant-checkbox-wrapper, .el-checkbox, .ud__checkbox-wrapper, .atsx-checkbox-wrapper");
        const isOn = () => toggle.checked === true || toggle.getAttribute("aria-checked") === "true" || !!box?.querySelector(".phoenix-checkbox__realInput--checked, .ud__checkbox-checked, .atsx-checkbox-checked");
        if (!isOn()) { (box || toggle).click(); await sleep(50); }
        if (!isOn()) return false;
        mark(box || toggle, source);
        return true;
      }
      if (blockHost && scope === blockHost) break;
    }
    return false;
  }

  for (const p of pairs) {
    assertActive();
    if (!p.value || pickerDone.has(p.id)) continue;
    // 「我已阅读并同意…」: ticked only when the applicant turned on 协议也帮我勾 (options.agreeTerms).
    if (p.agreementTick) {
      const box = find('[data-cp-fill-id="' + p.id + '"]');
      if (!box) { failed.push(p.label || p.id); continue; }
      const wrap = box.closest("label, .phoenix-checkbox, .ant-checkbox-wrapper, .el-checkbox, [class*='checkbox' i]");
      const isOn = () => box.checked === true || box.getAttribute("aria-checked") === "true" || !!wrap?.matches?.("[class*='sd-Checkbox-active']") || !!wrap?.querySelector(".phoenix-checkbox__realInput--checked, .ant-checkbox-checked, .is-checked, [class*='sd-Checkbox-active']");
      if (isOn()) { skipped.push(p.id); continue; }
      box.setAttribute("data-cp-filling", "1");
      wrap?.setAttribute("data-cp-filling", "1");
      try {
        (wrap || box).click();
        await sleep(60);
        if (!isOn()) { box.click(); await sleep(60); }
      } finally {
        box.removeAttribute("data-cp-filling");
        wrap?.removeAttribute("data-cp-filling");
      }
      if (!isOn()) { failed.push(p.label || p.id); continue; }
      mark(wrap || box, "profile");
      filled.push(p.id);
      continue;
    }
    if (/-r\d+$/.test(p.id)) {
      // radio group (ids are "<frame>-r<n>", fields are "<frame>-f<n>"):
      // click the option whose label matches
      const radios = findAll('[data-cp-fill-id^="' + p.id + ':"]');
      if (!radios.length && p.mappingKey) { missing.push(p.id); continue; }
      if (radios.some((r) => r.getAttribute("data-cp-user-edited") === "1") && !p.manualOverride) {
        skipped.push(p.id);
        continue;
      }
      if (!p.forceOverwrite && radios.some((r) => r.checked)) {
        skipped.push(p.id);
        continue;
      }
      const target = radios.find((r) => optionLabel(r) === p.value);
      if (!target || target.disabled) { failed.push(p.label || p.id); continue; }
      // Styled pills hide the input; clicking its label is what a person does.
      const label = target.closest("label");
      // Vue-based radios (Element Plus) reset `checked` and set it again on
      // their next render, so the result is read a tick later.
      target.click();
      await sleep(50);
      if (!target.checked && label) { label.click(); await sleep(50); }
      if (!target.checked) { failed.push(p.label || p.id); continue; }
      mark(label || target, p.source || "profile", p.answerId);
      if (p.answerId) target.setAttribute("data-cp-answer-id", p.answerId);
      if ((p.source || "profile") === "profile") target.setAttribute("data-cp-profile-filled", "1");
      confirmManual(target, p);
      filled.push(p.id);
      continue;
    }
    if (/-k\d+$/.test(p.id)) {
      // Non-agreement multi-choice Checkbox Group: click every option matching wanted values.
      const boxes = findAll('[data-cp-fill-id^="' + p.id + ':"]');
      const groupEl = find('[data-cp-fill-id="' + p.id + '"]');
      if (!boxes.length && p.mappingKey) { missing.push(p.id); continue; }
      if (!boxes.length) { failed.push(p.label || p.id); continue; }
      if ((boxes.some((b) => b.getAttribute("data-cp-user-edited") === "1") || groupEl?.getAttribute("data-cp-user-edited") === "1") && !p.manualOverride) {
        skipped.push(p.id);
        continue;
      }
      if (!p.forceOverwrite && boxes.some((b) => b.checked)) {
        skipped.push(p.id);
        continue;
      }
      const rawTokens = Array.isArray(p.values) && p.values.length
        ? p.values
        : String(p.value || "").split(/[,，、;；/|]+/);
      const tokens = [...new Set(rawTokens.map((t) => clean(t)).filter(Boolean))];
      const stripSuf = (s) => s.replace(/(?:特别行政区|自治区|省|市)$/, "") || s;
      const stripQ = (s) => clean(s).replace(/^[「“"'(\[（【]+|[」”"')\]）】。.!！?？]+$/g, "").toLowerCase();
      const hasNegConflict = (aRaw, bRaw) => {
        const a = stripQ(aRaw), b = stripQ(bRaw);
        if (!a || !b || a === b) return false;
        const antonyms = [["是","否"],["有","无"],["有","没有"],["accept","reject"],["accept","decline"],["accept","refuse"],["agree","disagree"],["willing","unwilling"],["yes","no"],["true","false"],["男","女"],["male","female"],["已婚","未婚"],["应届","往届"],["应届","非应届"],["全日制","非全日制"],["full-time","part-time"],["学硕","专硕"],["税前","税后"],["全职","兼职"],["全职","实习"]];
        for (const [x, y] of antonyms) if ((a === x && b === y) || (a === y && b === x)) return true;
        for (const pr of ["非", "不", "无", "未", "没"]) {
          if ((a.includes(pr + b) && !b.startsWith(pr)) || (b.includes(pr + a) && !a.startsWith(pr))) return true;
        }
        const negRe = /(?:不(?!限|错|少)|非|无(?!障碍|线|锡)|未|没|否|拒绝|禁止|排除)/;
        const wrapRe = /(?:是否|有无|可否|能否|是不是|会不会|不限)/g;
        if (negRe.test(a.replace(wrapRe, "")) !== negRe.test(b.replace(wrapRe, ""))) return true;
        const nums = (s) => Array.from(new Set((s.match(/(?:cet[-\s]?[46]|tem[-\s]?[48]|\b(?:19|20)\d{2}\b|\d+(?:\.\d+)?)/g) || []).map((t) => t.replace(/[-\s]/g, "")))).sort().join(",");
        const na = nums(a), nb = nums(b);
        if (na && nb && na !== nb) return true;
        return false;
      };
      const scoreTok = (optTxt, tok) => {
        const a = clean(optTxt), b = clean(tok);
        if (!a || !b) return 0;
        if (a === b) return 1.0;
        const la = stripQ(a), lb = stripQ(b);
        if (la === lb) return 0.98;
        if (hasNegConflict(a, b)) return 0;
        const sa = stripSuf(la), sb = stripSuf(lb);
        if (sa && sb && sa === sb) return 0.94;
        if (lb.length >= 2 && la.startsWith(lb)) return 0.84;
        if (lb.length >= 2 && la.includes(lb)) return 0.76;
        if (sa.length >= 2 && sb.includes(sa)) return 0.72;
        return 0;
      };
      const matchesTok = (optTxt, tok) => scoreTok(optTxt, tok) >= 0.72;
      let checkedAny = 0;
      const prevChecked = boxes.filter((b) => b.checked).map(optionLabel).join("、");
      if (groupEl) rememberPrev(groupEl, prevChecked);
      for (const box of boxes) {
        if (box.disabled) continue;
        const optTxt = optionLabel(box);
        if (!tokens.some((tok) => matchesTok(optTxt, tok))) continue;
        if (!box.checked) {
          const wrap = box.closest("label");
          box.click();
          await sleep(40);
          if (!box.checked && wrap) { wrap.click(); await sleep(40); }
        }
        if (box.checked) {
          checkedAny++;
          if ((p.source || "profile") === "profile") box.setAttribute("data-cp-profile-filled", "1");
          confirmManual(box, p);
        }
      }
      if (!checkedAny) { failed.push(p.label || p.id); continue; }
      mark(groupEl || boxes[0].parentElement || boxes[0], p.source || "profile", p.answerId);
      if (groupEl) confirmManual(groupEl, p);
      filled.push(p.id);
      continue;
    }
    if (/-g\d+$/.test(p.id)) {
      // ARIA radio group, 北森 Phoenix radio group & 智联 .zp-radio pill group.
      const group = find('[data-cp-fill-id="' + p.id + '"]');
      if (!group && p.mappingKey) { missing.push(p.id); continue; }
      if (!group) { failed.push(p.label || p.id); continue; }
      const isPhoenix = group.classList?.contains("phoenix-radio-group");
      const isZpRadio = group.classList?.contains("zp-radio");
      const choices = Array.from(group.querySelectorAll(isPhoenix ? ".phoenix-radio" : isZpRadio ? ".zp-radio__item" : "[role='radio']"));
      const isOn = (choice) => isPhoenix
        ? (choice.classList.contains("phoenix-radio--checked") || !!choice.querySelector(".phoenix-checkbox__realInput--checked, .phoenix-radio__circle--checked, .phoenix-radio__dot--checked"))
        : isZpRadio
          ? choice.classList.contains("zp-radio__item-bg")
          : choice.getAttribute("aria-checked") === "true";
      const labelOf = (choice) => clean((isPhoenix ? choice.querySelector(".phoenix-radio__radio-text") || choice : choice).textContent);
      if ((group.getAttribute("data-cp-user-edited") === "1" && !p.manualOverride) || (!p.forceOverwrite && choices.some(isOn))) { skipped.push(p.id); continue; }
      const wanted = [p.value, ...(p.alternatives || [])].filter(Boolean);
      const target = wanted.map((val) => choices.find((choice) => labelOf(choice) === val)).find(Boolean)
        || wanted.map((val) => choices.find((choice) => labelOf(choice).includes(val))).find(Boolean);
      if (!target || target.getAttribute("aria-disabled") === "true" || target.classList?.contains("phoenix-radio--disabled")) { failed.push(p.label || p.id); continue; }
      const clickNode = (isPhoenix && target.querySelector(".phoenix-radio__wrapper")) || target;
      clickNode.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      clickNode.click();
      await sleep(80);
      if (!isOn(target)) { failed.push(p.label || p.id); continue; }
      mark(group, p.source || "profile", p.answerId);
      confirmManual(group, p);
      filled.push(p.id);
      continue;
    }
    const el = find('[data-cp-fill-id="' + p.id + '"]');
    if (!el && p.mappingKey) { missing.push(p.id); continue; }
    // 飞书 ATSX .atsx-date-picker-period-month：无可见 input，由两个可点击的 label div 展示起止年月。
    if (el && p.tag === "custom-date" && el.classList?.contains("atsx-date-picker-period-month-label")) {
      const wrap = el.closest(".atsx-date-picker-period-month") || el.parentElement;
      const labels = wrap ? Array.from(wrap.querySelectorAll(".atsx-date-picker-period-month-label")) : [el];
      const group = labels.map((lbl) => {
        const id = lbl.getAttribute("data-cp-fill-id");
        const pair = lbl === el ? p : pairs.find((other) => other.id === id && other.value && !pickerDone.has(other.id));
        if (!pair) return null;
        const allowOverwrite = !!pair.forceOverwrite || (!!pair.retry && lbl.getAttribute("data-cp-filled") && lbl.getAttribute("data-cp-user-edited") !== "1");
        const cur = readPeriodLabelText(lbl);
        if ((!pair.manualOverride && lbl.getAttribute("data-cp-user-edited") === "1") || (cur && !allowOverwrite)) {
          pickerDone.add(pair.id);
          skipped.push(pair.id);
          return null;
        }
        return { lbl, pair };
      }).filter(Boolean);
      for (const { pair } of group) pickerDone.add(pair.id);
      if (!group.length) continue;
      const okSet = await pickPeriodMonthGroup(wrap, group);
      for (const { lbl, pair } of group) {
        if (okSet.has(pair.id)) {
          mark(wrap || lbl, pair.source || "profile", pair.answerId);
          lbl.setAttribute("data-cp-filled", pair.source || "profile");
          if ((pair.source || "profile") === "profile") lbl.setAttribute("data-cp-profile-filled", "1");
          if (pair.answerId) lbl.setAttribute("data-cp-answer-id", pair.answerId);
          confirmManual(lbl, pair);
          filled.push(pair.id);
        } else {
          failed.push(pair.label || pair.id);
        }
      }
      continue;
    }
    const rich = !!el && el.isContentEditable && !/^(?:INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    const allowCalOverwrite = !!p.forceOverwrite || (!!p.retry && el?.getAttribute("data-cp-filled") && el.getAttribute("data-cp-user-edited") !== "1");
    if (el && el.readOnly && el.closest(".ant-calendar-picker, .atsx-calendar-picker")) {
      if (el.getAttribute("data-cp-user-edited") === "1" && !p.manualOverride) { skipped.push(p.id); continue; }
      if (el.value && String(el.value).trim() && !allowCalOverwrite) { skipped.push(p.id); continue; }
      if (await pickAntCalendar(el, p.value)) { mark(el, p.source || "profile", p.answerId); confirmManual(el, p); filled.push(p.id); }
      else failed.push(p.label || p.id);
      continue;
    }
    if (el && el.readOnly && el.closest("[class*='sd-Dropdown-container']")) {
      if (el.getAttribute("data-cp-user-edited") === "1" && !p.manualOverride) { skipped.push(p.id); continue; }
      if (el.value && String(el.value).trim() && !allowCalOverwrite) { skipped.push(p.id); continue; }
      const isSdLocation = !!(el.closest("[class*='location_info'], [class*='region_info']") || /省市区|省市|选择地区/.test(el.getAttribute("placeholder") || ""));
      if (await (isSdLocation ? pickSdLocation(el, p.value) : pickSdCalendar(el, p.value))) { mark(el, p.source || "profile", p.answerId); confirmManual(el, p); filled.push(p.id); }
      else failed.push(p.label || p.id);
      continue;
    }
    // 「请选择学校」 that is only a trigger: a click opens a 「选择学校 / 专业」 pop-up
    // (智联 hotjob, 海康) where the item is searched, clicked and confirmed —
    // anything typed into the box itself is thrown away.
    if (el && el.tagName === "INPUT" && !el.disabled && (!el.type || el.type === "text" || el.type === "search")
      && /^(?:请|点击)?(?:选择|选取)/.test(clean(el.getAttribute("placeholder")))
      && !/时间|日期|年月|年份|date|time/i.test(`${el.getAttribute("placeholder") || ""} ${p.label || ""}`)
      && !el.closest(`${LIBRARY_PICKER}, .ant-calendar-picker, .atsx-calendar-picker, .ant-select, .el-select, .el-cascader, .ant-cascader-picker, [role='combobox'], [class*='sd-Dropdown-container']`)
      && !(String(el.value || "").trim() && !p.forceOverwrite)) {
      if (el.getAttribute("data-cp-user-edited") === "1" && !p.manualOverride) { skipped.push(p.id); continue; }
      const picked = await pickSearchModal(el, p);
      if (picked === "picked") { mark(el, p.source || "profile", p.answerId); confirmManual(el, p); filled.push(p.id); continue; }
      if (picked === "nomatch") { failed.push(p.label || p.id); reasons[p.label || p.id] = `弹窗里没搜到「${clean(p.value).slice(0, 20)}」，请在弹窗里手动选择`; continue; }
      // "nomodal": an ordinary box after all — type into it below.
    }
    if (!el || (p.tag && (rich ? p.tag !== "richtext" : el.tagName.toLowerCase() !== p.tag)) || el.disabled || (el.readOnly && !(el.tagName === "INPUT" && el.closest(LIBRARY_PICKER)))) {
      failed.push(p.label || p.id);
      continue;
    }
    const phExact = /^(?:[-—–_./\\*·•\s]+|n\/?a|null|undefined|none|nil|tbd|暂无|暂未填写|暂未选择|未填写|未填|未选择|未选|未知|不限|全部|无数据|无选项|无匹配|无结果|待填写|待选择|待完善|待补充|待定|空|请选择|请填写|请输入|请选取|请搜索|请勾选|选择|选取|输入|填写|搜索|勾选|点选|select|choose|pick|search|enter|input|type|invalid\s*date|nan|0{4}[-/.]0{1,2}[-/.]0{1,2}(?:[t\s]0{1,2}:0{1,2}(?::0{1,2})?)?|1900[-/.]0?1[-/.]0?1|1970[-/.]0?1[-/.]0?1|yyyy[-/.]mm(?:[-/.]dd)?|mm[-/.]dd[-/.]yyyy|年\s*[-/]\s*月(?:\s*[-/]\s*日)?)$/i;
    const phPrefix = /^(?:[-—–\s]*(?:请|点击|點擊|先|麻煩|麻烦)\s*(?:先|您|点击|點擊)?\s*(?:选择|选取|選擇|选填|输入|輸入|填写|填寫|搜索|勾选|点选|上传|完善|补充|提供|指定)|(?:输入|填写)(?:您的|工作|公司|单位|学校|专业|姓名|名称|部门|职位|岗位|内容|信息|文字|关键词|关键字|证明人)|(?:选择|选取|输入|填写|搜索|勾选|点选)\s*(?:一项|选项|内容|这里|此处|关键词|关键字|\.{2,}|…)|[-—–\s]*please\s+(?:select|choose|pick|enter|input|type|fill|search|specify|provide)\b|[-—–\s]*(?:select|choose|pick)\s*(?:an?\b|one\b|your\b|the\b|option\b|item\b|from\b|\.{2,}|…)|search(?:\s*\.{2,}|\s*…|\s+here$)|(?:enter|input|type)\s+(?:here\b|your\b|an?\b|text\b|\.{2,}|…)|(?:此项|该项|本项)?必填|(?:this field is )?required\b)|(?:未填写|不能为空)$/i;
    const isPh = (v) => {
      const r = String(v ?? "").normalize("NFKC").trim();
      if (!r) return true;
      const st = r.replace(/^[「“"'(\[（【\s]+|[」”"')\]）】\s。！!？?]+$/g, "").trim();
      return !st || phExact.test(r) || phExact.test(st) || phPrefix.test(r) || phPrefix.test(st);
    };
    const selected = el.tagName.toLowerCase() === "select" ? el.options[el.selectedIndex] : null;
    const placeholder = selected && (!selected.value || isPh(clean(selected.textContent)));
    const rawCur = rich ? clean(el.innerText) : el.value && String(el.value).trim();
    const current = rawCur && !isPh(rawCur) ? rawCur : "";
    const allowOverwrite = !!p.forceOverwrite || (!!p.retry && el.getAttribute("data-cp-filled") && el.getAttribute("data-cp-user-edited") !== "1");
    if ((!p.manualOverride && el.getAttribute("data-cp-user-edited") === "1") || (!placeholder && current && !allowOverwrite)) {
      skipped.push(p.id);
      continue;
    }
    if (rich) {
      // execCommand goes through the editor's own input handling (Quill,
      // wangEditor, CKEditor); synthetic paste handles ProseMirror/TipTap in
      // background/modern editors before falling back to textContent.
      const flat = (text) => String(text || "").replace(/\s+/g, "");
      const richText = () => flat(el.innerText ?? el.textContent ?? "");
      const snippet = flat(p.value).slice(0, 40);
      el.setAttribute("data-cp-filling", "1");
      try {
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        let inserted = false;
        try { inserted = document.execCommand("insertText", false, p.value); } catch { inserted = false; }
        if ((!inserted || !richText().includes(snippet)) && typeof DataTransfer === "function" && typeof ClipboardEvent === "function") {
          try {
            const escHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            const html = String(p.value).split(/\r?\n/).map((line) => `<p>${escHtml(line) || "<br>"}</p>`).join("");
            const dt = new DataTransfer();
            dt.setData("text/plain", String(p.value));
            dt.setData("text/html", html);
            el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
            await sleep(40);
          } catch {}
        }
        if (!richText().includes(snippet)) {
          el.textContent = p.value;
          el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: p.value }) : new Event("input", { bubbles: true }));
        }
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.blur();
        if (typeof FocusEvent === "function") el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await sleep(60);
      } finally {
        el.removeAttribute("data-cp-filling");
      }
      if (!richText().includes(snippet)) { failed.push(p.label || p.id); continue; }
      mark(el, p.source || "profile", p.answerId);
      confirmManual(el, p);
      filled.push(p.id);
      continue;
    }
    const tag = el.tagName.toLowerCase();
    const picker = tag === "input" ? el.closest(PICKER) : null;
    if (p.value === "至今" && (picker || el.type === "date" || el.type === "month")) {
      if (await tickUntilNow(el, p.source || "profile")) filled.push(p.id);
      else failed.push(p.label || p.id);
      continue;
    }
    if (picker) {
      // If the companion end input of this RangePicker is "至今", tick the
      // companion toggle BEFORE filling start so blurring a single input won't wipe it.
      const untilNowEntry = Array.from(picker.querySelectorAll("input"))
        .map((input) => ({ input, pair: pairs.find((other) => other.id === input.getAttribute("data-cp-fill-id") && other.value === "至今" && !pickerDone.has(other.id)) }))
        .find((x) => !!x.pair);
      if (untilNowEntry) {
        const ticked = await tickUntilNow(picker, untilNowEntry.pair.source || "profile");
        if (ticked) {
          untilNowEntry.input.setAttribute("data-cp-until-now", "1");
          pickerDone.add(untilNowEntry.pair.id);
          filled.push(untilNowEntry.pair.id);
          await sleep(60);
        }
      }
      // A range picker (开始 + 结束 in one widget) throws away a half-typed
      // range on blur, so both of its inputs are typed before it loses focus.
      const group = Array.from(picker.querySelectorAll("input")).map((input) => {
        const id = input.getAttribute("data-cp-fill-id");
        const pair = input === el ? p : pairs.find((other) => other.id === id && other.value && other.value !== "至今");
        const allowPickerOverwrite = pair && (!!pair.forceOverwrite || (!!pair.retry && (input.getAttribute("data-cp-filled") || picker.getAttribute("data-cp-filled")) && input.getAttribute("data-cp-user-edited") !== "1"));
        if (pair && ((!pair.manualOverride && input.getAttribute("data-cp-user-edited") === "1") || (input.value && String(input.value).trim() && !allowPickerOverwrite))) {
          pickerDone.add(pair.id);
          skipped.push(pair.id);
          return null;
        }
        return pair && !input.disabled && (!input.readOnly || input.closest(LIBRARY_PICKER)) ? { input, pair } : null;
      }).filter(Boolean);
      if (group.length === 1 && group[0].input.readOnly && group[0].input.closest(".ivu-date-picker, .el-date-editor--month")) {
        const { input, pair } = group[0];
        pickerDone.add(pair.id);
        const accepted = await pickModernCalendar(input, pair.value);
        if (!accepted) { failed.push(pair.label || pair.id); continue; }
        mark(picker, pair.source || "profile", pair.answerId);
        input.setAttribute("data-cp-filled", pair.source || "profile");
        if ((pair.source || "profile") === "profile") input.setAttribute("data-cp-profile-filled", "1");
        if (pair.answerId) input.setAttribute("data-cp-answer-id", pair.answerId);
        confirmManual(input, pair);
        filled.push(pair.id);
        continue;
      }
      if (group.length === 2 && group.every((g) => g.input.readOnly) && picker.matches(".next-range-picker, .deep-range-picker")) {
        for (const { pair } of group) pickerDone.add(pair.id);
        const rangeOk = await pickModernCalendarRange(picker, group);
        if (rangeOk) {
          for (const { input, pair } of group) {
            mark(picker, pair.source || "profile", pair.answerId);
            input.setAttribute("data-cp-filled", pair.source || "profile");
            if ((pair.source || "profile") === "profile") input.setAttribute("data-cp-profile-filled", "1");
            if (pair.answerId) input.setAttribute("data-cp-answer-id", pair.answerId);
            confirmManual(input, pair);
            filled.push(pair.id);
          }
          continue;
        }
        for (const { pair } of group) failed.push(pair.label || pair.id);
        continue;
      }
      for (const { input, pair } of group) {
        pickerDone.add(pair.id);
        // A background tab may not take real focus; the synthetic focusin /
        // focusout pair reaches React's and Vue's listeners either way.
        input.focus();
        input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        setControlValue(input, pair.value, nativeInputSetter);
        input.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: String(pair.value) }) : new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
        await sleep(80);
      }
      if (!group.length) continue;
      const last = group[group.length - 1].input;
      last.blur();
      last.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await sleep(150);
      let anyRejected = false;
      const rejectedGroup = [];
      for (const { input, pair } of group) {
        const accepted = clean(input.value) === clean(pair.value);
        if (!accepted) {
          anyRejected = true;
          rejectedGroup.push({ input, pair });
        }
      }
      if (anyRejected && group.length === 2 && picker.matches(LIBRARY_PICKER)) {
        const rangeOk = await pickModernCalendarRange(picker, group);
        if (rangeOk) {
          for (const { input, pair } of group) {
            mark(picker, pair.source || "profile", pair.answerId);
            input.setAttribute("data-cp-filled", pair.source || "profile");
            if ((pair.source || "profile") === "profile") input.setAttribute("data-cp-profile-filled", "1");
            if (pair.answerId) input.setAttribute("data-cp-answer-id", pair.answerId);
            confirmManual(input, pair);
            filled.push(pair.id);
          }
          continue;
        }
      }
      for (const { input, pair } of group) {
        let accepted = clean(input.value) === clean(pair.value);
        if (!accepted && input.closest(LIBRARY_PICKER)) {
          accepted = await pickModernCalendar(input, pair.value);
        }
        if (!accepted) { failed.push(pair.label || pair.id); continue; }
        mark(picker, pair.source || "profile", pair.answerId);
        input.setAttribute("data-cp-filled", pair.source || "profile");
        // Memory reads the input itself, not the outlined wrapper.
        if ((pair.source || "profile") === "profile") input.setAttribute("data-cp-profile-filled", "1");
        if (pair.answerId) input.setAttribute("data-cp-answer-id", pair.answerId);
        confirmManual(input, pair);
        filled.push(pair.id);
      }
      continue;
    }
    // A number box takes "3.8" from "3.8/4.0"; a date box only ISO; YYYY / maxlength=4 boxes only the 4-digit year.
    const write = el.type === "number" ? (String(p.value).match(/-?\d+(?:\.\d+)?/) || [""])[0]
      : el.type === "date" || el.type === "month" ? normalizeDate(p.value, el.type)
      : tag === "input" && (/^\s*YYYY\s*$/i.test(clean(el.getAttribute("placeholder") || "")) || Number(el.getAttribute("maxlength")) === 4) && /\d{4}/.test(String(p.value || "")) ? (String(p.value).match(/\d{4}/)?.[0] || p.value)
      : p.value;
    if (!write) { failed.push(p.label || p.id); continue; }
    // AutoComplete / Combobox 组件：必须点选下拉里的候选才会被网页保留，输入态会在失焦时被清空。
    const isStrictAutoComplete = tag === "input" && !!el.closest(".phoenix-auto-complete-container, .ant-select-auto-complete, .atsx-select-auto-complete, .el-autocomplete, .MuiAutocomplete-root");
    const isAriaCombobox = tag === "input" && !el.readOnly && (el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") === "list");
    if (isStrictAutoComplete || isAriaCombobox) {
      const acResult = await pickSuggestion(el, write, !isStrictAutoComplete);
      if (acResult === true) { mark(el, p.source || "profile", p.answerId); confirmManual(el, p); filled.push(p.id); continue; }
      if (acResult !== "nomodal") { failed.push(p.label || p.id); reasons[p.label || p.id] = `网站的下拉列表里没有「${write.slice(0, 20)}」，请输入后从列表里点选`; continue; }
    }
    let matchedSelectText = null;
    rememberPrev(el, tag === "select" ? (el.options[el.selectedIndex]?.textContent || "") : el.value || "");
    if (tag === "select") {
      const PLACEHOLDER_OPT = /^(?:[-—]+\s*)?(?:请(?:选择|选取)|please\s*(?:select|choose)|select\s*(?:one|an?\b))/i;
      const realOptions = () => Array.from(el.options).filter((o) => !o.disabled && !!o.value && !PLACEHOLDER_OPT.test(clean(o.textContent)));
      // Cascading child <select> (e.g. 51job 户口所在地/籍贯 市级下拉) populates shortly after its parent fires change.
      if (!realOptions().length) {
        for (let waited = 0; waited < 400 && !realOptions().length; waited += 50) await sleep(50);
      }
      const opts = realOptions();
      const candidates = [p.value, ...(Array.isArray(p.alternatives) ? p.alternatives : [])].map((v) => clean(v)).filter(Boolean);
      let match = null;
      for (const cand of candidates) {
        match = opts.find((o) => clean(o.textContent) === cand);
        if (match) break;
      }
      if (!match && opts.length) {
        const stripSuffix = (s) => s.replace(/(?:特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|地区|省|市|盟|区|县)$/, "") || s;
        const valNorm = clean(p.value);
        const scored = opts
          .map((o) => {
            const t = clean(o.textContent);
            const b = stripSuffix(t);
            const hit = (b.length >= 2 && valNorm.includes(b)) || (valNorm.length >= 2 && t.includes(valNorm));
            return hit ? { o, score: t.length } : null;
          })
          .filter(Boolean)
          .sort((a, b) => b.score - a.score);
        if (scored.length) match = scored[0].o;
      }
      if (!match) { failed.push(p.label || p.id); continue; }
      el.value = match.value;
      matchedSelectText = clean(match.textContent);
    } else if (tag === "textarea") {
      if (typeof FocusEvent === "function") el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      setControlValue(el, write, nativeTextareaSetter);
    } else {
      if (typeof FocusEvent === "function") el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      setControlValue(el, write, nativeInputSetter);
    }
    el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: String(write) }) : new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    if ((tag === "input" || tag === "textarea") && typeof FocusEvent === "function") {
      el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    }
    // Controlled components can revert after input/change handlers run.
    await sleep(60);
    let actual = tag === "select" ? clean(el.options[el.selectedIndex]?.textContent) : String(el.value || "");
    const expected = tag === "select" ? (matchedSelectText || p.value) : String(write);
    // Read-back verification & controlled-input retry: if React/Vue/Angular/Workday swallowed or reverted
    // the value on first write, retry with full focus -> select -> beforeinput -> input -> change -> blur sequence.
    if (clean(actual) !== clean(expected) && (tag === "input" || tag === "textarea")) {
      const retrySetter = tag === "textarea" ? nativeTextareaSetter : nativeInputSetter;
      const bareVal = String(write || "").replace(/[（(][^）)]*[）)]/g, "").trim();
      const attempts = bareVal && bareVal !== String(write || "") && /学校|院校|专业|school|major/i.test(p.label || "")
        ? [write, bareVal]
        : [write];
      for (const attempt of attempts) {
        el.focus();
        el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        try { if (typeof el.select === "function") el.select(); } catch {}
        setControlValue(el, attempt, retrySetter);
        if (typeof InputEvent === "function") {
          el.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: String(attempt) }));
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: String(attempt) }));
        } else {
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
        el.dispatchEvent(new Event("change", { bubbles: true }));
        if (p.spinbutton || el.getAttribute("role") === "spinbutton") {
          el.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", keyCode: 9, bubbles: true }));
        }
        el.blur();
        el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await sleep(90);
        actual = String(el.value || "");
        if (clean(actual) && (clean(actual) === clean(expected) || clean(actual) === clean(attempt))) break;
      }
    }
    const numericMatch = (p.spinbutton || el.getAttribute("role") === "spinbutton" || el.type === "number") && /^\d+$/.test(clean(actual)) && /^\d+$/.test(clean(expected)) && Number(clean(actual)) === Number(clean(expected));
    if (clean(actual) !== clean(expected) && !numericMatch) {
      failed.push(p.label || p.id);
      reasons[p.label || p.id] = reasons[p.label || p.id] || "网页控件没有保留写入的值，请手动确认";
      continue;
    }
    mark(el, p.source || "profile", p.answerId);
    confirmManual(el, p);
    filled.push(p.id);
    if (tag === "input") pickOwnWordsChoice(el);
  }
  return { filled, failed, skipped, reasons, missing };

  // The pop-up behind a 「请选择学校」 box: type into its search, click the one item
  // that is the value (「统计学」, or 「统计学(研究生)」 — never 「南京大学金陵学院」 for
  // 南京大学), press its 确定. "picked" / "nomatch" (closed again) / "nomodal".
  async function pickSearchModal(el, p) {
    const MODAL_SEL = ".ant-modal-wrap, .el-dialog__wrapper, .el-overlay-dialog, .layui-layer, .vxe-modal--box, .ivu-modal-wrap, .arco-modal-wrapper, .semi-modal-wrap, [role='dialog']";
    const shown = (node) => { const r = node.getBoundingClientRect(); const st = getComputedStyle(node); return r.width > 0 && r.height > 0 && st.display !== "none" && st.visibility !== "hidden"; };
    const openModals = () => qAll(MODAL_SEL).filter((m) => shown(m) && !m.contains(el));
    const before = new Set(openModals());
    el.focus?.();
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el.click();
    let modal = null;
    for (let waited = 0; waited < 900 && !modal; waited += 100) {
      await sleep(100);
      assertActive();
      modal = openModals().find((m) => !before.has(m)) || null;
    }
    if (!modal) return "nomodal";
    const BUTTON_WORDS = /^(?:确\s*定|确\s*认|完\s*成|ok|保\s*存|取\s*消|关\s*闭|cancel|close|搜\s*索|清\s*空|重\s*置|×|x)$/i;
    const buttonsMatching = (re) => Array.from(modal.querySelectorAll("button, .ant-btn, .el-button, .layui-layer-btn a, [role='button']")).filter((b) => shown(b) && re.test(clean(b.textContent)));
    const closeModal = async () => {
      const cancel = buttonsMatching(/^(?:取\s*消|关\s*闭|cancel|close)$/i)[0] || modal.querySelector(".ant-modal-close, .el-dialog__headerbtn, .layui-layer-close, .ivu-modal-close");
      if (cancel) cancel.click();
      else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
      await sleep(250);
    };
    const search = Array.from(modal.querySelectorAll("input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([readonly])")).filter(shown)[0];
    const raw = clean(p.value);
    // 「机械工程 · 控制与机电方向」 is searched as 机械工程; 「复旦大学（邯郸校区）」 as 复旦大学.
    const queries = [...new Set([raw, raw.split(/\s*[·•|｜]\s*/)[0], raw.replace(/[（(][^）)]*[）)]/g, ""), ...(p.alternatives || []).map(clean)].map((q) => clean(q)).filter((q) => q.length >= 2))];
    const bare = (t) => clean(t).replace(/[（(][^）)]*[）)]\s*$/, "").trim();
    const items = () => Array.from(modal.querySelectorAll("li, span, a, div, td, label, [role='option']")).filter((node) => {
      if (!shown(node) || node.closest("button, .ant-btn, .el-button, .ant-modal-footer, .el-dialog__footer, .layui-layer-btn") || node.querySelector("input, button")) return false;
      const t = clean(node.textContent);
      if (!t || t.length > 40 || BUTTON_WORDS.test(t)) return false;
      // The innermost element that carries the whole text.
      return !Array.from(node.children).some((child) => clean(child.textContent) === t);
    });
    const best = (query) => {
      const list = items();
      return list.find((node) => clean(node.textContent) === query) || list.filter((node) => bare(node.textContent) === query)[0] || null;
    };
    let target = null;
    for (const query of queries) {
      if (search) {
        search.focus();
        setControlValue(search, query, nativeInputSetter);
        search.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: query }) : new Event("input", { bubbles: true }));
        search.dispatchEvent(new Event("change", { bubbles: true }));
        search.dispatchEvent(new KeyboardEvent("keyup", { key: query.slice(-1), bubbles: true }));
      }
      // The list comes back from the server a moment later.
      for (let waited = 0; waited < 2600 && !target; waited += 150) {
        await sleep(150);
        assertActive();
        target = best(query);
      }
      if (target || !search) break;
    }
    if (!target) { await closeModal(); return "nomatch"; }
    target.scrollIntoView?.({ block: "nearest" });
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    target.click();
    await sleep(150);
    const confirm = buttonsMatching(/^(?:确\s*定|确\s*认|完\s*成|ok|保\s*存)$/i)[0];
    if (confirm) confirm.click();
    for (let waited = 0; waited < 1500; waited += 100) {
      await sleep(100);
      if (!shown(modal) && String(el.value || "").trim()) break;
    }
    if (shown(modal)) { await closeModal(); return "nomatch"; }
    return String(el.value || "").trim() ? "picked" : "nomatch";
  }

  // Moka 的籍贯 / 所在地：省 → 市 → 县三个标签页，点到哪算哪，最后按「确认」才写进框。
  async function pickSdLocation(el, value) {
    const PROVINCE_CITIES_RAW =
      "北京:北京|上海:上海|天津:天津|重庆:重庆|香港:香港|澳门:澳门|" +
      "河北:石家庄,唐山,秦皇岛,邯郸,邢台,保定,张家口,承德,沧州,廊坊,衡水,雄安|" +
      "山西:太原,大同,阳泉,长治,晋城,朔州,晋中,运城,忻州,临汾,吕梁|" +
      "内蒙古:呼和浩特,包头,乌海,赤峰,通辽,鄂尔多斯,呼伦贝尔,巴彦淖尔,乌兰察布,兴安,锡林郭勒,阿拉善|" +
      "辽宁:沈阳,大连,鞍山,抚顺,本溪,丹东,锦州,营口,阜新,辽阳,盘锦,铁岭,朝阳,葫芦岛|" +
      "吉林:长春,吉林,四平,辽源,通化,白山,松原,白城,延边|" +
      "黑龙江:哈尔滨,齐齐哈尔,鸡西,鹤岗,双鸭山,大庆,伊春,佳木斯,七台河,牡丹江,黑河,绥化,大兴安岭|" +
      "江苏:南京,无锡,徐州,常州,苏州,南通,连云港,淮安,盐城,扬州,镇江,泰州,宿迁,昆山,江阴,常熟,张家港,太仓|" +
      "浙江:杭州,宁波,温州,嘉兴,湖州,绍兴,金华,衢州,舟山,台州,丽水,义乌,慈溪,余姚|" +
      "安徽:合肥,芜湖,蚌埠,淮南,马鞍山,淮北,铜陵,安庆,黄山,滁州,阜阳,宿州,六安,亳州,池州,宣城|" +
      "福建:福州,厦门,莆田,三明,泉州,漳州,南平,龙岩,宁德,晋江|" +
      "江西:南昌,景德镇,萍乡,九江,新余,鹰潭,赣州,吉安,宜春,抚州,上饶|" +
      "山东:济南,青岛,淄博,枣庄,东营,烟台,潍坊,济宁,泰安,威海,日照,临沂,德州,聊城,滨州,菏泽|" +
      "河南:郑州,开封,洛阳,平顶山,安阳,鹤壁,新乡,焦作,濮阳,许昌,漯河,三门峡,南阳,商丘,信阳,周口,驻马店,济源|" +
      "湖北:武汉,黄石,十堰,宜昌,襄阳,鄂州,荆门,孝感,荆州,黄冈,咸宁,随州,恩施,仙桃,潜江,天门|" +
      "湖南:长沙,株洲,湘潭,衡阳,邵阳,岳阳,常德,张家界,益阳,郴州,永州,怀化,娄底,湘西|" +
      "广东:广州,韶关,深圳,珠海,汕头,佛山,江门,湛江,茂名,肇庆,惠州,梅州,汕尾,河源,阳江,清远,东莞,中山,潮州,揭阳,云浮|" +
      "广西:南宁,柳州,桂林,梧州,北海,防城港,钦州,贵港,玉林,百色,贺州,河池,来宾,崇左|" +
      "海南:海口,三亚,三沙,儋州,文昌,琼海,万宁,五指山,东方|" +
      "四川:成都,自贡,攀枝花,泸州,德阳,绵阳,广元,遂宁,内江,乐山,南充,眉山,宜宾,广安,达州,雅安,巴中,资阳,阿坝,甘孜,凉山|" +
      "贵州:贵阳,六盘水,遵义,安顺,毕节,铜仁,黔西南,黔东南,黔南|" +
      "云南:昆明,曲靖,玉溪,保山,昭通,丽江,普洱,临沧,楚雄,红河,文山,西双版纳,大理,德宏,怒江,迪庆|" +
      "西藏:拉萨,日喀则,昌都,林芝,山南,那曲,阿里|" +
      "陕西:西安,铜川,宝鸡,咸阳,渭南,延安,汉中,榆林,安康,商洛|" +
      "甘肃:兰州,嘉峪关,金昌,白银,天水,武威,张掖,平凉,酒泉,庆阳,定西,陇南,临夏,甘南|" +
      "青海:西宁,海东,海北,黄南,海南州,果洛,玉树,海西|" +
      "宁夏:银川,石嘴山,吴忠,固原,中卫|" +
      "新疆:乌鲁木齐,克拉玛依,吐鲁番,哈密,昌吉,博尔塔拉,巴音郭楞,阿克苏,克孜勒苏,喀什,和田,伊犁,塔城,阿勒泰,石河子|" +
      "台湾:台北,新北,桃园,台中,台南,高雄,基隆,新竹,嘉义";
    const cityToProv = {};
    for (const seg of PROVINCE_CITIES_RAW.split("|")) {
      const [prov, citiesStr] = seg.split(":");
      if (prov && citiesStr) for (const c of citiesStr.split(",")) if (c) cityToProv[c] = prov;
    }
    const field = el.closest("[class*='location_info'], [class*='region_info'], [class*='sd-Dropdown-container']");
    const menu = () => field.querySelector("[class*='menu-wrapper']");
    const tags = () => Array.from(menu()?.querySelectorAll("[class*='page-container'] [class*='sd-Tag-container']") || []).filter((tag) => tag.getClientRects().length);
    const text = (tag) => clean(tag.textContent);
    const base = (name) => name.replace(/(?:特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|地区|省|市|盟|区|县)$/, "") || name;
    const reads = (tag, rest) => rest.startsWith(text(tag)) || (base(text(tag)).length >= 2 && rest.includes(base(text(tag))));
    let rest = clean(value).replace(/[\s/,，、|>\-]+/g, "");
    el.focus();
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.click();
    for (let waited = 0; waited < 900 && !tags().length; waited += 100) await sleep(100);
    if (!tags().length) return false;
    const closeMenu = () => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); document.body.click(); };
    const advance = (tag) => { const name = text(tag); rest = rest.slice(rest.includes(base(name)) ? rest.indexOf(base(name)) + base(name).length : 0).replace(/^(?:省|市|区|县)/, ""); tag.click(); };
    let first = tags().find((tag) => reads(tag, rest));
    if (!first) {
      const strippedCity = rest.replace(/[市省区县]$/g, "");
      const prov = cityToProv[strippedCity] || Object.entries(cityToProv).find(([city]) => city.length >= 2 && rest.includes(city))?.[1];
      if (prov) first = tags().find((tag) => text(tag).startsWith(prov) || base(text(tag)) === prov);
    }
    if (first) { advance(first); await sleep(250); } else {
      // 兜底：不在映射表里的县级市，一个省一个省点开看。
      const provinces = tags().map(text);
      let found = false;
      for (const name of provinces) {
        tags().find((tag) => text(tag) === name)?.click();
        await sleep(120);
        const city = tags().find((tag) => reads(tag, rest));
        if (city) { advance(city); await sleep(250); found = true; break; }
        menu()?.querySelector("[class*='sd-Tabs-item']")?.click();
        await sleep(120);
      }
      if (!found) { closeMenu(); return false; }
    }
    for (let level = 0; level < 2 && rest; level++) {
      const next = tags().find((tag) => reads(tag, rest));
      if (!next) break;
      advance(next);
      await sleep(250);
    }
    if (!menu()) return !!clean(el.value);
    (menu().querySelector("[class*='confirm'] button") || menu().querySelector("[class*='confirm']"))?.click();
    await sleep(300);
    return !!clean(el.value);
  }

  // Moka 日历：先到年（默认停在 1990），再点月，有日的再点日。
  // 老版 Ant Design / atsx 日历：日期面板里有输入框，打进去回车；月份面板翻年点月；有年月按钮时也能切换。
  async function pickAntCalendar(el, value) {
    const m = /(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/.exec(String(value));
    if (!m) return false;
    const year = Number(m[1]); const month = Number(m[2]); const day = m[3] ? Number(m[3]) : 0;
    const shown = (node) => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
    const PANEL_SEL = ".ant-calendar-picker-container, .atsx-calendar-picker-container";
    // The panel this click opened: a neighbouring calendar's panel may still be fading out.
    const before = new Set(qAll(PANEL_SEL).filter(shown));
    const panel = () => { const open = qAll(PANEL_SEL).filter((node) => shown(node) && !String(node.className || "").includes("slide-up-leave")); return open.find((node) => !before.has(node)) || open[open.length - 1]; };
    for (let waited = 0; waited < 600 && Array.from(before).some((node) => shown(node)); waited += 100) await sleep(100);
    el.focus();
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.click();
    for (let waited = 0; waited < 900 && !panel(); waited += 100) await sleep(100);
    const box = panel();
    if (!box) return false;
    const monthPanel = () => box.querySelector(".ant-calendar-month-panel, .atsx-calendar-month-panel");
    const typed = box.querySelector(".ant-calendar-input, .atsx-calendar-input");
    if (typed && shown(typed) && (day || !monthPanel())) {
      typed.focus();
      setControlValue(typed, `${year}-${String(month).padStart(2, "0")}-${String(day || 1).padStart(2, "0")}`, nativeInputSetter);
      typed.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: typed.value }) : new Event("input", { bubbles: true }));
      await sleep(150);
      typed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      await sleep(200);
    } else if (monthPanel()) {
      for (let step = 0; step < 90; step++) {
        const at = Number(/\d{4}/.exec(box.querySelector(".ant-calendar-month-panel-year-select-content, .atsx-calendar-month-panel-year-select-content")?.textContent || "")?.[0]);
        if (!at) return false;
        if (at === year) break;
        box.querySelector(at > year ? ".ant-calendar-month-panel-prev-year-btn, .atsx-calendar-month-panel-prev-year-btn" : ".ant-calendar-month-panel-next-year-btn, .atsx-calendar-month-panel-next-year-btn")?.click();
        await sleep(40);
      }
      const cell = box.querySelectorAll("td.ant-calendar-month-panel-cell, td.atsx-calendar-month-panel-cell")[month - 1];
      const target = cell?.querySelector("a") || cell;
      if (!target || cell.classList.contains("ant-calendar-month-panel-cell-disabled") || cell.classList.contains("atsx-calendar-month-panel-cell-disabled")) return false;
      target.click();
      await sleep(200);
    } else {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
      return false;
    }
    for (let waited = 0; waited < 600 && !String(el.value || "").includes(String(year)); waited += 100) await sleep(100);
    return String(el.value || "").includes(String(year));
  }
  async function pickSdCalendar(el, value) {
    const isDayPicker = !!(el.closest("[class*='day_info']") || /年月日|日期（年月日）|yyyy[-./]mm[-./]dd/i.test(el.getAttribute("placeholder") || ""));
    const rawStr = String(value || "").trim();
    const ymOnly = /^(\d{4})[-./年](\d{1,2})月?$/.exec(rawStr);
    const normalizedVal = isDayPicker && ymOnly ? `${ymOnly[1]}-${String(Number(ymOnly[2])).padStart(2, "0")}-01` : rawStr;
    const m = /(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/.exec(normalizedVal);
    if (!m) return false;
    const dayStr = m[3] || (isDayPicker ? "1" : "");
    const box = el.closest("[class*='sd-Dropdown-container']");
    const panel = () =>
      box?.querySelector("[class*='sd-panal-menu-wrapper']") ||
      Array.from(document.querySelectorAll("[class*='sd-panal-menu-wrapper']")).find((n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ||
      null;
    el.focus();
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.click();
    for (let waited = 0; waited < 900 && !panel(); waited += 100) await sleep(100);
    if (!panel()) return false;
    for (let step = 0; step < 90; step++) {
      const shown = Number(/(\d{4})\s*年/.exec(panel()?.querySelector("[class*='sd-basic-selector-year']")?.textContent || "")?.[1]);
      if (!shown) return false;
      if (shown === Number(m[1])) break;
      panel().querySelector(shown < Number(m[1]) ? "[class*='icondoubleRight']" : "[class*='icondoubleLeft']")?.click();
      await sleep(30);
    }
    const MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
    const EN_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const monthNum = Number(m[2]);
    const monthNames = new Set([MONTHS[monthNum - 1], `${monthNum}月`, EN_MONTHS[monthNum - 1]]);
    const findMonthItem = () => Array.from(panel().querySelectorAll("[class*='sd-basic-year-item']")).find((node) => {
      const label = clean(node.textContent).toLowerCase();
      return monthNames.has(label) || label.startsWith(EN_MONTHS[monthNum - 1]);
    });
    let month = findMonthItem();
    // Moka day_info pickers may open directly in day-grid mode (header shows year + month, no 12-month grid).
    // Header month text may be Arabic ("12月"), Chinese ("十二月"), or English ("Dec").
    const parseMokaMonthHeader = (txt) => {
      const s = clean(txt);
      if (!s) return NaN;
      const num = /(\d{1,2})\s*月/.exec(s);
      if (num) return Number(num[1]);
      for (let i = MONTHS.length - 1; i >= 0; i--) {
        if (s === MONTHS[i] || s.includes(MONTHS[i])) return i + 1;
      }
      const low = s.toLowerCase();
      const enIdx = EN_MONTHS.findIndex((e) => low.startsWith(e));
      return enIdx >= 0 ? enIdx + 1 : NaN;
    };
    if (!month) {
      for (let step = 0; step < 14; step++) {
        const monthHeader = panel()?.querySelector("[class*='sd-basic-selector-month']");
        if (!monthHeader) break;
        const curMonth = parseMokaMonthHeader(monthHeader.textContent || "");
        if (!curMonth || curMonth === monthNum) break;
        const arrow = panel().querySelector(curMonth < monthNum ? "[class*='iconright']:not([class*='double'])" : "[class*='iconleft']:not([class*='double'])");
        if (!arrow) break;
        arrow.click();
        await sleep(45);
      }
    } else {
      month.click();
      await sleep(250);
    }
    if (panel() && dayStr) {
      const day = Array.from(panel().querySelectorAll("[class*='sd-panal-table-container'] *")).find((node) => !node.children.length && clean(node.textContent) === String(Number(dayStr)) && !/disabled|other|prev|next|fade/i.test(node.className || "") && !node.closest("[class*='fade'], [class*='disabled'], [class*='other'], [class*='prev'], [class*='next']"));
      if (day) { day.click(); await sleep(250); }
    }
    return new RegExp(`${m[1]}\\D+0?${monthNum}(?:\\D|$)`).test(clean(el.value));
  }

  // Fallback for readonly/controlled modern calendars across AntD, Element, Arco, Semi, TDesign, Alibaba Fusion Next, Feishu ud__picker/atsx, iView, Meituan MTD (plus date-range pickers).

  function readPeriodLabelText(node) {
    const yEl = node?.querySelector?.("[data-cy='year']");
    const mEl = node?.querySelector?.("[data-cy='month']");
    if (yEl || mEl) {
      const y = clean(yEl?.textContent);
      const mo = clean(mEl?.textContent);
      if (/^\d{4}$/.test(y) && /^(?:0?[1-9]|1[0-2])$/.test(mo)) return `${y}-${mo.padStart(2, "0")}`;
      const raw = clean(node.textContent);
      if (/^(?:至今|现在|目前|present|now|current)$/i.test(raw)) return "至今";
      return "";
    }
    const raw = clean(node?.textContent);
    if (!raw || /^(?:开始|结束|起始|截止|起止)(?:时间|日期|年月)?$|^yyyy\s*[-/.年]\s*mm(?:\s*[-/.月]\s*dd)?$/i.test(raw)) return "";
    if (/^(?:至今|现在|目前|present|now|current)$/i.test(raw)) return "至今";
    const m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})/.exec(raw);
    return m ? `${m[1]}-${m[2].padStart(2, "0")}` : "";
  }

  async function pickPeriodMonthGroup(wrap, group) {
    const done = new Set();
    const shown = (node) => !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
    const EN_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const CN_MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
    const parseD = (v) => {
      const s = String(v || "").trim();
      if (/^(?:至今|现在|目前|present|now|current)$/i.test(s)) return { untilNow: true };
      const m = /(\d{4})(?:\D+(\d{1,2})(?:\D+(\d{1,2}))?)?/.exec(s);
      return m ? { year: Number(m[1]), month: m[2] ? Number(m[2]) : 1, day: m[3] ? Number(m[3]) : null } : null;
    };
    const matchesLabel = (lbl, d) => {
      const cur = readPeriodLabelText(lbl);
      if (d.untilNow) return cur === "至今" || lbl.getAttribute("data-cp-until-now") === "1";
      return cur === `${d.year}-${String(d.month).padStart(2, "0")}`;
    };
    const clickUntilNowInPanel = async (panel) => {
      const btn = Array.from(panel.querySelectorAll("button, a, label, span, div, li")).find((n) => {
        if (!shown(n) || n.children.length > 1) return false;
        return /^(?:至今|现在|目前|present|to date|ongoing)$/i.test(clean(n.textContent));
      });
      if (!btn) return false;
      btn.click();
      await sleep(100);
      return true;
    };
    const pickInTwoColumnList = async (panel, year, month) => {
      const yearText = (n) => {
        const t = clean(n.textContent);
        return /^\d{4}\s*年?$/.test(t) ? Number(t.replace(/年$/, "")) : NaN;
      };
      const monthText = (n) => {
        const t = clean(n.textContent);
        const nm = /^0?(1[0-2]|[1-9])\s*月?$/.exec(t);
        if (nm) return Number(nm[1]);
        const ci = CN_MONTHS.indexOf(t);
        if (ci >= 0) return ci + 1;
        const low = t.toLowerCase();
        const ei = EN_MONTHS.findIndex((e) => low === e || low.startsWith(e));
        return ei >= 0 ? ei + 1 : NaN;
      };
      const lists = Array.from(panel.querySelectorAll("ul, ol, div")).filter((el) => {
        if (!shown(el) || el.children.length < 4) return false;
        const kids = Array.from(el.children);
        return kids.every((k) => k.children.length <= 1);
      });
      const yCol = panel.querySelector(".atsx-date-picker-year-list, [class*='year-list' i]") || lists.find((el) => Array.from(el.children).filter((k) => !Number.isNaN(yearText(k))).length >= 4);
      const mCol = panel.querySelector(".atsx-date-picker-month-list, [class*='month-list' i]") || lists.find((el) => el !== yCol && Array.from(el.children).filter((k) => !Number.isNaN(monthText(k))).length >= 10);
      if (!yCol || !mCol) return false;
      const yItem = Array.from(yCol.querySelectorAll("li, div, button, span, a")).find((n) => !n.children.length && yearText(n) === year);
      const mItem = Array.from(mCol.querySelectorAll("li, div, button, span, a")).find((n) => !n.children.length && monthText(n) === month);
      if (!yItem || !mItem) return false;
      yItem.click();
      await sleep(60);
      mItem.click();
      await sleep(60);
      const okBtn = Array.from(panel.querySelectorAll("button, .atsx-btn-primary, [role='button']")).find((b) => shown(b) && !b.disabled && /^(?:确定|确认|完成|ok|confirm)$/i.test(clean(b.textContent)));
      if (okBtn) { okBtn.click(); await sleep(100); }
      return true;
    };
    const openPanelFor = async (target) => {
      const before = new Set(qAll(MODERN_PANEL_SEL).filter(shown));
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      target.click();
      for (let waited = 0; waited < 900; waited += 100) {
        await sleep(100);
        const open = qAll(MODERN_PANEL_SEL).filter(shown);
        const fresh = open.find((n) => !before.has(n));
        if (fresh) return fresh;
        if (open.length && waited >= 200) return open[open.length - 1];
      }
      return null;
    };
    const subPanelSel = ".ant-picker-panel, .el-date-range-picker__content, .arco-panel-date, .arco-panel-month, .semi-datepicker-panel-range > div, .next-calendar2-panel, .ud__picker-panel, .ud__picker__panel, .atsx-date-picker-month-panel, .atsx-calendar-month-panel, .atsx-calendar-range-part, .atsx-date-picker-panel-item, .atsx-date-picker-period-month-panel";
    const pickOneTarget = async (lbl, d, sideIndex) => {
      if (d.untilNow) {
        if (wrap && await tickUntilNow(wrap, "profile")) {
          lbl.setAttribute("data-cp-until-now", "1");
          return true;
        }
        const panel = await openPanelFor(lbl);
        if (panel && await clickUntilNowInPanel(panel)) {
          await sleep(100);
          return matchesLabel(lbl, d);
        }
        return false;
      }
      let panel = qAll(MODERN_PANEL_SEL).filter(shown).slice(-1)[0] || null;
      if (sideIndex === 0 || !panel) panel = await openPanelFor(lbl);
      if (!panel) return false;
      const subs = Array.from(panel.querySelectorAll(subPanelSel)).filter(shown);
      const targetPanel = subs.length >= 2 ? (subs[sideIndex] || subs[0]) : panel;
      let ok = await selectDateInModernPanel(targetPanel, d.year, d.month, null);
      if (!ok) ok = await pickInTwoColumnList(targetPanel, d.year, d.month);
      if (!ok) {
        const typed = panel.querySelector(".atsx-calendar-input, .atsx-date-picker-input, input:not([type='hidden'])");
        if (typed && shown(typed) && !typed.readOnly) {
          typed.focus();
          setControlValue(typed, `${d.year}-${String(d.month).padStart(2, "0")}`, nativeInputSetter);
          typed.dispatchEvent(new Event("input", { bubbles: true }));
          typed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
          await sleep(120);
          ok = true;
        }
      }
      for (let waited = 0; waited < 400 && !matchesLabel(lbl, d); waited += 100) await sleep(100);
      return matchesLabel(lbl, d);
    };
    try {
      // Handle "至今" first when an external checkbox toggles the end field.
      for (const { lbl, pair } of group) {
        const d = parseD(pair.value);
        if (d?.untilNow && wrap && await tickUntilNow(wrap, pair.source || "profile")) {
          lbl.setAttribute("data-cp-until-now", "1");
          done.add(pair.id);
        }
      }
      const labelsAll = wrap ? Array.from(wrap.querySelectorAll(".atsx-date-picker-period-month-label")) : [];
      for (const { lbl, pair } of group) {
        if (done.has(pair.id)) continue;
        const d = parseD(pair.value);
        if (!d) continue;
        const idx = labelsAll.indexOf(lbl);
        const ok = await pickOneTarget(lbl, d, idx >= 0 ? idx : 0);
        if (ok) done.add(pair.id);
      }
    } finally {
      if (group.some(({ pair }) => !done.has(pair.id))) {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
      }
    }
    return done;
  }

  async function selectDateInModernPanel(box, year, month, day) {
    const shownNode = (node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    let curBox = box;
    const liveBox = () => {
      if (curBox && curBox.isConnected) return curBox;
      const open = qAll(MODERN_PANEL_SEL).filter(shownNode);
      if (open.length) curBox = open[open.length - 1];
      return curBox;
    };
    const pickYearHeader = () =>
      liveBox().querySelector(
        ".ant-picker-year-btn, .ant-picker-header-view, .el-date-picker__header-label, .el-date-range-picker__header, " +
        ".arco-picker-header-value, .semi-datepicker-navigation-month, .t-date-picker__header-controller-year, " +
        ".next-calendar-btn-year, .next-calendar2-header-text-field, .next-cal-head, " +
        ".ud__picker__header-view, .ud__picker-header-view, .ud__picker-year-btn, .ud__picker-header, " +
        ".atsx-date-picker-header-view, .atsx-date-picker-year-btn, .atsx-calendar-month-panel-year-select-content, .atsx-calendar-year-select, .atsx-calendar-header, " +
        ".ivu-date-picker-header-label, .mtd-date-picker-header-label"
      );
    const prevYearSel =
      ".ant-picker-header-super-prev-btn, .el-icon-d-arrow-left, .d-arrow-left, [aria-label*='前一年'], [aria-label*='Previous Year'], " +
      ".arco-picker-header-icon:first-child, .semi-datepicker-navigation-prev-year, .t-date-picker__header-btn--prev-year, " +
      ".next-calendar-btn-prev-year, .next-calendar2-header-left-btn-super, .next-cal-head [data-nav='-1'], " +
      ".ud__picker__super-prev-btn, .ud__picker-super-prev-btn, .ud__picker-header-super-prev-btn, .ud__picker-prev-year-btn, " +
      ".atsx-date-picker-super-prev-btn, .atsx-date-picker-prev-year-btn, .atsx-calendar-month-panel-prev-year-btn, .atsx-calendar-prev-year-btn, " +
      ".ivu-date-picker-prev-btn-arrow-double, .mtd-date-picker-prev-year-btn";
    const nextYearSel =
      ".ant-picker-header-super-next-btn, .el-icon-d-arrow-right, .d-arrow-right, [aria-label*='后一年'], [aria-label*='Next Year'], " +
      ".arco-picker-header-icon:last-child, .semi-datepicker-navigation-next-year, .t-date-picker__header-btn--next-year, " +
      ".next-calendar-btn-next-year, .next-calendar2-header-right-btn-super, .next-cal-head [data-nav='1'], " +
      ".ud__picker__super-next-btn, .ud__picker-super-next-btn, .ud__picker-header-super-next-btn, .ud__picker-next-year-btn, " +
      ".atsx-date-picker-super-next-btn, .atsx-date-picker-next-year-btn, .atsx-calendar-month-panel-next-year-btn, .atsx-calendar-next-year-btn, " +
      ".ivu-date-picker-next-btn-arrow-double, .mtd-date-picker-next-year-btn";
    const prevMonthSel =
      ".ant-picker-header-prev-btn, .el-icon-arrow-left, .arrow-left, [aria-label*='上个月'], [aria-label*='Previous Month'], " +
      ".arco-picker-header-icon-prev-month, .semi-datepicker-navigation-prev-month, .t-date-picker__header-btn--prev-month, " +
      ".next-calendar-btn-prev-month, .next-calendar2-header-left-btn, " +
      ".ud__picker__prev-btn, .ud__picker-prev-btn, .ud__picker-header-prev-btn, .ud__picker-prev-month-btn, " +
      ".atsx-date-picker-prev-btn, .atsx-date-picker-prev-month-btn, .atsx-calendar-prev-month-btn, " +
      ".ivu-date-picker-prev-btn-arrow, .mtd-date-picker-prev-month-btn";
    const nextMonthSel =
      ".ant-picker-header-next-btn, .el-icon-arrow-right, .arrow-right, [aria-label*='下个月'], [aria-label*='Next Month'], " +
      ".arco-picker-header-icon-next-month, .semi-datepicker-navigation-next-month, .t-date-picker__header-btn--next-month, " +
      ".next-calendar-btn-next-month, .next-calendar2-header-right-btn, " +
      ".ud__picker__next-btn, .ud__picker-next-btn, .ud__picker-header-next-btn, .ud__picker-next-month-btn, " +
      ".atsx-date-picker-next-btn, .atsx-date-picker-next-month-btn, .atsx-calendar-next-month-btn, " +
      ".ivu-date-picker-next-btn-arrow, .mtd-date-picker-next-month-btn";

    for (let step = 0; step < 60; step++) {
      const curYear = Number(/\d{4}/.exec(pickYearHeader()?.textContent || "")?.[0]);
      if (!curYear || curYear === year) break;
      const btn = liveBox().querySelector(curYear > year ? prevYearSel : nextYearSel);
      if (!btn) break;
      btn.click();
      await sleep(35);
    }
    box = liveBox();

    const yearGridSel =
      ".ant-picker-year-panel, .el-year-table, .arco-panel-year, .semi-datepicker-year-grid, .t-date-picker__panel-year, .next-calendar-year-table, .next-calendar2-year-table, .ud__picker__year-panel, .ud__picker-year-panel, .atsx-date-picker-year-panel, .atsx-calendar-year-panel, .ivu-date-picker-cells-year, .mtd-year-table";
    const yearGrid = box.matches?.(yearGridSel) ? box : box.querySelector(yearGridSel);
    if (!month && yearGrid) {
      const wantYear = String(year);
      const findYearCell = () =>
        Array.from(
          yearGrid.querySelectorAll(
            "td.ant-picker-cell:not(.ant-picker-cell-disabled), td:not(.disabled):not(.is-disabled), .arco-picker-cell:not(.arco-picker-cell-disabled), .semi-datepicker-year-cell:not(.semi-datepicker-year-cell-disabled), .t-date-picker__cell:not(.t-is-disabled), .next-calendar-cell:not(.next-disabled), .next-calendar2-cell:not(.next-calendar2-cell-disabled), .ud__picker__cell:not([class*='disabled']), .ud__picker-cell:not([class*='disabled']), .atsx-date-picker-cell:not([class*='disabled']), .atsx-calendar-year-panel-cell:not([class*='disabled']), .ivu-date-picker-cells-cell:not(.ivu-date-picker-cells-cell-disabled)"
          )
        ).find((c) => c.getAttribute("title") === wantYear || clean(c.textContent).replace(/年$/, "") === wantYear);
      for (let step = 0; step < 12; step++) {
        const cell = findYearCell();
        if (cell) {
          (cell.querySelector(".ant-picker-cell-inner, .arco-picker-date-value, .ud__picker-cell-inner, .cell, a, button, span, em") || cell).click();
          await sleep(140);
          return true;
        }
        const firstYear = Number(/\d{4}/.exec(clean(yearGrid.textContent))?.[0]);
        const btn = liveBox().querySelector(firstYear && firstYear > year ? prevYearSel : nextYearSel);
        if (!btn) break;
        btn.click();
        await sleep(35);
      }
      return false;
    }

    const monthGridSel =
      ".ant-picker-month-panel, .el-month-table, .arco-panel-month, .semi-datepicker-month-grid, .t-date-picker__panel-month, .next-calendar-month-table, .next-calendar2-month-table, .next-cal-grid, .ud__picker__month-panel, .ud__picker-month-panel, .atsx-date-picker-month-panel, .atsx-calendar-month-panel, .ivu-date-picker-cells-month, .mtd-month-table";
    const monthGrid = liveBox().matches?.(monthGridSel) ? liveBox() : liveBox().querySelector(monthGridSel);
    if (month && monthGrid) {
      const CN_MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
      const EN_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const cells = Array.from(
        monthGrid.querySelectorAll(
          "td.ant-picker-cell:not(.ant-picker-cell-disabled), td:not(.disabled):not(.is-disabled), .arco-picker-cell:not(.arco-picker-cell-disabled), .semi-datepicker-month-cell:not(.semi-datepicker-month-cell-disabled), .t-date-picker__cell:not(.t-is-disabled), .next-calendar-cell:not(.next-disabled), .next-calendar2-cell:not(.next-calendar2-cell-disabled), .next-cal-cell:not(.disabled), .ud__picker__cell:not([class*='disabled']), .ud__picker-cell:not([class*='disabled']), .atsx-date-picker-cell:not([class*='disabled']), .atsx-calendar-month-panel-cell:not([class*='disabled']), .ivu-date-picker-cells-cell:not(.ivu-date-picker-cells-cell-disabled)"
        )
      );
      const cell =
        cells.find((c) => {
          const t = c.getAttribute("title") || "";
          return t === `${year}-${String(month).padStart(2, "0")}` || t === `${year}-${month}` || t === `${year}年${month}月` || t === `${year}年${String(month).padStart(2, "0")}月`;
        }) ||
        cells.find((c) => {
          const txt = clean(c.textContent);
          const low = txt.toLowerCase();
          return new RegExp(`^0?${month}月?$`).test(txt) || txt === CN_MONTHS[month - 1] || low === EN_MONTHS[month - 1] || low.startsWith(EN_MONTHS[month - 1]);
        }) ||
        (cells.length === 12 ? cells[month - 1] : null);
      if (cell) {
        (cell.querySelector(".ud__picker-cell-inner, .cell, a, button, span, em") || cell).click();
        await sleep(140);
        return true;
      }
      return false;
    }

    if (month) {
      for (let step = 0; step < 14; step++) {
        const headerTexts = Array.from(
          liveBox().querySelectorAll(
            ".ant-picker-month-btn, .ant-picker-header-view, .el-date-picker__header-label, .el-date-range-picker__header, .arco-picker-header-value, .semi-datepicker-navigation-month, .t-date-picker__header-controller-month, .next-calendar-btn-month, .next-calendar2-header-text-field, .ud__picker__header-view, .ud__picker-header-view, .ud__picker-month-btn, .atsx-date-picker-header-view, .atsx-calendar-month-select, .ivu-date-picker-header-label, .mtd-date-picker-header-label"
          )
        )
          .map((n) => clean(n.textContent))
          .join(" ");
        const curMonth = Number(/(?:^|\D)(1[0-2]|0?[1-9])\s*月/.exec(headerTexts)?.[1] || /\d{4}[-./](1[0-2]|0?[1-9])/.exec(headerTexts)?.[1]);
        if (!curMonth || curMonth === month) break;
        const btn = liveBox().querySelector(curMonth > month ? prevMonthSel : nextMonthSel);
        if (!btn) break;
        btn.click();
        await sleep(35);
      }
      const targetDay = String(day || 1);
      const wantTitle = `${year}-${String(month).padStart(2, "0")}-${String(day || 1).padStart(2, "0")}`;
      const dayCells = Array.from(
        liveBox().querySelectorAll(
          "td.ant-picker-cell-in-view:not(.ant-picker-cell-disabled), .el-date-table td.available:not(.disabled), .arco-picker-cell-in-view:not(.arco-picker-cell-disabled), .semi-datepicker-day:not(.semi-datepicker-day-disabled):not(.semi-datepicker-day-outside), .t-date-picker__cell:not(.t-is-disabled):not(.t-date-picker__cell--additional), .next-calendar-cell-in-month:not(.next-disabled), .next-calendar2-cell-in-view:not(.next-calendar2-cell-disabled), .ud__picker__cell-in-view:not([class*='disabled']), .ud__picker-cell-in-view:not([class*='disabled']), .atsx-date-picker-cell-in-view:not([class*='disabled']), .atsx-calendar-cell:not([class*='disabled']):not(.atsx-calendar-last-month-cell):not(.atsx-calendar-next-month-cell), .ivu-date-picker-cells-cell:not(.ivu-date-picker-cells-cell-disabled):not(.ivu-date-picker-cells-cell-prev-month):not(.ivu-date-picker-cells-cell-next-month), .mtd-date-table td.available:not(.disabled)"
        )
      );
      const cell =
        dayCells.find((c) => c.getAttribute("title") === wantTitle || c.getAttribute("data-date") === wantTitle) ||
        dayCells.find((c) => clean(c.textContent) === targetDay);
      if (cell) {
        (cell.querySelector(".ant-picker-cell-inner, .arco-picker-date-value, .ud__picker-cell-inner, .atsx-calendar-date, span, div, a, em") || cell).click();
        await sleep(140);
        return true;
      }
    }
    return false;
  }

  async function pickModernCalendar(el, value) {
    const m = /(\d{4})(?:\D+(\d{1,2})(?:\D+(\d{1,2}))?)?/.exec(String(value || ""));
    if (!m) return false;
    const year = Number(m[1]);
    const month = m[2] ? Number(m[2]) : null;
    const day = m[3] ? Number(m[3]) : null;
    const shown = (node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const valueMatches = (v) => {
      const s = clean(v);
      if (!s) return false;
      if (month) return new RegExp(`${year}\\D+0?${month}(?:\\D|$)`).test(s);
      return s.includes(String(year));
    };
    const ivuWrap = el.closest(".ivu-date-picker");
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.focus();
    if (typeof FocusEvent === "function") el.dispatchEvent(new FocusEvent("focus", { bubbles: false }));
    el.click();
    let box = null;
    for (let waited = 0; waited < 900 && !box; waited += 100) {
      if (waited === 200 && ivuWrap) {
        const icon = ivuWrap.querySelector(".ivu-input-icon, .ivu-icon");
        if (icon) icon.click();
      }
      await sleep(100);
      const open = qAll(MODERN_PANEL_SEL).filter(shown);
      box = open[open.length - 1] || null;
    }
    if (!box) return false;
    try {
      await selectDateInModernPanel(box, year, month, day);
      for (let waited = 0; waited < 500 && !valueMatches(el.value); waited += 100) await sleep(100);
      return valueMatches(el.value);
    } finally {
      if (!valueMatches(el.value)) {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
      }
    }
  }

  async function pickModernCalendarRange(picker, group) {
    if (!group || group.length !== 2) return false;
    const parseD = (v) => {
      const m = /(\d{4})(?:\D+(\d{1,2})(?:\D+(\d{1,2}))?)?/.exec(String(v || ""));
      return m ? { year: Number(m[1]), month: m[2] ? Number(m[2]) : null, day: m[3] ? Number(m[3]) : null } : null;
    };
    const startD = parseD(group[0].pair.value);
    const endD = parseD(group[1].pair.value);
    if (!startD || !endD) return false;
    const shown = (node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    group[0].input.focus();
    group[0].input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    group[0].input.click();
    let box = null;
    for (let waited = 0; waited < 900 && !box; waited += 100) {
      await sleep(100);
      const open = qAll(MODERN_PANEL_SEL).filter(shown);
      box = open[open.length - 1] || null;
    }
    if (!box) return false;
    const subPanelSel = ".ant-picker-panel, .el-date-range-picker__content, .arco-panel-date, .arco-panel-month, .semi-datepicker-panel-range > div, .next-calendar2-panel, .ud__picker-panel, .ud__picker__panel, .atsx-date-picker-month-panel, .atsx-calendar-month-panel, .atsx-calendar-range-part, .atsx-date-picker-panel-item, .atsx-date-picker-period-month-panel";
    try {
      const subPanels = Array.from(box.querySelectorAll(subPanelSel)).filter(shown);
      const firstPanel = subPanels.length >= 2 ? subPanels[0] : box;
      const ok1 = await selectDateInModernPanel(firstPanel, startD.year, startD.month, startD.day);
      if (!ok1) return false;
      await sleep(120);
      // Re-query open panel in case clicking start switched or refreshed the right panel.
      const openNow = qAll(MODERN_PANEL_SEL).filter(shown);
      const box2 = openNow[openNow.length - 1] || box;
      const subPanels2 = Array.from(box2.querySelectorAll(subPanelSel)).filter(shown);
      const secondPanel = subPanels2.length >= 2 ? (subPanels2[1] || subPanels2[0]) : box2;
      const ok2 = await selectDateInModernPanel(secondPanel, endD.year, endD.month, endD.day);
      if (!ok2) return false;
      const confirmBtn = box2.querySelector(".ant-picker-ok button, .arco-picker-btn-confirm, .semi-datepicker-footer button.semi-button-primary, .next-date-picker-panel-ok, .next-cal-ok, .ud__picker-ok button, .atsx-date-picker-ok button, .atsx-calendar-ok-btn");
      if (confirmBtn && !confirmBtn.disabled) { confirmBtn.click(); await sleep(120); }
      for (let waited = 0; waited < 400; waited += 100) {
        if (String(group[0].input.value || "").includes(String(startD.year)) && String(group[1].input.value || "").includes(String(endD.year))) return true;
        await sleep(100);
      }
      return String(group[0].input.value || "").includes(String(startD.year)) && String(group[1].input.value || "").includes(String(endD.year));
    } finally {
      if (!String(group[0].input.value || "").includes(String(startD.year))) {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
      }
    }
  }

  // Types the value, waits for the suggestions, and clicks the one that is
  // the value (or the value with an English name / campus after it).
  async function pickSuggestion(el, value, allowNoModal = false) {
    const want = clean(value);
    const shown = (node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const bare = (text) => text.replace(/[（(][^）)]*[）)]/g, "").trim();
    const ITEM_SEL = ".phoenix-selectList__listItem:not(.phoenix-selectList__listItem--disabled), .ant-select-item-option:not(.ant-select-item-option-disabled), .ant-select-dropdown-menu-item:not(.ant-select-dropdown-menu-item-disabled), .atsx-select-dropdown-menu-item:not(.atsx-select-dropdown-menu-item-disabled), .el-autocomplete-suggestion li:not(.is-disabled), .MuiAutocomplete-option:not([aria-disabled='true']), [role='listbox'] [role='option']:not([aria-disabled='true'])";
    const queries = [want];
    const bareWant = bare(want);
    if (bareWant && bareWant !== want) queries.push(bareWant);
    // Chinese ATS school search boxes list "剑桥大学" without "英国" prefix.
    const noForeignCountry = /^(?:英国|美国|加拿大|澳大利亚|澳洲|日本|韩国|德国|法国|瑞士|荷兰|俄罗斯|意大利|西班牙|爱尔兰|瑞典|丹麦|比利时|马来西亚|新西兰)[·\s-]*(.{2,}(?:大学|学院|University|College|Institute|School))$/i.exec(bareWant || want);
    if (noForeignCountry?.[1] && !queries.includes(noForeignCountry[1].trim())) queries.push(noForeignCountry[1].trim());
    let hit = null;
    let everSawList = false;
    for (const query of queries) {
      const bareQ = bare(query) || query;
      const listSig = (list) => `${list.length}:${list.slice(0, 8).map((item) => clean(item.textContent)).join("|")}`;
      el.focus();
      el.click();
      const preItems = findAll(ITEM_SEL).filter(shown);
      if (preItems.length) everSawList = true;
      const preSig = preItems.length ? listSig(preItems) : "";
      setControlValue(el, query, nativeInputSetter);
      el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: query }) : new Event("input", { bubbles: true }));
      // Some school boxes search on the end of IME input or on keyup, not on input.
      if (typeof CompositionEvent === "function") el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: query }));
      el.dispatchEvent(new KeyboardEvent("keyup", { key: query.slice(-1) || "a", bubbles: true }));
      // 北森 shows a list at once (hot schools, or the last search) and the matches for what was typed
      // only after its server answers: keep reading for a while after the first list shows
      // (on a slow laptop 0.8s was not enough: 「列表里没有」 for 东南大学-like names).
      let lastSig = "";
      let stableMs = 0;
      const maxWait = allowNoModal ? 1200 : 5000;
      for (let waited = 0, sawList = 0; waited < maxWait && !hit && sawList < 2600; waited += 100) {
        await sleep(100);
        const items = findAll(ITEM_SEL).filter(shown);
        if (!items.length) { stableMs = 0; lastSig = ""; continue; }
        everSawList = true;
        sawList += 100;
        hit = items.find((item) => clean(item.textContent) === query) || items.find((item) => bare(clean(item.textContent)) === bareQ) || items.find((item) => clean(item.textContent).startsWith(bareQ)) || null;
        if (hit) break;
        // 只有列表相对聚焦时的热门/旧列表发生了变化，才允许在稳定 900ms 后提前退出；
        // 若列表仍未变化（仍在等慢接口返回），至少等到 2200ms 且稳定 1500ms 再放弃。
        const sig = listSig(items);
        if (sig === lastSig) {
          stableMs += 100;
          const updatedFromPre = !!preSig && sig !== preSig;
          if ((updatedFromPre && waited >= 1000 && stableMs >= 900) || (waited >= 2200 && stableMs >= 1500)) break;
        } else {
          lastSig = sig;
          stableMs = 0;
        }
      }
      if (hit) break;
    }
    if (allowNoModal && !everSawList) return "nomodal";
    // Nothing to pick: clear the text the site would wipe anyway, so the box
    // reads as empty (and 需手填) rather than looking filled until it blurs.
    if (!hit) {
      setControlValue(el, "", nativeInputSetter);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return false;
    }
    hit.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    hit.click();
    await sleep(150);
    return !!clean(el.value) && (clean(el.value) === clean(hit.textContent) || bare(clean(el.value)) === bareWant);
  }

  // 海康's 意向工作地: 国内任意 / 全球任意 / 自填, then the box for 自填. A box filled
  // beside a choice nobody made picks the choice that means "what I typed".
  function pickOwnWordsChoice(el) {
    let row = el.parentElement;
    for (let depth = 0; row && depth < 3; depth++, row = row.parentElement) {
      const radios = Array.from(row.querySelectorAll('input[type="radio"]'));
      if (!radios.length) continue;
      if (radios.length > 6 || new Set(radios.map((radio) => radio.name)).size > 1 || radios.some((radio) => radio.checked)) return;
      const own = radios.find((radio) => /^(?:自填|自定义|手动填写|自行填写|其他|其它|other)$/i.test(optionLabel(radio)));
      if (own) (own.closest("label") || own).click();
      return;
    }
  }
}

// Opens each custom dropdown, reads whatever options it renders, clicks the
// best match for the wanted value, and closes it again if nothing fits.
// Async because these libraries render the option list on the next tick.
async function fillCustomSelects(pairs, taskId) {
  const assertActive = () => {
    if (taskId && document.documentElement.getAttribute("data-cp-task") !== taskId) throw new Error("填写已停止");
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const filled = [];
  const failed = [];
  const skipped = [];
  // `readOptions` pairs only open the dropdown and report what it offers.
  const optionsRead = {};
  // 选项里没有要填的那句话：把真实选项带回去，按选项重新匹配一次。
  const failedOptions = {};
  const missing = [];
  const roots = [document];
  const refreshRoots = () => {
    roots.length = 1;
    for (let i = 0; i < roots.length; i++) {
      const list = roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : [];
      for (let j = 0; j < list.length; j++) if (list[j].shadowRoot) roots.push(list[j].shadowRoot);
    }
    return roots;
  };
  refreshRoots();
  const hasShadowRoots = roots.length > 1;
  const qAll = (selector) => {
    if (roots.length === 1) return Array.from(document.querySelectorAll(selector));
    const out = [];
    for (const root of roots) if (root.querySelectorAll) out.push(...root.querySelectorAll(selector));
    return out;
  };
  const findById = (id) => {
    for (const root of roots) {
      const hit = root.getElementById ? root.getElementById(id) : root.querySelector?.(`#${CSS.escape(id)}`);
      if (hit) return hit;
    }
    return null;
  };
  const find = (selector) => {
    for (const root of roots) {
      const hit = root.querySelector(selector);
      if (hit) return hit;
    }
    if (hasShadowRoots) {
      refreshRoots();
      for (const root of roots) {
        const hit = root.querySelector(selector);
        if (hit) return hit;
      }
    }
    return null;
  };
  const clean = (text) => String(text || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").replace(/([㐀-鿿]) (?=[㐀-鿿])/g, "$1").trim();
  // Same reading as scanPageFields: what the dropdown currently shows.
  const PLACEHOLDER_EXACT_RE = /^(?:[-—–_./\\*·•\s]+|n\/?a|null|undefined|none|nil|tbd|暂无|暂未填写|暂未选择|未填写|未填|未选择|未选|未知|不限|全部|无数据|无选项|无匹配|无结果|待填写|待选择|待完善|待补充|待定|空|请选择|请填写|请输入|请选取|请搜索|请勾选|选择|选取|输入|填写|搜索|勾选|点选|select|choose|pick|search|enter|input|type|invalid\s*date|nan|0{4}[-/.]0{1,2}[-/.]0{1,2}(?:[t\s]0{1,2}:0{1,2}(?::0{1,2})?)?|1900[-/.]0?1[-/.]0?1|1970[-/.]0?1[-/.]0?1|yyyy[-/.]mm(?:[-/.]dd)?|mm[-/.]dd[-/.]yyyy|年\s*[-/]\s*月(?:\s*[-/]\s*日)?)$/i;
  const PLACEHOLDER_PREFIX_RE = /^(?:[-—–\s]*(?:请|点击|點擊|先|麻煩|麻烦)\s*(?:先|您|点击|點擊)?\s*(?:选择|选取|選擇|选填|输入|輸入|填写|填寫|搜索|勾选|点选|上传|完善|补充|提供|指定)|(?:输入|填写)(?:您的|工作|公司|单位|学校|专业|姓名|名称|部门|职位|岗位|内容|信息|文字|关键词|关键字|证明人)|(?:选择|选取|输入|填写|搜索|勾选|点选)\s*(?:一项|选项|内容|这里|此处|关键词|关键字|\.{2,}|…)|[-—–\s]*please\s+(?:select|choose|pick|enter|input|type|fill|search|specify|provide)\b|[-—–\s]*(?:select|choose|pick)\s*(?:an?\b|one\b|your\b|the\b|option\b|item\b|from\b|\.{2,}|…)|search(?:\s*\.{2,}|\s*…|\s+here$)|(?:enter|input|type)\s+(?:here\b|your\b|an?\b|text\b|\.{2,}|…))|^(?:此项|该项|本项)?必填|未填写$|不能为空$|^(?:this field is )?required\b/i;
  const isPlaceholderVal = (value) => {
    const raw = String(value ?? "").normalize("NFKC").trim();
    if (!raw) return true;
    const stripped = raw.replace(/^[「“"'(\[（【\s]+|[」”"')\]）】\s。！!？?]+$/g, "").trim();
    if (!stripped) return true;
    return PLACEHOLDER_EXACT_RE.test(raw) || PLACEHOLDER_EXACT_RE.test(stripped) || PLACEHOLDER_PREFIX_RE.test(raw) || PLACEHOLDER_PREFIX_RE.test(stripped);
  };
  const PLACEHOLDER_TEXT = { test: isPlaceholderVal };
  function ownText(node) {
    if (typeof node.cloneNode !== "function") return "";
    const copy = node.cloneNode(true);
    copy.querySelectorAll("[role='listbox'], [role='option'], [hidden], [aria-hidden='true'], ul, ol, svg, i, style, [class*='placeholder']:not(.el-select__placeholder), .el-select__placeholder.is-transparent, .el-select-dropdown, .el-popper, .ant-select-dropdown, [class*='dropdown__empty'], [class*='dropdown-empty'], [style*='display: none'], [style*='display:none']").forEach((child) => child.remove());
    const text = clean(copy.textContent);
    // A list's empty note left in the box (「无数据」「No data」) is no choice.
    return /^(?:暂无|无|没有)(?:数据|匹配(?:数据|项|结果)?|搜索结果|结果)$|^no\s*(?:data|matching\s*data|results?|options?)$/i.test(text) ? "" : text;
  }
  function selectedText(container) {
    // Multi-select tag lists: join all selected tags cleanly.
    const multiTags = typeof container.querySelectorAll === "function"
      ? Array.from(container.querySelectorAll(".ant-select-multiple .ant-select-selection-item-content, .ant-select-multiple .ant-select-selection-item, .atsx-select-multiple .atsx-select-selection-item, .el-select__tags .el-select__tags-text, .semi-select-multiple .semi-tag-content, .arco-select-view-multiple .arco-tag-content, .next-select-multiple .next-tag-body, .mtd-select-multiple .mtd-tag-text, .select__multi-value__label, .phoenix-select__tag, .phoenix-select__multiTag, .phoenix-select__content > li:not(.phoenix-select__inputWrapper), .ud__select__tag")).map((n) => clean(n.textContent)).filter((t) => t && !PLACEHOLDER_TEXT.test(t))
      : [];
    if (multiTags.length) return [...new Set(multiTags)].join("、");
    const primaryShown = container.querySelector(".ant-select-selection-item, .atsx-select-selection-item, .ant-select-selection-selected-value, .atsx-select-selection-selected-value, .sd-Select-singleValue, [class*='singleValue'], .ud__select__selector__selectItem, .ud__select__tag, .phoenix-select__tipEle, .semi-select-selection-text, .arco-select-view-value, .n-base-selection-input__content, .n-base-selection-tag-wrapper, .t-select__single, .next-select-values em, .next-select-values, .mtd-select-tags-text, .select__single-value, .select-input__item, .sapMSelectListItemText, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__placeholder):not(.el-select__input-wrapper), .el-select__placeholder:not(.is-transparent), .el-select__tags-text, .el-cascader__tags, .select2-selection__rendered, .chosen-single span");
    // Some portals print their prompt ("输入工作单位名称") where the choice goes.
    if (primaryShown) {
      const val = clean(primaryShown.textContent || primaryShown.getAttribute?.("title"));
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const rendered = container.querySelector(".ant-select-selection__rendered");
    if (rendered) {
      const val = ownText(rendered);
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const ariaSel = container.querySelector("[aria-selected='true']:not([role='option'])");
    if (ariaSel) {
      const val = clean(ariaSel.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const titleSpan = container.querySelector("span[title]:not([class*='clear']):not([class*='arrow']):not([aria-hidden='true'])");
    if (titleSpan && !titleSpan.closest?.("[role='listbox'], [role='option'], ul, ol")) {
      const val = clean(titleSpan.getAttribute("title") || titleSpan.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val) && !/^(?:clear|close|remove|delete|清除|清空|关闭|删除|取消)$/i.test(val)) return val;
    }
    // Element UI and cascaders show the choice in a read-only input; Arco,
    // Semi or Fusion keep the input for searching and show it as text.
    const input = container.matches("input") ? container : container.querySelector("input:not([type='hidden'])");
    if (input && clean(input.value) && !PLACEHOLDER_TEXT.test(clean(input.value))) return clean(input.value);
    if (container.matches("input")) return "";
    const text = ownText(container);
    return !/[\p{L}\p{N}]/u.test(text) || PLACEHOLDER_TEXT.test(text) || text === clean(container.getAttribute("placeholder")) || text === clean(input?.getAttribute("placeholder")) ? "" : text;
  }
  function isUserEditedControl(container) {
    return container.getAttribute("data-cp-user-edited") === "1" || !!container.querySelector('[data-cp-user-edited="1"]');
  }
  function hasExistingValue(container) {
    return !!selectedText(container) || isUserEditedControl(container);
  }
  function visible(n) {
    const r = n.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  const LOADING_OR_EMPTY_OPT = /^(?:正在)?(?:加载|搜索|查询|获取)中[.。…]*$|^loading[.。…]*$|^searching[.。…]*$|^(?:暂无|无|没有)(?:数据|匹配|结果|选项|内容|找到).*$|^no\s*(?:data|results?|match(?:es)?|options?)\b/i;
  function isRealOption(node) {
    if (!visible(node)) return false;
    if (node.classList?.contains("is-loading") || node.classList?.contains("ant-select-item-empty") || node.classList?.contains("el-select-dropdown__empty")) return false;
    const txt = optionText(node);
    return !!txt && !LOADING_OR_EMPTY_OPT.test(txt);
  }
  function visibleOptions(container) {
    // An ARIA combobox names its own list; that one wins when it is showing.
    const owned = container && !container.matches(".ant-select, .el-select") ? (container.getAttribute("aria-controls") || container.getAttribute("aria-owns") || container.querySelector("[aria-controls]")?.getAttribute("aria-controls")) : null;
    const list = owned ? findById(owned) : null;
    if (list && visible(list)) {
      const own = Array.from(list.querySelectorAll("[role='option']:not([aria-disabled='true'])")).filter(isRealOption);
      if (own.length) return own;
    }
    const inner = container?.matches?.("input") ? container : container?.querySelector?.("input[id]");
    if (inner?.id) {
      const area = findById(`${inner.id}-area-info`);
      if (area && visible(area)) {
        const items = Array.from(area.querySelectorAll("ul li")).filter(isRealOption);
        if (items.length) return items;
      }
    }
    const nodes = qAll(
      ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option:not(.ant-select-item-option-disabled), " +
        ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-dropdown-menu-item:not(.ant-select-dropdown-menu-item-disabled), " +
        ".atsx-select-dropdown:not(.atsx-select-dropdown-hidden) .atsx-select-dropdown-menu-item:not(.atsx-select-dropdown-menu-item-disabled), " +
        ".el-select-dropdown:not([style*='display: none']) .el-select-dropdown__item:not(.is-disabled), " +
        ".semi-select-option-list .semi-select-option:not(.semi-select-option-disabled), " +
        ".n-base-select-menu .n-base-select-option:not(.n-base-select-option--disabled), " +
        ".ivu-select-dropdown .ivu-select-item:not(.ivu-select-item-disabled), .arco-select-option:not(.arco-select-option-disabled), .t-select-option:not(.t-is-disabled), " +
        ".next-menu .next-menu-item:not(.next-disabled), .mtd-dropdown-menu .mtd-dropdown-menu-item:not(.mtd-dropdown-menu-item-disabled), " +
        ".select__menu .select__option:not([aria-disabled='true']), .sapMSelectListItem:not(.sapMSelectListItemDisabled), " +
        "[data-automation-id='promptOption']:not([aria-disabled='true']), " +
        "[role='listbox'] [role='option']:not([aria-disabled='true']), " +
        "[data-uxi-widget-type='multiselect'] [role='option']:not([aria-disabled='true']), " +
        ".ud__select__dropdown:not([class*='dropdown-hidden']) .ud__select__list__item:not([class*='item-disabled']), " +
        // 北森 zhiye: single-select excludes checkbox rows unless explicitly filling a multi-select.
        (container?.getAttribute?.("data-cp-multi-active") === "1"
          ? ".phoenix-selectList__listItem:not(.phoenix-selectList__listItem--disabled), "
          : ".phoenix-selectList__listItem:not(.phoenix-selectList__listItem--disabled):not(:has(input[type='checkbox'])), ") +
        // Moka：每一行是 sd-Menu-container，带副标题的（学校、专业）外面还包一层 common-item。
        "[class*='sd-Select-menu'] [class*='sd-Menu-container']:not([class*='sd-Menu-disabled']), " +
        // 央国企常见老牌 UI 组件库（Layui / Select2 / Chosen / EasyUI / MiniUI）
        ".layui-form-select dl dd:not(.layui-disabled):not(.layui-select-tips), " +
        ".select2-results__option:not([aria-disabled='true']), " +
        ".chosen-results li.active-result, " +
        ".combobox-item:not(.combobox-item-disabled), " +
        ".mini-listbox-item"
    );
    let found = nodes.filter(isRealOption);
    // 北森 zhiye: 部分单选/多选意向城市等控件即使未标 data-cp-multi-active，选项行也包着 checkbox；全被过滤空时安全回退。
    if (!found.length && container?.matches?.(".phoenix-select") && container.getAttribute("data-cp-multi-active") !== "1") {
      found = qAll(".phoenix-selectList__listItem:not(.phoenix-selectList__listItem--disabled)").filter(isRealOption);
    }
    // 北森关掉的列表还留在页面上而且看得见：只认紧挨着这个框且确实包含当前选项的那一层，避免被旧日历/弹窗层清空。
    if (found.length && container?.matches?.(".phoenix-select")) {
      const layer = nearestLayer(container, found);
      // 这一层在点开之前就看得见，又不挨着这个框：是别的下拉留下的（「专硕 / 学硕」），不是这一题的选项。
      // 不排除的话，刚打开的省市面板、还在加载的民族列表都会被它顶掉。
      if (layer && openedBox === container && visibleBefore?.has(layer)) {
        const box = container.getBoundingClientRect();
        const r = layer.getBoundingClientRect();
        const beside = Math.abs(r.left - box.left) < 40 && Math.min(Math.abs(r.top - box.bottom), Math.abs(r.bottom - box.top)) < 16;
        const fresh = nearestLayer(container);
        if (!beside || (fresh && fresh !== layer && !visibleBefore.has(fresh))) return [];
      }
      if (layer) found = found.filter((node) => layer.contains(node));
    }
    // Moka 上一个下拉正在收起（sugar-popup-move-leave）时，只认离当前框最近的非退场菜单。
    if (found.length && container?.matches?.("[class*='sd-Select-container']")) {
      const activeMenus = qAll("[class*='sd-Dropdown-dropdown']:not([class*='leave'])")
        .filter((d) => visible(d) && found.some((n) => d.contains(n)));
      if (activeMenus.length) {
        const box = container.getBoundingClientRect();
        const away = (d) => { const r = d.getBoundingClientRect(); return Math.abs(r.left - box.left) + Math.min(Math.abs(r.top - box.bottom), Math.abs(r.bottom - box.top)); };
        const bestMenu = activeMenus.sort((a, b) => away(a) - away(b))[0];
        if (bestMenu) found = found.filter((n) => bestMenu.contains(n));
      }
    }
    if (found.length) return found;
    // 认识的组件库列表空着就是空着（可能是树、日历），只有陌生控件（或变体 DOM 的 MTD/Fusion 下拉）才去「猜」。
    return !container || container.matches(".ant-select, .atsx-select, .el-select, .el-cascader, .arco-cascader, .semi-cascader, .t-cascader, .n-cascader, .next-cascader, .mtd-cascader, .phoenix-select, .ud__select__selector, .semi-select, .arco-select, .n-select, .t-select, .ivu-select, [data-uxi-widget-type='multiselect'], [class*='sd-Select-container']") ? [] : discoveredOptions();
  }
  // 没见过的组件库：记下点开之前页面上看得见的东西，点开之后新冒出来、
  // 又是一排同样形状的，就是选项。
  const KNOWN_WIDGET_SEL = ".phoenix-select, .ant-select, .atsx-select, .el-select, .ud__select__selector, .semi-select, .arco-select, .n-select, .t-select, .ivu-select, [data-uxi-widget-type='multiselect'], [class*='sd-Select-container']";
  let visibleBefore = null;
  function rememberVisible(container) {
    // 已知组件库不需要全页 qAll("*").filter(getClientRects) 强制回流；北森仅记录轻量弹窗层节点。
    if (container?.matches?.(KNOWN_WIDGET_SEL)) {
      visibleBefore = container.matches(".phoenix-select")
        ? new Set(qAll(".common-unmodeled-layer, .phoenix-unmodeled-layer").filter(visible))
        : null;
      return;
    }
    visibleBefore = new Set(qAll("*").filter((node) => node.getClientRects?.().length));
  }
  function discoveredOptions() {
    if (!visibleBefore) return [];
    const fresh = qAll("*").filter((node) => !visibleBefore.has(node) && visible(node));
    const parents = new Map();
    for (const node of fresh) {
      if (!node.parentElement || !clean(node.textContent) || clean(node.textContent).length > 60 || node.closest("[data-cp-fill-id]")) continue;
      const shape = `${node.tagName}.${(node.className || "").toString().replace(/\b\S*(?:active|hover|selected|focus|current|checked|pointer)\S*/gi, "").trim()}`;
      const key = parents.get(node.parentElement) || new Map();
      key.set(shape, [...(key.get(shape) || []), node]);
      parents.set(node.parentElement, key);
    }
    let best = [];
    for (const shapes of parents.values()) for (const list of shapes.values()) if (list.length >= 2 && list.length > best.length) best = list;
    return best;
  }
  // 「没有找到专业？添加专业全称」：列表里没有时，网站自己留的那条路。
  function customEntryButton() {
    return qAll("[class*='sd-Select-menu'] button, [class*='sd-Dropdown-dropdown'] button").find((button) => visible(button) && /添加|新增|自定义|使用/.test(clean(button.textContent))) || null;
  }
  const LAYER_POPUP_SELECTOR = ".phoenix-selectList, .phoenix-selectList__list, [class*='phoenix-select-dropdown'], .phoenix-calendar, .phoenix-date-picker, .phoenix-popover, .area-selector-container, .constant-main-selector-container, [role='listbox']";
  function nearestLayer(container, mustContain = null) {
    const layers = qAll(".common-unmodeled-layer, .phoenix-unmodeled-layer")
      .filter((layer) => visible(layer) && (!container || !layer.contains(container)) && Array.from(layer.querySelectorAll(LAYER_POPUP_SELECTOR)).some(visible) && (!mustContain?.length || mustContain.some((node) => layer.contains(node))));
    if (layers.length < 2) return layers[0] || null;
    // 点开之后才出现的那一层就是它；紧贴上下的旧层可能离得一样近。
    const fresh = layers.filter((layer) => visibleBefore && !visibleBefore.has(layer));
    if (fresh.length) return fresh[fresh.length - 1];
    const box = container.getBoundingClientRect();
    const away = (layer) => { const r = layer.getBoundingClientRect(); return Math.abs(r.left - box.left) + Math.min(Math.abs(r.top - box.bottom), Math.abs(r.bottom - box.top)); };
    return layers.sort((a, b) => away(a) - away(b))[0];
  }
  function optionText(n) {
    const inner = n.querySelector(".ant-select-item-option-content, .semi-select-option-text, .arco-select-option-content, .n-base-select-option__content, .next-menu-item-text, .mtd-dropdown-menu-item-text, [data-key='sugar.select.label'], [class*='sd-Menu-content-item'] > div:first-child, .item-text-label");
    return clean((inner || n).textContent);
  }
  const PROVINCE_CITIES_RAW =
    "北京:北京|上海:上海|天津:天津|重庆:重庆|香港:香港|澳门:澳门|" +
    "河北:石家庄,唐山,秦皇岛,邯郸,邢台,保定,张家口,承德,沧州,廊坊,衡水,雄安|" +
    "山西:太原,大同,阳泉,长治,晋城,朔州,晋中,运城,忻州,临汾,吕梁|" +
    "内蒙古:呼和浩特,包头,乌海,赤峰,通辽,鄂尔多斯,呼伦贝尔,巴彦淖尔,乌兰察布,兴安,锡林郭勒,阿拉善|" +
    "辽宁:沈阳,大连,鞍山,抚顺,本溪,丹东,锦州,营口,阜新,辽阳,盘锦,铁岭,朝阳,葫芦岛|" +
    "吉林:长春,吉林,四平,辽源,通化,白山,松原,白城,延边|" +
    "黑龙江:哈尔滨,齐齐哈尔,鸡西,鹤岗,双鸭山,大庆,伊春,佳木斯,七台河,牡丹江,黑河,绥化,大兴安岭|" +
    "江苏:南京,无锡,徐州,常州,苏州,南通,连云港,淮安,盐城,扬州,镇江,泰州,宿迁,昆山,江阴,常熟,张家港,太仓|" +
    "浙江:杭州,宁波,温州,嘉兴,湖州,绍兴,金华,衢州,舟山,台州,丽水,义乌,慈溪,余姚|" +
    "安徽:合肥,芜湖,蚌埠,淮南,马鞍山,淮北,铜陵,安庆,黄山,滁州,阜阳,宿州,六安,亳州,池州,宣城|" +
    "福建:福州,厦门,莆田,三明,泉州,漳州,南平,龙岩,宁德,晋江|" +
    "江西:南昌,景德镇,萍乡,九江,新余,鹰潭,赣州,吉安,宜春,抚州,上饶|" +
    "山东:济南,青岛,淄博,枣庄,东营,烟台,潍坊,济宁,泰安,威海,日照,临沂,德州,聊城,滨州,菏泽|" +
    "河南:郑州,开封,洛阳,平顶山,安阳,鹤壁,新乡,焦作,濮阳,许昌,漯河,三门峡,南阳,商丘,信阳,周口,驻马店,济源|" +
    "湖北:武汉,黄石,十堰,宜昌,襄阳,鄂州,荆门,孝感,荆州,黄冈,咸宁,随州,恩施,仙桃,潜江,天门|" +
    "湖南:长沙,株洲,湘潭,衡阳,邵阳,岳阳,常德,张家界,益阳,郴州,永州,怀化,娄底,湘西|" +
    "广东:广州,韶关,深圳,珠海,汕头,佛山,江门,湛江,茂名,肇庆,惠州,梅州,汕尾,河源,阳江,清远,东莞,中山,潮州,揭阳,云浮|" +
    "广西:南宁,柳州,桂林,梧州,北海,防城港,钦州,贵港,玉林,百色,贺州,河池,来宾,崇左|" +
    "海南:海口,三亚,三沙,儋州,文昌,琼海,万宁,五指山,东方|" +
    "四川:成都,自贡,攀枝花,泸州,德阳,绵阳,广元,遂宁,内江,乐山,南充,眉山,宜宾,广安,达州,雅安,巴中,资阳,阿坝,甘孜,凉山|" +
    "贵州:贵阳,六盘水,遵义,安顺,毕节,铜仁,黔西南,黔东南,黔南|" +
    "云南:昆明,曲靖,玉溪,保山,昭通,丽江,普洱,临沧,楚雄,红河,文山,西双版纳,大理,德宏,怒江,迪庆|" +
    "西藏:拉萨,日喀则,昌都,林芝,山南,那曲,阿里|" +
    "陕西:西安,铜川,宝鸡,咸阳,渭南,延安,汉中,榆林,安康,商洛|" +
    "甘肃:兰州,嘉峪关,金昌,白银,天水,武威,张掖,平凉,酒泉,庆阳,定西,陇南,临夏,甘南|" +
    "青海:西宁,海东,海北,黄南,海南州,果洛,玉树,海西|" +
    "宁夏:银川,石嘴山,吴忠,固原,中卫|" +
    "新疆:乌鲁木齐,克拉玛依,吐鲁番,哈密,昌吉,博尔塔拉,巴音郭楞,阿克苏,克孜勒苏,喀什,和田,伊犁,塔城,阿勒泰,石河子|" +
    "台湾:台北,新北,桃园,台中,台南,高雄,基隆,新竹,嘉义";
  const CITY_TO_PROVINCE = {};
  for (const seg of PROVINCE_CITIES_RAW.split("|")) {
    const [prov, citiesStr] = seg.split(":");
    if (prov && citiesStr) for (const c of citiesStr.split(",")) if (c) CITY_TO_PROVINCE[c] = prov;
  }
  const PROVINCE_NAMES = /^(?:北京市?|上海市?|天津市?|重庆市?|河北省?|山西省?|辽宁省?|吉林省?|黑龙江省?|江苏省?|浙江省?|安徽省?|福建省?|江西省?|山东省?|河南省?|湖北省?|湖南省?|广东省?|海南省?|四川省?|贵州省?|云南省?|陕西省?|甘肃省?|青海省?|台湾省?|内蒙古(?:自治区)?|广西(?:壮族自治区)?|西藏(?:自治区)?|宁夏(?:回族自治区)?|新疆(?:维吾尔自治区)?|香港(?:特别行政区)?|澳门(?:特别行政区)?)$/;
  function parseMoneyValue(raw) {
    const m = /(\d+(?:\.\d+)?)\s*(k|千|w|万)?/i.exec(String(raw || "").replace(/,/g, ""));
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n <= 0) return null;
    const unit = (m[2] || "").toLowerCase();
    return unit === "w" || unit === "万" ? n * 10000 : unit === "k" || unit === "千" ? n * 1000 : n < 100 ? n * 1000 : n;
  }
  function pickSalaryOption(options, value) {
    const valText = String(value || "").trim();
    if (!/\d/.test(valText)) return null;
    const rangeTarget = /(\d+(?:\.\d+)?\s*(?:k|千|w|万)?)\s*[-~～至到]\s*(\d+(?:\.\d+)?\s*(?:k|千|w|万)?)/i.exec(valText);
    const num = rangeTarget ? (parseMoneyValue(rangeTarget[1]) + parseMoneyValue(rangeTarget[2])) / 2 : parseMoneyValue(valText);
    if (!num) return null;
    for (const o of options) {
      const t = optionText(o).replace(/,/g, "");
      if (!/(?:k|千|万|元|以上|以下|[-~～])/.test(t)) continue;
      const range = /(\d+(?:\.\d+)?\s*(?:k|千|w|万)?)\s*[-~～至到]\s*(\d+(?:\.\d+)?\s*(?:k|千|w|万)?)/i.exec(t);
      if (range) {
        const lo = parseMoneyValue(range[1]);
        const hi = parseMoneyValue(range[2]);
        if (lo && hi && num >= lo && num <= hi) return o;
      }
      const single = /(\d+(?:\.\d+)?\s*(?:k|千|w|万)?)/i.exec(t);
      if (single) {
        const bound = parseMoneyValue(single[1]);
        if (bound && /以下|低于|小于/.test(t) && num <= bound) return o;
        if (bound && /以上|大于|高于/.test(t) && num >= bound) return o;
      }
    }
    return null;
  }
  function hasNegMismatchLocal(aRaw, bRaw) {
    const sq = (s) => clean(s).replace(/^[「“"'(\[（【]+|[」”"')\]）】。.!！?？]+$/g, "").toLowerCase();
    const a = sq(aRaw), b = sq(bRaw);
    if (!a || !b || a === b) return false;
    const bareA = a.replace(/[（(][^）)]*[）)]/g, "").trim();
    const bareB = b.replace(/[（(][^）)]*[）)]/g, "").trim();
    const antonyms = [["是","否"],["有","无"],["有","没有"],["accept","reject"],["accept","decline"],["accept","refuse"],["agree","disagree"],["willing","unwilling"],["yes","no"],["true","false"],["男","女"],["male","female"],["已婚","未婚"],["应届","往届"],["应届","非应届"],["全日制","非全日制"],["full-time","part-time"],["学硕","专硕"],["税前","税后"],["全职","兼职"],["全职","实习"],["第一","第二"],["第二","第三"],["第一","第三"]];
    for (const [x, y] of antonyms) {
      if (((a === x || bareA === x) && (b === y || bareB === y)) || ((a === y || bareA === y) && (b === x || bareB === x))) return true;
    }
    for (const pr of ["非", "不", "无", "未", "没"]) {
      if ((a.includes(pr + b) && !b.startsWith(pr)) || (b.includes(pr + a) && !a.startsWith(pr))) return true;
      if (bareA && bareB && ((bareA.includes(pr + bareB) && !bareB.startsWith(pr)) || (bareB.includes(pr + bareA) && !bareA.startsWith(pr)))) return true;
    }
    const negRe = /(?:不(?!限|错|少)|非|无(?!障碍|线|锡)|未|没|否|拒绝|禁止|排除)/;
    const wrapRe = /(?:是否|有无|可否|能否|是不是|会不会|不限)/g;
    if (negRe.test(a.replace(wrapRe, "")) !== negRe.test(b.replace(wrapRe, ""))) return true;
    const enNegRe = /\b(?:no|not|non|never|none|without|neither|nor|disagree|unwilling|unavailable|decline|refuse|reject|cannot|can't|don't|do\s+not)\b|\bnon-[a-z]/i;
    if (enNegRe.test(a.replace(/\b(?:do|are|have|will|would|can)\s+you\b/gi, "")) !== enNegRe.test(b.replace(/\b(?:do|are|have|will|would|can)\s+you\b/gi, ""))) return true;
    const nums = (s) => Array.from(new Set((s.match(/(?:cet[-\s]?[46]|tem[-\s]?[48]|\b(?:19|20)\d{2}\b|\d+(?:\.\d+)?)/g) || []).map((t) => t.replace(/[-\s]/g, "")))).sort().join(",");
    const na = nums(a), nb = nums(b);
    if (na && nb && na !== nb) return true;
    return false;
  }
  function pickOne(options, value) {
    const v = clean(value);
    if (!v) return null;
    const exact = options.find((o) => optionText(o) === v);
    if (exact) return exact;
    const compactV = v.replace(/\s+/g, "");
    if (compactV) {
      const compactExact = options.find((o) => optionText(o).replace(/\s+/g, "") === compactV);
      if (compactExact) return compactExact;
    }
    const bareV = v.replace(/[市省]$/, "");
    if (bareV && bareV.length >= 2) {
      const adminMatches = options.filter((o) => {
        const t = optionText(o);
        return !hasNegMismatchLocal(t, v) && (t === `${bareV}市` || t === `${bareV}省` || t.replace(/[市省]$/, "") === bareV);
      });
      if (new Set(adminMatches.map(optionText)).size === 1) return adminMatches[0];
    }
    // 民族（如「汉」↔「汉族」、「回」↔「回族」）精确匹配，避免被模糊匹配漏掉或撞到长选项。
    const ethStem = v.replace(/族$/, "");
    if (ethStem && ethStem.length >= 1 && ethStem.length <= 5 && options.some((o) => /族$/.test(optionText(o)))) {
      const ethHit = options.find((o) => optionText(o) === ethStem || optionText(o) === `${ethStem}族`);
      if (ethHit) return ethHit;
    }
    // 学历类型 / 学习形式同义词（飞书 anker-in 等：全日制 ↔ 统招全日制 / 普通高等教育全日制）。
    if (/^(?:统招)?全日制$/.test(compactV)) {
      const ftHit = options.find((o) => /全日制/.test(optionText(o)) && !/非全日制/.test(optionText(o)) && !hasNegMismatchLocal(optionText(o), "全日制"));
      if (ftHit) return ftHit;
    }
    // 「前10%」 sits inside 「前10%-20%」 but is a narrower bucket: percentages never match backwards.
    // Negation-safe and numeric-safe scored containment matching.
    const fuzzy = options.filter((o) => {
      const t = optionText(o);
      if (!t || hasNegMismatchLocal(t, v)) return false;
      return t.includes(v) || (v.includes(t) && t.length >= 2 && !(/%/.test(v) && /%/.test(t)));
    });
    // 同一个选项列了两遍（远景的「上海市」「上海市」）还是一个选项。
    if (new Set(fuzzy.map(optionText)).size === 1) return fuzzy[0];
    // Score fuzzy hits by prefix > length proximity so e.g. "吉林" vs ["吉林省","吉林市"] stays ambiguous (null).
    if (fuzzy.length > 1) {
      const scored = [];
      const seenT = new Set();
      for (const o of fuzzy) {
        const t = optionText(o);
        if (seenT.has(t)) continue;
        seenT.add(t);
        const s = t.startsWith(v) ? 0.84 : t.includes(v) ? 0.76 : 0.72;
        scored.push({ o, t, s });
      }
      // 「接受（含海外）（1个月以上）/ 接受（1个月以内）/ 不接受」: a plain yes takes the first way of saying it in DOM order.
      if (/^(?:是|接受|愿意|服从|同意|可以)$/.test(v) && scored.every((x) => x.t.startsWith(v))) return scored[0].o;
      scored.sort((a, b) => b.s - a.s || a.t.length - b.t.length);
      if (scored.length === 1 || (scored[0].s - scored[1].s >= 0.06)) return scored[0].o;
    }
    // Paired province + city cascader: province list needs province from city name; municipality child offers 市辖区.
    if (options.filter((o) => PROVINCE_NAMES.test(optionText(o))).length >= 8) {
      const strippedCity = v.replace(/[市省区县]$/g, "");
      const prov = CITY_TO_PROVINCE[strippedCity] || Object.entries(CITY_TO_PROVINCE).find(([city]) => v.includes(city))?.[1];
      if (prov) {
        const hit = options.find((o) => optionText(o).startsWith(prov));
        if (hit) return hit;
      }
    }
    if (/^(?:北京市?|上海市?|天津市?|重庆市?)$/.test(v) && options.length <= 5) {
      const child = options.find((o) => /^(?:市辖区|城区|县)$/.test(optionText(o)));
      if (child) return child;
    }
    if (/(?:k|千|万|元|\d{3,})/i.test(v)) {
      const sal = pickSalaryOption(options, v);
      if (sal) return sal;
    }
    const avail = pickAvailabilityOption(options, v);
    if (avail) return avail;
    return null;
  }
  function pickAvailabilityOption(options, value) {
    const m = /(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/.exec(String(value || "").trim());
    if (!m || !options.length) return null;
    const RELATIVE_RE = /随时|立即|一周内|1周内|两周内|2周内|半个月|一个月内|1个月内|一月内|三个月内|3个月内|三月内|三个月以上|3个月以上|三个月后|3个月后|半年|面议|待定|asap|immediately/i;
    const relCount = options.filter((o) => RELATIVE_RE.test(optionText(o))).length;
    if (relCount < 2) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = m[3] ? Number(m[3]) : 1;
    if (!year || month < 1 || month > 12) return null;
    const targetDate = new Date(year, month - 1, day);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.ceil((targetDate.getTime() - today.getTime()) / 86400000);
    const patterns = diffDays <= 0
      ? [/随时|立即|即刻|asap|immediately/i, /一周内|1周内|7天内|一星期内/i, /一个月内|1个月内|一月内/i]
      : diffDays <= 7
        ? [/一周内|1周内|7天内|一星期内/i, /随时|立即/i, /两周内|2周内|半个月/i, /一个月内|1个月内|一月内/i]
        : diffDays <= 31
          ? [/一个月内|1个月内|一月内|30天内|1月内/i, /两周内|2周内|半个月/i, /三个月内|3个月内|三月内|1[-~～至到]3个月/i]
          : diffDays <= 93
            ? [/三个月内|3个月内|三月内|1[-~～至到]3个月|两个月内|2个月内/i, /三个月以上|3个月以上|三个月后|3个月后/i]
            : [/三个月以上|3个月以上|三个月后|3个月后|大于3个月|超过3个月|半年/i, /面议|待定|协商/i];
    for (const re of [...patterns, /面议|待定|协商|其他/i]) {
      const hit = options.find((o) => re.test(optionText(o)));
      if (hit) return hit;
    }
    return null;
  }
  // `alternatives` carries synonyms such as 学士 → 本科 for degree dropdowns.
  function pick(options, p) {
    for (const value of [p.value, ...(p.alternatives || [])]) {
      const found = pickOne(options, value);
      if (found) return found;
    }
    return null;
  }
  function mark(el, source) {
    el.setAttribute("data-cp-filled", source);
    el.style.setProperty("outline", (source === "ai" ? "2px solid #d946ef" : source === "remembered" ? "2px solid #16a34a" : "2px solid #8b5cf6"), "important");
    el.style.setProperty("outline-offset", "1px", "important");
  }
  function open(container, useInner = false) {
    openedBox = container;
    rememberVisible(container);
    // Innermost first: a click on the inner input bubbles up through the
    // wrapper/selector, so every library's own handler sees it.
    // Exception: 北森 .phoenix-select's inner input (--unText) may not open its constant-selector modal unless the .phoenix-select wrapper itself receives mousedown/mouseup/click.
    if (container.matches(".phoenix-select")) {
      const target = useInner
        ? (container.querySelector(".phoenix-select__switchArrow") || container.querySelector("input:not([type='hidden'])") || container.querySelector(".phoenix-select__content") || container)
        : container;
      container.querySelector("input:not([type='hidden'])")?.focus?.();
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      target.click();
      return;
    }
    if (container.matches(".ud__select__selector-readOnly")) {
      container.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
      container.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      container.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
      container.click();
      return;
    }
    const trigger = container.querySelector("input:not([type='hidden'])") || container.querySelector(".ant-select-selector, .ant-select-selection, .atsx-select-selection, .el-select__wrapper, .el-input__wrapper, .semi-select-selection, .arco-select-view, .n-base-selection, .t-select, .ivu-select-selection, .next-select-inner, .mtd-select-input, .select__value-container, .select-input__box, .select-input__placeholder, .select-input__item") || container;
    trigger.focus?.();
    trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    trigger.click();
  }
  function close() {
    for (const target of [document.activeElement || document.body, document.body]) target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    document.body.click();
  }
  // Option lists can load from the network a moment after opening.
  // 北森's 民族 / 学历 lists come from its server after the click: on a slow laptop they took longer
  // than the 0.45–0.6s waited before (写入没成功 on Windows, 12 月). waitFor returns as soon as they show.
  const OPTIONS_WAIT_MS = 1200;
  async function waitFor(read, ms) {
    for (let waited = 0; ; waited += 150) {
      const found = read();
      if (found.length || waited >= ms) return found;
      await sleep(150);
      assertActive();
    }
  }

  // Virtualized / scrollable non-searchable dropdown scanner: incrementally scrolls
  // the active popup list container (strict step cap & scroll-end exit) to find off-screen options.
  const SCROLLER_SEL =
    ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .rc-virtual-list-holder, " +
    ".el-select-dropdown:not([style*='display: none']) .el-select-dropdown__wrap, " +
    ".el-select-dropdown:not([style*='display: none']) .el-scrollbar__wrap, " +
    ".arco-select-popup .arco-select-popup-inner, " +
    ".semi-select-option-list, .next-menu, .next-overlay-inner, .t-select__list, " +
    ".mtd-dropdown-menu, .select__menu-list, .ud__select__list, " +
    ".phoenix-selectList__list, .phoenix-selectList, " +
    "[class*='sd-Select-menu'], [role='listbox']";
  async function scrollAndPickOption(container, p) {
    const scrollers = qAll(SCROLLER_SEL).filter((el) => visible(el) && el.scrollHeight > el.clientHeight + 4);
    const layer = container?.matches?.(".phoenix-select") ? nearestLayer(container) : null;
    const scoped = layer ? scrollers.filter((el) => layer.contains(el)) : scrollers;
    const pool = scoped.length ? scoped : scrollers;
    const scroller = pool[pool.length - 1] || null;
    if (!scroller) return null;
    const stepPx = Math.max(120, Math.floor(scroller.clientHeight * 0.75));
    const maxSteps = 60;
    let prevTop = scroller.scrollTop;
    for (let step = 0; step < maxSteps; step++) {
      assertActive();
      const nextTop = Math.min(scroller.scrollHeight - scroller.clientHeight, prevTop + stepPx);
      scroller.scrollTop = nextTop;
      scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
      await sleep(75);
      const opts = visibleOptions(container);
      const found = pick(opts, p);
      if (found) return found;
      if (scroller.scrollTop <= prevTop + 1 || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) break;
      prevTop = scroller.scrollTop;
    }
    return null;
  }

  // 省 → 市 (→ 区) cascaders: supports AntD, Element, Arco, Semi, TDesign, NaiveUI, Alibaba Fusion Next, Meituan MTD.
  // A city without its province ("深圳") resolves its province directly via CITY_TO_PROVINCE
  // in 1 click (~180ms) before falling back to scanning level-0 columns.
  const CASCADER_SEL = ".ant-cascader, .el-cascader, .arco-cascader, .semi-cascader, .t-cascader, .n-cascader, .next-cascader, .mtd-cascader";
  async function fillCascader(container, value) {
    const MENU_SEL = ".ant-cascader-dropdown:not(.ant-select-dropdown-hidden) .ant-cascader-menu, .el-cascader__dropdown .el-cascader-menu, .arco-cascader-popup .arco-cascader-list, .semi-cascader-popover .semi-cascader-option-list, .t-cascader__popup .t-cascader__menu, .n-cascader-menu .n-cascader-submenu, .next-cascader-menu-wrapper .next-cascader-menu, .next-cascader .next-cascader-menu, .mtd-cascader-menu";
    const ITEM_SEL = ".ant-cascader-menu-item, .el-cascader-node, .arco-cascader-list-item, .semi-cascader-option, .t-cascader__item, .n-cascader-option, .next-cascader-menu-item, .mtd-cascader-menu-item";
    const LABEL_SEL = ".ant-cascader-menu-item-content, .el-cascader-node__label, .arco-cascader-list-item-label, .semi-cascader-option-label, .t-cascader__item-label, .n-cascader-option__label, .next-cascader-menu-item-label, .mtd-cascader-menu-item-label";
    const columns = () => qAll(MENU_SEL).filter(visible);
    const items = (column) => Array.from(column.querySelectorAll(ITEM_SEL)).filter((item) => visible(item) && !/disabled/.test(item.className) && item.getAttribute("aria-disabled") !== "true");
    const text = (item) => clean((item.querySelector(LABEL_SEL) || item).textContent);
    const SUFFIX = /(?:特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|地区|省|市|盟|区|县)$/;
    const base = (t) => t.replace(SUFFIX, "") || t;
    const isLeaf = (item) => !item.querySelector(".ant-cascader-menu-item-expand-icon, .arco-cascader-list-item-icon, .semi-cascader-option-icon, .t-cascader__icon, .next-cascader-menu-icon-right, .mtd-cascader-menu-item-expand-icon") && item.getAttribute("aria-haspopup") !== "true";
    const matches = (item, rest) => { const t = text(item), b = base(t); return rest.startsWith(t) || (b.length >= 2 && rest.includes(b)); };
    open(container);
    await sleep(250);
    assertActive();
    if (!(await waitFor(columns, 2000)).length) return false;
    let rest = clean(value).replace(/[\s/,，、|>\-]+/g, "");
    let previous = "";
    for (let level = 0; level < 5; level++) {
      const column = columns()[level];
      if (!column) return false;
      const list = items(column);
      let target = list.find((item) => matches(item, rest));
      let expanded = false;
      // Fast O(1) province lookup via CITY_TO_PROVINCE for bare city names like "深圳" / "杭州".
      if (!target && level === 0) {
        const stripped = rest.replace(/[市省区县]$/g, "");
        const prov = CITY_TO_PROVINCE[stripped] || Object.entries(CITY_TO_PROVINCE).find(([city]) => rest.includes(city))?.[1];
        if (prov) {
          target = list.find((item) => text(item).startsWith(prov) || base(text(item)) === base(prov));
        }
      }
      // 上海 → 上海市 → 浦东新区: a municipality repeats itself one level down.
      if (!target && level > 0) target = list.length === 1 ? list[0] : list.find((item) => base(text(item)) === base(previous));
      if (!target && level === 0) {
        for (const item of list.slice(0, 40)) {
          item.click();
          await sleep(180);
          assertActive();
          const next = columns()[1];
          if (next && items(next).some((child) => matches(child, rest))) { target = item; expanded = true; break; }
        }
      }
      if (!target) return false;
      if (!expanded) {
        target.click();
        await sleep(250);
        assertActive();
      }
      const label = text(target);
      const at = rest.startsWith(label) ? label.length : rest.indexOf(base(label)) >= 0 ? rest.indexOf(base(label)) + base(label).length : 0;
      rest = rest.slice(at).replace(/^(?:特别行政区|自治区|省|市|区|县)/, "");
      previous = label;
      if (isLeaf(target)) return true;
    }
    return false;
  }

  // 树形下拉 (Ant Design TreeSelect, Element tree-select, ARIA tree): 省 → 市 are
  // nodes of one list, collapsed until opened. Type the value when the select
  // is searchable, else expand collapsed nodes a few at a time until a leaf
  // that reads like the wanted text shows up.
  const TREE_NODES = ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-tree-treenode, .atsx-select-dropdown:not(.atsx-select-dropdown-hidden) .atsx-select-tree-treenode, .el-select-dropdown:not([style*='display: none']) .el-tree-node, [role='tree'] [role='treeitem'], .ud__select__dropdown .ud__tree__node";
  const treeNodes = () => qAll(TREE_NODES).filter((node) => visible(node) && !node.closest(".ant-select-dropdown-hidden, .atsx-select-dropdown-hidden"));
  const treeRow = (node) => node.querySelector(":scope > .el-tree-node__content") || node.querySelector(".ant-select-tree-node-content-wrapper, .atsx-select-tree-node-content-wrapper, .ud__tree__node__label") || node;
  const treeText = (node) => clean((node.querySelector(".ant-select-tree-title, .atsx-select-tree-title, .el-tree-node__label, .ud__tree__node__label") || treeRow(node)).textContent);
  const treeCollapsed = (node) => node.querySelector(".ant-select-tree-switcher_close, .atsx-select-tree-switcher_close") || node.querySelector(":scope > .el-tree-node__content > .el-tree-node__expand-icon:not(.is-leaf):not(.expanded)") || (node.getAttribute("aria-expanded") === "false" ? treeRow(node) : null);
  const treeIsLeaf = (node) => !node.querySelector(".ant-select-tree-switcher_close, .ant-select-tree-switcher_open, .atsx-select-tree-switcher_close, .atsx-select-tree-switcher_open, .ud__tree__node__expandIcon") && !node.querySelector(":scope > .el-tree-node__content > .el-tree-node__expand-icon:not(.is-leaf)") && !node.hasAttribute("aria-expanded");
  const AREA_SUFFIX = /(?:特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|地区|省|市|盟|区|县)$/;
  const areaBase = (text) => text.replace(AREA_SUFFIX, "") || text;
  async function fillTree(container, p, searchInput, single = true) {
    const wanted = clean(p.value).replace(/[\s/,，、|>\-]+/g, "");
    const reads = (node) => { const t = treeText(node), b = areaBase(t); return t === wanted || (b.length >= 2 && wanted.includes(b)) || (wanted.length >= 2 && t.includes(wanted)); };
    if (!(await waitFor(treeNodes, OPTIONS_WAIT_MS + 300)).length) return false;
    if (searchInput) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(searchInput, String(p.value));
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(450);
      assertActive();
      // "江苏南京" matches no title as a whole: clear the filter and walk the tree instead.
      if (!treeNodes().some(reads)) {
        setter.call(searchInput, "");
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(300);
        assertActive();
      }
    }
    const done = new Set();
    for (let round = 0; round < 8; round++) {
      const nodes = treeNodes();
      // 飞书的树每行都带展开按钮，叶子要看下一行有没有缩进得更深。
      const indent = (node) => node.querySelectorAll("[class*='node__indent']").length;
      const udLeaf = (node, at) => node.matches(".ud__tree__node") && (at === nodes.length - 1 || indent(nodes[at + 1]) <= indent(node));
      // 下面还有区县时，飞书也接受选到市这一级：取读得通的最深一行。
      const leaf = nodes.find((node, at) => (treeIsLeaf(node) || udLeaf(node, at)) && reads(node)) || [...nodes].reverse().find((node) => node.matches(".ud__tree__node") && reads(node));
      if (leaf) {
        const row = treeRow(leaf);
        row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        row.click();
        await sleep(200);
        assertActive();
        if (!single && searchInput) { const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set; set.call(searchInput, ""); searchInput.dispatchEvent(new Event("input", { bubbles: true })); await sleep(200); }
        return !single || !!selectedText(container);
      }
      // Expand the nodes that read like the wanted province first, then any other collapsed ones.
      const collapsed = nodes.filter((node) => treeCollapsed(node) && !done.has(treeText(node)));
      const next = (collapsed.filter(reads).length ? collapsed.filter(reads) : collapsed).slice(0, 6);
      if (!next.length) return false;
      for (const node of next) { done.add(treeText(node)); treeCollapsed(node)?.click(); }
      await sleep(250);
      assertActive();
    }
    return false;
  }

  // 北森 zhiye 日期框：点开是一个带输入框的日历（phoenix-calendar）。把日期打进它
  // 的输入框再回车；只有年月时再补成当月 1 日重试（有的框要完整日期）。
  let openedBox = null;
  const calendarPanel = () => {
    const panels = qAll(".phoenix-calendar").filter((node) => visible(node) && !node.closest(".phoenix-popover-hidden"));
    if (panels.length < 2 || !openedBox) return panels[0];
    const layer = nearestLayer(openedBox);
    return panels.find((node) => layer?.contains(node)) || panels[0];
  };
  // 只到月的那种日历没有输入框：翻到那一年，点那个月。
  async function fillMonthCalendar(container, value) {
    const match = /(\d{4})\D+(\d{1,2})/.exec(String(value));
    if (!match) return false;
    for (let step = 0; step < 60; step++) {
      const shown = Number(/\d{4}/.exec(calendarPanel()?.querySelector(".phoenix-calendar-year-select")?.textContent || "")?.[0]);
      if (!shown) return false;
      if (shown === Number(match[1])) break;
      calendarPanel().querySelector(shown > Number(match[1]) ? ".phoenix-calendar-prev-year-btn" : ".phoenix-calendar-next-year-btn")?.click();
      await sleep(40);
      assertActive();
    }
    const month = `${Number(match[2])}月`;
    const cell = Array.from(calendarPanel()?.querySelectorAll(".phoenix-calendar-month-calendar-content td *, .phoenix-calendar-month-calendar-content [class*='month-panel'] *") || []).find((node) => !node.children.length && clean(node.textContent) === month);
    if (!cell) return false;
    cell.click();
    await sleep(300);
    assertActive();
    // 看的是这个框自己：写到别的框里不算。
    return (selectedText(container) || "").includes(match[1]);
  }
  // 北森的城市框：搜索 + 列表 + 底部确定。不点取消它不关，会挡住后面所有字段。
  // 选中要点行里的单选图标；普通 click() 不触发它的处理，这里发完整的一串鼠标事件。
  function press(el) {
    const target = el?.querySelector?.(".phoenix-button__wraper") || el;
    if (!target) return;
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
  const areaPanel = () => qAll(".area-selector-container").find(visible) || null; // 关掉的面板只是藏起来，不能当成开着的
  const areaButton = (word) => Array.from(areaPanel()?.querySelectorAll(".area-footer-button .phoenix-button") || []).find((node) => clean(node.textContent) === word);
  async function fillArea(container, value) {
    const search = areaPanel()?.querySelector(".area-search-input input");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    const SUFFIX = /(?:特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|地区|省|市)$/;
    const base = (text) => text.replace(SUFFIX, "") || text;
    let picked = 0;
    const rawPlaces = String(value).split(/[,，、;；/\s]+/).filter(Boolean);
    const panelLimit = Number(/已选地区\s*\d+\s*\/\s*(\d+)/.exec(areaPanel()?.textContent || "")?.[1]) || 1;
    // 单选模式下遇到「江苏省 南京市」/「江苏省/南京市」省+市组合时，优先尝试市级名称，避免先命中省级直接结束。
    const isProvToken = (s) => /(?:省|自治区|特别行政区)$/.test(s) || !!PROVINCE_CITIES_RAW.split("|").find((seg) => seg.split(":")[0] === base(s));
    const orderedPlaces = panelLimit === 1 && rawPlaces.length === 2 && isProvToken(rawPlaces[0]) && !isProvToken(rawPlaces[1])
      ? [rawPlaces[1], rawPlaces[0]]
      : rawPlaces;
    for (const place of orderedPlaces) {
      const limit = Number(/已选地区\s*\d+\s*\/\s*(\d+)/.exec(areaPanel()?.textContent || "")?.[1]) || 1;
      if (picked >= limit || !search) break;
      const stripped = place.replace(/^.+?(?:省|特别行政区|自治区)|^(?:江苏|浙江|安徽|福建|江西|山东|河南|河北|湖北|湖南|广东|广西|海南|四川|贵州|云南|陕西|甘肃|青海|山西|辽宁|吉林|黑龙江|内蒙古|宁夏|新疆|西藏)/, "");
      const queries = stripped && stripped !== place ? [place, stripped] : [place];
      // 「四川泸县」写到县，面板只到省市：县搜不到时选它所在的省。
      const province = PROVINCE_CITIES_RAW.split("|").map((seg) => seg.split(":")[0]).find((name) => place.startsWith(name) && base(place) !== name);
      if (province) queries.push(province);
      for (const query of queries) {
        search.focus?.();
        const prev = search.value;
        setter.call(search, query);
        if (search._valueTracker && typeof search._valueTracker.setValue === "function") search._valueTracker.setValue(prev);
        search.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: query }) : new Event("input", { bubbles: true }));
        // 只认名字对得上的：搜不到时列表里可能还是上一次的结果。兼容「江苏省/南京市」「江苏 - 南京」路径格式。
        const itemLabel = (item) => {
          const raw = clean(item.querySelector(".area-text-label")?.textContent || item.textContent);
          const leaf = raw.split(/[\/／\-－—>]/).map((s) => s.trim()).filter(Boolean).pop() || raw;
          return base(leaf);
        };
        const hit = (await waitFor(() => {
          const items = Array.from(areaPanel()?.querySelectorAll(".area-data-container .area-item-name") || []).filter(visible);
          const found = items.find((item) => itemLabel(item) === base(query)) || items.find((item) => itemLabel(item).length >= 2 && base(place).endsWith(itemLabel(item)));
          return found ? [found] : [];
        }, 900))[0];
        if (hit) { press(hit.querySelector("svg") || hit); picked++; await sleep(200); assertActive(); break; }
      }
      // 海外城市（如「新加坡」）在境内省市列表搜不到时，降级勾选面板中的「其他 / 海外」。
      if (!picked) {
        const findFallback = () => Array.from(areaPanel()?.querySelectorAll(".area-data-container .area-item-name") || [])
          .filter(visible)
          .find((item) => /^(?:其他|其它|海外|国外|境外)$/.test(clean(item.querySelector(".area-text-label")?.textContent || item.textContent)));
        const setSearch = async (text) => {
          search.focus?.();
          const prev = search.value;
          setter.call(search, text);
          if (search._valueTracker && typeof search._valueTracker.setValue === "function") search._valueTracker.setValue(prev);
          search.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: text ? "insertText" : "deleteContentBackward", data: text }) : new Event("input", { bubbles: true }));
          await sleep(400);
          assertActive();
        };
        await setSearch("");
        let fallback = findFallback();
        if (!fallback) {
          for (const kw of ["其他", "海外"]) {
            await setSearch(kw);
            fallback = findFallback();
            if (fallback) break;
          }
        }
        if (fallback) { press(fallback.querySelector("svg") || fallback); picked++; await sleep(200); assertActive(); }
      }
    }
    press(areaButton(picked ? "确定" : "取消"));
    await sleep(400);
    assertActive();
    return !!picked && (taken(container) || !!container.querySelector("[class*='tag' i]"));
  }
  const sDialogPanel = () => qAll(".s-dialog__overlay .s-dialog, .s-dialog").find(visible) || null;
  const sDialogClose = (dialog) => {
    const closeBtn = dialog?.querySelector?.(".s-dialog__icon.s-icon-guanbi, .s-icon-guanbi, [class*='guanbi'], [class*='close']") || qAll(".s-dialog__overlay .s-dialog__icon.s-icon-guanbi, .s-dialog__icon.s-icon-guanbi").find(visible);
    if (closeBtn) press(closeBtn);
    else close();
  };
  const sDialogOptionNodes = (dialog) => {
    if (!dialog) return [];
    const nodes = Array.from(dialog.querySelectorAll(".s-options .s-option, .s-options li, .s-options [class*='item'], .s-options > div, .s-options span"))
      .filter((node) => visible(node) && !node.closest("[class*='header'], [class*='footer'], [class*='search']") && clean(node.textContent) && clean(node.textContent).length <= 60);
    const set = new Set(nodes);
    return nodes.filter((node) => !Array.from(set).some((other) => other !== node && node.contains(other)));
  };
  async function fillSDialog(container, p) {
    const dialog = sDialogPanel();
    if (!dialog) return false;
    const search = dialog.querySelector(".s-search-select input.s-input__inner, input.s-input__inner, input[type='text'], input[type='search'], input:not([type])");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    const rawTokens = [...new Set(String(p.value || "").split(/[,，、;；/|]+/).map((s) => clean(s)).filter(Boolean))].slice(0, 3);
    const queries = [];
    const pushQ = (q) => { const s = clean(q); if (s && !queries.includes(s)) queries.push(s); };
    for (const tok of rawTokens) {
      pushQ(tok);
      const bare = tok.replace(/[（(][^）)]*[）)]/g, "").replace(/[市省]$/, "").trim();
      if (bare && bare !== tok) pushQ(bare);
    }
    let hit = pick(sDialogOptionNodes(dialog), p);
    if (!hit && search && visible(search)) {
      for (const q of queries) {
        search.focus();
        const prev = search.value;
        setter.call(search, q);
        if (search._valueTracker && typeof search._valueTracker.setValue === "function") search._valueTracker.setValue(prev);
        search.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: q }) : new Event("input", { bubbles: true }));
        search.dispatchEvent(new Event("change", { bubbles: true }));
        search.dispatchEvent(new KeyboardEvent("keyup", { key: q.slice(-1) || "a", bubbles: true }));
        await sleep(300);
        assertActive();
        const opts = await waitFor(() => sDialogOptionNodes(sDialogPanel()), 900);
        hit = pick(opts, { ...p, value: q });
        if (hit) break;
      }
    }
    if (hit) {
      press(hit);
      await sleep(250);
      assertActive();
      const stillOpen = sDialogPanel();
      if (stillOpen) {
        const confirmBtn = Array.from(stillOpen.querySelectorAll("button, [class*='btn']")).find((b) => visible(b) && /^(?:确定|确认|保存)$/.test(clean(b.textContent)));
        if (confirmBtn) { press(confirmBtn); await sleep(250); assertActive(); }
      }
      if (taken(container)) return true;
    }
    const stillOpen = sDialogPanel();
    if (stillOpen) { sDialogClose(stillOpen); await sleep(200); assertActive(); }
    return taken(container);
  }
  const constantPanel = (container) => {
    const layer = container ? nearestLayer(container) : null;
    const inLayer = layer?.querySelector?.(".constant-main-selector-container");
    if (inLayer && visible(inLayer)) return inLayer;
    return qAll(".common-unmodeled-layer .constant-main-selector-container, .phoenix-unmodeled-layer .constant-main-selector-container, .constant-main-selector-container").find(visible) || null;
  };
  const constantButton = (panel, word) => {
    const root = panel?.closest?.(".common-unmodeled-layer, .phoenix-unmodeled-layer") || panel;
    return Array.from(root?.querySelectorAll?.(".selector-footer-button .phoenix-button__wraper, .selector-footer-button .phoenix-button, .constant-footer-button .phoenix-button, .phoenix-button__wraper, .phoenix-button, button") || []).find((node) => visible(node) && clean(node.textContent) === word) || null;
  };
  const constantOptionNodes = (panel) => {
    if (!panel) return [];
    const raw = Array.from(panel.querySelectorAll(
      ".left-container .list-item-container, .list-data-container .list-item-container, .list-item-container, .constant-data-container .constant-item-name, .constant-left-container [class*='item'], .constant-tree-item, .constant-list-item, [class*='constant-item-name'], [class*='constant-option'], ul li"
    )).filter((node) => {
      if (!visible(node)) return false;
      if (node.closest(".right-container, .select-data-container, .selector-footer-button, .content-search, [class*='selected'], [class*='footer'], [class*='search']")) return false;
      const txt = optionText(node);
      return !!txt && txt.length <= 60 && !/^(?:确定|取消|清空|全选|已选|搜索)$/.test(txt);
    });
    // Prefer leaf-most nodes (except .list-item-container which wraps icon + label) to avoid duplicates.
    const set = new Set(raw);
    return raw.filter((node) => !Array.from(set).some((other) => other !== node && node.contains(other)));
  };
  async function fillConstantSelector(container, p) {
    const panel = constantPanel(container);
    if (!panel) return false;
    const search = panel.querySelector(".content-search input, input[type='text'], input[type='search'], input:not([type])");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    const limitNum = Number(clean(panel.querySelector(".select-data-num-limit")?.textContent || "")) || 0;
    const maxPick = limitNum === 1 ? 1 : 3;
    const rawTokens = [...new Set(String(p.value || "").split(/[,，、;；/|]+/).map((s) => clean(s)).filter(Boolean))].slice(0, maxPick);
    const altList = Array.isArray(p.alternatives) ? p.alternatives.map((s) => clean(s)).filter(Boolean) : [];
    const typeSearch = async (q) => {
      if (!search || !visible(search)) return;
      search.focus?.();
      const prev = search.value;
      setter.call(search, q);
      if (search._valueTracker && typeof search._valueTracker.setValue === "function") search._valueTracker.setValue(prev);
      search.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: q ? "insertText" : "deleteContentBackward", data: q }) : new Event("input", { bubbles: true }));
      await sleep(q ? 450 : 200);
      assertActive();
    };
    let picked = 0;
    for (const tok of rawTokens) {
      if (limitNum === 1 && picked >= 1) break;
      const subQueries = [];
      const addQ = (q) => { const c = clean(q); if (c && !subQueries.includes(c)) subQueries.push(c); };
      addQ(tok);
      for (const a of altList) addQ(a);
      // Degraded sub-keywords for hierarchical occupation/industry dictionaries (e.g. 嵌入式软件工程师 -> 嵌入式 / 工程师).
      const stripped = tok.replace(/(?:工程师|开发|研发|技术|专员|经理|主管|助理|人员|方向|行业|类)$/, "").trim();
      if (stripped.length >= 2 && stripped !== tok) addQ(stripped);
      const tailRole = /(工程师|开发|研发|算法|测试|硬件|软件|嵌入式|自动化|机械|电气|电子|测控|仪器|产品|运营|设计|财务|人力|法务|市场|销售)$/.exec(tok)?.[1];
      if (tailRole && tailRole !== tok) addQ(tailRole);
      if (tok.length >= 4) addQ(tok.slice(0, 2));

      let opts = constantOptionNodes(panel);
      let hit = pick(opts, { ...p, value: tok });
      if (!hit && search && visible(search)) {
        for (const q of subQueries) {
          await typeSearch(q);
          opts = constantOptionNodes(panel);
          hit = pick(opts, { ...p, value: tok }) || pick(opts, { ...p, value: q });
          // If search returned filtered items containing the query stem, accept the best negation-safe matching leaf item.
          if (!hit && opts.length > 0 && opts.length <= 20) {
            const safeHits = opts.filter((n) => {
              const t = optionText(n);
              return t.includes(q) && !hasNegMismatchLocal(t, tok) && !hasNegMismatchLocal(t, q);
            });
            if (safeHits.length === 1 || (safeHits.length > 1 && safeHits.every((n) => optionText(n).startsWith(q)))) {
              hit = safeHits[0];
            }
          }
          if (hit) break;
        }
      }
      if (hit) {
        const beforeSel = clean(panel.querySelector(".select-data-num-text")?.textContent || "");
        const clickTarget = hit.querySelector(".icon-container, input[type='checkbox'], [class*='checkbox']") || hit;
        press(clickTarget);
        await sleep(220);
        assertActive();
        const afterSel = clean(panel.querySelector(".select-data-num-text")?.textContent || "");
        if (beforeSel && afterSel === beforeSel && clickTarget !== hit) {
          press(hit);
          await sleep(220);
          assertActive();
        }
        picked++;
      }
    }
    const btn = constantButton(panel, picked ? "确定" : "取消");
    if (btn) { press(btn); await sleep(350); assertActive(); }
    else close();
    return !!picked && (taken(container) || !!container.querySelector(".phoenix-select__tag, .phoenix-select__multiTag, .phoenix-select__content > li:not(.phoenix-select__inputWrapper), [class*='tag' i]"));
  }
  async function fillCalendar(container, value) {
    if (!calendarPanel()?.querySelector(".phoenix-calendar-input")) return fillMonthCalendar(container, value);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    const text = String(value).trim();
    for (const attempt of /^\d{4}-\d{2}$/.test(text) ? [text, text + "-01"] : [text]) {
      // Read each time: clearing a refused value can rebuild the panel.
      const input = calendarPanel()?.querySelector(".phoenix-calendar-input");
      if (!input) return false;
      setter.call(input, attempt);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(150);
      assertActive();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      await sleep(300);
      assertActive();
      if (taken(container)) return true;
      const ok = calendarPanel()?.querySelector(".phoenix-calendar-ok-btn:not(.phoenix-calendar-ok-btn-disabled)");
      if (ok) { ok.click(); await sleep(300); assertActive(); if (taken(container)) return true; }
      // 「Invalid date」 is the box refusing the text, not a date: clear it before the next try.
      if (/invalid|nan/i.test(clean(container.textContent || ""))) {
        container.querySelector(".phoenix-select__clearIcon")?.click();
        await sleep(150);
        assertActive();
        if (!calendarPanel()) { open(container); await sleep(300); assertActive(); }
      }
    }
    return false;
  }
  const taken = (container) => { const shown = selectedText(container); return !!shown && !/invalid|nan/i.test(shown); };
  function tickUntilNow(el) {
    let scope = el.parentElement;
    for (let depth = 0; scope && depth < 7; depth++, scope = scope.parentElement) {
      const toggle = Array.from(scope.querySelectorAll('input[type="checkbox"], [role="checkbox"], [role="switch"]')).find((node) => /至今|目前|在读|在职|present|current/i.test(((node.closest("label, .phoenix-checkbox, .ant-checkbox-wrapper, .el-checkbox") || node.parentElement || node).textContent || "") + " " + (node.getAttribute("aria-label") || "")));
      if (!toggle) continue;
      const box = toggle.closest("label, .phoenix-checkbox, .ant-checkbox-wrapper, .el-checkbox");
      if (toggle.checked === true || toggle.getAttribute("aria-checked") === "true" || !!box?.querySelector(".phoenix-checkbox__realInput--checked")) return true;
      (box || toggle).click();
      return true;
    }
    return false;
  }

  // 填到一半表单重建了（北森）：手里的元素已经不在页面上，这不算填失败，交给外层重新扫描后再来。
  let current = null;
  const settle = () => {
    if (current && failed.length > current.failedAt && !current.container.isConnected && current.p.mappingKey) {
      failed.length = current.failedAt;
      delete failedOptions[current.p.id];
      missing.push(current.p.id);
    }
    current = null;
  };
  for (const p of pairs) {
    settle();
    assertActive();
    const container = find('[data-cp-fill-id="' + p.id + '"]');
    if (container) current = { p, container, failedAt: failed.length };
    if (p.readOptions) {
      // Which choices the dropdown really offers, so the AI picks one instead of guessing a word.
      if (!container || container.matches(CASCADER_SEL) || hasExistingValue(container)) continue;
      if (p.multiple) container.setAttribute("data-cp-multi-active", "1");
      let texts = [];
      try {
        open(container);
        await sleep(160);
        assertActive();
        const opts = await waitFor(() => {
          const direct = visibleOptions(container);
          if (direct.length) return direct;
          const cp = constantPanel(container);
          if (cp) return constantOptionNodes(cp);
          const sd = sDialogPanel();
          return sd ? sDialogOptionNodes(sd) : [];
        }, OPTIONS_WAIT_MS);
        texts = [...new Set(opts.map(optionText).filter(Boolean))];
        const openConst = constantPanel(container);
        const openSDialog = sDialogPanel();
        if (openConst) {
          const cancelBtn = constantButton(openConst, "取消");
          if (cancelBtn) press(cancelBtn); else close();
        } else if (openSDialog) {
          sDialogClose(openSDialog);
        } else {
          close();
        }
        await sleep(60);
        assertActive();
        // A list that only closes by clicking its own trigger again: leave it as found.
        if (visibleOptions(container).length) { open(container); await sleep(100); assertActive(); }
      } finally {
        if (p.multiple) container.removeAttribute("data-cp-multi-active");
      }
      // One option is no choice; raise cap to 300 so large country/university/major lists are preserved.
      if (texts.length >= 2 && texts.length <= 300) optionsRead[p.id] = texts;
      continue;
    }
    // 勾了「至今」，网站把结束的 年 / 月 收起来了：这一格已经答完。
    if (!container && p.value && p.mappingKey) { missing.push(p.id); continue; }
    if (!container && p.value === "至今") { filled.push(p.id); continue; }
    if (!container || !p.value) continue;
    if (container.classList.contains("ant-select-disabled") || container.classList.contains("is-disabled") || container.classList.contains("phoenix-select--disabled") || container.classList.contains("next-disabled") || container.classList.contains("mtd-select-disabled") || container.getAttribute("aria-disabled") === "true" || container.disabled) {
      failed.push(p.label || p.id);
      continue;
    }
    // 选了年，Moka 自己把月设成 1：这不是谁填的，还要改成真正的月份。
    // 第二次按真实选项重填时，框里还留着第一次搜索的字。
    const siteDefault = () => (p.retry || p.forceOverwrite || (!!p.datePart && p.datePart !== "year")) && !isUserEditedControl(container);
    if ((isUserEditedControl(container) && !p.manualOverride) || (hasExistingValue(container) && !siteDefault())) { skipped.push(p.id); continue; }
    if (typeof container.getAttribute === "function" && typeof container.setAttribute === "function" && container.getAttribute("data-cp-prev-value") == null) {
      container.setAttribute("data-cp-prev-value", selectedText(container).slice(0, 1000));
    }
    // 结束时间是「至今」：先尝试旁边的「至今」勾；若无，打开弹窗看下拉里有无「至今」选项，或纯北森月历/日历里点「本月」/当前年月。
    if (p.value === "至今") {
      if (tickUntilNow(container)) {
        container.setAttribute("data-cp-until-now", "1");
        await sleep(150);
        filled.push(p.id);
        continue;
      }
      open(container);
      await sleep(220);
      assertActive();
      const untilOpt = visibleOptions(container).find((node) => /^(?:至今|今|目前|现在|在读|在职|present|now|to date|till now)$/i.test(optionText(node)));
      if (untilOpt) {
        untilOpt.click();
        await sleep(200);
        assertActive();
        if (taken(container)) {
          mark(container, p.source || "profile");
          if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
          filled.push(p.id);
          continue;
        }
      }
      const cal = calendarPanel();
      if (cal) {
        const nowBtn = Array.from(cal.querySelectorAll("a, button, span, div")).find((node) => !node.children.length && /^(?:至今|本月|今天|当前|now|today)$/i.test(clean(node.textContent)));
        let calOk = false;
        if (nowBtn) {
          press(nowBtn);
          await sleep(260);
          assertActive();
          calOk = taken(container);
        }
        if (!calOk) {
          const now = new Date();
          const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
          calOk = await fillCalendar(container, ym);
        }
        if (calOk) {
          mark(container, p.source || "profile");
          if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
          filled.push(p.id);
          continue;
        }
      }
      close();
      failed.push(p.label || p.id);
      continue;
    }
    if (container.matches(CASCADER_SEL)) {
      let ok = false;
      try { ok = await fillCascader(container, p.value); } catch (error) { if (/填写已停止/.test(error.message)) throw error; }
      await sleep(150);
      assertActive();
      if (ok && selectedText(container)) {
        mark(container, p.source || "profile");
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        filled.push(p.id);
      } else {
        close();
        failed.push(p.label || p.id);
      }
      continue;
    }
    // Multi-select dropdown filling (AntD, Element, Semi, Arco, TDesign, Fusion Next, Phoenix, Workday, React-Select).
    if (p.multiple || p.tag === "multi-select") {
      const tokens = [...new Set((Array.isArray(p.values) && p.values.length ? p.values : String(p.value || "").split(/[,，、;；/|]+/)).map((s) => clean(s)).filter(Boolean))].slice(0, 8);
      if (!tokens.length) { failed.push(p.label || p.id); continue; }
      container.setAttribute("data-cp-multi-active", "1");
      let pickedCount = 0;
      try {
        open(container);
        await sleep(260);
        assertActive();
        const searchBox = container.querySelector("input:not([readonly]):not([type='hidden'])");
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        const isAlreadySelected = (opt) =>
          opt.getAttribute("aria-selected") === "true" ||
          opt.classList?.contains("ant-select-item-option-selected") ||
          opt.classList?.contains("selected") ||
          opt.classList?.contains("is-selected") ||
          opt.classList?.contains("semi-select-option-selected") ||
          opt.classList?.contains("arco-select-option-selected") ||
          opt.classList?.contains("next-selected") ||
          !!opt.querySelector?.("input[type='checkbox']:checked");
        for (const tok of tokens) {
          assertActive();
          let opts = await waitFor(() => visibleOptions(container), OPTIONS_WAIT_MS);
          if (!opts.length) {
            open(container);
            await sleep(220);
            opts = await waitFor(() => visibleOptions(container), OPTIONS_WAIT_MS);
          }
          const subPair = { ...p, value: tok, alternatives: [] };
          let hit = pick(opts, subPair);
          if (!hit && searchBox) {
            searchBox.focus();
            const prev = searchBox.value;
            setter.call(searchBox, tok);
            if (searchBox._valueTracker?.setValue) searchBox._valueTracker.setValue(prev);
            searchBox.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: tok }) : new Event("input", { bubbles: true }));
            await sleep(220);
            opts = visibleOptions(container);
            hit = pick(opts, subPair);
          }
          if (!hit) hit = await scrollAndPickOption(container, subPair);
          if (hit) {
            if (!isAlreadySelected(hit)) {
              const cb = hit.querySelector?.("input[type='checkbox']");
              if (cb) {
                cb.click();
                await sleep(80);
                if (!cb.checked) {
                  const lbl = hit.querySelector?.("label") || hit;
                  lbl.click();
                  await sleep(80);
                }
              } else {
                hit.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
                hit.click();
                await sleep(120);
              }
            }
            pickedCount++;
          }
          if (searchBox && searchBox.value) {
            const prev = searchBox.value;
            if (searchBox._valueTracker && typeof searchBox._valueTracker.setValue === "function") searchBox._valueTracker.setValue(prev);
            setter.call(searchBox, "");
            searchBox.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }) : new Event("input", { bubbles: true }));
            await sleep(50);
          }
        }
      } finally {
        container.removeAttribute("data-cp-multi-active");
        close();
        await sleep(120);
      }
      const afterMulti = selectedText(container);
      if (pickedCount > 0 && (afterMulti || container.querySelector(".ant-select-selection-item, .el-tag, .semi-tag, .arco-tag, .next-tag, .mtd-tag, .select__multi-value, .phoenix-select__tag"))) {
        mark(container, p.source || "profile");
        if (p.answerId) container.setAttribute("data-cp-answer-id", p.answerId);
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        filled.push(p.id);
      } else {
        failed.push(p.label || p.id);
      }
      continue;
    }
    open(container);
    await sleep(300);
    assertActive();
    let options = await waitFor(() => {
      const direct = visibleOptions(container);
      if (direct.length) return direct;
      if (sDialogPanel() || (container.matches(".phoenix-select") && (constantPanel(container) || areaPanel() || calendarPanel()))) return ["__special_panel__"];
      return [];
    }, container.closest(".cascader-plugins-wrap") ? 2000 : OPTIONS_WAIT_MS);
    if (!options.length && container.matches(".phoenix-select")) {
      const freshLayer = nearestLayer(container);
      const hasFreshPopup = !!(freshLayer && (!visibleBefore || !visibleBefore.has(freshLayer)));
      if (hasFreshPopup) {
        // 首次点击已展开浮层（如北森 56 项远程加载的「民族」列表）：绝不再点箭头反向关闭，继续等选项返回。
        for (let waited = 0; waited < 2400; waited += 150) {
          const direct = visibleOptions(container);
          if (direct.length) { options = direct; break; }
          if (sDialogPanel() || constantPanel(container) || areaPanel() || calendarPanel()) { options = ["__special_panel__"]; break; }
          const loading = !!freshLayer.querySelector(".phoenix-loading, .phoenix-spin, [class*='phoenix-'][class*='loading' i]");
          if (waited >= 1800 && !loading) break;
          await sleep(150);
          assertActive();
        }
      } else {
        // 部分北森可编辑下拉（如 genomics.zhiye.com）需要将点击落在内部 content/arrow/input 上才能展开浮层。
        open(container, true);
        await sleep(220);
        assertActive();
        options = await waitFor(() => {
          const direct = visibleOptions(container);
          if (direct.length) return direct;
          if (sDialogPanel() || constantPanel(container) || areaPanel() || calendarPanel()) return ["__special_panel__"];
          return [];
        }, 1200);
      }
    }
    if (options.length === 1 && options[0] === "__special_panel__") options = [];
    if (hasExistingValue(container) && !siteDefault()) { close(); skipped.push(p.id); continue; }
    if (!options.length && sDialogPanel()) {
      let ok = false;
      try { ok = await fillSDialog(container, p); } catch (error) { if (/填写已停止/.test(error.message)) throw error; }
      if (ok) {
        mark(container, p.source || "profile");
        if (p.answerId) container.setAttribute("data-cp-answer-id", p.answerId);
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        filled.push(p.id);
      } else {
        const stillOpen = sDialogPanel();
        if (stillOpen) sDialogClose(stillOpen);
        failed.push(p.label || p.id);
      }
      continue;
    }
    if (!options.length && container.matches(".phoenix-select") && constantPanel(container)) {
      let ok = false;
      try { ok = await fillConstantSelector(container, p); } catch (error) { if (/填写已停止/.test(error.message)) throw error; }
      if (ok) {
        mark(container, p.source || "profile");
        if (p.answerId) container.setAttribute("data-cp-answer-id", p.answerId);
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        filled.push(p.id);
      } else {
        const openConst = constantPanel(container);
        if (openConst) { const cancelBtn = constantButton(openConst, "取消"); if (cancelBtn) press(cancelBtn); else close(); }
        failed.push(p.label || p.id);
      }
      continue;
    }
    if (!options.length && container.matches(".phoenix-select") && areaPanel()) {
      let ok = false;
      try { ok = await fillArea(container, p.value); } catch (error) { if (/填写已停止/.test(error.message)) throw error; }
      if (ok) {
        mark(container, p.source || "profile");
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        filled.push(p.id);
      } else { if (areaPanel()) press(areaButton("取消")); failed.push(p.label || p.id); }
      continue;
    }
    if (!options.length && container.matches(".phoenix-select") && calendarPanel()) {
      let ok = false;
      try { ok = await fillCalendar(container, p.value); } catch (error) { if (/填写已停止/.test(error.message)) throw error; }
      if (ok) {
        mark(container, p.source || "profile");
        if (p.answerId) container.setAttribute("data-cp-answer-id", p.answerId);
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        filled.push(p.id);
      } else { close(); failed.push(p.label || p.id); }
      continue;
    }
    if (!options.length && treeNodes().length) {
      let ok = false;
      const box = container.querySelector("input:not([readonly]):not([type='hidden'])");
      const many = container.matches(".ud__select__selector-multiple");
      // 「上海,北京」是用户自己存的期望城市，一个一个勾；「江苏南京」搜不到整句时搜「南京」。
      const places = many ? String(p.value).split(/[,，、;；/\s]+/).filter(Boolean) : [p.value, String(p.value).replace(/^.{2,3}?(?:省|自治区)|^(?:江苏|浙江|安徽|福建|江西|山东|河南|河北|湖北|湖南|广东|广西|海南|四川|贵州|云南|陕西|甘肃|青海|山西|辽宁|吉林|黑龙江|内蒙古|宁夏|新疆|西藏)/, "")].filter((value, at, all) => value && all.indexOf(value) === at);
      try {
        for (const place of places) {
          if (many && !treeNodes().length) { open(container); await sleep(300); assertActive(); }
          const one = await fillTree(container, { ...p, value: place }, box, !many);
          ok = one || ok;
          if (!many && ok) break;
        }
        if (many) close();
      } catch (error) { if (/填写已停止/.test(error.message)) throw error; }
      if (ok) {
        mark(container, p.source || "profile");
        if (p.answerId) container.setAttribute("data-cp-answer-id", p.answerId);
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        filled.push(p.id);
      } else { close(); failed.push(p.label || p.id); }
      continue;
    }
    let target = pick(options, p);
    let didSearch = false;
    const offeredAtFirst = options;
    // Searchable selects (and virtual lists that only render a screenful):
    // type the value to narrow the list, then look again.
    const searchInput = container.querySelector("input:not([readonly]):not([type='hidden'])");
    const maySearch = !offeredAtFirst.length || offeredAtFirst.length > 20 || /学校|学院|院校|高校|专业|城市|地区|省市|国家|国籍|民族|政治面貌|婚姻状况|学习形式|学习方式|学历|学位|地点|意向地|工作地|籍贯|生源|户口|school|major|city|college|country|degree|marital|political/i.test(p.label || "");
    if (!target && searchInput && maySearch) {
      didSearch = true;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      const preSearchTexts = new Set(offeredAtFirst.map(optionText).filter(Boolean));
      const bareQuery = clean(p.value).replace(/[（(][^）)]*[）)]/g, "").trim();
      const searchQueries = [];
      const addQuery = (q) => { const s = clean(q); if (s && s.length >= 2 && !searchQueries.includes(s)) searchQueries.push(s); };
      addQuery(p.value);
      if (bareQuery && bareQuery !== clean(p.value)) addQuery(bareQuery);
      // 专业名（如「机械工程 · 控制与机电方向」「计算机科学与技术/人工智能方向」）渐进剥离分隔符与方向后缀重试。
      const splitHead = bareQuery.split(/\s*[·•・/／—–\-:：]\s*/)[0]?.trim();
      if (splitHead && splitHead !== bareQuery) addQuery(splitHead);
      const noDir = (splitHead || bareQuery).replace(/(?:专业)?(?:方向|专业|系)$/, "").trim();
      if (noDir && noDir !== splitHead && noDir !== bareQuery) addQuery(noDir);
      const noForeignCountry = /^(?:英国|美国|加拿大|澳大利亚|澳洲|日本|韩国|德国|法国|瑞士|荷兰|俄罗斯|意大利|西班牙|爱尔兰|瑞典|丹麦|比利时|马来西亚|新西兰)[·\s-]*(.{2,}(?:大学|学院|University|College|Institute|School))$/i.exec(bareQuery || clean(p.value));
      if (noForeignCountry?.[1]) addQuery(noForeignCountry[1]);
      // 民族类下拉部分站点的选项或搜索索引不含「族」字（如「白」↔「白族」），允许追加单字词干作为回退检索。
      if (/民族|ethnic/i.test(p.label || "") && /^[\u4e00-\u9fa5]{1,5}族$/.test(bareQuery)) {
        const ethStem = bareQuery.slice(0, -1);
        if (ethStem && !searchQueries.includes(ethStem)) searchQueries.push(ethStem);
      }
      for (const query of searchQueries) {
        searchInput.focus();
        if (typeof FocusEvent === "function") searchInput.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        const prev = searchInput.value;
        setter.call(searchInput, query);
        if (searchInput._valueTracker && typeof searchInput._valueTracker.setValue === "function") searchInput._valueTracker.setValue(prev);
        if (typeof InputEvent === "function") {
          searchInput.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: query }));
          searchInput.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: query }));
        } else {
          searchInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (typeof CompositionEvent === "function") {
          searchInput.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: query }));
        }
        searchInput.dispatchEvent(new KeyboardEvent("keyup", { key: query.slice(-1) || "a", bubbles: true }));
        await sleep(350);
        assertActive();
        // Wait for non-loading remote options to arrive (up to 900ms fast poll; up to 2400ms for known remote ATS selects, extending to 3600ms while a loading indicator is visibly spinning).
        // If the page showed a default/popular-city list before typing, wait up to 600ms for it to update before matching against it.
        const isKnownRemote = container.matches("[class*='sd-Select-container'], .ud__select__selector, .ant-select, .atsx-select, .el-select, .phoenix-select");
        const baseRemoteWait = isKnownRemote ? 2400 : 900;
        const maxRemoteWait = isKnownRemote ? 3600 : 1200;
        const isRemoteLoading = () => {
          if (container.querySelector("[class*='sd-LoadingIcon'], .ant-spin-spinning, .el-icon-loading, .phoenix-loading, .phoenix-spin")) return true;
          const layer = container.matches(".phoenix-select") ? nearestLayer(container) : null;
          if (layer?.querySelector?.(".phoenix-loading, .phoenix-spin, [class*='phoenix-'][class*='loading' i]")) return true;
          const activeDrop = qAll("[class*='sd-Dropdown-dropdown']:not([class*='leave']) [class*='no-result']").find(visible);
          return !!activeDrop && LOADING_OR_EMPTY_OPT.test(clean(activeDrop.textContent)) && /加载|搜索|loading|searching/i.test(clean(activeDrop.textContent));
        };
        const hasOpenPopup = () => {
          if (container.matches(".phoenix-select") && nearestLayer(container)) return true;
          return qAll(".ant-select-dropdown:not(.ant-select-dropdown-hidden), .atsx-select-dropdown:not(.atsx-select-dropdown-hidden), .el-select-dropdown:not([style*='display: none']), [class*='sd-Dropdown-dropdown']:not([class*='leave']), .ud__select__dropdown:not([class*='dropdown-hidden']), [role='listbox'], .phoenix-popover:not(.phoenix-popover-hidden)").some(visible);
        };
        let deadNoPopup = false;
        for (let waited = 0; waited < maxRemoteWait; waited += 150) {
          options = visibleOptions(container);
          const unchangedFromPre = preSearchTexts.size > 0 && options.length === preSearchTexts.size && options.every((o) => preSearchTexts.has(optionText(o)));
          if (!unchangedFromPre || waited >= 600) {
            target = pick(options, { ...p, value: query });
            if (target) break;
          }
          // 若点开与输入后都未出现任何浮层/选项/加载动画，说明控件无响应，提前结束避免空等。
          if (!offeredAtFirst.length && !options.length && !hasOpenPopup() && !isRemoteLoading() && waited >= 600) {
            deadNoPopup = true;
            break;
          }
          if (waited >= baseRemoteWait && !isRemoteLoading()) break;
          await sleep(150);
          assertActive();
        }
        if (target || deadNoPopup) break;
        // If the portal offers an explicit 「添加专业全称」 custom-entry button for the full value, try it first;
        // only fall back to degraded keywords if clicking the custom-entry button does not commit the value.
        if (query === searchQueries[0]) {
          const addNow = customEntryButton();
          if (addNow) {
            addNow.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            addNow.click();
            await sleep(300);
            assertActive();
            const shownNow = selectedText(container);
            if (shownNow && shownNow.includes(clean(p.value))) {
              mark(container, p.source || "profile");
              if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
              filled.push(p.id);
              target = "__custom_added__";
              break;
            }
          }
        }
      }
      if (target === "__custom_added__") continue;
      const addEntry = !target ? customEntryButton() : null;
      if (addEntry) {
        addEntry.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        addEntry.click();
        await sleep(300);
        assertActive();
        const shown = selectedText(container);
        if (shown && shown.includes(clean(p.value))) {
          mark(container, p.source || "profile");
          if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
          filled.push(p.id);
          continue;
        }
      }
      // 陌生的「下拉」点开什么都没有：它其实是普通输入框，文字留着。
      if (!target && container.hasAttribute("data-cp-generic-select") && !options.length) {
        searchInput.dispatchEvent(new Event("change", { bubbles: true }));
        searchInput.blur();
        searchInput.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await sleep(200);
        assertActive();
        if (clean(searchInput.value) === clean(p.value)) {
          mark(container, p.source || "profile");
          if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
          filled.push(p.id);
          continue;
        }
      }
      if (!target) {
        const prevSearch = searchInput.value;
        if (searchInput._valueTracker && typeof searchInput._valueTracker.setValue === "function") searchInput._valueTracker.setValue(prevSearch);
        setter.call(searchInput, "");
        searchInput.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }) : new Event("input", { bubbles: true }));
        await sleep(50);
        assertActive();
        const restored = visibleOptions(container);
        if (restored.length) options = restored;
      }
    }
    // Virtualized / long non-searchable dropdown scroll-and-scan fallback.
    if (!target) {
      target = await scrollAndPickOption(container, p);
    }
    if (target) {
      // Verify against the option actually chosen: "北京" picked for 北京市 or
      // "本科" picked for 学士 is a correct fill, not a failed one.
      const wanted = optionText(target);
      const NUMERIC_SELECTION = /^\d+(?:[年月日号])?$/;
      const valueMatchesSelection = (vis, want, raw) => {
        const a = clean(vis);
        if (!a) return false;
        const b = clean(want);
        const c = clean(raw);
        if (NUMERIC_SELECTION.test(b) || NUMERIC_SELECTION.test(c)) {
          const ad = a.replace(/[^\d]/g, "");
          const bd = b.replace(/[^\d]/g, "");
          const cd = c.replace(/[^\d]/g, "");
          return a === b || (!!c && a === c) || (!!ad && (ad === bd || (!!cd && ad === cd)));
        }
        if (a === b || (b && (a.includes(b) || b.includes(a)))) return true;
        if (c && (a === c || a.includes(c) || c.includes(a))) return true;
        return false;
      };
      const isOptionSelected = (opt) =>
        opt.getAttribute?.("aria-selected") === "true" ||
        opt.classList?.contains("ant-select-item-option-selected") ||
        opt.classList?.contains("phoenix-selectList__listItem--selected") ||
        opt.classList?.contains("phoenix-selectList__listItem--active") ||
        opt.classList?.contains("selected") ||
        opt.classList?.contains("is-selected");
      let visibleValue = didSearch ? "" : selectedText(container);
      const alreadyPicked = !didSearch && (
        (visibleValue && isOptionSelected(target)) ||
        (visibleValue && (
          NUMERIC_SELECTION.test(clean(wanted)) || NUMERIC_SELECTION.test(clean(p.value))
            ? valueMatchesSelection(visibleValue, wanted, p.value)
            : (clean(visibleValue) === clean(wanted) ||
               (clean(wanted).length >= 2 && clean(visibleValue).includes(clean(wanted))) ||
               (clean(p.value).length >= 2 && clean(visibleValue).includes(clean(p.value))))
        ))
      );
      // Guard against duplicate click / toggle-off if already selected & matching target option.
      if (!alreadyPicked) {
        target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        target.click();
        await sleep(150);
        assertActive();
        visibleValue = selectedText(container);
      }
      // Silent-rejection self-retry: some custom dropdowns need pointerup/mouseup or Enter key to commit.
      if (!valueMatchesSelection(visibleValue, wanted, p.value) && !isOptionSelected(target)) {
        for (const evType of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
          target.dispatchEvent(new MouseEvent(evType, { bubbles: true, cancelable: true, view: window }));
        }
        (searchInput || target).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }));
        await sleep(140);
        assertActive();
        visibleValue = selectedText(container);
      }
      if (valueMatchesSelection(visibleValue, wanted, p.value)) {
        mark(container, p.source || "profile");
        if (p.answerId) container.setAttribute("data-cp-answer-id", p.answerId);
        if ((p.source || "profile") === "profile") container.setAttribute("data-cp-profile-filled", "1");
        if (p.manualConfirmed) { container.setAttribute("data-cp-user-edited", "1"); container.setAttribute("data-cp-user-edited-at", String(Date.now())); container.setAttribute("data-cp-memory-pending", "1"); }
        filled.push(p.id);
      } else {
        close();
        failed.push(p.label || p.id);
      }
    } else {
      const texts = [...new Set((options.length ? options : offeredAtFirst).map(optionText).filter(Boolean))];
      if (texts.length >= 2 && texts.length <= 300) failedOptions[p.id] = texts;
      failed.push(p.label || p.id);
      close();
      await sleep(100);
      assertActive();
    }
  }
  settle();
  return { filled, failed, skipped, options: optionsRead, failedOptions, missing };
}

// Side-effect-free count of what an autofill could touch right now — used
// by the multi-step form watcher to notice "a new form page just appeared".
function countFillableFields(scan = scanPageFields) {
  const fields = scan("readonly-", true, false, true).filter((field) => !field.hasValue);
  const labels = fields.slice(0, 6).map((field) => (field.name || field.placeholder || field.label || "").slice(0, 20));
  return { count: fields.length, signature: location.href + "|" + fields.length + "|" + labels.join(",") };
}

function clearFillMarks() {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  roots.forEach((root) => root.querySelectorAll("[data-cp-filled]").forEach((el) => {
    el.style.removeProperty("outline");
    el.style.removeProperty("outline-offset");
    el.removeAttribute("data-cp-filled");
  }));
}

// Restores / clears controls that autofill itself wrote. When `keepUserEdited` is true
// (used by "重填本页"), fields manually edited by the applicant stay untouched.
function resetAutofillInFrame(keepUserEdited = false) {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const inputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  const textareaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  const resetTracker = (node, prev) => {
    if (node?._valueTracker && typeof node._valueTracker.setValue === "function") node._valueTracker.setValue(prev);
  };
  let cleared = 0;
  for (const root of roots) {
    const marked = Array.from(root.querySelectorAll("[data-cp-filled], [data-cp-profile-filled], [data-cp-answer-id]"));
    for (const el of marked) {
      const userEdited = el.getAttribute("data-cp-user-edited") === "1" || !!el.querySelector?.('[data-cp-user-edited="1"]');
      if (keepUserEdited && userEdited) continue;
      const wasFilled = el.hasAttribute("data-cp-filled");
      const tag = el.tagName?.toLowerCase() || "";
      if (tag === "label" && el.querySelector("input[type='radio'], input[type='checkbox']")) {
        const inner = el.querySelector("input[type='radio'], input[type='checkbox']");
        if (inner && (!keepUserEdited || inner.getAttribute("data-cp-user-edited") !== "1")) {
          if (inner.checked) {
            inner.checked = false;
            inner.dispatchEvent(new Event("change", { bubbles: true }));
          }
          inner.removeAttribute("data-cp-profile-filled");
          inner.removeAttribute("data-cp-answer-id");
          cleared++;
        }
      } else if (tag === "input" && (el.type === "radio" || el.type === "checkbox")) {
        if (el.checked) {
          el.checked = false;
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (wasFilled) cleared++;
      } else if (tag === "input" && !el.readOnly && inputSetter) {
        const prev = el.value;
        if (prev) {
          inputSetter.call(el, "");
          resetTracker(el, prev);
          el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }) : new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (wasFilled) cleared++;
      } else if (tag === "textarea" && textareaSetter) {
        const prev = el.value;
        if (prev) {
          textareaSetter.call(el, "");
          resetTracker(el, prev);
          el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }) : new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (wasFilled) cleared++;
      } else if (tag === "select") {
        if (el.selectedIndex > 0) {
          el.selectedIndex = 0;
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (wasFilled) cleared++;
      } else if (el.isContentEditable && !/^(?:input|textarea|select)$/.test(tag)) {
        if (el.textContent) {
          el.textContent = "";
          el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }) : new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (wasFilled) cleared++;
      } else {
        const clearBtn = el.querySelector?.(".ant-select-selection-clear, .atsx-select-selection__clear, .el-select__clear, .el-input__clear, .phoenix-select__clearIcon, .ud__select__clear, .semi-select-clear, .arco-select-clear-btn, .n-base-clear, .t-input__suffix-clear");
        if (clearBtn) clearBtn.click();
        else {
          for (const inner of el.querySelectorAll?.("input:not([type='hidden'])") || []) {
            if (!inner.readOnly && inputSetter && inner.value) {
              const prev = inner.value;
              inputSetter.call(inner, "");
              resetTracker(inner, prev);
              inner.dispatchEvent(new Event("input", { bubbles: true }));
              inner.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }
        }
        if (wasFilled) cleared++;
      }
      el.style.removeProperty("outline");
      el.style.removeProperty("outline-offset");
      el.removeAttribute("data-cp-filled");
      el.removeAttribute("data-cp-profile-filled");
      el.removeAttribute("data-cp-answer-id");
    }
  }
  return { cleared };
}

// Restores a single autofilled field (by data-cp-fill-id, data-cp-mapping-key, or data-cp-result-key)
// back to its pre-fill value and removes its highlight badge. Self-contained, Shadow DOM aware.
function undoSingleField(targetIdOrKey) {
  const key = String(targetIdOrKey || "").trim();
  if (!key) return { undone: false };
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const findAll = (sel) => roots.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(sel) : []));
  const findOne = (sel) => { for (const root of roots) { const hit = root.querySelector?.(sel); if (hit) return hit; } return null; };
  const esc = (s) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));
  const inputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  const textareaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  const resetTracker = (node, prev) => {
    if (node?._valueTracker && typeof node._valueTracker.setValue === "function") node._valueTracker.setValue(prev);
  };
  const clearVisual = (node) => {
    if (!node) return;
    node.style?.removeProperty("outline");
    node.style?.removeProperty("outline-offset");
    node.removeAttribute("data-cp-filled");
    node.removeAttribute("data-cp-profile-filled");
    node.removeAttribute("data-cp-answer-id");
    node.removeAttribute("data-cp-hud-state");
    node.removeAttribute("data-cp-prev-value");
    node.classList?.remove("jc-filled", "jc-low-conf", "jc-unfilled");
  };

  let el = findOne(`[data-cp-fill-id="${esc(key)}"]`) || findOne(`[data-cp-mapping-key="${esc(key)}"]`) || findOne(`[data-cp-result-key="${esc(key)}"]`);
  const fillId = el?.getAttribute("data-cp-fill-id") || key;
  const groupMembers = findAll(`[data-cp-fill-id^="${esc(fillId)}:"]`);
  if (!el && !groupMembers.length) return { undone: false };

  const label = (el || groupMembers[0])?.getAttribute("data-cp-fill-label") || "";
  if (groupMembers.length) {
    const prevRaw = el?.getAttribute("data-cp-prev-value") || "";
    const prevSet = new Set(prevRaw.split(/[、,，]+/).map((s) => s.trim()).filter(Boolean));
    for (const item of groupMembers) {
      const optWrap = item.closest("label");
      const optTxt = String((optWrap?.textContent || item.value || "")).replace(/\s+/g, " ").trim();
      const shouldCheck = prevSet.has(optTxt);
      if (item.checked !== shouldCheck) {
        item.checked = shouldCheck;
        item.dispatchEvent(new Event("change", { bubbles: true }));
      }
      clearVisual(item);
      if (optWrap) clearVisual(optWrap);
    }
    if (el) clearVisual(el);
    return { undone: true, id: fillId, label };
  }

  const prevValue = el.getAttribute("data-cp-prev-value") ?? "";
  const tag = el.tagName?.toLowerCase() || "";
  if (tag === "input" && !el.readOnly && inputSetter) {
    const cur = el.value;
    inputSetter.call(el, prevValue);
    resetTracker(el, cur);
    el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: prevValue }) : new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (tag === "textarea" && textareaSetter) {
    const cur = el.value;
    textareaSetter.call(el, prevValue);
    resetTracker(el, cur);
    el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: prevValue }) : new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (tag === "select") {
    let idx = 0;
    if (prevValue) {
      const foundIdx = Array.from(el.options).findIndex((o) => o.textContent.trim() === prevValue || o.value === prevValue);
      if (foundIdx >= 0) idx = foundIdx;
    }
    el.selectedIndex = idx;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (el.isContentEditable && !/^(?:input|textarea|select)$/.test(tag)) {
    el.textContent = prevValue;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    const clearBtn = el.querySelector?.(".ant-select-clear, .ant-select-selection-clear, .atsx-select-selection__clear, .el-select__clear, .el-input__clear, .phoenix-select__clearIcon, .ud__select__clear, .semi-select-clear, .arco-select-clear-btn, .n-base-clear, .t-input__suffix-clear, .next-select-clear");
    if (clearBtn) {
      clearBtn.click();
    } else {
      const removeBtns = el.querySelectorAll?.(".ant-select-selection-item-remove, .el-tag__close, .semi-tag-close, .arco-tag-close-btn, .select__multi-value__remove, .next-tag-close-btn") || [];
      if (removeBtns.length) {
        Array.from(removeBtns).forEach((btn) => btn.click());
      } else {
        for (const inner of el.querySelectorAll?.("input:not([type='hidden'])") || []) {
          if (!inner.readOnly && inputSetter) {
            const cur = inner.value;
            inputSetter.call(inner, prevValue);
            resetTracker(inner, cur);
            inner.dispatchEvent(new Event("input", { bubbles: true }));
            inner.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
      }
    }
  }
  clearVisual(el);
  return { undone: true, id: fillId, label };
}

// Installed inside each guest frame. Only real user input marks a field for
// automatic memory; our own fillFields dispatches synthetic events and never
// confirms an AI draft by accident. composedPath() reaches inputs inside
// open shadow roots, whose events are otherwise retargeted to the host.
function trackUserEdits() {
  if (document.__cpUserEditTrackerInstalled) return;
  document.__cpUserEditTrackerInstalled = true;
  const stamp = (el) => {
    if (!el || typeof el.setAttribute !== "function") return;
    if (el.hasAttribute?.("data-cp-filling") || el.closest?.("[data-cp-filling='1']")) return;
    el.setAttribute("data-cp-user-edited", "1");
    el.setAttribute("data-cp-user-edited-at", String(Date.now()));
    el.setAttribute("data-cp-memory-pending", "1");
  };
  const origin = (event) => (event.composedPath ? event.composedPath()[0] : event.target);
  const mark = (event) => {
    if (!event.isTrusted) return;
    const el = origin(event);
    if (!el || !el.matches) return;
    // Rich-text editors: the editable root carries the field id. Text our
    // own fill inserts through execCommand is trusted too, hence the flag.
    const editable = el.closest?.("[contenteditable='true'], [contenteditable='']");
    if (editable && !el.matches("input, textarea, select")) {
      if (!editable.hasAttribute("data-cp-filling")) stamp(editable);
      return;
    }
    if (!el.matches('textarea, select, input[type="text"], input[type="email"], input[type="tel"], input[type="number"], input[type="date"], input[type="month"], input[type="url"], input[type="radio"], input[type="checkbox"], input[type="search"], input:not([type])')) return;
    if (el.disabled || el.readOnly) return;
    stamp(el);
    if (el.type === "checkbox") {
      const grp = el.closest?.(".ant-checkbox-group, .el-checkbox-group, .arco-checkbox-group, .semi-checkbox-group, .next-checkbox-group, .t-checkbox-group, .mtd-checkbox-group, [role='group'], fieldset");
      if (grp) stamp(grp);
    }
  };
  document.addEventListener("input", mark, true);
  document.addEventListener("change", mark, true);
  // The box last clicked into, for 资料卡 to fill (insertIntoLastField).
  document.addEventListener("focusin", (event) => {
    if (!event.isTrusted) return;
    const el = origin(event);
    if (el && el.matches?.("input, textarea, [contenteditable='true'], [contenteditable='']")) document.__cpLastFocus = { el, at: Date.now() };
  }, true);
  // A click anywhere else after it (a dropdown, a 保存 button) means that box is no longer the one meant.
  document.addEventListener("pointerdown", (event) => {
    if (event.isTrusted) document.__cpLastPointer = { el: origin(event), at: Date.now() };
  }, true);
  let selected = null;
  let activeObserver = null;
  const CUSTOM_TRACK_SEL = ".ant-select, .atsx-select, .el-select, .el-cascader, .arco-select, .arco-cascader, .semi-select, .semi-cascader, .next-select, .next-cascader, .mtd-select, .mtd-cascader, .n-select, .n-cascader, .t-select, .t-cascader, .ivu-select, .select2-container, .chosen-container, .select__control, .ud__select__selector, .phoenix-select, [class*='sd-Select-container'], [data-cp-generic-select], [role='combobox'], button[aria-haspopup='listbox'], .ant-picker, .ant-calendar-picker, .atsx-calendar-picker, .el-date-editor, .el-range-editor, .arco-picker, .semi-datepicker, .t-date-picker, .ud__picker, .next-date-picker";
  const shownValue = (el) => {
    if (!el || typeof el.querySelector !== "function") return "";
    const tags = Array.from(el.querySelectorAll?.(".ant-select-multiple .ant-select-selection-item-content, .ant-select-multiple .ant-select-selection-item, .atsx-select-multiple .atsx-select-selection-item, .el-select__tags .el-select__tags-text, .semi-select-multiple .semi-tag-content, .arco-select-view-multiple .arco-tag-content, .next-select-multiple .next-tag-body, .select__multi-value__label, .phoenix-select__tag, .ud__select__tag") || []).map((n) => (n.textContent || "").trim()).filter(Boolean);
    if (tags.length) return tags.join("、");
    const primary = el.querySelector(".ant-select-selection-item, .atsx-select-selection-item, .ant-select-selection-selected-value, .atsx-select-selection-selected-value, .sd-Select-singleValue, [class*='singleValue'], .n-base-selection-input__content, .n-base-selection-tag-wrapper, .ud__select__selector__selectItem, .ud__select__tag, .phoenix-select__tipEle, .next-select-values, .select__single-value, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__placeholder):not(.el-select__input-wrapper), .el-select__placeholder:not(.is-transparent), .select2-selection__rendered, .chosen-single span");
    if (primary && (primary.textContent || primary.getAttribute?.("title") || "").trim()) {
      return (primary.textContent || primary.getAttribute?.("title") || "").trim();
    }
    const rendered = el.querySelector(".ant-select-selection__rendered, [aria-selected='true']:not([role='option']), span[title]:not([class*='clear']):not([class*='arrow'])");
    if (rendered && (rendered.getAttribute?.("title") || rendered.textContent || "").trim()) {
      return (rendered.getAttribute?.("title") || rendered.textContent || "").trim();
    }
    const innerInputs = Array.from(el.querySelectorAll?.("input:not([type='hidden'])") || []);
    const innerVals = innerInputs.map((i) => (i.value || "").trim()).filter(Boolean);
    if (innerVals.length) return innerVals.join(" ~ ");
    return (el.value || (el.matches?.("button, [role='combobox']") ? el.textContent : "") || "").trim();
  };
  const watchCandidate = (candidate) => {
    if (!candidate || !candidate.el) return;
    if (activeObserver) { try { activeObserver.disconnect(); } catch {} activeObserver = null; }
    const checkCommitted = () => {
      if (!candidate.el.isConnected) return false;
      if (shownValue(candidate.el) !== candidate.value) {
        stamp(candidate.el);
        for (const inp of candidate.el.querySelectorAll?.("input:not([type='hidden'])") || []) stamp(inp);
        if (selected && selected.el === candidate.el) selected = null;
        if (activeObserver) { try { activeObserver.disconnect(); } catch {} activeObserver = null; }
        return true;
      }
      return false;
    };
    if (typeof MutationObserver === "function") {
      try {
        const obs = new MutationObserver(() => { checkCommitted(); });
        obs.observe(candidate.el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["value", "class", "aria-selected", "aria-checked", "title"] });
        activeObserver = obs;
        setTimeout(() => { try { obs.disconnect(); } catch {} if (activeObserver === obs) activeObserver = null; }, 2200);
      } catch {}
    }
    setTimeout(checkCommitted, 150);
    setTimeout(checkCommitted, 600);
  };
  document.addEventListener("pointerdown", (event) => {
    if (!event.isTrusted) return;
    const el = origin(event)?.closest?.(CUSTOM_TRACK_SEL);
    if (el) selected = { el, at: Date.now(), value: shownValue(el) };
  }, true);
  document.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const target = origin(event);
    // ARIA radio groups & Phoenix radio groups have no native input events; a click on an option is the edit.
    const choice = target?.closest?.("[role='radio'], .phoenix-radio");
    const group = choice?.closest?.("[role='radiogroup'], .phoenix-radio-group");
    if (group) {
      setTimeout(() => {
        if (choice.getAttribute("aria-checked") === "true" || choice.classList?.contains("phoenix-radio--checked") || choice.querySelector?.(".phoenix-radio__circle--checked, .phoenix-radio__dot--checked")) {
          stamp(group);
        }
      }, 100);
    }
    if (!selected || Date.now() - selected.at > 30000) return;
    watchCandidate(selected);
  }, true);
  document.addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    const key = event.key;
    if (!["Enter", " ", "ArrowDown", "ArrowUp"].includes(key)) return;
    const target = origin(event);
    const custom = target?.closest?.(CUSTOM_TRACK_SEL);
    if (custom && (!selected || selected.el !== custom)) {
      selected = { el: custom, at: Date.now(), value: shownValue(custom) };
    }
    if (key === "Enter" || key === " ") {
      const radioGroup = target?.closest?.("[role='radiogroup'], .phoenix-radio-group");
      if (radioGroup) {
        setTimeout(() => {
          if (radioGroup.querySelector("[aria-checked='true'], .phoenix-radio--checked")) stamp(radioGroup);
        }, 120);
      }
      if (selected && Date.now() - selected.at <= 30000) {
        watchCandidate(selected);
      }
    }
  }, true);
}

// When the applicant last clicked into a box on this frame (0: never, or it is gone).
function lastFieldFocusAt() {
  const last = document.__cpLastFocus;
  const pointer = document.__cpLastPointer;
  // A later click elsewhere on this frame still makes it the frame the applicant was in.
  return last && last.el.isConnected ? Math.max(last.at, pointer?.at || 0) : pointer?.at || 0;
}

// 资料卡: put one profile value into the box last clicked into, at the caret,
// the way typing would (so ⌘Z takes it back). Never into a disabled, read-only
// or non-text box.
function insertIntoLastField(value) {
  const last = document.__cpLastFocus;
  const el = last && last.el;
  const pointer = document.__cpLastPointer;
  const clickedAway = pointer && pointer.at > last.at + 500 && !(pointer.el && (pointer.el === el || el.contains?.(pointer.el) || pointer.el.control === el || pointer.el.closest?.("label")?.control === el));
  if (!el || !el.isConnected || clickedAway) return { ok: false, reason: "先在网页上点一下要填的输入框" };
  const textInput = el.matches("textarea, input:not([type]), input[type='text'], input[type='email'], input[type='tel'], input[type='number'], input[type='url'], input[type='search']");
  if (!textInput && !el.isContentEditable) return { ok: false, reason: "这个框不能直接输入，请在网页上选择" };
  if (el.disabled || el.readOnly) return { ok: false, reason: "这个框是只读的，请在网页上选择" };
  el.focus();
  let inserted = false;
  try { inserted = document.execCommand("insertText", false, value); } catch { inserted = false; }
  if (!inserted && textInput) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = el.value.slice(0, start) + value + el.value.slice(end);
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
    if (setter) setter.call(el, next); else el.value = next;
    el.dispatchEvent(
      typeof InputEvent === "function"
        ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: value })
        : new Event("input", { bubbles: true }),
    );
    el.dispatchEvent(new Event("change", { bubbles: true }));
    inserted = true;
  }
  const label = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || "").trim().slice(0, 30);
  return { ok: inserted, label, reason: inserted ? "" : "这个框没接受输入，请复制后粘贴" };
}

// 框选填写: let the applicant drag a box over part of the page. Resolves to
// the box in this frame's viewport pixels, or null for Esc / a stray click.
function pickPageRegion() {
  return new Promise((resolve) => {
    document.getElementById("cp-region-picker")?.remove();
    const layer = document.createElement("div");
    layer.id = "cp-region-picker";
    layer.setAttribute("style", "position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(15,23,42,.18);user-select:none");
    const hint = document.createElement("div");
    hint.textContent = "拖动鼠标，框住要填写的那一块（比如一条教育经历）· Esc 取消";
    hint.setAttribute("style", "position:fixed;top:12px;left:50%;transform:translateX(-50%);padding:6px 12px;border-radius:999px;background:#4f46e5;color:#fff;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.2);pointer-events:none");
    const box = document.createElement("div");
    box.setAttribute("style", "position:fixed;display:none;border:2px solid #6366f1;background:rgba(99,102,241,.12);border-radius:4px;pointer-events:none");
    layer.append(hint, box);
    document.documentElement.append(layer);
    let start = null;
    let rect = null;
    const finish = (result) => {
      layer.remove();
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
      clearTimeout(timer);
      resolve(result);
    };
    const onKey = (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(null); } };
    const timer = setTimeout(() => finish(null), 120000);
    window.addEventListener("keydown", onKey, true);
    layer.addEventListener("mousedown", (event) => { event.preventDefault(); start = { x: event.clientX, y: event.clientY }; rect = null; });
    // On the window, not the layer: a drag that ends past the page's edge still ends.
    const clamp = (event) => ({ x: Math.max(0, Math.min(innerWidth, event.clientX)), y: Math.max(0, Math.min(innerHeight, event.clientY)) });
    const onMove = (event) => {
      if (!start) return;
      const end = clamp(event);
      rect = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
      box.style.display = "block";
      Object.assign(box.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    };
    // The box is where the press and the release were: a quick drag may bring few move events.
    const onUp = (event) => {
      if (!start) return;
      const end = clamp(event);
      rect = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
      start = null;
      if (rect.width > 20 && rect.height > 20) finish(rect);
      else box.style.display = "none";
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
  });
}

// The scanned fields whose visible box overlaps `rect` (this frame's viewport pixels).
function fieldIdsInRect(rect) {
  const roots = [document];
  (function walk(root) { for (const node of root.querySelectorAll("*")) if (node.shadowRoot) { roots.push(node.shadowRoot); walk(node.shadowRoot); } })(document);
  const ids = new Set();
  const rectRight = rect.x + rect.width;
  const rectBottom = rect.y + rect.height;
  for (const root of roots) {
    for (const el of root.querySelectorAll("[data-cp-fill-id]")) {
      let r = el.getBoundingClientRect();
      if (!r.width && !r.height && el.type === "radio") {
        const label = el.closest("label") || (el.id ? root.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
        if (label) r = label.getBoundingClientRect();
      }
      if (!r.width && !r.height) continue;
      if (r.right >= rect.x && r.left <= rectRight && r.bottom >= rect.y && r.top <= rectBottom) {
        ids.add(el.getAttribute("data-cp-fill-id").replace(/:\d+$/, ""));
      }
    }
  }
  return [...ids];
}

// Where each <iframe> sits in this frame's viewport, for 框选填写 across frames.
function iframeOffsets() {
  return Array.from(document.querySelectorAll("iframe, frame")).map((frame) => {
    const r = frame.getBoundingClientRect();
    return { src: frame.src || "", x: r.left + frame.clientLeft, y: r.top + frame.clientTop };
  });
}

function hasUserEditedFields() {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  return roots.some((root) => !!root.querySelector('[data-cp-memory-pending="1"], [data-cp-user-edited="1"]:not([data-cp-memory-saved])'));
}

// Read side of fillFields — same element lookup and same "select reads by
// visible option text" rule, so a value read back here compares cleanly
// against what fillFields originally wrote.
function readFieldValues(ids) {
  const result = {};
  const roots = [document];
  const refreshRoots = () => {
    roots.length = 1;
    for (let i = 0; i < roots.length; i++) {
      const list = roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : [];
      for (let j = 0; j < list.length; j++) if (list[j].shadowRoot) roots.push(list[j].shadowRoot);
    }
    return roots;
  };
  refreshRoots();
  const hasShadowRoots = roots.length > 1;
  const qAll = (selector) => {
    if (roots.length === 1) return Array.from(document.querySelectorAll(selector));
    const out = [];
    for (const root of roots) if (root.querySelectorAll) out.push(...root.querySelectorAll(selector));
    return out;
  };
  const findById = (id) => {
    for (const root of roots) {
      const hit = root.getElementById ? root.getElementById(id) : root.querySelector?.(`#${CSS.escape(id)}`);
      if (hit) return hit;
    }
    return null;
  };
  const find = (selector) => {
    for (const root of roots) {
      const hit = root.querySelector(selector);
      if (hit) return hit;
    }
    if (hasShadowRoots) {
      refreshRoots();
      for (const root of roots) {
        const hit = root.querySelector(selector);
        if (hit) return hit;
      }
    }
    return null;
  };
  const findAll = (selector) => roots.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(selector) : []));
  const clean = (text) => String(text || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").replace(/([㐀-鿿]) (?=[㐀-鿿])/g, "$1").trim();
  function optionLabel(radio) {
    const wrap = radio.closest("label");
    if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
    const byFor = radio.id ? radio.getRootNode().querySelector('label[for="' + CSS.escape(radio.id) + '"]') : null;
    if (byFor && clean(byFor.textContent)) return clean(byFor.textContent);
    for (let node = radio.nextSibling; node; node = node.nextSibling) {
      if (node.nodeType === 1 && (node.matches("input, select, textarea") || node.querySelector("input, select, textarea"))) break;
      const text = clean(node.textContent);
      if (text) return text;
    }
    return clean(radio.value);
  }
  const PLACEHOLDER_EXACT_RE = /^(?:[-—–_./\\*·•\s]+|n\/?a|null|undefined|none|nil|tbd|暂无|暂未填写|暂未选择|未填写|未填|未选择|未选|未知|不限|全部|无数据|无选项|无匹配|无结果|待填写|待选择|待完善|待补充|待定|空|请选择|请填写|请输入|请选取|请搜索|请勾选|选择|选取|输入|填写|搜索|勾选|点选|select|choose|pick|search|enter|input|type|invalid\s*date|nan|0{4}[-/.]0{1,2}[-/.]0{1,2}(?:[t\s]0{1,2}:0{1,2}(?::0{1,2})?)?|1900[-/.]0?1[-/.]0?1|1970[-/.]0?1[-/.]0?1|yyyy[-/.]mm(?:[-/.]dd)?|mm[-/.]dd[-/.]yyyy|年\s*[-/]\s*月(?:\s*[-/]\s*日)?)$/i;
  const PLACEHOLDER_PREFIX_RE = /^(?:[-—–\s]*(?:请|点击|點擊|先|麻煩|麻烦)\s*(?:先|您|点击|點擊)?\s*(?:选择|选取|選擇|选填|输入|輸入|填写|填寫|搜索|勾选|点选|上传|完善|补充|提供|指定)|(?:输入|填写)(?:您的|工作|公司|单位|学校|专业|姓名|名称|部门|职位|岗位|内容|信息|文字|关键词|关键字|证明人)|(?:选择|选取|输入|填写|搜索|勾选|点选)\s*(?:一项|选项|内容|这里|此处|关键词|关键字|\.{2,}|…)|[-—–\s]*please\s+(?:select|choose|pick|enter|input|type|fill|search|specify|provide)\b|[-—–\s]*(?:select|choose|pick)\s*(?:an?\b|one\b|your\b|the\b|option\b|item\b|from\b|\.{2,}|…)|search(?:\s*\.{2,}|\s*…|\s+here$)|(?:enter|input|type)\s+(?:here\b|your\b|an?\b|text\b|\.{2,}|…))|^(?:此项|该项|本项)?必填|未填写$|不能为空$|^(?:this field is )?required\b/i;
  const isPlaceholderVal = (value) => {
    const raw = String(value ?? "").normalize("NFKC").trim();
    if (!raw) return true;
    const stripped = raw.replace(/^[「“"'(\[（【\s]+|[」”"')\]）】\s。！!？?]+$/g, "").trim();
    if (!stripped) return true;
    return PLACEHOLDER_EXACT_RE.test(raw) || PLACEHOLDER_EXACT_RE.test(stripped) || PLACEHOLDER_PREFIX_RE.test(raw) || PLACEHOLDER_PREFIX_RE.test(stripped);
  };
  const PLACEHOLDER_TEXT = { test: isPlaceholderVal };
  function fieldValue(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "select") return clean(el.options[el.selectedIndex]?.textContent);
    if (el.getAttribute("role") === "radiogroup") return clean(el.querySelector("[role='radio'][aria-checked='true']")?.textContent);
    if (el.classList?.contains("phoenix-radio-group")) {
      const checked = Array.from(el.querySelectorAll(".phoenix-radio")).find((choice) => choice.classList.contains("phoenix-radio--checked") || !!choice.querySelector(".phoenix-radio__circle--checked, .phoenix-radio__dot--checked"));
      return clean((checked?.querySelector?.(".phoenix-radio__radio-text") || checked)?.textContent);
    }
    if (el.isContentEditable && tag !== "input" && tag !== "textarea") return String(el.innerText || "").trim();
    if (el.classList?.contains("atsx-date-picker-period-month-label")) {
      const yEl = el.querySelector("[data-cy='year']"), mEl = el.querySelector("[data-cy='month']");
      if (yEl || mEl) {
        const y = clean(yEl?.textContent), mo = clean(mEl?.textContent);
        if (/^\d{4}$/.test(y) && /^(?:0?[1-9]|1[0-2])$/.test(mo)) return `${y}-${mo.padStart(2, "0")}`;
      }
      const raw = clean(el.textContent);
      if (/^(?:至今|现在|目前|present|now|current)$/i.test(raw)) return "至今";
      const m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})/.exec(raw);
      return m ? `${m[1]}-${m[2].padStart(2, "0")}` : "";
    }
    if (tag === "input" || tag === "textarea") return String(el.value || "").trim();
    const multiTags = Array.from(el.querySelectorAll(".ant-select-multiple .ant-select-selection-item-content, .ant-select-multiple .ant-select-selection-item, .atsx-select-multiple .atsx-select-selection-item, .el-select__tags .el-select__tags-text, .semi-select-multiple .semi-tag-content, .arco-select-view-multiple .arco-tag-content, .next-select-multiple .next-tag-body, .mtd-select-multiple .mtd-tag-text, .select__multi-value__label, .phoenix-select__tag, .ud__select__tag")).map((n) => clean(n.textContent)).filter((t) => t && !PLACEHOLDER_TEXT.test(t));
    if (multiTags.length) return [...new Set(multiTags)].join("、");
    const shown = el.querySelector(".ant-select-selection-item, .atsx-select-selection-item, .ant-select-selection-selected-value, .n-base-selection-input__content, .n-base-selection-tag-wrapper, .atsx-select-selection-selected-value, .sd-Select-singleValue, [class*='singleValue'], .ud__select__selector__selectItem, .ud__select__tag, .phoenix-select__tipEle, .semi-select-selection-text, .arco-select-view-value, .t-select__single, .next-select-values em, .next-select-values, .mtd-select-tags-text, .select__single-value, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__placeholder):not(.el-select__input-wrapper), .el-select__placeholder:not(.is-transparent), .el-select__tags-text");
    if (shown && clean(shown.textContent || shown.getAttribute?.("title")) && !PLACEHOLDER_TEXT.test(clean(shown.textContent || shown.getAttribute?.("title")))) return clean(shown.textContent || shown.getAttribute?.("title"));
    const titleSpan = el.querySelector("[aria-selected='true']:not([role='option']), span[title]:not([class*='clear']):not([class*='arrow']):not([aria-hidden='true'])");
    if (titleSpan && !titleSpan.closest?.("[role='listbox'], [role='option'], ul, ol")) {
      const val = clean(titleSpan.getAttribute?.("title") || titleSpan.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val) && !/^(?:clear|close|remove|delete|清除|清空|关闭|删除|取消)$/i.test(val)) return val;
    }
    const input = el.querySelector("input:not([type='hidden'])");
    if (input && clean(input.value) && !PLACEHOLDER_TEXT.test(clean(input.value))) return clean(input.value);
    const copy = el.cloneNode(true);
    copy.querySelectorAll("[role='listbox'], [role='option'], [hidden], [aria-hidden='true'], ul, ol, svg, i, style, [class*='placeholder']:not(.el-select__placeholder), .el-select__placeholder.is-transparent, .el-select-dropdown, .el-popper, .ant-select-dropdown, [class*='dropdown__empty'], [class*='dropdown-empty'], [style*='display: none'], [style*='display:none']").forEach((child) => child.remove());
    const text = clean(copy.textContent);
    return !/[\p{L}\p{N}]/u.test(text) || PLACEHOLDER_TEXT.test(text) || /^(?:暂无|无|没有)(?:数据|匹配(?:数据|项|结果)?|搜索结果|结果)$|^no\s*(?:data|matching\s*data|results?|options?)$/i.test(text) || text === clean(input?.getAttribute("placeholder")) ? "" : text;
  }
  const active = (() => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el; })();
  ids.forEach((id) => {
    const members = findAll('[data-cp-fill-id^="' + id + ':"]');
    if (members.length) {
      const isCheckboxGrp = members[0].type === "checkbox";
      const val = isCheckboxGrp
        ? members.filter((el) => el.checked).map(optionLabel).filter(Boolean).join("、")
        : ((members.find((el) => el.checked) && optionLabel(members.find((el) => el.checked))) || "");
      const groupNode = find('[data-cp-fill-id="' + id + '"]');
      result[id] = {
        value: val,
        answerId: members.find((el) => el.checked)?.getAttribute("data-cp-answer-id") || groupNode?.getAttribute("data-cp-answer-id"),
        profileFilled: members.some((el) => el.getAttribute("data-cp-profile-filled") === "1") || groupNode?.getAttribute("data-cp-profile-filled") === "1",
        userEdited: members.some((el) => el.getAttribute("data-cp-user-edited") === "1") || groupNode?.getAttribute("data-cp-user-edited") === "1",
        editedAt: Math.max(Number(groupNode?.getAttribute("data-cp-user-edited-at")) || 0, ...members.map((el) => Number(el.getAttribute("data-cp-user-edited-at")) || 0)),
        memorySaved: groupNode?.getAttribute("data-cp-memory-saved") || members[0].getAttribute("data-cp-memory-saved"),
      };
      return;
    }
    const el = find('[data-cp-fill-id="' + id + '"]');
    if (!el) return;
    const value = fieldValue(el);
    const block = el.closest("[data-cp-block-key]");
    const editing = active?.matches?.('input:not([type="button"]):not([type="submit"]), textarea, select, [role="combobox"], [contenteditable="true"], [contenteditable=""]') && document.hasFocus();
    result[id] = { value, answerId: el.getAttribute("data-cp-answer-id"), profileFilled: el.getAttribute("data-cp-profile-filled") === "1", userEdited: el.getAttribute("data-cp-user-edited") === "1", editedAt: Number(el.getAttribute("data-cp-user-edited-at")) || 0, memorySaved: el.getAttribute("data-cp-memory-saved"), active: !!editing && (el === active || el.contains(active) || !!block?.contains(active)) };
  });
  return result;
}

function clearSavedUserEdits(saved) {
  const roots = [document];
  const refreshRoots = () => {
    roots.length = 1;
    for (let i = 0; i < roots.length; i++) {
      const list = roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : [];
      for (let j = 0; j < list.length; j++) if (list[j].shadowRoot) roots.push(list[j].shadowRoot);
    }
    return roots;
  };
  refreshRoots();
  const hasShadowRoots = roots.length > 1;
  const qAll = (selector) => {
    if (roots.length === 1) return Array.from(document.querySelectorAll(selector));
    const out = [];
    for (const root of roots) if (root.querySelectorAll) out.push(...root.querySelectorAll(selector));
    return out;
  };
  const findById = (id) => {
    for (const root of roots) {
      const hit = root.getElementById ? root.getElementById(id) : root.querySelector?.(`#${CSS.escape(id)}`);
      if (hit) return hit;
    }
    return null;
  };
  const find = (selector) => {
    for (const root of roots) {
      const hit = root.querySelector(selector);
      if (hit) return hit;
    }
    if (hasShadowRoots) {
      refreshRoots();
      for (const root of roots) {
        const hit = root.querySelector(selector);
        if (hit) return hit;
      }
    }
    return null;
  };
  const findAll = (selector) => roots.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(selector) : []));
  const clean = (text) => String(text || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").replace(/([㐀-鿿]) (?=[㐀-鿿])/g, "$1").trim();
  function optionLabel(radio) {
    const wrap = radio.closest("label");
    if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
    const byFor = radio.id ? radio.getRootNode().querySelector('label[for="' + CSS.escape(radio.id) + '"]') : null;
    if (byFor && clean(byFor.textContent)) return clean(byFor.textContent);
    for (let node = radio.nextSibling; node; node = node.nextSibling) {
      if (node.nodeType === 1 && (node.matches("input, select, textarea") || node.querySelector("input, select, textarea"))) break;
      const text = clean(node.textContent);
      if (text) return text;
    }
    return clean(radio.value);
  }
  const PLACEHOLDER_EXACT_RE = /^(?:[-—–_./\\*·•\s]+|n\/?a|null|undefined|none|nil|tbd|暂无|暂未填写|暂未选择|未填写|未填|未选择|未选|未知|不限|全部|无数据|无选项|无匹配|无结果|待填写|待选择|待完善|待补充|待定|空|请选择|请填写|请输入|请选取|请搜索|请勾选|选择|选取|输入|填写|搜索|勾选|点选|select|choose|pick|search|enter|input|type|invalid\s*date|nan|0{4}[-/.]0{1,2}[-/.]0{1,2}(?:[t\s]0{1,2}:0{1,2}(?::0{1,2})?)?|1900[-/.]0?1[-/.]0?1|1970[-/.]0?1[-/.]0?1|yyyy[-/.]mm(?:[-/.]dd)?|mm[-/.]dd[-/.]yyyy|年\s*[-/]\s*月(?:\s*[-/]\s*日)?)$/i;
  const PLACEHOLDER_PREFIX_RE = /^(?:[-—–\s]*(?:请|点击|點擊|先|麻煩|麻烦)\s*(?:先|您|点击|點擊)?\s*(?:选择|选取|選擇|选填|输入|輸入|填写|填寫|搜索|勾选|点选|上传|完善|补充|提供|指定)|(?:输入|填写)(?:您的|工作|公司|单位|学校|专业|姓名|名称|部门|职位|岗位|内容|信息|文字|关键词|关键字|证明人)|(?:选择|选取|输入|填写|搜索|勾选|点选)\s*(?:一项|选项|内容|这里|此处|关键词|关键字|\.{2,}|…)|[-—–\s]*please\s+(?:select|choose|pick|enter|input|type|fill|search|specify|provide)\b|[-—–\s]*(?:select|choose|pick)\s*(?:an?\b|one\b|your\b|the\b|option\b|item\b|from\b|\.{2,}|…)|search(?:\s*\.{2,}|\s*…|\s+here$)|(?:enter|input|type)\s+(?:here\b|your\b|an?\b|text\b|\.{2,}|…))|^(?:此项|该项|本项)?必填|未填写$|不能为空$|^(?:this field is )?required\b/i;
  const isPlaceholderVal = (value) => {
    const raw = String(value ?? "").normalize("NFKC").trim();
    if (!raw) return true;
    const stripped = raw.replace(/^[「“"'(\[（【\s]+|[」”"')\]）】\s。！!？?]+$/g, "").trim();
    if (!stripped) return true;
    return PLACEHOLDER_EXACT_RE.test(raw) || PLACEHOLDER_EXACT_RE.test(stripped) || PLACEHOLDER_PREFIX_RE.test(raw) || PLACEHOLDER_PREFIX_RE.test(stripped);
  };
  const PLACEHOLDER_TEXT = { test: isPlaceholderVal };
  function fieldValue(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "select") return clean(el.options[el.selectedIndex]?.textContent);
    if (el.getAttribute("role") === "radiogroup") return clean(el.querySelector("[role='radio'][aria-checked='true']")?.textContent);
    if (el.classList?.contains("phoenix-radio-group")) {
      const checked = Array.from(el.querySelectorAll(".phoenix-radio")).find((choice) => choice.classList.contains("phoenix-radio--checked") || !!choice.querySelector(".phoenix-radio__circle--checked, .phoenix-radio__dot--checked"));
      return clean((checked?.querySelector?.(".phoenix-radio__radio-text") || checked)?.textContent);
    }
    if (el.isContentEditable && tag !== "input" && tag !== "textarea") return String(el.innerText || "").trim();
    if (el.classList?.contains("atsx-date-picker-period-month-label")) {
      const yEl = el.querySelector("[data-cy='year']"), mEl = el.querySelector("[data-cy='month']");
      if (yEl || mEl) {
        const y = clean(yEl?.textContent), mo = clean(mEl?.textContent);
        if (/^\d{4}$/.test(y) && /^(?:0?[1-9]|1[0-2])$/.test(mo)) return `${y}-${mo.padStart(2, "0")}`;
      }
      const raw = clean(el.textContent);
      if (/^(?:至今|现在|目前|present|now|current)$/i.test(raw)) return "至今";
      const m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})/.exec(raw);
      return m ? `${m[1]}-${m[2].padStart(2, "0")}` : "";
    }
    if (tag === "input" || tag === "textarea") return String(el.value || "").trim();
    const multiTags = Array.from(el.querySelectorAll(".ant-select-multiple .ant-select-selection-item-content, .ant-select-multiple .ant-select-selection-item, .atsx-select-multiple .atsx-select-selection-item, .el-select__tags .el-select__tags-text, .semi-select-multiple .semi-tag-content, .arco-select-view-multiple .arco-tag-content, .next-select-multiple .next-tag-body, .mtd-select-multiple .mtd-tag-text, .select__multi-value__label, .phoenix-select__tag, .ud__select__tag")).map((n) => clean(n.textContent)).filter((t) => t && !PLACEHOLDER_TEXT.test(t));
    if (multiTags.length) return [...new Set(multiTags)].join("、");
    const shown = el.querySelector(".ant-select-selection-item, .atsx-select-selection-item, .ant-select-selection-selected-value, .n-base-selection-input__content, .n-base-selection-tag-wrapper, .atsx-select-selection-selected-value, .sd-Select-singleValue, [class*='singleValue'], .ud__select__selector__selectItem, .ud__select__tag, .phoenix-select__tipEle, .semi-select-selection-text, .arco-select-view-value, .t-select__single, .next-select-values em, .next-select-values, .mtd-select-tags-text, .select__single-value, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__placeholder):not(.el-select__input-wrapper), .el-select__placeholder:not(.is-transparent), .el-select__tags-text");
    if (shown && clean(shown.textContent || shown.getAttribute?.("title")) && !PLACEHOLDER_TEXT.test(clean(shown.textContent || shown.getAttribute?.("title")))) return clean(shown.textContent || shown.getAttribute?.("title"));
    const titleSpan = el.querySelector("[aria-selected='true']:not([role='option']), span[title]:not([class*='clear']):not([class*='arrow']):not([aria-hidden='true'])");
    if (titleSpan && !titleSpan.closest?.("[role='listbox'], [role='option'], ul, ol")) {
      const val = clean(titleSpan.getAttribute?.("title") || titleSpan.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val) && !/^(?:clear|close|remove|delete|清除|清空|关闭|删除|取消)$/i.test(val)) return val;
    }
    const input = el.querySelector("input:not([type='hidden'])");
    if (input && clean(input.value) && !PLACEHOLDER_TEXT.test(clean(input.value))) return clean(input.value);
    const copy = el.cloneNode(true);
    copy.querySelectorAll("[role='listbox'], [role='option'], [hidden], [aria-hidden='true'], ul, ol, svg, i, style, [class*='placeholder']:not(.el-select__placeholder), .el-select__placeholder.is-transparent, .el-select-dropdown, .el-popper, .ant-select-dropdown, [class*='dropdown__empty'], [class*='dropdown-empty'], [style*='display: none'], [style*='display:none']").forEach((child) => child.remove());
    const text = clean(copy.textContent);
    return !/[\p{L}\p{N}]/u.test(text) || PLACEHOLDER_TEXT.test(text) || /^(?:暂无|无|没有)(?:数据|匹配(?:数据|项|结果)?|搜索结果|结果)$|^no\s*(?:data|matching\s*data|results?|options?)$/i.test(text) || text === clean(input?.getAttribute("placeholder")) ? "" : text;
  }
  for (const item of saved) {
    const members = findAll('[data-cp-fill-id^="' + item.id + ':"]');
    if (members.length) {
      const isCheckboxGrp = members[0].type === "checkbox";
      const value = isCheckboxGrp
        ? members.filter((el) => el.checked).map(optionLabel).filter(Boolean).join("、")
        : ((members.find((el) => el.checked) && optionLabel(members.find((el) => el.checked))) || "");
      const groupNode = find('[data-cp-fill-id="' + item.id + '"]');
      if (value === item.value) {
        members.forEach((el) => { el.setAttribute("data-cp-memory-saved", value); el.removeAttribute("data-cp-memory-pending"); });
        if (groupNode) { groupNode.setAttribute("data-cp-memory-saved", value); groupNode.removeAttribute("data-cp-memory-pending"); }
      }
      continue;
    }
    const el = find('[data-cp-fill-id="' + item.id + '"]');
    if (!el) continue;
    const value = fieldValue(el);
    if (value === item.value) {
      el.setAttribute("data-cp-memory-saved", item.value);
      el.removeAttribute("data-cp-memory-pending");
    }
  }
}

function memoryCandidate(snapshot, filledList, onlyUserEdited = false, flushImmediately = false) {
  if (onlyUserEdited && (!snapshot.userEdited || (!flushImmediately && (snapshot.active || !snapshot.editedAt || Date.now() - snapshot.editedAt < 2500)))) return null;
  if (snapshot.profileFilled && !snapshot.userEdited) return null;
  const value = String(snapshot.value || "").trim();
  if (!value) return null;
  if (onlyUserEdited && snapshot.memorySaved === value) return null;
  const draft = filledList.findLast((entry) => entry.answerId === snapshot.answerId);
  if (draft && draft.filledValue === value) return null;
  return { value, answerId: draft?.answerId };
}

// Runs in the main process, not injected — matches detected form fields to
// the user's own saved profile by keyword. Intentionally conservative: a
// field with no confident match is left for the AI pass (or manual entry)
// rather than guessed at here. English keys match whole words only ("tel"
// is not in "Tell us…"), and `not` rules out look-alikes: 姓名拼音, English
// Name, Mailing Address, Place of Birth, a landline next to the mobile.
// ---- v2.5.0 Smart Derived Values, Semantic Matching & Multi-Choice Helpers ----
const CHINESE_COMPOUND_SURNAMES = new Set([
  "欧阳", "司马", "上官", "诸葛", "慕容", "东方", "夏侯", "皇甫", "尉迟", "公孙",
  "长孙", "宇文", "司徒", "司空", "太史", "端木", "百里", "东郭", "南门", "呼延",
  "令狐", "轩辕", "独孤", "南宫", "万俟", "闻人", "赫连", "澹台", "公冶", "宗政",
  "濮阳", "淳于", "单于", "申屠", "公羊", "仲孙", "钟离", "拓跋", "夹谷", "宰父",
  "谷梁", "梁丘", "左丘", "西门", "第五", "鲜于", "闾丘", "漆雕",
]);

function splitChineseName(fullName) {
  const clean = String(fullName || "").trim().replace(/\s+/g, "");
  if (!/^[\u4e00-\u9fa5]{2,4}$/.test(clean)) return null;
  if (clean.length >= 3 && CHINESE_COMPOUND_SURNAMES.has(clean.slice(0, 2))) {
    return { surname: clean.slice(0, 2), givenName: clean.slice(2) };
  }
  return { surname: clean.slice(0, 1), givenName: clean.slice(1) };
}

function deriveEnglishSplitName(englishName) {
  const parts = String(englishName || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2 || !parts.every((p) => /^[a-zA-Z'-]+$/.test(p))) return null;
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

const ID_PROVINCE_CODES = {
  11: "北京", 12: "天津", 13: "河北", 14: "山西", 15: "内蒙古",
  21: "辽宁", 22: "吉林", 23: "黑龙江",
  31: "上海", 32: "江苏", 33: "浙江", 34: "安徽", 35: "福建", 36: "江西", 37: "山东",
  41: "河南", 42: "湖北", 43: "湖南", 44: "广东", 45: "广西", 46: "海南",
  50: "重庆", 51: "四川", 52: "贵州", 53: "云南", 54: "西藏",
  61: "陕西", 62: "甘肃", 63: "青海", 64: "宁夏", 65: "新疆",
  71: "台湾", 81: "香港", 82: "澳门",
};

function parseChineseIdCard(rawId) {
  const id = String(rawId || "").trim().toUpperCase();
  if (!/^\d{17}[\dX]$/.test(id)) return null;
  const provCode = Number(id.slice(0, 2));
  const year = Number(id.slice(6, 10));
  const month = Number(id.slice(10, 12));
  const day = Number(id.slice(12, 14));
  if (year < 1940 || year > 2020 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
  const gender = Number(id[16]) % 2 === 1 ? "男" : "女";
  const birthDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const province = ID_PROVINCE_CODES[provCode] || null;
  return { birthDate, gender, province };
}

function enrichProfileWithDerived(profile) {
  if (!profile || typeof profile !== "object") return profile;
  const derived = parseChineseIdCard(profile.idNumber);
  if (!derived) return profile;
  const patch = {};
  if (!profile.birthDate && derived.birthDate) patch.birthDate = derived.birthDate;
  if (!profile.gender && derived.gender) patch.gender = derived.gender;
  if (!profile.hometown && derived.province) patch.hometown = derived.province;
  return Object.keys(patch).length ? { ...profile, ...patch } : profile;
}

function deriveGraduationCohort(profile) {
  let year = Number(profile?.graduationYear) || 0;
  if (!year) {
    const edus = educationRows(profile || {});
    const latest = edus[0];
    const m = /(\d{4})/.exec(String(latest?.end || profile?.educationEnd || ""));
    if (m) year = Number(m[1]);
  }
  if (!year || year < 2000 || year > 2040) return null;
  const nowYear = new Date().getFullYear();
  return { year: String(year), cohort: `${year}届`, isFresh: year >= nowYear };
}

function deriveGpaForField(field, rawGpa, rank, allFields = null, gpaScale = null) {
  const hay = fieldHaystack(field);
  const labelOnly = bareLabel(field);
  const gpaStr = String(rawGpa || "").trim();
  // GPA full scale / denominator (e.g. "绩点满分" / "GPA制" / "满绩" → "4.0")
  if (/满分|满绩|总分|绩点制|gpa\s*制|scale|out\s*of|max\s*gpa/i.test(hay)) {
    if (gpaScale && String(gpaScale).trim()) return String(gpaScale).trim();
    const slash = /(\d+(?:\.\d+)?)\s*[/／]\s*(\d+(?:\.\d+)?)/.exec(gpaStr);
    if (slash) return slash[2];
    const num = Number(/(\d+(?:\.\d+)?)/.exec(gpaStr)?.[1] || 0);
    if (num > 0) return num <= 4 ? "4.0" : num <= 5 ? "5.0" : "100";
    return null;
  }
  // Numeric-only rank percentage (e.g. "成绩排名(%)" / input[type=number])
  if (rank && /排名|rank/i.test(hay) && (field.type === "number" || /%|百分比|百分位/.test(hay))) {
    const pct = rankPercent(rank);
    if (pct !== null) return String(pct);
  }
  if (!gpaStr) return null;
  const slash = /(\d+(?:\.\d+)?)\s*[/／]\s*(\d+(?:\.\d+)?)/.exec(gpaStr);
  if (slash) {
    const hasSiblingScale = Array.isArray(allFields) && allFields.some((other) => {
      if (!other || other === field || other.id === field.id) return false;
      const sameScope = field.blockKey ? other.blockKey === field.blockKey : (other.section || "") === (field.section || "");
      return sameScope && /(?:gpa|绩点).{0,6}(?:满分|满绩|总分|制|scale|out\s*of)|(?:满分|满绩).{0,6}(?:gpa|绩点)/i.test(fieldHaystack(other));
    });
    const wantNumericOnly =
      field.type === "number" ||
      (field.maxLength && field.maxLength <= 4) ||
      hasSiblingScale ||
      /纯数字|仅填数字|数字|如\s*3\.\d(?!\s*\/)/i.test(`${field.placeholder || ""} ${field.hint || ""}`) ||
      (/绩点|gpa/i.test(labelOnly) && /满分|制/.test(field.hint || ""));
    if (wantNumericOnly) return slash[1];
  }
  return gpaStr;
}

function isChineseSplitNameField(field) {
  const bare = bareLabel(field).replace(/[（(][^）)]*[）)]/g, "").trim();
  const full = bareLabel(field);
  if (/英文|拼音|english|pinyin|first|last|given|family|surname/i.test(full)) return null;
  if (/^(?:中文)?(?:姓|姓氏)$/.test(bare)) return "surname";
  if (/^(?:中文)?(?:名|名字)$/.test(bare)) return "givenName";
  return null;
}

function deriveSmartProfileValue(field, rawProfile) {
  if (!field || !rawProfile || isThirdPartyField(field)) return null;
  const profile = enrichProfileWithDerived(rawProfile);
  const cnSplit = isChineseSplitNameField(field);
  if (cnSplit && profile.name) {
    const parts = splitChineseName(profile.name);
    if (parts) return { value: parts[cnSplit], ref: `derived:${cnSplit}` };
  }
  const hay = fieldHaystack(field);
  // GPA scale / denominator field
  if (/(?:gpa|绩点).{0,6}(?:满分|满绩|总分|制|scale|out\s*of)|(?:满分|满绩).{0,6}(?:gpa|绩点)/i.test(hay)) {
    const edu = latestEducation(profile);
    const scale = deriveGpaForField(field, edu?.gpa || profile.gpa, null);
    if (scale) return { value: scale, ref: "derived:gpaScale" };
  }
  // Graduation cohort / year
  if (/(?:毕业)?届别|应届年份|毕业年份|graduation\s*(?:year|cohort|class)/i.test(hay) && !/开始|入学|start/i.test(hay)) {
    const cohort = deriveGraduationCohort(profile);
    if (cohort) {
      const preferCohort = /届/.test(hay) || (field.options || []).some((o) => /\d{4}届/.test(o));
      const val = preferCohort ? cohort.cohort : cohort.year;
      const alts = [cohort.cohort, `${cohort.year}年毕业`, `${cohort.year}年`, cohort.year].filter((v) => v !== val);
      return { value: field.options ? (matchFieldOption(field, val) || alts.map((a) => matchFieldOption(field, a)).find(Boolean) || val) : val, alternatives: alts, ref: "derived:graduationCohort" };
    }
  }
  // Recruitment track-aware fields (秋招 vs 实习 vs 春招 vs 社招)
  const track = String(profile.recruitmentType || "").trim();
  if (track && /(?:招聘|求职|应聘|投递|校招)(?:类型|类别|性质|项目|渠道)|recruitment\s*type|job\s*type/i.test(hay) && !/信息来源|渠道名称|获知/.test(hay)) {
    const alts = customValueAlternatives(track, "recruitmentType", field);
    const val = field.options ? (matchFieldOption(field, track) || alts.map((a) => matchFieldOption(field, a)).find(Boolean) || track) : track;
    return { value: val, alternatives: alts, ref: "derived:recruitmentType" };
  }
  if (/是否接受转正|能否转正|转正意向|可否转正|convert\s*to\s*full/i.test(hay)) {
    const ans = profile.acceptConvert || (track === "实习" ? "是" : null);
    if (ans) {
      const resolved = yesNoAnswer(field, ans, true) || ans;
      return { value: resolved, alternatives: yesNoAlternatives(ans), ref: "derived:acceptConvert" };
    }
  }
  return null;
}

const MAJOR_TO_CATEGORY = [
  [/计算机|软件工程|人工智能|智能科学|数据科学|大数据|网络空间|信息安全|物联网|数字媒体技术|computer\s*science|software\s*eng|artificial\s*intel|data\s*science/i, ["计算机类", "计算机科学与技术", "电子信息类", "工学"]],
  [/电子信息|通信工程|微电子|集成电路|光电|信号|electronic|communication|electrical/i, ["电子信息类", "电气类", "工学"]],
  [/自动化|机器人|控制工程|测控|仪器|automation|robotics|control/i, ["自动化类", "仪器类", "工学"]],
  [/统计学|应用统计|数理统计|statistics/i, ["统计学类", "数学类", "理学"]],
  [/数学|信息与计算科学|应用数学|math/i, ["数学类", "理学"]],
  [/物理|应用物理|光信息|physics/i, ["物理学类", "理学"]],
  [/机械|车辆工程|工业工程|机电|能源|动力|mechanical|automotive/i, ["机械类", "能源动力类", "工学"]],
  [/材料|化学|化工|高分子|materials|chemistry/i, ["材料类", "化学类", "化工与制药类", "工学", "理学"]],
  [/土木|建筑|城乡规划|环境工程|civil|architecture/i, ["土木类", "建筑类", "环境科学与工程类", "工学"]],
  [/金融|经济学|国际经济|贸易|财政|保险|finance|economics/i, ["金融学类", "经济学类", "经济学"]],
  [/工商管理|市场营销|会计|财务管理|人力资源|供应链|物流|信息管理|business|management|accounting|marketing/i, ["工商管理类", "管理科学与工程类", "管理学"]],
  [/法学|法律|知识产权|law|legal/i, ["法学类", "法学"]],
  [/新闻|传播|广告|中文|汉语言|外语|英语|翻译|journalism|communication|literature/i, ["新闻传播学类", "中国语言文学类", "外国语言文学类", "文学"]],
  [/生物|医学|药学|临床|生物医学|biology|medicine|pharmacy/i, ["生物科学类", "生物医学工程类", "医学", "理学"]],
  [/设计|视觉传达|工业设计|交互设计|艺术|design|art/i, ["设计学类", "艺术学"]],
];

function majorCategoryAlternatives(major) {
  const m = String(major || "").trim();
  if (!m) return [];
  const out = [];
  for (const [re, cats] of MAJOR_TO_CATEGORY) {
    if (re.test(m)) {
      for (const c of cats) if (c !== m && !out.includes(c)) out.push(c);
    }
  }
  return out;
}

// 教育部一级学科映射（央国企 / 研究所高频「教育部一级学科」「一级学科」「学科门类」「专业大类」下拉）。
const FIRST_LEVEL_DISCIPLINES = [
  [/软件工程|software\s*eng/i, "软件工程"],
  [/网络空间安全|信息安全|cyber\s*security/i, "网络空间安全"],
  [/计算机|人工智能|智能科学|数据科学|大数据|物联网|数字媒体技术|computer\s*science|artificial\s*intel|data\s*science/i, "计算机科学与技术"],
  [/测控|仪器|光电信息|光电|optical|instrument/i, "仪器科学与技术"],
  [/自动化|机器人|控制工程|控制科学|导航|制导|automation|robotics|control/i, "控制科学与工程"],
  [/机械|车辆工程|机电|智能制造|mechanical|automotive|mechatron/i, "机械工程"],
  [/通信工程|信息工程|电子信息|信号|telecommunication|communication|signal/i, "信息与通信工程"],
  [/微电子|集成电路|半导体|电子科学|microelectronic|integrated\s*circuit|semiconductor/i, "电子科学与技术"],
  [/电气|电力|高电压|电机|electrical|power\s*system/i, "电气工程"],
  [/能源|动力|热能|制冷|核工程|energy|thermal|nuclear/i, "动力工程及工程热物理"],
  [/材料|高分子|冶金|materials|polymer/i, "材料科学与工程"],
  [/化学工程|化工|制药|chemical\s*eng/i, "化学工程与技术"],
  [/力学|工程力学|mechanics/i, "力学"],
  [/土木|桥梁|隧道|结构工程|civil\s*eng/i, "土木工程"],
  [/建筑|城乡规划|architecture/i, "建筑学"],
  [/环境工程|环境科学|environmental/i, "环境科学与工程"],
  [/生物医学工程|biomedical\s*eng/i, "生物医学工程"],
  [/统计学|应用统计|数理统计|statistics/i, "统计学"],
  [/数学|应用数学|信息与计算科学|math/i, "数学"],
  [/物理|应用物理|physics/i, "物理学"],
  [/化学|应用化学|chemistry/i, "化学"],
  [/生物|生命科学|biology/i, "生物学"],
  [/金融|经济学|国际经济|贸易|财政|保险|finance|economics/i, "应用经济学"],
  [/工商管理|市场营销|会计|财务管理|人力资源|business|accounting|marketing/i, "工商管理"],
  [/管理科学|信息管理|工业工程|供应链|物流|management\s*science|industrial\s*eng/i, "管理科学与工程"],
  [/法学|法律|知识产权|law|legal/i, "法学"],
  [/新闻|传播|广告|journalism|communication/i, "新闻传播学"],
  [/汉语言|中文|中国语言|chinese\s*literature/i, "中国语言文学"],
  [/外语|英语|翻译|日语|foreign\s*language|english|translation/i, "外国语言文学"],
  [/临床医学|医学|medicine/i, "临床医学"],
  [/药学|pharmacy/i, "药学"],
  [/设计|视觉传达|工业设计|交互设计|design/i, "设计学"],
];

function deriveFirstLevelDiscipline(field, major) {
  const m = String(major || "").trim();
  if (!m) return null;
  const hay = fieldHaystack(field || {});
  const firstLevel = FIRST_LEVEL_DISCIPLINES.find(([re]) => re.test(m))?.[1] || null;
  const cats = majorCategoryAlternatives(m);
  const discipline = disciplineOfMajor(m);
  const candidates = /学科门类/.test(hay) && !/一级学科/.test(hay)
    ? [discipline, firstLevel, ...cats].filter(Boolean)
    : /专业大类|专业门类/.test(hay) && !/一级学科/.test(hay)
      ? [...cats, firstLevel, discipline].filter(Boolean)
      : [firstLevel, ...cats, discipline].filter(Boolean);
  const unique = [...new Set(candidates)];
  if (!unique.length) return null;
  if (field?.options?.length) {
    for (const c of unique) {
      const hit = matchFieldOption(field, c);
      if (hit) return hit;
    }
    return null;
  }
  return unique[0];
}

const SEMANTIC_SYNONYM_GROUPS = [
  ["中共党员", "中国共产党党员", "正式党员", "党员", "CPC Member"],
  ["中共预备党员", "中国共产党预备党员", "预备党员", "Probationary CPC Member"],
  ["其他", "其它", "Other", "Others"],
  ["共青团员", "中国共青团团员", "中国共产主义青年团团员", "团员", "Youth League Member"],
  ["群众", "普通群众", "普通居民", "无党派人士", "无党派", "Citizen"],
  ["中国", "中国大陆", "中国内地", "中华人民共和国", "China", "Mainland China", "PRC", "China (Mainland)"],
  ["秋招", "秋季校园招聘", "校园招聘", "校招", "应届校园招聘", "应届生", "全职", "Campus", "Campus Recruitment", "Graduate", "Full-time"],
  ["实习", "暑期实习", "日常实习", "实习生", "Intern", "Internship"],
  ["春招", "春季校园招聘", "春季补录", "校招"],
  ["社招", "社会招聘", "Experienced", "Social Recruitment"],
  ["随时到岗", "立即到岗", "随时", "1周内", "一周内", "Immediately", "ASAP"],
  ["3个月", "三个月", "3个月以上", "三个月以上", "3-6个月"],
  ["6个月", "六个月", "6个月以上", "六个月以上", "半年", "半年以上"],
  ["身份证", "居民身份证", "二代身份证", "中国居民身份证", "中华人民共和国居民身份证", "ID Card"],
  ["省级", "省部级", "省市级", "省/市级"],
  ["院级", "院系级", "学院级", "系级"],
];

// 「示例科技官网」这类带别家公司名的渠道，换到另一家公司的表单里选项只会叫「公司官网 / 企业官网」，不通用就会一直选不上。
function genericJobSource(value) {
  const v = String(value || "").trim();
  if (/^.{2,}(?:官网|官方网站|官方网页|官方招聘网站)$/.test(v) && !/^(?:公司|企业|官方|招聘|学校|高校|校园)/.test(v)) return "公司官网";
  return v;
}
function splitMultiValues(value) {
  if (Array.isArray(value)) return [...new Set(value.map((v) => String(v || "").trim()).filter(Boolean))];
  return [...new Set(String(value || "").split(/[,，、;；/|]+/).map((s) => s.trim()).filter(Boolean))];
}

function expectedSalaryForField(p, field) {
  const hay = `${field?.label || ""} ${field?.placeholder || ""} ${field?.hint || ""}`;
  const isAnnual = /年薪|年包|总包|年收入|annual|yearly|per\s*year|\/\s*年/i.test(hay);
  const isMonthly = !isAnnual && /月薪|月收入|monthly|per\s*month|\/\s*月/i.test(hay);
  const wantsWan = /万元|(?<![a-z])wan(?![a-z])|万/i.test(hay);
  if (isAnnual) {
    if (p.expectedSalaryAnnual) return String(p.expectedSalaryAnnual).trim();
    const raw = String(p.expectedSalary || "").trim();
    if (!raw) return null;
    if (/万|w|年|annual|year/i.test(raw)) return raw;
    const nums = (raw.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter(Number.isFinite);
    const maxN = Math.max(0, ...nums);
    if (nums.length === 1 && maxN >= 1000 && maxN < 100000) {
      return wantsWan ? String(Math.round(((maxN * 12) / 10000) * 10) / 10) : null;
    }
    if (maxN >= 1000) return null;
    return raw;
  }
  if (isMonthly) {
    if (p.expectedSalaryMonthly) return String(p.expectedSalaryMonthly).trim();
    const raw = String(p.expectedSalary || "").trim();
    if (!raw) return null;
    if (/年薪|年包|\/\s*年|annual|yearly/i.test(raw)) return null;
    return raw;
  }
  return p.expectedSalary || p.expectedSalaryMonthly || p.expectedSalaryAnnual || null;
}

function finalizeMultiChoice(field, rawVals, ref) {
  const vals = Array.isArray(rawVals) ? rawVals : splitMultiValues(rawVals);
  if (!vals.length) return null;
  if (!Array.isArray(field.options) || !field.options.length) {
    return { value: vals.join("、"), values: vals, ref };
  }
  const sem = getSemantics();
  const matched = [];
  for (const token of vals) {
    let hit = null;
    if (sem?.pickBestOption) {
      const scored = sem.pickBestOption(token, field.options, { minScore: 0.72, ambiguityMargin: 0.06 });
      if (scored.option) hit = scored.option;
    }
    if (!hit) hit = matchFieldOption(field, token);
    if (hit && !matched.includes(hit)) matched.push(hit);
  }
  return matched.length ? { value: matched.join("、"), values: matched, ref } : null;
}

function matchMultiChoiceField(field, profile) {
  if (!field || !profile || isThirdPartyField(field) || field.agreement) return null;
  const hay = fieldHaystack(field);
  // Preferred / target work cities
  if (/意向城市|期望城市|工作城市|意向工作地|期望工作地|工作地点|意向地点|期望地点|preferred\s*cit|work\s*location/i.test(hay) && !/是否|可否|接受/.test(hay)) {
    const vals = splitMultiValues(profile.preferredCities || profile.currentCity);
    return vals.length ? { value: vals.join("、"), values: vals, ref: "preferredCities" } : null;
  }
  if (/外派时长|可接受外派时长/.test(hay) && profile.expatriationDuration) {
    const vals = splitMultiValues(profile.expatriationDuration);
    return vals.length ? { value: vals.join("、"), values: vals, ref: "expatriationDuration" } : null;
  }
  if (/外派地区|可接受外派地区/.test(hay) && profile.expatriationRegions) {
    const vals = splitMultiValues(profile.expatriationRegions);
    return vals.length ? { value: vals.join("、"), values: vals, ref: "expatriationRegions" } : null;
  }
  // Skills / tools / tech stack
  if (/技能|技术栈|擅长|掌握工具|常用工具|开发工具|编程语言|专业特长|skills?|tech\s*stack/i.test(hay) && !/语言|外语|证书/.test(hay)) {
    const rawSkills = (profile.skills || []).map((s) => (typeof s === "string" ? s : s?.name || "")).filter(Boolean);
    const vals = splitMultiValues(rawSkills);
    return vals.length ? { value: vals.join("、"), values: vals, ref: "skills" } : null;
  }
  // Languages
  if (/掌握语种|外语语种|语言能力|语种|languages?/i.test(hay) && !/分数|成绩/.test(hay)) {
    const langs = languageRows(profile).map((l) => l.language || (examKey(l.name) && examKey(l.name) !== "jlpt" ? "英语" : "") || l.name).filter(Boolean);
    const vals = splitMultiValues(langs.length ? langs : (profile.english ? ["英语"] : []));
    return vals.length ? { value: vals.join("、"), values: vals, ref: "languages" } : null;
  }
  // Target roles
  if (/期望岗位|期望职位|意向岗位|意向职位|意向方向|target\s*role/i.test(hay)) {
    const vals = splitMultiValues(profile.targetRole || profile.targetTrack);
    return vals.length ? { value: vals.join("、"), values: vals, ref: "targetRole" } : null;
  }
  // Recruitment channel / job source
  if (/获知渠道|了解渠道|得知渠道|信息来源|招聘信息来源|how\s*did\s*you\s*hear/i.test(hay)) {
    const vals = splitMultiValues(profile.jobSource).map(genericJobSource);
    return vals.length ? { value: vals.join("、"), values: vals, ref: "jobSource" } : null;
  }
  // Hobbies
  if (/兴趣爱好|个人爱好|爱好|hobbies/i.test(hay)) {
    const vals = splitMultiValues(profile.hobbies);
    return vals.length ? { value: vals.join("、"), values: vals, ref: "hobbies" } : null;
  }
  // Explicit saved field mapping
  const mapping = (profile.mappings || []).find((m) => m.fieldKey === field.mappingKey);
  const mapped = mapping && profileChoices(profile).find((c) => c.ref === mapping.ref);
  if (mapped?.value) {
    const vals = splitMultiValues(mapped.value);
    if (vals.length) return { value: vals.join("、"), values: vals, ref: mapped.ref };
  }
  // Checkbox-groups representing a single-choice question (e.g. 学习形式 / 调剂意愿).
  if (field.tag === "checkbox-group") {
    const single = matchFlatField(field, profile);
    if (single) {
      const resolved = matchFieldOption(field, single) || single;
      return { value: resolved, values: [resolved], ref: "profile" };
    }
  }
  return null;
}

function isAutoParseAtsUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const host = new URL(String(rawUrl)).hostname.toLowerCase();
    return /(?:^|\.)(?:mokahr\.com|beisen\.com|zhiye\.com|italent\.cn|feishu\.cn|larksuite\.com|jobs\.bytedance\.com|myworkdayjobs\.com|workdayjobs\.com|careers\.tencent\.com|join\.qq\.com|talent\.alibaba\.com|careers\.alibaba\.com|zhaopin\.meituan\.com)$/i.test(host);
  } catch {
    return false;
  }
}

const BASIC_FIELD_RULES = [
  { keys: ["姓名", "真实姓名", "full name", "legal name", "name"], not: /拼音|英文|外文|曾用名|别名|昵称|用户名|账号|登录|签名|pinyin|english|romani[sz]|alias|nick|preferred|user ?name|login|account|school|university|college|company|employer|organi[sz]ation|project|award|course|program|position|job|file|paper|patent|certificate|certification|journal/i, get: (p) => p.name },
  { keys: ["手机", "电话", "联系电话", "联系方式", "phone number", "mobile phone", "mobile number", "mobile no", "phone no", "cell phone", "cellphone", "phone", "mobile", "tel", "telephone", "cell"], not: /固定电话|座机|固话|家庭电话|办公电话|单位电话|传真|区号|分机|国家|地区代码|类型|归属地|运营商|landline|home phone|work phone|office phone|fax|area code|country|dialing|extension|device|type|carrier|operator/i, get: (p) => p.phone, phone: true },
  { keys: ["邮箱", "电子邮件", "邮件地址", "email address", "email", "e-mail"], not: /mailing|postal|邮编|邮政/i, get: (p) => p.email },
  // A free 英文名 box (Eason / Yihong Chen) — not a first / last name split, which stays manual.
  { keys: ["英文名", "英文姓名", "英文名字", "english name"], not: /拼音|姓氏|first|last|given|family|surname/i, get: (p) => p.englishName, learn: "englishName" },
  { keys: ["性别", "gender", "sex"], get: (p) => p.gender },
  // exactDay: a birthday is never padded to the 1st the way 入学时间 is.
  // 年龄 is the birth date, counted to today (飞书招聘 asks for it as a required number).
  { keys: ["年龄", "周岁"], not: /出生|生日|是否|要求|范围|以上|以下|不超过|不低于|家庭|配偶|子女|父|母|紧急|推荐人|age range/i, get: (p) => ageFromBirthDate(p.birthDate) },
  { keys: ["出生日期", "出生年月", "生日", "date of birth", "birth", "birthday", "birthdate"], not: /地点|出生地|place|city|country|province|省份|籍贯/i, get: (p) => p.birthDate, date: true, exactDay: true },
  // School/major/degree/GPA/dates are per education row — see
  // resolveRepeatField below. Only the page-wide "最高学历" stays flat.
  // 「最高学历院校所在城市」 (中兴): where that school is, not the school.
  { keys: ["院校所在城市", "学校所在城市", "院校所在省市", "学校所在省市", "院校城市", "学校城市", "毕业院校所在地", "毕业学校所在地"], not: /国家|国别|country|户口|户籍|生源|是否/, get: (p, field) => { const level = degreeLevel(field?.label || ""); const row = (level && educationRows(p).find((item) => degreeLevel(item.degree) === level)) || highestEducation(p); return row ? row.location || row.city || schoolPlace(row.school) : null; } },
  { keys: ["院校所在省份", "学校所在省份", "毕业院校所在省份", "毕业学校所在省份", "院校所在省", "学校所在省", "学校省份", "院校省份"], not: /国家|国别|country|户口|户籍|生源|是否/, get: (p, field) => { const level = degreeLevel(field?.label || ""); const row = (level && educationRows(p).find((item) => degreeLevel(item.degree) === level)) || highestEducation(p); return row ? resolveProvinceOption(field, row.school, row) : null; } },
  { keys: ["最高学历毕业院校", "最高学历毕业学校", "最高学历院校", "最高学历学校", "最高学历就读院校"], not: /地点|所在地|区域|地区|国家|城市|省市|省份|city|province/i, get: (p) => highestEducation(p)?.school },
  { keys: ["最高学历专业", "最高学历所学专业", "最近毕业专业"], get: (p) => highestEducation(p)?.major },
  { keys: ["教育部一级学科", "一级学科", "学科门类", "专业大类", "专业门类"], when: (field) => !/先选\S*?(?:后|再)/.test(field.placeholder || ""), get: (p, field) => deriveFirstLevelDiscipline(field, highestEducation(p)?.major || p.major), majorCategory: true },
  { keys: ["最高学历所在地", "最高学历所在区域", "最高学历所在地区", "最高学历院校地点", "最高学历学校地点", "最高学历国家", "最高学历所在国家"], get: (p) => schoolCountry(highestEducation(p)?.school) || (p.nationality || p.ethnicity || p.hometown ? "中国" : null) },
  { keys: ["最高学历", "最高学位", "全日制最高学历", "全日制最高学位", "highest degree", "highest education"], not: /形式|方式|类型|性质|学校|院校|专业|时间|日期|证书|编号|所在地|区域|地区|国家/, get: (p) => highestEducation(p)?.degree, degree: true },
  // `learn`: the 网申资料 field a hand-typed answer here fills while it is blank.
  { keys: ["英语", "外语", "cet", "english", "语言能力"], not: /姓名|名字|name|单科|高考|中考/i, get: (p) => p.english, english: true, learn: "english" },
  { keys: ["证件类型", "证件种类", "id type", "document type"], get: (p) => p.idType, learn: "idType" },
  { keys: ["护照号", "护照号码", "passport no", "passport number"], not: /类型|有效期|签发|expiry/i, get: (p) => p.passportNumber, learn: "passportNumber" },
  { keys: ["身份证号", "身份证号码", "公民身份号码", "证件号码", "证件号", "身份证", "id number", "id card", "identity card"], not: /类型|种类|有效期|正面|反面|照片|扫描|签发|机关|地址|住址|type|expiry|photo|address|父|母|配偶|紧急|推荐/i, get: (p) => p.idNumber, learn: "idNumber" },
  { keys: ["政治面貌", "politic", "political", "politics"], get: (p) => p.politics, learn: "politics" },
  // 央国企 / 银行常问的个人信息。
  { keys: ["入党时间", "入团时间", "入党日期", "入团日期", "入党（团）时间", "入党(团)时间"], get: (p) => p.partyDate, date: true, learn: "partyDate" },
  { keys: ["出生地", "出生地点", "place of birth"], get: (p) => p.birthplace, learn: "birthplace" },
  { keys: ["是否落户", "是否需要落户", "是否需要解决户口", "是否需要公司解决户口", "户口解决", "落户意向", "落户需求", "need hukou"], get: (p) => p.needHukou || null, yesNo: true },
  { keys: ["户籍所在地", "户口所在地", "户籍地"], not: /地址|详细|街道|门牌/, get: (p) => p.householdPlace, learn: "householdPlace" },
  { keys: ["户口地址", "户籍地址", "户籍详细地址", "household address"], get: (p) => p.householdAddress || p.householdPlace || p.hometown, learn: "householdPlace" },
  { keys: ["固定电话", "座机", "固话", "家庭电话", "landline", "home phone"], get: (p) => p.landline },
  { keys: ["证件签发国家", "签发国家/地区", "签发国家", "issuing country", "id issue country"], get: (p) => p.idIssueCountry },
  { keys: ["户口性质", "户口类型", "户籍类型"], get: (p) => p.householdType, learn: "householdType" },
  { keys: ["生源地", "生源所在地"], get: (p) => p.sourcePlace, learn: "sourcePlace" },
  { keys: ["档案所在地", "档案存放"], get: (p) => p.archivePlace, learn: "archivePlace" },
  { keys: ["婚姻状况", "婚姻情况", "婚否", "婚育状况", "婚育情况"], get: (p) => p.marital, learn: "marital" },
  // 「是否参加国内高考」: 是 once a 高考 score is remembered; never 否 on a guess.
  { keys: ["是否参加国内高考", "是否参加高考", "是否参加过高考", "是否参加全国高考"], get: (p) => (p.gaokaoScore || (p.fieldMemories || []).some((m) => /高考(?:成绩|分数)/.test(m.questionLabel || "") && /\d/.test(String(m.answer || ""))) ? "是" : null), yesNo: true },
  { keys: ["高考总分", "高考满分"], get: (p) => p.gaokaoTotal },
  { keys: ["高考省排名", "高考排名"], get: (p) => p.gaokaoRank },
  { keys: ["高考成绩", "高考分数", "参加国内高考分数"], get: (p) => p.gaokaoScore },
  { keys: ["健康状况", "身体状况"], get: (p) => p.health, learn: "health" },
  { keys: ["身高"], get: (p) => p.height, learn: "height" },
  { keys: ["体重"], get: (p) => p.weight, learn: "weight" },
  { keys: ["色盲", "色弱", "辨色"], get: (p) => p.colorVision, learn: "colorVision" },
  { keys: ["血型"], not: /是否|有无/, get: (p) => p.bloodType, learn: "bloodType" },
  { keys: ["独生子女"], get: (p) => p.onlyChild, learn: "onlyChild", yesNo: true },
  { keys: ["重大病史", "既往病史", "疾病史", "medical history"], not: /亲属|家庭|父|母|配偶/, get: (p) => p.medicalHistory || null, yesNo: true },
  { keys: ["亲友经营", "从事本行业", "亲属从事本行业", "relative in industry"], not: /姓名|电话|联系方式|部门|职务|说明/, get: (p) => p.relativeInIndustry || null, yesNo: "options-only" },
  { keys: ["是否曾应聘", "是否曾经应聘", "是否曾投递", "是否投递过", "applied before", "previously applied"], get: (p) => p.appliedBefore || null, yesNo: true },
  { keys: ["是否有亲属在", "是否有亲友在", "亲属在本公司", "亲友在公司", "亲友在本公司", "亲友受雇", "亲属在职", "回避关系", "朋友在本公司", "朋友在公司", "亲属在本单位", "亲友在本单位", "是否有亲属正在", "亲属正在或曾在", "亲属曾在"], not: /姓名|电话|联系方式|部门|职务|说明|本行业/, get: (p) => p.relativeInCompany, learn: "relativeInCompany", yesNo: "options-only" },
  { keys: ["宗教信仰"], get: (p) => p.religion, learn: "religion" },
  { keys: ["参加工作时间", "首次参加工作"], get: (p) => p.firstWorkDate, date: true, learn: "firstWorkDate" },
  { keys: ["计算机水平", "计算机等级", "计算机能力"], get: (p) => p.computerLevel, learn: "computerLevel" },
  { keys: ["职业资格", "技能证书", "资格证书"], get: (p) => p.certificates || (Array.isArray(p.certifications) && p.certifications.length ? p.certifications.map((c) => c?.name).filter(Boolean).join("、") : null), learn: "certificates" },
  { keys: ["所在校区", "校区"], not: /是否|意向/, get: (p) => p.campusZone, learn: "campusZone" },
  { keys: ["挂科门数", "挂科数", "不及格门数"], get: (p) => p.failedCourses, learn: "failedCourses" },
  { keys: ["是否有挂科", "有无挂科", "是否挂过科", "有无不及格"], get: (p) => { const v = String(p.failedCourses ?? "").trim(); if (!v) return null; return /^(?:0|无|没有|否)$/i.test(v) ? "否" : "是"; }, yesNo: true },
  { keys: ["家庭所在城市", "家庭城市", "home city"], get: (p) => p.homeCity || p.householdPlace || p.hometown },
  { keys: ["籍贯", "户籍", "户口所在地", "家庭所在地", "家乡", "老家", "hometown"], not: /地址|详细|街道|门牌/, get: (p) => p.hometown, learn: "hometown" },
  { keys: ["民族", "ethnic", "ethnicity"], get: (p) => p.ethnicity, learn: "ethnicity" },
  { keys: ["微信", "wechat", "weixin"], get: (p) => p.wechat, learn: "wechat" },
  // 「推荐方式：无 / 内推 / 大使推荐」: nobody referred the applicant unless they type a code themselves.
  { keys: ["推荐方式", "内推方式", "推荐渠道", "推荐类型"], when: (field) => (field.options || []).some((option) => NO_REFERRAL.test(String(option).trim())), get: () => "无", noReferral: true },
  { keys: ["qq", "qq号", "qq号码"], get: (p) => p.qq, learn: "qq" },
  { keys: ["期望薪资", "期望月薪", "期望年薪", "期望薪酬", "期望待遇", "薪资要求", "薪资期望", "期望税前年薪", "税前期望年薪", "期望税前月薪", "期望税前薪资", "期望收入", "期望年收入", "期望月收入", "期望工资", "薪酬期望", "期望薪水", "期望年包", "期望总包", "期望薪酬待遇", "要求待遇", "待遇要求", "薪酬要求", "期望待遇（年）", "expected salary", "desired salary", "target salary", "salary expectation", "compensation expectation"], get: (p, field) => expectedSalaryForField(p, field), learn: "expectedSalary" },
  { keys: ["到岗时间", "到岗日期", "可入职", "最早入职", "available from", "available start date", "earliest start date", "availability date", "earliest start"], get: (p) => p.availableFrom, date: true, learn: "availableFrom" },
  // 「可实习时间」 with a date placeholder (e.g. Moka 日期（年月日）) asks for a start date, not a duration.
  { keys: ["可实习时间", "最早实习时间", "可到岗时间"], when: (field) => !!(field.sdCalendar || field.antCalendar || field.type === "date" || /日期|年月日|yyyy/i.test(field.placeholder || "")), get: (p) => p.availableFrom, date: true, learn: "availableFrom" },
  { keys: ["实习时长", "实习周期", "可实习时长", "可实习时间", "每周实习", "每周可实习", "实习天数", "internship duration"], when: (field) => !(field.sdCalendar || field.antCalendar || field.type === "date" || /日期|年月日|yyyy/i.test(field.placeholder || "")), get: (p) => p.internshipDuration, learn: "internshipDuration" },
  { keys: ["目前地址", "现居住地址", "现居地址"], not: /e-?mail|邮箱|户口|户籍|原籍/i, get: (p) => p.currentCity || p.address, learn: "currentCity" },
  { keys: ["家庭住址", "家庭地址", "home address"], not: /e-?mail|邮箱|户口|户籍|原籍/i, get: (p) => p.homeAddress || p.address, learn: "address" },
  { keys: ["通讯地址", "通信地址", "联系地址", "现住址", "居住地址", "详细地址", "邮寄地址", "mailing address", "residential address", "street address", "address line 1", "address line"], not: /e-?mail|邮箱|户口|户籍|原籍/i, get: (p) => p.address, learn: "address" },
  // Preferred cities first: a bare English "City" (address blocks) is where
  // the applicant lives, not where they'd like to work.
  { keys: ["意向城市", "期望城市", "工作城市", "意向工作地", "期望工作地", "工作地点", "意向地点", "期望地点", "工作地区", "preferred city", "preferred location", "desired location", "work location"], not: /是否|可否|能否|接受|现工作|当前工作|目前工作/, get: (p) => p.preferredCities, cities: true },
  // English portals (Microsoft, Workday …): country of residence, before the bare "city" rule.
  { keys: ["country/region", "country / region", "country or region", "country of residence", "country", "所在国家", "居住国家", "国家/地区", "国家或地区"], not: /code|区号|代码|phone|dial|birth|出生|citizenship|nationality|国籍|issu|签发|city|城市|state of|学校|院校|school|university|college|绿卡|green\s*card/i, get: (p) => p.country || countryFromCity(p.currentCity), learn: "country", english: false, englishName: true },
  { keys: ["现工作城市", "当前工作城市", "目前工作城市", "现居", "现住", "所在城市", "所在省份", "常住", "居住城市", "所在地", "居住地", "现所在地", "目前所在地", "地点", "current city", "current location", "location", "city/town", "town/city", "city"], not: /工作所在地|公司所在地|单位所在地|学校所在地|学校所在省|院校所在省|院校所在城|学校所在城|院校城市|学校城市|户籍所在地|户口所在地|生源所在地|家庭所在地|家庭所在城市|家庭城市|学历所在地|学历所在区域|学历所在地区|出生|面试|活动|会议|工作经历|实习|调配|调剂|接受|愿意|服从|请问|是否|birth|school|company|employer|interview|place of/i, get: (p) => p.currentCity, learn: "currentCity", englishName: true },
  { keys: ["第二意向岗位", "第二期望岗位", "备选岗位", "second target role"], get: (p) => p.secondTargetRole },
  { keys: ["第二意向城市", "第二期望城市", "备选城市", "second target city"], get: (p) => p.secondTargetCity },
  { keys: ["期望行业", "意向行业", "expected industry", "preferred industry"], get: (p) => p.expectedIndustry },
  { keys: ["期望职业", "意向职业", "expected occupation"], get: (p) => p.expectedOccupation },
  { keys: ["目前行业", "当前行业", "所在行业", "current industry"], get: (p) => p.currentIndustry },
  { keys: ["目前职业", "当前职业", "current occupation"], get: (p) => p.currentOccupation },
  { keys: ["可接受外派时长", "外派时长", "expatriation duration"], get: (p) => p.expatriationDuration },
  { keys: ["可接受外派地区", "外派地区", "expatriation regions"], get: (p) => p.expatriationRegions },
  { keys: ["work authorization", "authorized to work", "legally authorized"], get: (p) => p.workAuthorization, yesNo: true },
  { keys: ["require sponsorship", "requires sponsorship", "visa sponsorship", "need sponsorship"], get: (p) => p.requiresSponsorship, yesNo: true },
  // 资料方案 fields: the direction-specific target role and self-assessment.
  // No `learn` here: which city and which job is usually picked per company.
  { keys: ["期望岗位", "期望职位", "意向岗位", "意向职位", "求职意向"], get: (p) => p.targetRole },
  // 社招表单 (Moka) asks a student for 目前职位: 学生 (typed by hand on 主线科技).
  { keys: ["目前职位", "当前职位", "现任职位", "目前职务", "当前职务", "现职位", "current position", "current job title"], not: /期望|意向|desired|expected/i, get: (p) => studyingNow(p) ? "学生" : (p.latestRole || p.experiences?.[0]?.role || null) },
  { keys: ["自我评价", "个人评价", "自我描述", "评价内容"], get: (p) => p.selfIntro, learn: "selfIntro" },
  // 「自我介绍（选填）」 too, but not a question built around one (「…自我介绍，并说明为何适合」 goes to the AI).
  { keys: ["自我介绍", "个人介绍", "个人简介"], not: /英文|英语|english/i, when: (field) => bareLabel(field).replace(/[（(][^）)]*[）)]/g, "").length <= 8, get: (p) => p.selfIntro, learn: "selfIntro" },
  // Asked on most 校招 forms; filled by hand before these were in 网申资料.
  // A one-line box wants the topic (「多传感器融合导航」, typed by hand on 9 sites
  // next to a saved paragraph); a description box the paragraph.
  { keys: ["研究方向", "研究领域", "research direction", "research interest"], when: (field) => !longTextBox(field), get: (p) => p.researchTopic || shortTopic(p.researchDirection), learn: "researchTopic" },
  { keys: ["研究方向", "研究领域", "research direction", "research interest"], when: longTextBox, get: (p) => p.researchDirection || p.researchTopic, learn: "researchDirection" },
  { keys: ["成绩排名", "专业排名", "绩点排名", "年级排名", "班级排名", "排名"], not: /学校|院校|企业|公司|职位|岗位/, get: (p) => p.rank, learn: "rank", rank: true },
  { keys: ["毕业届别", "届别", "应届年份", "毕业年份", "graduation year", "graduation cohort"], not: /开始|入学|start/i, when: (field) => !field.options?.length || field.options.some((o) => /\d{4}/.test(o)), get: (p) => { const c = deriveGraduationCohort(p); return c ? c.cohort : null; }, cohort: true },
  { keys: ["招聘类型", "求职类型", "应聘类型", "投递类型", "校招类型", "recruitment type"], not: /信息来源|渠道|获知/, get: (p) => p.recruitmentType || null, recruitmentType: true },
  { keys: ["是否接受转正", "能否转正", "转正意向", "可否转正"], get: (p) => p.acceptConvert || (p.recruitmentType === "实习" ? "是" : null), yesNo: true },
  { keys: ["主修课程", "专业课程", "核心课程", "主要课程"], get: (p) => p.courses, learn: "courses" },
  { keys: ["可否调剂", "是否接受调剂", "服从调剂", "接受调剂", "调剂意愿", "岗位调剂", "方向调剂", "是否服从", "接受其他岗位", "考虑其他岗位", "role transfer"], not: /工作地|城市|地点/, get: (p) => p.roleTransfer || p.acceptAdjust, learn: "acceptAdjust" },
  // 「是否接受工作地变更」/「可接受调剂工作地」: where, not which job. A city list is not a yes/no.
  { keys: ["接受工作地变更", "工作地变更", "工作地点变更", "调剂工作地", "工作地调剂", "工作地点调剂", "服从工作地", "接受异地"], when: (field) => !(field.options || []).some((option) => /[市省]$|北京|上海|深圳|广州|杭州|成都|武汉|南京|西安|苏州/.test(String(option))), get: (p) => p.acceptRelocate, learn: "acceptRelocate", yesNo: true },
  // The job being applied for: the one this tab was opened for (比亚迪 / 钉钉表单's 「投递岗位」).
  { keys: ["投递岗位", "应聘岗位", "申请岗位", "应聘职位", "申请职位", "报考岗位", "投递职位"], not: /是否|期望|意向|第二|其他/, get: (p) => p.appliedJob },
  // 工作年限：优先用保存的工作年限，否则在校生按应届生匹配。
  { keys: ["工作年限", "工作经验年限", "工作经验（年）", "工作年数"], get: (p) => p.workYears || (studyingNow(p) ? "应届生" : null), workYears: true, learn: "workYears" },
  // Moka's 工作经验 is a dropdown (在校生 / 应届毕业生 / 1 年…), not a place for the experience itself.
  { keys: ["工作经验"], when: (field) => isWorkYearsChoice(field), get: (p) => p.workYears || (studyingNow(p) ? "应届生" : null), workYears: true, learn: "workYears" },
  { keys: ["目前状态", "在职状态", "求职状态", "当前状态", "人员状态", "就业状态", "current status", "employment status"], not: /婚姻|健康|政治|户口|户籍|投递|简历/, get: (p) => p.employmentStatus, learn: "employmentStatus" },
  { keys: ["目前薪资", "当前薪资", "目前月薪", "当前月薪", "目前年薪", "当前年薪", "现月薪", "现月薪(税前)", "现月薪（税前）", "现年薪", "现年薪(税前)", "现年薪（税前）", "目前税前月薪", "目前税前年薪", "税前月薪", "税前年薪", "税前薪资", "上家薪资", "原薪资", "现薪资", "current salary", "present salary", "current compensation"], not: /期望|要求|目标|expected|desired/i, get: (p) => p.currentSalary, learn: "currentSalary" },
  { keys: ["离职周期", "到岗周期", "入职周期", "离职交接", "notice period"], get: (p) => p.noticePeriod || p.availableFrom, learn: "noticePeriod" },
  { keys: ["离职原因", "跳槽原因", "离开原因", "变动原因", "reason for leaving"], get: (p) => p.leaveReason, learn: "leaveReason" },
  { keys: ["管理规模", "带团队人数", "团队规模", "下属人数", "管理人数", "直接下属", "management size", "team size"], not: /项目|公司|企业/, get: (p) => p.managementScale, learn: "managementScale" },
  { keys: ["竞业协议", "竞业限制", "是否签有竞业", "有无竞业", "non-compete", "noncompete"], get: (p) => p.nonCompete, learn: "nonCompete", yesNo: "options-only" },
  { keys: ["最近公司", "目前公司", "当前公司", "现公司", "最近工作单位", "目前单位", "当前单位", "current company", "current employer", "present company", "latest company", "most recent company", "most recent employer"], not: /是否|名称.*(?:学校|院校)/, get: (p) => p.latestCompany || p.experiences?.[0]?.company || null },
  {
    keys: ["是否已取得本科/专科毕业证书", "是否已取得本科毕业证书", "是否已取得毕业证书", "是否取得本科/专科毕业证", "是否取得毕业证"],
    get: (p) => {
      const undergrad = educationRows(p).find((row) => [1, 2].includes(degreeLevel(row.degree)));
      if (!undergrad?.end) return null;
      const key = educationEndKey(undergrad);
      if (!key) return null;
      const now = new Date();
      const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      return key <= todayKey ? "是" : "否";
    },
    yesNo: true,
  },
  // 是否有交换生经历 (是 / 否) or a box for the exchange itself.
  { keys: ["交换生经历", "交换经历", "海外交换", "交换学习", "海外经历", "海外学习经历"], not: /是否接受|愿意|意向|时长|多久|月数|年限/, get: (p) => p.exchange, learn: "exchange", yesNo: true },
  { keys: ["是否学生干部", "是否担任学生干部", "是否担任过学生干部", "是否为学生干部"], get: (p) => (p.campus || []).some((row) => row.role) ? "是" : null },
  // Still studying full time, read from the education rows (蔚来's 是否为全日制在校学生, 应届, 学习形式).
  { keys: ["全日制在校", "全日制学生", "是否为在校学生", "是否在校学生"], get: (p) => studyingNow(p) && studyMode(p) === "全日制" ? "是" : null },
  // 「是否全日制」「是否统招」 on an education row asks how that study was done, whether or not it is over.
  { keys: ["是否全日制", "是否为全日制", "是否统招", "是否为统招"], not: /在校/, get: (p) => studyMode(p) ? (studyMode(p) === "全日制" ? "是" : "否") : null },
  // Only as a question: 「应届生求职登录」 is a page heading, not this.
  { keys: ["是否应届", "是否为应届"], not: /往届|非应届/, get: (p) => studyingNow(p) ? "是" : null },
  { keys: ["应届/往届", "应届或往届", "是否应届毕业生", "应届生/往届生", "届别"], get: (p) => (educationRows(p).length ? (studyingNow(p) ? "应届" : "往届") : null) },
  { keys: ["是否通过英语四级", "通过英语四级", "英语四级是否通过"], get: (p) => { const txt = `${p.english || ""} ${(p.languages || []).map((l) => `${l.name || ""} ${l.score || ""}`).join(" ")}`; return /cet\s*-?\s*[46]|四级|六级|ielts|雅思|toefl|托福|专[四八]/i.test(txt) ? "是" : null; }, yesNo: true },
  { keys: ["是否通过英语六级", "通过英语六级", "英语六级是否通过"], get: (p) => { const txt = `${p.english || ""} ${(p.languages || []).map((l) => `${l.name || ""} ${l.score || ""}`).join(" ")}`; return /cet\s*-?\s*6|六级|专八/i.test(txt) ? "是" : null; }, yesNo: true },
  { keys: ["海外留学经历", "是否为海外留学经历", "是否有海外留学经历", "是否海外留学"], not: /是否接受|愿意|意向/, get: (p) => { const rows = educationRows(p); if (!rows.length) return p.exchange || null; const abroad = rows.some((r) => { const c = schoolCountry(r.school); return c && !/中国/.test(c); }); return abroad ? "是" : "否"; }, yesNo: true },
  { keys: ["是否有实习经历", "有无实习经历", "是否有实习经验", "有无实习经验"], get: (p) => Array.isArray(p.experiences) ? (p.experiences.length > 0 ? "是" : "否") : null, yesNo: true },
  { keys: ["是否有项目经历", "有无项目经历", "是否有项目经验", "有无项目经验"], get: (p) => Array.isArray(p.projects) ? (p.projects.length > 0 ? "是" : "否") : null, yesNo: true },
  { keys: ["是否有校园组织经历", "是否有校园经历", "有无校园经历", "是否有在校职务", "是否有社团经历", "是否有学生干部经历", "有无学生干部经历", "是否担任过学生干部"], get: (p) => Array.isArray(p.campus) ? (p.campus.length > 0 ? "是" : "否") : null, yesNo: true },
  { keys: ["是否有获奖经历", "有无获奖经历", "是否有获奖情况", "是否有荣誉奖项", "有无荣誉奖项"], get: (p) => Array.isArray(p.awards) ? (p.awards.length > 0 ? "是" : "否") : null, yesNo: true },
  { keys: ["是否有论文/专利成果", "是否有论文", "有无论文", "有无发表论文", "是否有学术成果", "是否有论文发表", "是否发表过论文", "有无专利", "是否有专利"], get: (p) => { const rows = paperRows(p); if (rows.length > 0) return "是"; return Array.isArray(p.papers) ? "否" : null; }, yesNo: true },
  { keys: ["是否在核心期刊有论文发表", "是否发表核心期刊论文", "是否有核心期刊论文"], get: (p) => { const rows = paperRows(p); if (rows.some((r) => /核心|sci|ei|ccf|顶刊|顶会|ieee|nature|science|transactions|cvpr|icra|neurips|icml|acl|cssci|北大核心/i.test(`${r.journal || ""} ${r.type || ""} ${r.summary || ""}`))) return "是"; return Array.isArray(p.papers) && rows.length === 0 ? "否" : null; }, yesNo: true },
  { keys: ["是否获得校级及以上奖学金", "是否获得过奖学金", "有无奖学金"], get: (p) => (p.awards || []).some((a) => SCHOLARSHIP_AWARD.test(a?.name || "")) ? "是" : null, yesNo: true },
  { keys: ["学习形式", "学习方式", "教育形式", "就读方式", "受教育类型", "教育类型", "教育方式", "培养方式", "招生类别", "education type"], studyForm: true, get: (p) => studyMode(p) },
  { keys: ["学习形式", "学习方式", "教育形式", "就读方式", "学历类型", "学历性质", "培养方式", "受教育类型", "教育类型", "教育方式", "招生类别", "education type"], get: (p) => studyMode(p) },
  // 国籍 is not the country of residence (studying in 新加坡 is still 中国): 民族 / 政治面貌 / 籍贯 say 中国.
  { keys: ["国籍"], not: /父|母|配偶|家庭|亲属|紧急|第二|双国籍|second/i, get: (p) => p.nationality || (p.ethnicity || p.politics || p.hometown ? "中国" : null), nationality: true },
  { keys: ["是否专升本", "是否为专升本"], get: (p) => { const rows = educationRows(p); if (!rows.length) return null; if (rows.some((r) => /专升本|专科起点/.test(`${r.school || ""} ${r.degree || ""} ${r.major || ""} ${r.studyMode || ""}`))) return "是"; return rows.some((r) => degreeLevel(r.degree) === 1) ? null : "否"; }, yesNo: true },
  // 「出生国家」「永久居留权国家」「以上哪个是您最近取得的永久居留权国家」 (中兴): a mainland applicant's own country.
  { keys: ["出生国家", "出生国", "出生地国家", "country of birth", "birth country", "永久居留权国家", "永久居留国家", "永久居住权国家", "永久居留权所在国", "permanent residence country", "country of permanent residence"], not: /父|母|配偶|家庭|亲属|紧急|是否|有无|境外|海外|国外|其他/, get: (p) => p.nationality || (p.ethnicity || p.politics || p.hometown ? "中国" : null), nationality: true },
  { keys: ["招聘信息来源", "招聘信息的来源", "信息来源", "获知渠道", "了解渠道", "得知渠道", "从何处得知", "从哪里获知", "职位信息的渠道", "获取职位信息", "职位信息渠道", "校招的途径", "校招途径", "招聘途径", "何处得到", "从哪里得到", "得到招聘信息", "获取渠道", "渠道获得招聘信息", "获得招聘信息", "首次获知", "获知的渠道", "获知招聘信息", "how did you hear about us", "how did you hear", "where did you hear", "referral source", "source of application"], get: (p) => (p.jobSource ? genericJobSource(p.jobSource) : p.jobSource), learn: "jobSource" },
  // LinkedIn: prefer explicit p.linkedin, fallback to homepage only if it is actually a LinkedIn URL (never GitHub).
  { keys: ["linkedin", "领英"], get: (p) => p.linkedin || (/linkedin\.com/i.test(String(p.homepage || "")) ? p.homepage : null) },
  // Seen filled by hand on 腾讯、网易、歌尔、中国移动 after v1.20.
  { keys: ["个人主页", "个人网站", "作品链接", "作品集链接", "作品地址", "个人博客", "github", "github url", "portfolio", "portfolio url", "personal website", "personal url", "website"], not: /linkedin|领英|公司网站|单位网址/i, get: (p) => p.homepage, learn: "homepage" },
  { keys: ["实验室", "课题组", "所在实验室", "研究组"], not: /是否|安全|有无/, get: (p) => p.lab, learn: "lab" },
  { keys: ["兴趣爱好", "个人爱好", "爱好特长", "爱好", "hobbies", "hobby"], get: (p) => p.hobbies, learn: "hobbies" },
  { keys: ["毕业论文/设计/作品", "毕业论文", "毕业设计", "学位论文", "论文题目", "thesis", "dissertation"], get: (p) => p.thesis || paperRows(p)[0]?.title || null, learn: "thesis" },
  // 央国企 / 银行 / 军工院所高频专属字段自动推导
  { keys: ["专业技术职务", "技术职称", "专业技术资格", "职称等级", "现任职称", "最高职称"], get: (p) => p.professionalTitle || "无" },
  { keys: ["职称"], not: /是否|有无|时间|日期|证书|编号|评定|取得|获得/, get: (p) => p.professionalTitle || "无" },
  // 「是否有内推码」: 是 when 内推码保险箱 holds one for this company. Never 否 on a guess: that can hide the code box.
  { keys: ["是否有内推码", "是否有推荐码", "有无内推码", "是否有内推人"], get: (p) => ((p.customFields || []).some((item) => /内推码|推荐码/.test(String(item?.label || "")) && String(item?.value || "").trim()) ? "是" : null), yesNo: true },
  { keys: ["受过何种处分", "处分记录", "纪律处分", "违纪", "违规违纪", "被公司解雇", "被解雇", "被开除", "discipline record"], not: /亲属|家庭|父|母|配偶/, get: (p) => p.disciplineRecord || "无", yesNo: true },
  { keys: ["有无违法", "违法违纪", "违法记录", "违法犯罪", "犯罪记录", "治安处罚", "失信记录", "不良记录", "legal record", "criminal record"], not: /亲属|家庭|父|母|配偶/, get: (p) => p.legalRecord || "无", yesNo: true },
  { keys: ["职称证书编号", "资格证书编号", "证书编号"], get: (p) => p.certificateNo || null },
  // 「是否直博或硕博连读」: only a 博士 can have been one.
  { keys: ["是否直博", "直博或硕博", "硕博连读", "本博连读", "是否直博生"], get: (p) => (educationRows(p).some((row) => /博士|phd|doctor/i.test(String(row.degree || ""))) || /博士|phd|doctor/i.test(String(p.degree || "")) ? null : "否"), yesNo: true },
  { keys: ["服从外派", "接受外派", "是否接受外派", "愿意长期外派", "expatriation"], get: (p) => p.expatriationWilling || p.acceptAdjust || "是", yesNo: true },
  { keys: ["服从工作地点", "服从地点", "接受地点调剂", "接受城市调剂", "接受城市调配", "城市调配", "地点调配", "工作地调配", "工作地点调配", "服从调剂到", "服从分配", "服从单位", "接受出差", "愿意出差", "适应出差", "出差意愿", "可否出差", "能否出差", "服从安排", "服从岗位", "异地调派", "异地调剂", "工作地调剂"], get: (p) => p.acceptRelocate || p.roleTransfer || p.acceptAdjust || "是", yesNo: true },
  { keys: ["填表人签名", "本人签名", "申请人签名", "应聘人签名"], get: (p) => p.name },
  { keys: ["毕(结)业", "毕结业", "毕业情况", "学历状态", "是否毕业"], not: /时间|日期|院校|学校|论文|编号/, get: (p) => studyingNow(p) ? "在读" : "毕业" },
  { keys: ["毕业证书编号", "学位证书编号", "学历证书编号", "毕结业证书号"], get: (p) => p.certificateNo || (studyingNow(p) ? "暂未取得" : null) },
  { keys: ["邮政编码", "邮编", "postal code", "zip code"], get: (p) => p.postalCode || derivePostalCode(p.address || p.currentCity || p.hometown) },
  { keys: ["类院校", "类高校", "类学校", "类大学"], when: (field) => /^是否(?:为|属于)?.{1,8}?类(?:院校|高校|学校|大学)/.test(bareLabel(field)), get: (p, field) => tradeSchoolAnswer(p, field), yesNo: true },
  // 「毕业学校分布」: home or abroad, for the highest degree's school.
  { keys: ["学校分布", "院校分布", "毕业学校分布", "毕业院校分布"], get: (p) => { const country = schoolCountry(highestEducation(p)?.school); return country ? (country === "中国" ? "中国" : /香港|澳门|台湾/.test(country) ? "港澳台" : "海外") : null; } },
  // 「留学生学历学位是否通过教育部认证」: 非留学生 when no saved school is abroad; a degree abroad still
  // being studied for is not certified yet. A finished one abroad is the applicant's to answer.
  { keys: ["教育部认证", "留服认证", "留学服务中心认证", "学历学位认证", "学历认证", "学位认证"], when: (field) => /留学|海外|境外|国外/.test(fieldHaystack(field)) || (field.options || []).some((option) => /非留学生|不适用/.test(String(option))), get: (p, field) => {
    const rows = educationRows(p).filter((row) => row.school);
    if (!rows.length || !rows.every((row) => schoolCountry(row.school))) return null;
    const abroad = rows.filter((row) => schoolCountry(row.school) !== "中国");
    if (!abroad.length) return (field.options || []).find((option) => /^(?:非留学生|不适用|无|非海外留学生|国内学历)$/.test(String(option).trim())) || (field.options?.length ? null : "非留学生");
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    return abroad.every((row) => educationEndKey(row) >= thisMonth) ? "否" : null;
  } },
  // 「曾获取国家奖学金次数」: counted from the saved awards (国家励志 / 助学金 are other awards).
  { keys: ["国家奖学金"], when: (field) => /次数|几次|多少次/.test(fieldHaystack(field)), get: (p) => ((p.awards || []).some((a) => a?.name) ? String(p.awards.filter((a) => /国家奖学金/.test(a?.name || "") && !/励志|助学/.test(a?.name || "")).length) : null) },
  // 「获奖证书情况」 as one box: every saved award, one sentence each.
  { keys: ["获奖证书情况", "获奖证书", "获奖及证书", "所获奖项及证书"], not: /是否|有无|编号|名称|时间|日期/, get: (p) => { const lines = (p.awards || []).map(awardSentence).filter(Boolean); return lines.length ? lines.join("；") : null; } },
  { keys: ["填表日期", "填写日期", "申请日期", "填报日期", "date of application", "application date"], get: () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; }, date: true },
];

const CITY_POSTAL_CODES = [
  [/北京/, "100000"], [/上海/, "200000"], [/天津/, "300000"], [/重庆/, "400000"],
  [/广州/, "510000"], [/深圳/, "518000"], [/珠海/, "519000"], [/佛山/, "528000"], [/东莞/, "523000"],
  [/南京/, "210000"], [/苏州/, "215000"], [/无锡/, "214000"], [/常州/, "213000"],
  [/杭州/, "310000"], [/宁波/, "315000"], [/合肥/, "230000"], [/福州/, "350000"], [/厦门/, "361000"],
  [/济南/, "250000"], [/青岛/, "266000"], [/武汉/, "430000"], [/长沙/, "410000"], [/郑州/, "450000"],
  [/成都/, "610000"], [/西安/, "710000"], [/沈阳/, "110000"], [/大连/, "116000"], [/长春/, "130000"],
  [/哈尔滨/, "150000"], [/南昌/, "330000"], [/石家庄/, "050000"], [/太原/, "030000"], [/昆明/, "650000"],
  [/贵阳/, "550000"], [/南宁/, "530000"], [/海口/, "570000"], [/兰州/, "730000"], [/乌鲁木齐/, "830000"],
];
function derivePostalCode(place) {
  const text = String(place || "");
  if (!text) return null;
  for (const [pattern, code] of CITY_POSTAL_CODES) if (pattern.test(text)) return code;
  return null;
}

function basicKeyMatches(key, haystack) {
  if (!/^[\x20-\x7e]+$/.test(key)) return haystack.includes(key.toLowerCase());
  const word = key.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s_-]*");
  return new RegExp(`(?:^|[^a-z])${word}(?:$|[^a-z])`).test(haystack);
}

function sanitizePhoneHintForNot(haystack) {
  return String(haystack || "")
    // Strip parenthetical hints explaining country/area code format so real phone boxes aren't rejected.
    .replace(/[（(][^）)]*(?:无需|不用|不加|不含|不包括|不需要|请勿|中国大陆|大陆|\+\s*86|no\s+(?:country|area)|without\s+(?:country|area)|exclude\s+(?:country|area))[^）)]*[）)]/gi, " ")
    .replace(/(?:无需|不用|不加|不含|不包括|不需要|请勿)(?:填写|输入|加)?(?:国际)?(?:国家|地区)?(?:代码|区号)/g, " ")
    .replace(/(?:号码)?前(?:请)?(?:加|加上|填写|输入)(?:\s*00\s*及?)?(?:国际)?(?:国家|地区)?(?:代码|区号)/g, " ")
    .replace(/\b(?:no|without|exclude)\s+(?:country|area|dialing)\s*code\b/gi, " ");
}

function basicRuleMatches(rule, field) {
  const haystack = fieldHaystack(field);
  const notHaystack = rule.phone ? sanitizePhoneHintForNot(haystack) : haystack;
  return rule.keys.some((key) => basicKeyMatches(key, haystack)) && !(rule.not && rule.not.test(notHaystack)) && (!rule.when || rule.when(field));
}

// A box that takes a paragraph: a textarea, a long limit, or a label asking to describe.
function longTextBox(field) {
  return field.tag === "textarea" || field.tag === "richtext" || (field.maxLength || 0) >= 60 || /描述|介绍|详细|具体|说明/.test(field.label || "");
}

// The topic out of a saved paragraph: all of it when short, else its first phrase if that is short.
function shortTopic(text) {
  const value = String(text || "").trim();
  if (!value) return null;
  if (value.length <= 30) return value;
  const first = value.split(/[，,、；;。.\n（(:：]/)[0].trim();
  return first.length >= 2 && first.length <= 30 ? first : null;
}

function latestEducation(profile) {
  const rows = educationRows(profile).filter((row) => row.school || row.end);
  return rows.reduce((best, row) => (!best || educationEndKey(row) > educationEndKey(best) ? row : best), null);
}
function educationEndKey(row) {
  if (UNTIL_NOW.test(String(row.end || "").trim())) return "9999-99";
  const parts = dateParts(row.end);
  return parts ? `${parts.y}-${parts.m || "12"}` : "";
}
/** Still enrolled: the latest education row ends this month or later (or 至今). */
function studyingNow(profile, now = new Date()) {
  const latest = latestEducation(profile);
  if (!latest) return false;
  const end = educationEndKey(latest);
  return !!end && end >= `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
function studyMode(profile) {
  const latest = latestEducation(profile);
  if (!latest) return null;
  return /非全日制|在职|业余|函授|自考|成人|网络教育|part.?time/i.test(Object.values(latest).join(" ")) ? "非全日制" : "全日制";
}

// Where a school is, read from its name: 新加坡国立大学 → 新加坡, a Chinese 大学 / 学院 → 中国.
// A name that says neither is left alone (null), never guessed.
const SCHOOL_ABROAD = [
  [/新加坡|南洋理工|singapore|\bnus\b|\bntu\b/i, "新加坡"],
  [/香港|hong\s*kong|\bhku\b|\bhkust\b|\bcuhk\b/i, "香港"],
  [/澳门|macau|macao/i, "澳门"],
  [/台湾|台北|taiwan|taipei/i, "台湾"],
  [/英国|伦敦|剑桥|牛津|帝国理工|曼彻斯特|爱丁堡|华威|布里斯托|london|cambridge|oxford|imperial college|manchester|edinburgh|warwick|bristol|united kingdom|\buk\b/i, "英国"],
  [/美国|哥伦比亚大学|斯坦福|麻省|哈佛|加州|宾夕法尼亚|康奈尔|卡内基|columbia university|stanford|harvard|massachusetts|california|pennsylvania|cornell|carnegie|\busa\b|united states/i, "美国"],
  [/澳大利亚|悉尼|墨尔本|昆士兰|莫纳什|sydney|melbourne|queensland|monash|australia/i, "澳大利亚"],
  [/加拿大|多伦多|麦吉尔|滑铁卢|toronto|mcgill|waterloo|canada/i, "加拿大"],
  [/日本|东京|京都|大阪|tokyo|kyoto|osaka|japan/i, "日本"],
  [/韩国|首尔|seoul|korea|kaist/i, "韩国"],
  [/德国|慕尼黑|亚琛|germany|munich|aachen/i, "德国"],
  [/法国|巴黎|france|paris/i, "法国"],
  [/马来西亚|吉隆坡|malaysia/i, "马来西亚"],
];
function schoolCountry(school) {
  const text = String(school || "").trim();
  if (!text) return null;
  for (const [pattern, country] of SCHOOL_ABROAD) if (pattern.test(text)) return country;
  return /[㐀-鿿]/.test(text) && /大学|学院|学校|研究院|研究所|科学院/.test(text) ? "中国" : null;
}
function schoolCountryValue(field, row) {
  const country = schoolCountry(row?.school);
  if (!country) return null;
  if (country === "中国" && field.options) {
    const own = field.options.find((option) => /^(?:中国|中国大陆|中华人民共和国|china|mainland china)$/i.test(String(option).trim()));
    if (own) return own;
  }
  return matchFieldOption(field, placeForField(field, country));
}
// 985 / 211 are closed lists (no school has been added since 2011), so a Chinese school outside
// them is a clear 否. 双一流 is longer than what is listed here: only a 是 is ever read from it.
const SCHOOLS_985 = new Set("北京大学 清华大学 中国人民大学 北京航空航天大学 北京理工大学 中国农业大学 北京师范大学 中央民族大学 南开大学 天津大学 大连理工大学 东北大学 吉林大学 哈尔滨工业大学 复旦大学 同济大学 上海交通大学 华东师范大学 南京大学 东南大学 浙江大学 中国科学技术大学 厦门大学 山东大学 中国海洋大学 武汉大学 华中科技大学 湖南大学 中南大学 中山大学 华南理工大学 四川大学 电子科技大学 重庆大学 西安交通大学 西北工业大学 西北农林科技大学 兰州大学 国防科技大学".split(" "));
const SCHOOLS_211 = new Set([...SCHOOLS_985, ..."北京交通大学 北京工业大学 北京科技大学 北京化工大学 北京邮电大学 北京林业大学 北京中医药大学 北京外国语大学 中国传媒大学 中央财经大学 对外经济贸易大学 北京体育大学 中央音乐学院 中国政法大学 华北电力大学 中国矿业大学 中国石油大学 中国地质大学 天津医科大学 河北工业大学 太原理工大学 内蒙古大学 辽宁大学 大连海事大学 延边大学 东北师范大学 哈尔滨工程大学 东北农业大学 东北林业大学 华东理工大学 东华大学 上海外国语大学 上海财经大学 上海大学 海军军医大学 第二军医大学 苏州大学 南京航空航天大学 南京理工大学 河海大学 江南大学 南京农业大学 中国药科大学 南京师范大学 安徽大学 合肥工业大学 福州大学 南昌大学 郑州大学 武汉理工大学 华中农业大学 华中师范大学 中南财经政法大学 湖南师范大学 暨南大学 华南师范大学 广西大学 海南大学 西南大学 西南交通大学 西南财经大学 四川农业大学 贵州大学 云南大学 西藏大学 西北大学 西安电子科技大学 长安大学 陕西师范大学 空军军医大学 第四军医大学 青海大学 宁夏大学 新疆大学 石河子大学".split(" ")]);
const SCHOOLS_DOUBLE_FIRST_MORE = new Set("南方科技大学 上海科技大学 中国科学院大学 首都师范大学 外交学院 中国人民公安大学 北京协和医学院 宁波大学 南京信息工程大学 南京邮电大学 南京林业大学 南京医科大学 南京中医药大学 天津工业大学 天津中医药大学 上海海洋大学 上海中医药大学 上海体育大学 上海音乐学院 中国美术学院 中央美术学院 中央戏剧学院 中国音乐学院 华南农业大学 广州医科大学 广州中医药大学 成都理工大学 成都中医药大学 西南石油大学 河南大学 湘潭大学 山西大学".split(" "));
const TIER_YES_LABEL = /985|211|双一流/;
const TIER_NOT = /学科|专业|是否有|有无|计划|专项|平台/;
// The tiers a 是否985 / 是否211 / 是否双一流 question accepts: every 985 school is a 211 and a 双一流 one.
function tierAsked(label) {
  const text = String(label || "");
  return [...new Set([
    ...(/985|211|双一流/.test(text) ? ["985"] : []),
    ...(/211|双一流/.test(text) ? ["211"] : []),
    ...(/双一流/.test(text) ? ["双一流"] : []),
  ])];
}
// 「哈尔滨工业大学（深圳）」「中国石油大学(华东)」「北京师范大学珠海校区」 are the school itself;
// 「…分校」「…成贤学院」 can be schools of their own, so they keep their names.
function schoolBaseName(school) {
  return String(school || "").replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, "").replace(/(大学|学院).{2,4}校区$/, "$1").trim();
}
/** 海外 / 港澳台 / 985 / 211 / 双一流 / 其他 (a Chinese school outside the lists), or null when unknown. */
function schoolTier(school) {
  const name = schoolBaseName(school);
  if (!name) return null;
  const country = schoolCountry(school);
  if (country && country !== "中国") return /香港|澳门|台湾/.test(country) ? "港澳台" : "海外";
  if (SCHOOLS_985.has(name)) return "985";
  if (SCHOOLS_211.has(name)) return "211";
  if (SCHOOLS_DOUBLE_FIRST_MORE.has(name)) return "双一流";
  return country === "中国" ? "其他" : null;
}
// 「是否石油石化类院校」「是否电力类高校」: 行业特色院校 carry the trade in their names.
const SCHOOL_TRADES = [
  [/石油|石化/, /石油|石化/], [/电力|电网/, /电力/], [/师范/, /师范/], [/医|药/, /医|药/], [/农|林/, /农|林业|林学/],
  [/邮电|通信/, /邮电|通信/], [/地质|矿/, /地质|矿/], [/海事|海洋|航运|船舶/, /海事|海洋|海运|船舶/], [/航空|航天/, /航空|航天/],
  [/政法|法学/, /政法|法学|法律/], [/外语|外国语|语言/, /外语|外国语|语言/], [/体育/, /体育/],
  [/艺术|美术|音乐|戏剧|传媒/, /艺术|美术|音乐|戏剧|传媒|电影/], [/民族/, /民族/], [/交通|铁路|铁道/, /交通|铁道|铁路/], [/财经|财政|金融/, /财经|财政|金融/],
];
function tradeSchoolAnswer(profile, field) {
  const asked = /^是否(?:为|属于)?(.{1,8}?)类(?:院校|高校|学校|大学)/.exec(bareLabel(field))?.[1] || "";
  const trade = SCHOOL_TRADES.find(([label]) => label.test(asked));
  if (!trade) return null;
  const rows = educationRows(profile).filter((row) => row.school);
  if (!rows.length) return null;
  if (rows.some((row) => trade[1].test(schoolBaseName(row.school)))) return "是";
  // A no only for schools whose names tell the whole story: 985 / 211 ones and schools abroad.
  return rows.every((row) => ["985", "211", "海外"].includes(schoolTier(row.school))) ? "否" : null;
}
// Where a school is when nothing saved says so: abroad, its country; a Chinese school, the city
// that starts its name (南京航空航天大学 → 南京). 东南大学 says nothing, so nothing is written.
const SCHOOL_NAME_CITIES = "北京 上海 天津 重庆 南京 广州 深圳 杭州 武汉 成都 西安 长沙 合肥 苏州 厦门 青岛 大连 哈尔滨 长春 沈阳 济南 郑州 福州 昆明 贵阳 南宁 南昌 太原 石家庄 兰州 乌鲁木齐 呼和浩特 海口 银川 西宁 拉萨 威海 宁波 无锡 常州 徐州 扬州 温州 绍兴 烟台 珠海 佛山 东莞 汕头 湘潭 桂林 洛阳 秦皇岛 保定 唐山 镇江 南通 舟山 三亚 延安 遵义 赣州 景德镇 泉州 漳州 淮阴 盐城 宜宾 绵阳 齐齐哈尔 佳木斯 吉首 大理 喀什 塔里木 石河子".split(" ");
// Well-known schools whose names carry no city.
const SCHOOL_CITIES = {
  清华大学: "北京", 中国人民大学: "北京", 中国农业大学: "北京", 中央民族大学: "北京", 华北电力大学: "北京", 中国传媒大学: "北京", 中央财经大学: "北京", 对外经济贸易大学: "北京", 中央音乐学院: "北京", 中国政法大学: "北京", 中国科学院大学: "北京", 外交学院: "北京",
  复旦大学: "上海", 同济大学: "上海", 华东师范大学: "上海", 华东理工大学: "上海", 东华大学: "上海", 海军军医大学: "上海", 第二军医大学: "上海",
  南开大学: "天津", 河北工业大学: "天津", 东南大学: "南京", 河海大学: "南京", 中国药科大学: "南京", 江南大学: "无锡", 中国矿业大学: "徐州",
  浙江大学: "杭州", 中国科学技术大学: "合肥", 安徽大学: "合肥", 山东大学: "济南", 中国海洋大学: "青岛",
  华中科技大学: "武汉", 中南财经政法大学: "武汉", 华中农业大学: "武汉", 华中师范大学: "武汉", 湖南大学: "长沙", 中南大学: "长沙", 湖南师范大学: "长沙", 国防科技大学: "长沙",
  中山大学: "广州", 华南理工大学: "广州", 暨南大学: "广州", 华南师范大学: "广州", 南方科技大学: "深圳",
  四川大学: "成都", 电子科技大学: "成都", 西南交通大学: "成都", 西南财经大学: "成都", 西南大学: "重庆",
  西北工业大学: "西安", 西北大学: "西安", 长安大学: "西安", 陕西师范大学: "西安", 空军军医大学: "西安", 第四军医大学: "西安", 西北农林科技大学: "杨凌",
  吉林大学: "长春", 东北师范大学: "长春", 东北大学: "沈阳", 辽宁大学: "沈阳", 东北农业大学: "哈尔滨", 东北林业大学: "哈尔滨", 延边大学: "延吉", 内蒙古大学: "呼和浩特",
  广西大学: "南宁", 海南大学: "海口", 贵州大学: "贵阳", 云南大学: "昆明", 西藏大学: "拉萨", 青海大学: "西宁", 宁夏大学: "银川", 新疆大学: "乌鲁木齐",
};
function schoolPlace(school) {
  const country = schoolCountry(school);
  if (country && country !== "中国") return country;
  // 「哈尔滨工业大学（深圳）」「北京师范大学珠海校区」 are where the campus is, or unknown.
  const raw = String(school || "").replace(/\s+/g, "");
  const campus = /[（(]([^）)]+)[）)]/.exec(raw)?.[1] || /(.{2,4})(?:校区|分校)/.exec(raw)?.[1];
  if (campus) return SCHOOL_NAME_CITIES.find((city) => campus.includes(city)) || null;
  const name = schoolBaseName(school);
  return SCHOOL_CITIES[name] || SCHOOL_NAME_CITIES.find((city) => name.startsWith(city)) || null;
}

const CITY_TO_PROVINCE = {
  北京: "北京", 上海: "上海", 天津: "天津", 重庆: "重庆",
  广州: "广东", 深圳: "广东", 珠海: "广东", 佛山: "广东", 东莞: "广东", 汕头: "广东",
  南京: "江苏", 苏州: "江苏", 无锡: "江苏", 常州: "江苏", 徐州: "江苏", 扬州: "江苏", 镇江: "江苏", 南通: "江苏", 盐城: "江苏", 淮阴: "江苏",
  杭州: "浙江", 宁波: "浙江", 温州: "浙江", 绍兴: "浙江", 舟山: "浙江",
  武汉: "湖北", 成都: "四川", 绵阳: "四川", 宜宾: "四川",
  西安: "陕西", 杨凌: "陕西", 延安: "陕西",
  长沙: "湖南", 湘潭: "湖南", 吉首: "湖南",
  合肥: "安徽", 厦门: "福建", 福州: "福建", 泉州: "福建", 漳州: "福建",
  青岛: "山东", 济南: "山东", 威海: "山东", 烟台: "山东",
  大连: "辽宁", 沈阳: "辽宁", 哈尔滨: "黑龙江", 齐齐哈尔: "黑龙江", 佳木斯: "黑龙江",
  长春: "吉林", 延吉: "吉林", 郑州: "河南", 洛阳: "河南",
  昆明: "云南", 大理: "云南", 贵阳: "贵州", 遵义: "贵州",
  南宁: "广西", 桂林: "广西", 南昌: "江西", 赣州: "江西", 景德镇: "江西",
  太原: "山西", 石家庄: "河北", 秦皇岛: "河北", 保定: "河北", 唐山: "河北",
  呼和浩特: "内蒙古", 兰州: "甘肃", 银川: "宁夏", 西宁: "青海",
  乌鲁木齐: "新疆", 喀什: "新疆", 塔里木: "新疆", 石河子: "新疆",
  海口: "海南", 三亚: "海南", 拉萨: "西藏",
};

const SCHOOL_PROVINCES = {
  北京大学: "北京", 清华大学: "北京", 中国人民大学: "北京", 北京航空航天大学: "北京", 北京理工大学: "北京",
  中国农业大学: "北京", 北京师范大学: "北京", 中央民族大学: "北京", 北京交通大学: "北京", 北京工业大学: "北京",
  北京科技大学: "北京", 北京化工大学: "北京", 北京邮电大学: "北京", 北京林业大学: "北京", 北京中医药大学: "北京",
  北京外国语大学: "北京", 中国传媒大学: "北京", 中央财经大学: "北京", 对外经济贸易大学: "北京", 北京体育大学: "北京",
  中央音乐学院: "北京", 中国政法大学: "北京", 华北电力大学: "北京", 中国科学院大学: "北京", 外交学院: "北京",
  复旦大学: "上海", 上海交通大学: "上海", 同济大学: "上海", 华东师范大学: "上海", 华东理工大学: "上海",
  东华大学: "上海", 上海外国语大学: "上海", 上海财经大学: "上海", 上海大学: "上海", 上海科技大学: "上海",
  海军军医大学: "上海", 第二军医大学: "上海",
  南开大学: "天津", 天津大学: "天津", 天津医科大学: "天津", 河北工业大学: "天津",
  重庆大学: "重庆", 西南大学: "重庆",
  南京大学: "江苏", 东南大学: "江苏", 苏州大学: "江苏", 南京航空航天大学: "江苏", 南京理工大学: "江苏",
  河海大学: "江苏", 江南大学: "江苏", 南京农业大学: "江苏", 中国药科大学: "江苏", 南京师范大学: "江苏",
  中国矿业大学: "江苏",
  浙江大学: "浙江", 宁波大学: "浙江",
  中国科学技术大学: "安徽", 合肥工业大学: "安徽", 安徽大学: "安徽",
  厦门大学: "福建", 福州大学: "福建",
  山东大学: "山东", 中国海洋大学: "山东", 中国石油大学: "山东",
  武汉大学: "湖北", 华中科技大学: "湖北", 武汉理工大学: "湖北", 华中农业大学: "湖北", 华中师范大学: "湖北",
  中南财经政法大学: "湖北", 中国地质大学: "湖北",
  湖南大学: "湖南", 中南大学: "湖南", 湖南师范大学: "湖南", 国防科技大学: "湖南",
  中山大学: "广东", 华南理工大学: "广东", 暨南大学: "广东", 深圳大学: "广东", 华南师范大学: "广东",
  南方科技大学: "广东", 华南农业大学: "广东",
  四川大学: "四川", 电子科技大学: "四川", 西南交通大学: "四川", 西南财经大学: "四川", 四川农业大学: "四川",
  西安交通大学: "陕西", 西北工业大学: "陕西", 西北农林科技大学: "陕西", 西北大学: "陕西", 西安电子科技大学: "陕西",
  长安大学: "陕西", 陕西师范大学: "陕西", 空军军医大学: "陕西", 第四军医大学: "陕西",
  哈尔滨工业大学: "黑龙江", 哈尔滨工程大学: "黑龙江", 东北农业大学: "黑龙江", 东北林业大学: "黑龙江",
  吉林大学: "吉林", 东北师范大学: "吉林", 延边大学: "吉林",
  大连理工大学: "辽宁", 东北大学: "辽宁", 辽宁大学: "辽宁", 大连海事大学: "辽宁",
  兰州大学: "甘肃", 郑州大学: "河南", 南昌大学: "江西", 太原理工大学: "山西",
  内蒙古大学: "内蒙古", 广西大学: "广西", 海南大学: "海南", 贵州大学: "贵州", 云南大学: "云南",
  西藏大学: "西藏", 青海大学: "青海", 宁夏大学: "宁夏", 新疆大学: "新疆", 石河子大学: "新疆",
};

const PROVINCE_NAMES = "北京 上海 天津 重庆 河北 山西 辽宁 吉林 黑龙江 江苏 浙江 安徽 福建 江西 山东 河南 湖北 湖南 广东 海南 四川 贵州 云南 陕西 甘肃 青海 台湾 内蒙古 广西 西藏 宁夏 新疆 香港 澳门".split(" ");
const PROVINCE_FULL_FORMS = {
  北京: ["北京", "北京市"], 上海: ["上海", "上海市"], 天津: ["天津", "天津市"], 重庆: ["重庆", "重庆市"],
  内蒙古: ["内蒙古", "内蒙古自治区"], 广西: ["广西", "广西壮族自治区"], 西藏: ["西藏", "西藏自治区"],
  宁夏: ["宁夏", "宁夏回族自治区"], 新疆: ["新疆", "新疆维吾尔自治区"],
  香港: ["香港", "香港特别行政区"], 澳门: ["澳门", "澳门特别行政区"],
};

function schoolProvince(school, eduRow = null) {
  const explicitProv = String(eduRow?.schoolProvince || eduRow?.province || "").trim();
  if (explicitProv) {
    const cleanProv = explicitProv.replace(/(?:特别行政区|自治区|壮族自治区|回族自治区|维吾尔自治区|省|市)$/, "");
    if (PROVINCE_NAMES.includes(cleanProv)) return cleanProv;
    return explicitProv;
  }
  const country = schoolCountry(school);
  if (country && country !== "中国") return country;
  const explicitCity = String(eduRow?.schoolCity || eduRow?.location || eduRow?.city || "").trim();
  if (explicitCity) {
    for (const [city, prov] of Object.entries(CITY_TO_PROVINCE)) {
      if (explicitCity.includes(city)) return prov;
    }
    const provHit = PROVINCE_NAMES.find((p) => explicitCity.includes(p));
    if (provHit) return provHit;
  }
  const raw = String(school || "").replace(/\s+/g, "");
  // Campus suffix first (e.g. 哈尔滨工业大学（深圳） -> 广东).
  const campusPlace = /[（(]([^）)]+)[）)]/.exec(raw)?.[1] || /(.{2,4})(?:校区|分校)/.exec(raw)?.[1];
  if (campusPlace) {
    const cCity = SCHOOL_NAME_CITIES.find((c) => campusPlace.includes(c));
    if (cCity && CITY_TO_PROVINCE[cCity]) return CITY_TO_PROVINCE[cCity];
    const cProv = PROVINCE_NAMES.find((p) => campusPlace.includes(p));
    if (cProv) return cProv;
  }
  const baseName = schoolBaseName(school);
  if (SCHOOL_PROVINCES[baseName]) return SCHOOL_PROVINCES[baseName];
  const city = schoolPlace(school);
  if (city && CITY_TO_PROVINCE[city]) return CITY_TO_PROVINCE[city];
  const nameProv = PROVINCE_NAMES.find((p) => baseName.startsWith(p));
  if (nameProv) return nameProv;
  return null;
}

function resolveProvinceOption(field, school, eduRow = null) {
  const prov = schoolProvince(school, eduRow);
  if (!prov) return null;
  if (!Array.isArray(field?.options) || !field.options.length) return prov;
  const country = schoolCountry(school);
  const candidates = country && country !== "中国"
    ? [prov, "海外", "国外", "境外", "其他"]
    : [...(PROVINCE_FULL_FORMS[prov] || [prov, `${prov}省`])];
  for (const c of candidates) {
    const exact = field.options.find((o) => String(o || "").trim() === c);
    if (exact) return exact;
  }
  for (const c of candidates) {
    const hit = matchFieldOption(field, c);
    if (hit) return hit;
  }
  return null;
}

function resolveCascadeParentOption(field, raw, rep, profile) {
  if (!field || !Array.isArray(field.options) || field.options.length < 3 || !raw) return null;
  const isSchoolGroup = rep?.kind === "school";
  const isMajorGroup = rep?.kind === "major" || (/专业|门类|学科/.test(`${field.label || ""} ${field.placeholder || ""}`) && !/最高/.test(field.label || ""));
  if (!isSchoolGroup && !isMajorGroup) return null;
  const grouping = isSchoolGroup
    ? /省|市$|自治区|特别行政区|^(?:北京|上海|天津|重庆|香港|澳门|台湾|海外|国外|境外)/
    : /类|门类|学科|^(?:哲学|经济学|法学|教育学|文学|历史学|理学|工学|农学|医学|军事学|管理学|艺术学|交叉学科)$/;
  if (field.options.filter((option) => grouping.test(option)).length < field.options.length / 2) return null;
  if (isSchoolGroup) {
    const eduRows = educationRows(profile);
    const named = rep?.group === "education" ? namedEducationRow(eduRows, rep) : undefined;
    const eduRow = rep?.record || (named !== undefined ? named : eduRows[rep?.row ?? 0]) || highestEducation(profile);
    return resolveProvinceOption(field, raw, eduRow);
  }
  return deriveFirstLevelDiscipline(field, raw);
}

// 学习形式 for one education row: a school abroad takes the form's 海外 / 留学 choice; else 全日制 or not.
function studyFormValue(field, row) {
  if (!row) return null;
  const country = schoolCountry(row.school);
  if (country && country !== "中国") {
    const abroad = field.options?.find((option) => /海外|留学|境外|国外|overseas|abroad/i.test(option));
    if (abroad) return abroad;
    if (!field.options) return "海外留学生";
  }
  const mode = /非全日制|在职|业余|函授|自考|成人|网络教育|part.?time/i.test(Object.values(row).join(" ")) ? "非全日制" : "全日制";
  const direct = matchFieldOption(field, mode);
  if (direct) return direct;
  if (mode === "全日制" && field.options) {
    const soeOption = field.options.find((opt) => /^(?:非定向|统招|统招非定向|非定向培养|全国统招|普通全日制|统招全日制|公费|国家统招)$/.test(String(opt).trim()));
    if (soeOption) return soeOption;
  }
  return null;
}

// Never sent to AI, never guessed, always left for the user — a resume
// essentially never contains these, and getting one wrong (a fabricated ID
// number, a wrong bank digit) is a real-world problem, not just a bad fill.
// 同意/承诺 checkboxes and 验证码 fields are excluded for the obvious reason.
const NEVER_GUESS_KEYWORDS = [
  "身份证",
  "证件号码",
  "护照",
  "签名",
  "密码",
  "password",
  "验证码",
  "captcha",
  "银行卡",
  "卡号",
  "同意",
  "承诺",
];

// label + placeholder + the name attribute split at camelCase/underscores,
// so "phoneNumber" and "legalName--firstName" read as words.
// 「请输入内容」「请选择」 say nothing about the box. 顺丰 puts 「请输入内容」 in every box of a
// 实习经历 row, and its 「内容」 read as 实习内容: 工作单位、职务、开始时间 all got the description.
const GENERIC_PROMPT = /^(?:请(?:输入|填写|选择|录入)(?:内容|信息|文字)?|输入内容|please\s+(?:enter|input|select|fill\s*in)(?:\s+(?:content|text|here))?|enter\s+here)$/i;

function fieldHaystack(field) {
  const name = String(field.name || "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.[\]]+/g, " ");
  const placeholder = String(field.placeholder || "");
  const telling = GENERIC_PROMPT.test(placeholder.trim().replace(/[.。…~～]+$/, "")) ? "" : placeholder;
  return `${field.label || ""} ${telling} ${name}`.toLowerCase();
}

// 家庭成员 / 紧急联系人 / 推荐人 fields describe someone else: the applicant's
// own name, phone or employer must never land there, and nothing typed
// there is remembered as the applicant's own.
const THIRD_PARTY = /紧急联系人|紧急联络人|联系人|联络人|家庭成员|家庭情况|家庭信息|家庭关系|家庭主要成员|主要家庭成员|家属|亲属|亲友|父母|父亲|母亲|配偶|爱人|子女|兄弟|姐妹|监护人|推荐人|内推人|介绍人|证明人|担保人|导师|社会关系|与本人关系|emergency|guardian|spouse|parent|father|mother|sibling|relative|next of kin|referee|references?\b|referr/i;

function isThirdPartyField(field) {
  // 「是否独生子女」「是否有亲属在中核集团/三一集团/本公司任职」问的是申请人自己的回避合规题；
  // 但若字段要求填写「亲属姓名」「亲属联系方式」「说明亲友姓名及部门」，仍属于他人信息，绝不乱填。
  const raw = fieldHaystack(field);
  const asksRelativeDetail = /亲[属友].{0,4}(?:姓名|电话|联系|部门|职务|关系)|(?:姓名|电话|联系).{0,4}亲[属友]/.test(raw);
  const isSelfRelativeCompliance = !asksRelativeDetail && /(?:是否有|有无).{0,8}亲[属友](?:经营|从事|在.{0,18}(?:工作|任职|就职|在职)|受雇于.{0,12})?/.test(String(field.label || ""));
  const sanitized = raw
    .replace(/独生子女/g, "")
    .replace(asksRelativeDetail ? /^$/ : /(?:是否有|有无).{0,8}亲[属友](?:经营|从事|在.{0,18}(?:工作|任职|就职|在职)|受雇于.{0,12})?/g, "");
  const sanitizedForCompliance = isSelfRelativeCompliance ? sanitized.replace(/\brelatives?\b/gi, "") : sanitized;
  if (THIRD_PARTY.test(sanitizedForCompliance)) return true;
  // "个人及家庭信息" heads the applicant's own fields too; only a heading that
  // is purely about others marks every field under it.
  const section = String(field.section || "");
  return THIRD_PARTY.test(section) && !/个人|本人|基本|申请人|applicant|personal/i.test(section);
}

// 紧急联系人、家庭成员、导师：别人的信息不猜，但用户自己在「个人信息」里存过的照着填。
const FAMILY_SECTION = /家庭成员|家庭情况|家庭信息|家庭关系|家庭主要成员|主要家庭成员|主要社会关系|社会关系/;
function familyFieldKind(text) {
  if (/关系|称谓/.test(text)) return "relation";
  if (/政治面貌/.test(text)) return "politics";
  if (/出生|生日/.test(text)) return "birthDate";
  if (/部门|科室|department/i.test(text)) return "department";
  if (/单位|公司|工作地|就职/.test(text)) return "employer";
  if (/职务|职位|岗位/.test(text)) return "position";
  if (/电话|手机|联系方式|phone|tel/i.test(text)) return "phone";
  if (/姓名|名字|^name$/i.test(text)) return "name";
  return null;
}

function savedThirdPartyValue(field, profile, rows) {
  const label = bareLabel(field);
  const section = String(field.section || "");
  const text = `${section} ${field.label || ""}`;
  if (/紧急联系人|紧急联络人|emergency/i.test(text)) {
    if (rows) rows.set("__lastEmergency", true);
    if (/关系|relation/i.test(label)) return profile.emergencyRelation || null;
    if (/电话|手机|联系方式|phone|tel/i.test(label)) return profile.emergencyPhone || null;
    if (/姓名|联系人|联络人|name/i.test(label)) return profile.emergencyName || null;
    return null;
  }
  // Moka puts a bare 「关系」 dropdown right after 「紧急联系人」 with no section header.
  if (rows?.get("__lastEmergency") && /^(?:关系|与本人关系|relation)$/i.test(label) && !FAMILY_SECTION.test(section)) {
    rows.set("__lastEmergency", false);
    return profile.emergencyRelation || null;
  }
  if (rows) rows.set("__lastEmergency", false);
  if (/导师/.test(label) && /姓名|^导师$/.test(label)) return profile.advisor || null;
  if (/是否.*亲属|亲属.*(?:本公司|本单位|集团|我司|贵司|公司)/.test(label)) return profile.relativeInCompany || null;
  const family = profile.family || [];
  if (!family.length) return null;
  // 「父亲姓名」「母亲工作单位」说了是谁；家庭成员表按行走。
  const own = /^(父亲|母亲|配偶|爱人)/.exec(label)?.[1];
  const kind = familyFieldKind(own ? label.slice(own.length) : label);
  if (!kind) return null;
  let row = null;
  if (own) row = family.find((item) => item.relation.includes(own === "爱人" ? "配偶" : own));
  else if (FAMILY_SECTION.test(section) || FAMILY_SECTION.test(field.label || "")) {
    const at = rows.get(kind) || 0;
    rows.set(kind, at + 1);
    row = family[at];
  }
  const value = row?.[kind];
  return value ? (kind === "birthDate" ? formatDateForField(field, value) || value : value) : null;
}

/**
 * Explicit user-saved sensitive/custom personal fields (idType, idNumber, passportNumber,
 * customFields): never sent to AI or field memory, only filled when the user saved them.
 */
function savedExplicitPersonalValue(field, profile) {
  if (!profile || isThirdPartyField(field)) return null;
  const bare = bareLabel(field);
  const haystack = fieldHaystack(field);
  const allIdOptions = field.tag === "select" && Array.isArray(field.options) && field.options.length >= 2 && field.options.length <= 8
    && field.options.every((o) => /身份证|护照|通行证|证件|居住证|台胞证|军官证|passport|id\s*card/i.test(String(o || "")));
  if (/^(?:证件类型|证件种类)$|\bid[\s_-]*type\b|\bdocument[\s_-]*type\b/i.test(bare) || (field.tag === "select" && /证件/.test(bare) && Array.isArray(field.options) && field.options.some((o) => /身份证|护照/.test(o))) || allIdOptions) {
    const val = String(profile.idType || (profile.idNumber ? "居民身份证" : "")).trim();
    if (!val) return null;
    if (Array.isArray(field.options) && field.options.length) {
      const hit = field.options.find((o) => (/身份证/.test(val) && /国内身份证|居民身份证|二代身份证|身份证/.test(o) && !/国外/.test(o)) || (/护照/.test(val) && /护照/.test(o)));
      if (hit) return { value: hit, alternatives: [] };
    }
    const alts = /身份证/.test(val)
      ? ["居民身份证", "二代身份证", "中国居民身份证", "身份证"]
      : /护照/.test(val)
        ? ["护照", "因私护照"]
        : [];
    return { value: val, alternatives: alts.filter((a) => a !== val) };
  }
  if (/护照(?:号|号码)|passport[\s_-]*(?:no\.?|number)/i.test(bare) && !/类型|有效期|签发|expiry/i.test(bare)) {
    const val = String(profile.passportNumber || "").trim();
    return val ? { value: val, alternatives: [] } : null;
  }
  if (/(?:身份证|公民身份|证件)(?:号|号码|编号)?|\bid[\s_-]*(?:number|card|no\.?)\b/i.test(bare) && !/类型|种类|有效期|正面|反面|照片|扫描|签发|机关|地址|住址|type|expiry|photo|address/i.test(bare)) {
    const val = String(profile.idNumber || "").trim();
    if (val) return { value: val, alternatives: [] };
  }
  const customs = Array.isArray(profile.customFields) ? profile.customFields : [];
  if (customs.length) {
    const sem = getSemantics();
    const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[\s：:*＊?？()（）【】[\]_\-]+/g, "");
    const rawFieldLabel = String(field.label || field.placeholder || field.name || "").trim();
    const bareNorm = norm(bare);
    const hayNorm = norm(haystack);
    const fieldNormSem = sem?.normalizeLabel ? norm(sem.normalizeLabel(rawFieldLabel)) : "";
    const fieldCanon = sem?.matchedCanonicalKey ? sem.matchedCanonicalKey(rawFieldLabel) : null;
    for (const item of customs) {
      const itemLabel = String(item?.label || "").trim();
      const keyNorm = norm(itemLabel);
      const val = String(item?.value || "").trim();
      if (!keyNorm || !val || keyNorm.length < 2) continue;
      const conflict = sem?.hasQuestionSemanticConflict ? sem.hasQuestionSemanticConflict(itemLabel, rawFieldLabel).conflict : false;
      const negMismatch = sem?.hasNegationMismatch ? sem.hasNegationMismatch(itemLabel, rawFieldLabel) : false;
      if (conflict || negMismatch) continue;
      const itemNormSem = sem?.normalizeLabel ? norm(sem.normalizeLabel(itemLabel)) : "";
      const itemCanon = sem?.matchedCanonicalKey ? sem.matchedCanonicalKey(itemLabel) : null;
      const directMatch = bareNorm === keyNorm || (keyNorm.length >= 3 && (bareNorm.includes(keyNorm) || hayNorm.includes(keyNorm)));
      const semanticMatch = !isNeverGuessField(field) && (
        (fieldNormSem && itemNormSem && fieldNormSem === itemNormSem) ||
        (fieldCanon && itemCanon && fieldCanon === itemCanon)
      );
      if (directMatch || semanticMatch) {
        if (Array.isArray(field.options) && field.options.length) {
          const hit = matchFieldOption(field, val);
          return hit ? { value: hit, alternatives: [] } : null;
        }
        return { value: val, alternatives: [] };
      }
    }
  }
  return null;
}

function isSplitNameField(field) {
  return /(?:^|\W)(?:first|last|given|family|middle|surname)(?:\s|[-_])*name(?:$|\W)|(?:^|\W)surname(?:$|\W)|姓氏|名字|名[（(]拼音|姓[（(]拼音|名的拼音|姓的拼音|(?:^|\s)[姓名](?:\s|$)/i.test(fieldHaystack(field));
}

function isOpenEndedQuestionField(field) {
  if (field.tag === "textarea" || field.tag === "richtext") return true;
  if (field.tag !== "input" || !["text", "", undefined].includes(field.type)) return false;
  const label = fieldHaystack(field);
  return /[?？]|为什么|为何|请描述|请介绍|请说明|谈谈|自我评价|个人优势|求职动机|职业规划|相关经历|why|describe|tell us|motivation|strength|experience|career plan|interested in/i.test(label);
}

function isSensitiveMemoryField(field) {
  return /身份证|证件|护照|银行卡|银行账号|卡号|密码|验证码|手机号|电话号码|邮箱地址|电子邮箱|详细地址|家庭住址|通讯地址|紧急联系人|家庭成员|出生日期|birth.?date|passport|password|captcha|bank.?account|phone.?number|email.?address|home.?address/i.test(fieldHaystack(field));
}

// Ordinary contact/education details can be remembered, but credentials,
// identity numbers and payment details never enter the reusable library —
// nor does anything about another person (a parent's name is not yours).
function isForbiddenMemoryField(field) {
  return isThirdPartyField(field) || /身份证|证件(?:号|号码)|护照|签名|密码|验证码|银行卡|银行账号|卡号|信用卡|支付|社保号|税号|紧急联系人|家庭成员|passport|password|captcha|bank.?account|credit.?card|social.?security|verification.?code|one.?time.?code/i.test(fieldHaystack(field));
}

const FIELD_MEMORY_RULES = [
  [/^(?:姓名|真实姓名|full\s*name|name)$/i, "姓名"],
  [/^(?:英文名|英文姓名|english\s*name)$/i, "英文名"],
  [/^(?:性别|gender|sex)$/i, "性别"],
  [/^(?:出生日期|出生年月|生日|date\s*of\s*birth|birth\s*date|birthday)$/i, "出生日期"],
  [/^(?:年龄|周岁|age)$/i, "年龄"],
  [/^(?:民族|ethnicity|ethnic)$/i, "民族"],
  [/^(?:政治面貌|political\s*status|politics)$/i, "政治面貌"],
  [/^(?:入党时间|入团时间|入党日期|入团日期|入党[（(]团[）)]时间)$/i, "入党时间"],
  [/^(?:籍贯|家乡|老家|hometown)$/i, "籍贯"],
  [/^(?:出生地|出生地点|place\s*of\s*birth)$/i, "出生地"],
  [/^(?:是否落户|是否需要落户|是否需要(?:公司)?解决(?:户口|落户)|户口解决|落户意向|落户需求)$/i, "是否落户"],
  [/^(?:户口性质|户口类型|户籍类型|户籍性质)$/i, "户口性质"],
  [/^(?:户口所在地|户籍所在地|户籍地|户口|户籍|household\s*place)$/i, "户口所在地"],
  [/^(?:生源地|生源所在地)$/i, "生源地"],
  [/^(?:档案所在地|档案存放地?)$/i, "档案所在地"],
  [/^(?:婚姻状况|婚姻情况|婚否|婚育状况|婚育情况|marital\s*status)$/i, "婚姻状况"],
  // 「高考成绩（不能为0）」 on one site, 「参加国内高考分数」 on the next: one answer.
  // 高考总分（满分） is distinct from 高考成绩（分数）.
  [/^(?:参加)?(?:国内|全国)?(?:普通)?高考(?:总分|满分)$/, "高考总分"],
  [/^(?:参加)?(?:国内|全国)?(?:普通)?高考(?:省?排名)$/, "高考省排名"],
  [/^(?:参加)?(?:国内|全国)?(?:普通)?高考(?:成绩|分数)$/, "高考成绩"],
  // 年薪 is its own answer: a monthly 「15000～20000」 never goes in a 年薪 box.
  [/^(?:期望(?:税前)?年薪|税前期望年薪|期望年包|期望总包|期望(?:税前)?年收入)$/i, "期望年薪"],
  [/^(?:健康状况|身体状况|health\s*status)$/i, "健康状况"],
  [/^(?:身高|身高[（(]cm[）)])$/i, "身高"],
  [/^(?:体重|体重[（(]kg[）)])$/i, "体重"],
  [/^(?:宗教信仰|religion)$/i, "宗教信仰"],
  [/^(?:是否独生子女|独生子女|only\s*child)$/i, "独生子女"],
  [/^(?:手机|手机号|手机号码|电话|电话号码|联系电话|联系方式|phone|mobile|mobile\s*phone|phone\s*number|tel)$/i, "手机"],
  [/^(?:邮箱|电子邮箱|邮箱地址|电子邮件|email|email\s*address|e-mail)$/i, "邮箱"],
  [/^(?:微信|微信号|wechat|weixin)$/i, "微信"],
  [/^(?:qq|qq号|qq号码)$/i, "QQ"],
  [/^(?:地址|详细地址|通讯地址|通信地址|联系地址|现住址|家庭住址|居住地址|邮寄地址|address|mailing\s*address|home\s*address)$/i, "地址"],
  [/^(?:邮编|邮政编码|zip\s*code|postal\s*code)$/i, "邮编"],
  [/^(?:学校|毕业院校|毕业学校|院校|院校名称|学校名称|school|university|school\s*name)$/i, "学校"],
  [/^(?:院系|所在院系|学院|所在学院|学院名称|department)$/i, "院系"],
  [/^(?:专业|所学专业|专业名称|major|field\s*of\s*study)$/i, "专业"],
  [/^(?:学历|最高学历|education\s*level|highest\s*education)$/i, "学历"],
  [/^(?:学位|最高学位|degree|highest\s*degree)$/i, "学位"],
  [/^(?:培养方式|学历类型|学历性质|教育类型)$/i, "培养方式"],
  [/^(?:学习形式|教育形式|就读方式|study\s*mode)$/i, "学习形式"],
  [/^(?:学制|具体学制)$/i, "学制"],
  [/^(?:gpa|绩点|平均绩点|平均成绩|学习成绩)$/i, "GPA"],
  [/^(?:成绩排名|专业排名|绩点排名|年级排名|班级排名|排名)$/i, "成绩排名"],
  [/^(?:英语水平|英语等级|外语水平|外语等级|四六级|四六级成绩|四六级分数|四六级等级|四六级水平|英语能力|语言水平|英语成绩|cet-?[46](?:成绩|分数)?|english\s*level|english\s*proficiency)$/i, "英语水平"],
  [/^(?:计算机水平|计算机等级|计算机能力)$/i, "计算机水平"],
  [/^(?:毕业届别|届别|应届年份|毕业年份|graduation\s*(?:year|cohort|class))$/i, "毕业届别"],
  [/^(?:研究方向|研究领域|research\s*(?:direction|interest|area|topic))$/i, "研究方向"],
  [/^(?:主修课程|专业课程|核心课程|主要课程|courses?)$/i, "主修课程"],
  [/^(?:导师|导师姓名|指导教师|指导老师|advisor|supervisor)$/i, "导师姓名"],
  [/^(?:论文发表(?:情况)?|发表论文|学术论文|论文情况|论文题目|毕业论文|publications?|thesis)$/i, "论文发表"],
  [/^(?:期望城市|意向城市|期望工作城市|意向工作城市|期望工作地|意向工作地|期望工作地点|意向工作地点|工作地点|工作城市|意向地点|期望地点|preferred\s*cit(?:y|ies)|work\s*location)$/i, "期望城市"],
  [/^(?:现居城市|现住城市|所在城市|居住城市|现所在地|current\s*city)$/i, "现居城市"],
  [/^(?:所在国家|居住国家|国家或地区|国家\/地区|country(?:\s*\/\s*region)?|country\s*of\s*residence)$/i, "所在国家"],
  [/^(?:期望岗位|期望职位|意向岗位|意向职位|求职意向|target\s*role)$/i, "期望岗位"],
  [/^(?:招聘类型|求职类型|应聘类型|投递类型|校招类型|recruitment\s*type)$/i, "招聘类型"],
  [/^(?:期望薪资|期望月薪|期望年薪|期望薪酬|期望待遇|薪资要求|薪资期望|期望税前(?:年薪|月薪|薪资)|税前期望(?:年薪|月薪)|期望(?:年|月)?收入|期望工资|薪酬期望|期望薪水|期望年包|期望总包|expected\s*salary)$/i, "期望薪资"],
  [/^(?:目前薪资|当前薪资|现薪资|current\s*salary)$/i, "目前薪资"],
  [/^(?:最早到岗时间|到岗时间|到岗日期|可到岗时间|可入职时间|最早入职时间|available\s*from|availability\s*date)$/i, "最早到岗时间"],
  [/^(?:实习时长|可实习时长|实习周期|可实习时间|internship\s*duration)$/i, "实习时长"],
  [/^(?:每周实习天数|每周可实习天数|每周实习时间|每周出勤天数|出勤天数)$/i, "每周实习天数"],
  [/^(?:是否接受调剂|接受调剂|服从调剂|岗位调剂|方向调剂)$/i, "是否接受调剂"],
  [/^(?:是否服从(?:工作(?:地点)?|岗位)?分配|服从分配|工作地点调剂|是否接受地点调剂)$/i, "是否服从分配"],
  [/^(?:是否接受转正|能否转正|转正意向|可否转正)$/i, "是否接受转正"],
  [/^(?:是否接受加班|能否接受加班|接受加班)$/i, "是否接受加班"],
  [/^(?:是否接受出差|能否接受出差|接受出差)$/i, "是否接受出差"],
  [/^(?:是否接受外派|能否接受外派|接受外派)$/i, "是否接受外派"],
  [/^(?:招聘信息来源|信息来源|获知渠道|了解渠道|得知渠道|从何处得知|how\s*did\s*you\s*hear.*)$/i, "招聘信息来源"],
  [/^(?:最高)?(?:获奖级别|奖励级别|奖项级别|荣誉级别|award\s*level)$/i, "获奖级别"],
  [/^(?:个人主页|个人网站|作品集|作品链接|github|portfolio|homepage)$/i, "个人主页"],
  [/^(?:兴趣爱好|个人爱好|爱好特长|爱好|hobbies)$/i, "兴趣爱好"],
  [/^(?:个人优势|个人核心优势|核心优势|核心竞争力|自身优势|自我优势|strengths?)$/i, "个人优势"],
  [/^(?:为什么选择我们.*|为何选择我们.*|求职动机|为什么申请.*|为何应聘.*|why\s*(?:us|our\s*company|join\s*us|apply).*)$/i, "为什么选择我们"],
  [/^(?:职业规划|未来规划|个人规划|career\s*plan)$/i, "职业规划"],
  [/^(?:自我评价|个人评价|自我描述|自我介绍|个人介绍|个人简介|self\s*(?:introduction|evaluation))$/i, "自我评价"],
  [/^(?:工作年限|工作经验年限|work\s*years)$/i, "工作年限"],
  [/^(?:目前状态|在职状态|求职状态|当前状态|就业状态|employment\s*status)$/i, "目前状态"],
  [/^(?:离职原因|跳槽原因|离开原因|reason\s*for\s*leaving)$/i, "离职原因"],
  [/^(?:竞业协议|竞业限制|有无竞业|non-?compete)$/i, "竞业协议"],
];

function fieldMemoryKey(field) {
  const raw = String(field.label || field.placeholder || field.name || "").trim();
  const label = raw.replace(/^[＊*\s]+|[＊*：:\s?？]+$/g, "").replace(/^(?:请(?:输入|选择|填写))/g, "").replace(/[＊*：:\s]+/g, " ").trim().toLowerCase();
  if (!label || isForbiddenMemoryField(field)) return null;
  const deParen = label.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();
  for (const [pattern, key] of FIELD_MEMORY_RULES) {
    if (pattern.test(label) || (deParen && pattern.test(deParen))) return key;
  }
  // Unknown labels stay portal-local: do not reuse an employer-specific field
  // on another company's site just because its wording happens to match.
  return raw.slice(0, 500);
}

function hostFromContext(contextKey) {
  const raw = String(contextKey || "").trim();
  if (!raw) return "";
  if (raw.startsWith("host:")) return raw.slice(5).toLowerCase();
  const cleaned = raw.replace(/^(?:page:v2:|tenant:v2:)/, "");
  try {
    return new URL(cleaned).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function resolveRememberedAnswer(field, rawAnswer) {
  if (!rawAnswer) return null;
  const isMulti = !!(field && (field.multiple || field.tag === "multi-select" || field.tag === "checkbox-group"));
  if (!isMulti || !Array.isArray(field.options) || !field.options.length) {
    return matchFieldOption(field, rawAnswer);
  }
  const tokens = splitMultiValues(rawAnswer);
  if (!tokens.length) return null;
  const sem = getSemantics();
  const matched = [];
  for (const token of tokens) {
    let hit = null;
    if (sem?.pickBestOption) {
      const scored = sem.pickBestOption(token, field.options, { minScore: 0.72, ambiguityMargin: 0.06 });
      if (scored.option) hit = scored.option;
    }
    if (!hit) hit = matchFieldOption(field, token);
    if (hit && !matched.includes(hit)) matched.push(hit);
  }
  return matched.length ? matched.join("、") : null;
}

function matchRememberedField(field, memories, contextKey) {
  if (isForbiddenMemoryField(field)) return null;
  // The remembered number belongs in the number box, not in the 区号 dropdown beside it.
  if (isPhoneCodeChoice(field)) return null;
  const key = fieldMemoryKey(field);
  if (!key) return null;
  const host = hostFromContext(contextKey);
  const inScope = (memories || []).filter((item) => {
    if (!item || !item.questionLabel) return false;
    if (!item.contextKey) return true;
    if (contextKey && item.contextKey === contextKey) return true;
    if (host && (item.contextKey === host || item.contextKey === `host:${host}`)) return true;
    return false;
  });
  const rankCtx = (item) => (contextKey && item.contextKey === contextKey ? 3 : host && (item.contextKey === host || item.contextKey === `host:${host}`) ? 2 : 1);
  const exactMatches = inScope.filter((item) => item.questionLabel === key).sort((a, b) => rankCtx(b) - rankCtx(a));
  if (exactMatches.length) {
    return resolveRememberedAnswer(field, exactMatches[0].answer);
  }
  const sem = getSemantics();
  if (!sem?.scoreMemoryMatch) return null;
  const rawLabel = String(field.label || field.placeholder || field.name || "").trim();
  const isTotalVsScoreConflict = (a, b) => (/总分|满分/.test(a) && /(?:成绩|分数)/.test(b) && !/总分|满分/.test(b)) || (/总分|满分/.test(b) && /(?:成绩|分数)/.test(a) && !/总分|满分/.test(a));
  const question = {
    label: rawLabel,
    section: field.section || "",
    kind: isOpenEndedQuestionField(field) ? "essay" : "field",
  };
  let best = null;
  for (const item of inScope) {
    if (isTotalVsScoreConflict(rawLabel, item.questionLabel)) continue;
    const scored = sem.scoreMemoryMatch(question, item);
    if (scored.rejected || scored.score < 0.78) continue;
    const ctxRank = rankCtx(item);
    if (!best || scored.score > best.score || (scored.score === best.score && ctxRank > best.ctxRank)) {
      best = { item, score: scored.score, ctxRank };
    }
  }
  return best ? resolveRememberedAnswer(field, best.item.answer) : null;
}

// Education, internship and project blocks repeat on most 网申 forms with
// identical labels. Every such field is classified as {group, kind} and takes
// the next row of that list, so the second "学校" gets the second education
// row instead of the first one again.
const DEGREE_LEVELS = [
  [4, /博士|doctor|ph\.?d|\bd\.?phil\b/i],
  [3, /硕士|研究生|master|postgrad|mba|\bm\.?sc\b|\bmeng\b|\bmphil\b|\bmres\b/i],
  [2, /本科|学士|bachelor|undergrad|\bb\.?sc\b|\bbeng\b/i],
  [1, /大专|专科|高职|associate/i],
];

function degreeLevel(text) {
  const value = String(text || "");
  for (const [level, pattern] of DEGREE_LEVELS) if (pattern.test(value)) return level;
  return 0;
}

const CHINESE_ORDINALS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function sectionOrdinal(section) {
  const cleaned = String(section || "").replace(/(?:删除|移除|编辑|remove|delete)\s*$/i, "").trim();
  const match = /第\s*([一二三四五六七八九十]|\d+)\s*段|(?:经历|背景|经验|信息|记录|成果|论文|专利|证书|education|experience|project|award|paper|certificat\w*)\s*[（(#]?\s*(\d+)\s*[)）]?$/i.exec(cleaned);
  const raw = match && (match[1] || match[2]);
  const n = raw ? CHINESE_ORDINALS[raw] || Number(raw) : 0;
  return n > 0 && n <= 20 ? n - 1 : null;
}

/** The 网申资料 list a repeated block fills from. */
function listKey(group) {
  return group === "experience" ? "experiences" : group === "project" ? "projects" : group === "award" ? "awards" : group === "campus" ? "campus" : group === "skill" ? "skills" : group === "language" ? "languages" : group === "paper" ? "papers" : group === "certification" ? "certifications" : "education";
}

// 校园经历 / 学生工作: student union, clubs, class roles — a list of its own,
// not an internship (seen filled by hand on 51job、中国移动、吉利、歌尔、智联).
const CAMPUS_SECTION = /校园经历|校内经历|在校经历|(?:校园|校内|在校)工作(?:经历|经验)|学生工作|学生干部|学生职务|社团|校内(?:任职|职务|实践)|在校(?:任职|职务|实践)|任职经历|组织经历|学生会|研究生会|校园活动|campus|student (?:leadership|organi[sz]ation)|extracurricular/i;

// 学术论文 / 专著 / 专利 / 毕业论文区块（欣旺达、中核、三一、上海电气等）。
const PAPER_SECTION = /论文|专著|专利|出版物|学术成果|科研成果|著作发表|发表(?:情况|记录|成果)|毕业论文(?:[/／]设计[/／]作品)?|publications?|papers?|patents?/i;

// 技能证书 / 资格证书 / 职业资格区块（吉利、上海银行、申能、Workday 等；语言证书归语言模块，荣誉证书归获奖模块）。
const CERTIFICATION_SECTION = /技能证书|资格证书|职业资格|专业资格|专业证书|资格[/／]证书|资质证书|所持证书|持有证书|获得证书|证书(?:信息|情况|经历|列表|添加)?$|^证书$|certifications?|certificates?|licenses?|qualifications?/i;

// 专业技能 / 技能特长 (技能名称、掌握程度): a list of its own on Moka、网易、
// 中国移动、智联. 语言能力 and 技能证书 are other modules.
const SKILL_SECTION = /(?<!语言|外语)技能(?!证书)|专业特长|(?:^|\W)skills?(?:\W|$)/i;

// 语言能力 / 外语水平 (语种、考试、分数): one exam per row, 网申资料's 语言成绩.
const LANGUAGE_SECTION = /语言(?:能力|成绩|水平|证书|技能|考试)|外语(?:能力|水平|成绩|证书|技能|考试)|英语(?:能力|水平|成绩|考试)(?:情况)?$|^(?:外语|语言)$|language(?:s|\s*skills?|\s*proficiency|\s*tests?)?$/i;
// An exam named in the label itself ("雅思成绩", "IELTS") asks for that exam's row.
// 编程语言 / 程序设计语言 are skills: 「编程语言能力」 must not take the CET-6 row.
const PROGRAMMING = /编程|程序设计|计算机语言|开发语言|programming|coding/i;
const PROGRAMMING_LANGUAGE = /^(?:python|java|javascript|typescript|js|ts|c\+\+|c#|c|go|golang|rust|kotlin|swift|php|ruby|matlab|r|sql|mysql|scala|perl|shell|bash|vba|julia|lua|dart|verilog|vhdl|labview|fortran|sas|stata|objective-c|html|css|plc)(?:\s*(?:语言|编程|开发))?$/i;
const EXAM_WORDS = /ielts|雅思|toefl|托福|cet\s*-?\s*[46]|(?<!专业|专业英语)[四六]级|专[四八]|专业(?:英语)?[四八]级|tem\s*-?\s*[48]|\bgre\b|gmat|托业|toeic|jlpt|日语能力/i;

function sectionGroup(section) {
  const s = String(section || "");
  if (CAMPUS_SECTION.test(s)) return "campus";
  if (PAPER_SECTION.test(s) && (!/教育|学历|education/i.test(s) || /毕业论文(?:[/／]设计[/／]作品)?/.test(s))) return "paper";
  if (CERTIFICATION_SECTION.test(s) && !/语言|外语|英语|language|教育|学历|获奖|奖项|荣誉|奖励|奖学金/i.test(s)) return "certification";
  if (/获奖|荣誉|奖项|奖励|奖学金|评优|表彰|award|honou?r|scholarship/i.test(s) && !/语言|外语|英语|language/i.test(s)) return "award";
  if (SKILL_SECTION.test(s) && !/语言|外语|language/i.test(s)) return "skill";
  if (PROGRAMMING.test(s)) return "skill";
  if (/项目|课题(?:经验|经历)|科研(?:项目|经历)|project/i.test(s)) return "project";
  if (/实习|工作经历|工作经验|专业经验|实践经历|社会实践|过往经历|从业经历|职业经历|工作履历|职业履历|任职履历|internship|employment|work experience/i.test(s)) return "experience";
  if (/教育|学习经历|高等教育|本科|硕士|研究生|博士|大专|专科|education|academic/i.test(s)) return "education";
  if (LANGUAGE_SECTION.test(s)) return "language";
  return null;
}

const AUTOFILL_MODULES = ["basic", "education", "experience", "project", "award", "campus", "skill", "questions", "other", "resume", "attachment"];

function fieldModule(field, repeat) {
  if (isThirdPartyField(field)) return "other";
  // 语言成绩 fills with the 基本信息 it grew out of (英语水平), not a module of its own.
  if (repeat?.group === "language" || (!repeat && sectionGroup(field.section || "") === "language")) return "basic";
  // 学术成果（论文/专利）与技能证书归入「荣誉获奖」模块，确保既有模块开关与预览自动覆盖。
  if (repeat?.group === "paper" || repeat?.group === "certification") return "award";
  if (/自我评价|个人评价|自我描述|自我介绍|个人介绍|个人简介|个人优势|求职动机|职业规划/i.test(field.label || "")) return "questions";
  if (repeat) return repeat.group;
  const group = sectionGroup(field.section || "");
  if (group === "paper" || group === "certification") return "award";
  if (group) return group;
  const section = String(field.section || "");
  if (/开放题|问答|自我评价|questions/i.test(section)) return "questions";
  if (/基本信息|个人信息|联系方式|求职意向|personal information|contact information/i.test(section)) return "basic";
  if (isOpenEndedQuestionField(field)) return "questions";
  if (BASIC_FIELD_RULES.some((rule) => basicRuleMatches(rule, field)) || isSplitNameField(field)) return "basic";
  return "other";
}

// Label alone, without "*"/"：" decoration — generic block labels such as
// "名称"/"开始时间" are only trusted when they are the whole label.
function bareLabel(field) {
  // 钉钉 / 飞书多维表格 number their questions: 「*01投递岗位」「12项目经历」.
  return String(field.label || field.placeholder || "").replace(/^[＊*\s]*\d{1,2}[.、．)）:：]?\s*(?=[\u4e00-\u9fa5])/, "").replace(/^请(?:输入|选择|填写)/, "").replace(/[＊*：:\s]+/g, "").toLowerCase();
}

const SEARCH_BOX = /搜索|查询|关键词|关键字|search|keyword/i;

// 飞书招聘「社交账号」: a 社交平台 dropdown paired with a "URL / ID" box, row
// after row. Rows follow the accounts saved in 网申资料 (微信, then QQ); the ID
// goes with whatever platform the row actually shows, so a platform the user
// already picked (QQ in row one) never receives the wechat ID.
const SOCIAL_ACCOUNTS = [
  { name: "微信", test: /微信|wechat|weixin/i, get: (p) => p.wechat },
  { name: "QQ", test: /^qq|\bqq\b/i, get: (p) => p.qq },
];
function socialValues(fields, profile) {
  const types = fields.filter((field) => /^社交(?:平台|账号类型|软件)$/.test(bareLabel(field)));
  const ids = fields.filter((field) => /^(?:url[\/／]id|账号[\/／]链接|账号id)$/.test(bareLabel(field)));
  const accounts = SOCIAL_ACCOUNTS.filter((account) => String(account.get(profile) || "").trim());
  const values = new Map();
  types.forEach((field, i) => { if (!field.hasValue && !field.userEdited && accounts[i]) values.set(field.id, accounts[i].name); });
  ids.forEach((field, i) => {
    const type = types[i];
    const platform = type ? (type.hasValue || type.userEdited ? type.currentValue : values.get(type.id)) : "";
    const account = platform && SOCIAL_ACCOUNTS.find((item) => item.test.test(platform));
    const value = account && String(account.get(profile) || "").trim();
    if (value) values.set(field.id, value);
  });
  return values;
}

// One box holding the whole span ("起止时间: 2021.09 - 2025.06"). Only trusted
// as the entire label inside a block, or for 在校时间-style education labels.
const RANGE_LABEL = /^(?:(?:在校|就读|在读|实习|工作|任职|项目|课题|活动|实践)?起止(?:时间|日期|年月)?|起讫(?:时间|日期)?|时间段|时间范围|(?:项目|课题|开发)?(?:周期|期限)|在校时间|就读时间|在读时间|实习时间|工作时间|任职时间|项目时间|时间|period|duration|dates?)$/i;

const START_LABEL = /开始|起始|入学|入职(?:时间|日期|年月)|start|(?:^|\W)from(?:\W|$)/i;
const END_LABEL = /结束|截止|毕业(?:时间|年份|年月|日期)|离职(?:时间|日期|年月)|graduation|(?:^|\W)end(?:\W|$)|end.?date|(?:^|\W)to(?:\W|$)/i;
// "离职原因" / "开始工作的契机" are questions about a date, not the date.
const NOT_A_DATE = /原因|理由|说明|契机|部门|证明|方式/;

function educationFieldKind(haystack, inSection, bare = "") {
  if (/院系|所在学院|学院名称|系别|^学院$|^(?:所在)?学院[／/、]?(?:系|专业)$|^(?:所在)?(?:学部|系)(?:名称)?$|研究所/.test(bare || haystack) && !/学校|院校|大学|university|school/i.test(haystack)) return "department";
  // 「所在校区」, 北森's 「学硕/专硕」 and iTalent's 「海外学习经历时长」 sit in each education block.
  if (inSection && /^(?:所在)?校区(?:名称)?$/.test(bare)) return "campusZone";
  if (inSection && /学硕|专硕|学术型硕士|专业型硕士|硕士(?:研究生)?(?:学位)?类[型别]|学位性质/.test(bare)) return "masterType";
  if (inSection && /导师|指导教师|指导老师|advisor/i.test(bare)) return "advisor";
  if (inSection && /主修课程|主要课程|核心课程|courses?/i.test(bare)) return "courses";
  if (inSection && /学位状态|毕结业|毕业情况|学历状态/i.test(bare)) return "degreeStatus";
  if (inSection && /是否交换|交换生/i.test(bare)) return "isExchange";
  if (inSection && /海外|留学|境外|国外/.test(bare) && /时长|多久|月数|年限|时间长度/.test(bare)) return "abroadDuration";
  if (inSection && /^是否为?第一学历$/.test(bare)) return "firstDegree";
  if (/是否.*专升本|专升本/.test(bare || haystack) && !/说明|备注|学校|院校|专业/.test(bare || haystack)) return "isUpgrade";
  // 「是否最高学历」 asks it of each row (京东 puts the rows in 基本信息, 中车 in 教育经历, 长鑫「该学历是否您的最高学历？Highest education or not」).
  if (/是否为?(?:您的?)?最高学历|是否.*最高学历|highest\s*education\s*(?:or\s*not|\?)/i.test(bare || haystack) || (inSection && /highest\s*education/i.test(bare || haystack) && !/成绩单|证书|文件|上传|学校|院校|专业/.test(bare || haystack))) return "highest";
  // 教育背景里的「毕业论文/设计/作品」只填最高学历行，不把硕士论文复制到本科行。
  if (inSection && /^(?:毕业论文(?:[/／]设计[/／]作品)?|毕业设计|学位论文|thesis|dissertation)$/.test(bare)) return "thesis";
  if (/^(?:教育经历|教育背景|学习经历|education(?:background|experience)?)$/.test(bare)) return "summary";
  // 「是否985院校」「院校类型（办学层次）」 ask about that row's school (see schoolTier).
  if (TIER_YES_LABEL.test(bare) && !TIER_NOT.test(bare)) return "tierYes";
  if (/(?:院校|学校|高校|大学)(?:类型|类别|层次|等级)|办学层次/.test(bare) && !/性质|公办|民办|所在|地区|城市|省份|国家/.test(bare)) return "tier";
  if (/邮箱|邮件|e-?mail/i.test(bare || haystack)) return null;
  if (/英语|外语|cet|toefl|ielts|托福|雅思|语言/i.test(haystack)) return null;
  if (/最高(?:学历|学位)|highest/i.test(haystack)) return null;
  // 学校所在国家/地区: where that row's school is, not where the applicant lives.
  if (/国家|国别|country/i.test(haystack) && (inSection || /学校|院校|school|university|college/i.test(haystack)) && !/城市|省份|city|province|国籍|nationality|奖|证书|项目|级|重点|计划|专项|助学|scholarship|award/i.test(haystack)) return "country";
  if ((inSection || /学校|院校|school|university/i.test(haystack)) && /(?:学校|院校)所在地|school.?location/i.test(haystack)) return "location";
  // 北森教育经历每段里光写「城市」：问的是这所学校在哪，不是人现在住哪。
  if (inSection && /^(?:所在)?城市$|^(?:学校|院校)(?:所在)?城市$/.test(bare)) return "location";
  // Asked in 基本信息 it is one question about the applicant (studyFormValue), never a school box.
  if (/^(?:学习形式|学习方式|就读方式|教育形式|受教育类型|教育类型|教育方式)(?:\s*education\s*type)?$/i.test(bare)) return inSection ? "mode" : null;
  const schoolText = bare && !inSection
    ? bare
    : String(haystack || "").replace(/(?:不要|请勿|切勿|勿|禁止|不能|不可|不建议)(?:填写|输入|使用)[^，。,.\n]{0,20}/g, "");
  if (!/邮箱|邮件|e-?mail/i.test(haystack) && /学校|院校|school|university|college|institution/i.test(schoolText)) return /城市|所在地|地区|省份|类型|类别|性质|层次|分布|排名|city|type|rank/i.test(schoolText) ? null : "school";
  if (/专业|major|field of study|area of study/i.test(haystack)) {
    const cleanForCat = String(haystack || "").replace(/先选\S*?(?:后|再)/g, "");
    return /技能|证书|资格|排名|方向|课程|实践|能力|第二专业|辅修|双学位|人数|规模|描述|介绍|简介|说明|概况/.test(haystack) || /专业门类|专业大类|学科门类|一级学科|专业代码|最高学历专业|最近毕业专业/.test(cleanForCat) ? null : "major";
  }
  // 「取得学位日期」「获得学位时间」: when the degree was conferred — that row's end, not a degree.
  if (/(?:取得|获得|授予|获)(?:的)?(?:学位|学历)|(?:学位|学历)(?:证书?)?(?:取得|获得|授予|获取)/.test(haystack) && /日期|时间|年月|date/i.test(haystack) && !/编号|证书号|类型|名称/.test(haystack)) return "end";
  // 「曾任职务」 inside an education row: the student posts held during that study.
  if (inSection && /^(?:曾任职务|曾任职位|担任职务|担任职位|担任的职务|任职情况|学生职务|在校职务|在校担任职务|校内职务|班级职务|学生干部职务|学生干部经历|曾任学生干部|担任学生干部|社会工作|社会职务|职务)$/.test(bare)) return "roles";
  if (/学历|学位|degree|education.?level/i.test(haystack)) return "degree";
  if (/gpa|绩点|平均分|平均成绩|学习成绩|加权|overall\s*result/i.test(haystack) || (inSection && /^成绩$/.test(bare))) return /排名|rank/i.test(haystack) ? null : "gpa";
  if (/学制/.test(bare || haystack)) return "years";
  if (NOT_A_DATE.test(haystack)) return null;
  const nonDatePlace = /户口|户籍|生源|所在地|地点|地址|地区|省|市|成绩|分数|排名|方式|途径|类型|性质|状态/;
  const explicitEduLevel = /(?:本科|硕士|研究生|博士|大专|专科|高中|第一学历|最高学历)/.test(haystack);
  if (inSection && /^自(?:时间|日期|年月)?$/.test(bare)) return "start";
  if (inSection && /^至(?:时间|日期|年月)?$/.test(bare)) return "end";
  if ((/入学/.test(haystack) && !nonDatePlace.test(haystack)) || ((inSection || explicitEduLevel) && START_LABEL.test(haystack) && !nonDatePlace.test(haystack))) return "start";
  if ((/毕业(?:时间|年份|年月|日期)|graduation/i.test(haystack) && !nonDatePlace.test(haystack)) || ((inSection || explicitEduLevel) && END_LABEL.test(haystack) && !nonDatePlace.test(haystack))) return "end";
  if (/^(?:在校时间|就读时间|在读时间)$/.test(bare) || (inSection && RANGE_LABEL.test(bare))) return "range";
  return null;
}

// 公司行业 / 单位性质 / 公司规模 / 单位地址 / 单位介绍 describe the employer; they are not its name or the applicant's duties.
const ABOUT_EMPLOYER = /行业|性质|规模|类型|类别|地址|城市|所在地|地点|电话|网址|主页|官网|介绍|简介|概况|背景|详情|说明|描述|industry|size|type|address|city|location|phone|website|homepage|intro(?:duction)?|profile|overview/i;

function experienceFieldKind(haystack, inSection, bare = "") {
  if (/^(?:实习经历|工作经历|工作经验|实习情况|workexperience|internshipexperience)$/.test(bare)) return "summary";
  const isEmployerIntro = /(?:公司|单位|企业|机构)(?:介绍|简介|概况|背景|说明|描述|详情)|(?:company|employer)\s*(?:intro(?:duction)?|profile|overview|description)/i.test(haystack)
    && !/(?:工作|实习|任职)(?:描述|内容|职责|业绩|成果)|职责|业绩|成果|responsibilit|achievement/i.test(haystack);
  if (inSection && isEmployerIntro) return null;
  if (inSection && /描述|内容|职责|业绩|成果|description|responsibilit|achievement/i.test(haystack)) return "description";
  if (/实习(?:单位|公司|企业|机构)|工作单位|任职(?:单位|公司)/.test(haystack)) return ABOUT_EMPLOYER.test(haystack) ? null : "company";
  if (!inSection) return null;
  if (/^(?:工作|实习|任职)?(?:城市|地点|所在地)$|^city$|^location$|^work\s*location$/i.test(bare)) return "city";
  if (/部门|department/i.test(haystack)) return "department";
  if (/公司|单位|企业|机构|company|employer|organi[sz]ation/i.test(haystack)) return ABOUT_EMPLOYER.test(haystack) ? null : "company";
  if (/^(?:岗位|职位|工作|任职|经历)(?:类型|类别|性质)$|^employment[\s_-]*type$/i.test(bare)) return "jobType";
  if (/职位|岗位|职务|角色|title|position|role/i.test(haystack)) return "role";
  if (/^自(?:时间|日期|年月)?$/.test(bare)) return "start";
  if (/^至(?:时间|日期|年月)?$/.test(bare)) return "end";
  if (START_LABEL.test(haystack) && !NOT_A_DATE.test(haystack)) return "start";
  if (END_LABEL.test(haystack) && !NOT_A_DATE.test(haystack)) return "end";
  if (RANGE_LABEL.test(bare)) return "range";
  if (/所在行业|公司行业|行业|industry/i.test(bare)) return "industry";
  if (/汇报对象|直属上级|上级|主管|supervisor/i.test(bare)) return "supervisor";
  if (/薪酬|薪资|工资|月薪|年薪|salary/i.test(bare)) return "salary";
  if (/评价|考核|评估|assessment/i.test(bare)) return "assessment";
  return null;
}

const SCHOLARSHIP_AWARD = /奖学金|scholarship/i;
const HONOR_AWARD = /三好|优秀|先进|标兵|模范|表彰|称号|荣誉称号/;
const CERT_AWARD = /证书|资格证|资质|certificat/i;
function awardPick(text) {
  if (SCHOLARSHIP_AWARD.test(text)) return "scholarship";
  if (/评优|表彰/.test(text)) return "honor";
  if (CERT_AWARD.test(text)) return "certificate";
  return "";
}

/** 「2023-11 获中国工业与应用数学学会颁发的全国大学生数学建模竞赛一等奖（国家级）」 from a saved award's own facts. */
function awardSentence(award) {
  const name = String(award?.name || "").trim();
  if (!name) return null;
  const date = String(award.date || "").trim().replace(/^(\d{4})[-./年](\d{1,2}).*$/, (_m, y, mo) => `${y}-${mo.padStart(2, "0")}`);
  const issuer = String(award.issuer || "").trim();
  const level = String(award.level || "").trim();
  return `${date ? `${date} ` : ""}获${issuer && !name.includes(issuer) ? `${issuer}颁发的` : ""}${name}${level && !name.includes(level) ? `（${level}）` : ""}`;
}

function awardFieldKind(haystack, bare, inSection) {
  if (/奥赛|奥林匹克|高中|中学/i.test(haystack)) return null;
  // 「获奖项」「获奖项目」「所获奖项」「竞赛名称」 (zhiye / 三一 / 石头科技) name the award as well.
  if (/(?:奖项|获奖|荣誉|奖励|奖学金|评优表彰|评优|表彰|证书|竞赛)名称|award[ _-]*(?:name|title)|scholarship[ _-]*(?:name|title)|certificate[ _-]*(?:name|title)/i.test(haystack) || /^(?:获奖项目?|所获奖项|获得奖项|奖项名|荣誉称号|证书名|竞赛名称)$/.test(bare) || (inSection && /^(?:名称|奖项|荣誉|奖励|证书|name|title)$/.test(bare))) return "name";
  // 猎聘's 「奖学金情况」: the scholarships among the awards, in one box.
  if (/^(?:获得?)?奖学金(?:获得)?(?:情况|经历)?$/.test(bare)) return "summary";
  if (!inSection && !/获奖|奖项|荣誉|奖励|颁奖|award/i.test(haystack)) return null;
  if (/颁发|颁奖|授予|单位|机构|issuer|organi[sz]ation/i.test(haystack)) return "issuer";
  // 「奖项类型」: 奖学金 / 竞赛 / 荣誉称号, read off the award's name.
  if (/(?:奖项|获奖|奖励|荣誉)?(?:类型|类别|种类)$|award\s*type/i.test(bare) && !/等级|级别|证书/.test(bare)) return "type";
  if (/等级|级别|奖级|奖等|名次|level|grade/i.test(haystack)) return "level";
  if (/日期|时间|年月|年度|获得时间|date|year/i.test(haystack)) return "date";
  if (inSection && /描述|说明|介绍|内容|description|details/i.test(haystack)) return "description";
  if (/^(?:获奖情况|获奖经历|荣誉奖励|荣誉奖项|奖励荣誉|奖励情况|受到(?:的)?奖励|所获(?:奖励|荣誉|奖项)|获得(?:的)?(?:奖励|荣誉|奖项)|奖惩(?:情况|经历)?|在校获奖(?:情况)?|获奖|奖励|awards?|honou?rs?)$/.test(bare)) return "summary";
  return null;
}

// One box for the whole list ("校内活动"), sometimes inside the 教育经历 block.
const CAMPUS_SUMMARY = /^(?:校内活动|校园活动|在校活动|校园经历|校内经历|在校经历|社会工作|学生工作|社团经历|社团活动|校内职务|在校任职|学生干部经历|(?:校园|校内|在校)工作(?:经历|经验)(?:描述)?(?:及成果|和成果|与成果)?)$/;

function campusFieldKind(haystack, bare = "", inSection = false) {
  // 「就读期间担任学生干部情况」 (国机): the 学生干部 list in one box.
  if (CAMPUS_SUMMARY.test(bare) || (/(?:学生)?干部(?:任职)?(?:情况|经历)$/.test(bare) && !/^(?:是否|有无)/.test(bare))) return "summary";
  if (!inSection && !/校内|在校|干部|社团|学生会|组织|团体|协会|班级/.test(haystack)) return null;
  if (/是否/.test(haystack)) return null;
  if (/级别|层级|等级/.test(haystack)) return "level";
  if (/(?:所在|学生)?组织(?:团体)?(?:名称)?|社团|团体名称|协会|学生会/.test(haystack) && !/职务|级别|层级|描述|职位|角色/.test(haystack)) return "name";
  // 「职务描述」 describes the role: it is the description, not the role's name.
  if (/职务|干部名称|职位|角色|任职/.test(haystack) && !/描述|内容|职责|说明|description/i.test(haystack)) return "role";
  if (!inSection) return /描述|说明|经历/.test(haystack) && /干部|校内|社团|组织/.test(haystack) ? "description" : null;
  if (/^自(?:时间|日期|年月)?$/.test(bare)) return "start";
  if (/^至(?:时间|日期|年月)?$/.test(bare)) return "end";
  if (RANGE_LABEL.test(bare)) return "range";
  if (START_LABEL.test(haystack)) return "start";
  if (END_LABEL.test(haystack)) return "end";
  if (/描述|内容|职责|成就|成果|主要工作|说明|description|details/i.test(haystack)) return "description";
  if (/^(?:名称|组织|单位)$|活动(?:名称)?$|^实践(?:名称|项目|单位)$|^(?:校园|校内|在校|学生)?(?:经历|工作|任职)(?:名称|名)$/.test(bare)) return "name";
  if (/所在部门|部门|department/i.test(bare)) return "department";
  return null;
}

function projectFieldKind(haystack, bare = "", inSection = false, field = null) {
  if (/项目(?:名称|名)(?!称)|project[\s_-]*(?:name|title)/i.test(haystack)) return "name";
  if (/项目(?:角色|职位|职务)|project[\s_-]*role/i.test(haystack)) return "role";
  if (/项目(?:开始|起始)|立项(?:时间|日期|年月)|project[\s_-]*start/i.test(haystack)) return "start";
  if (/项目(?:结束|截止)|结项(?:时间|日期|年月)|project[\s_-]*end/i.test(haystack)) return "end";
  if (/项目(?:职责|负责|贡献|成果|业绩|成就|产出)|project[\s_-]*(?:responsibilit|contribution|achievement)/i.test(haystack)) return /成果|业绩|成就|产出|outcome|result/i.test(bare) && !/职责|负责/.test(bare) ? "outcome" : "responsibilities";
  if (/项目(?:描述|简介|介绍|内容|简述|概述|概况|背景)|project[\s_-]*(?:description|summary|overview)/i.test(haystack)) return "description";
  if (/参加人数|团队(?:规模|人数)|项目(?:人数|规模|成员数)|team[\s_-]*size/i.test(haystack)) return "teamSize";
  if (/项目(?:链接|网址|地址)|project[\s_-]*(?:link|url)|demo[\s_-]*(?:link|url)/i.test(haystack)) return "link";
  if (/^(?:项目经历|projectexperience)$/.test(bare)) return "summary";
  if (!inSection) return null;
  if (/^(?:链接|网址|地址|link|url)$/.test(bare)) return "link";
  if (/^(?:名称|name|title)$/.test(bare)) return "name";
  if (/^(?:担任)?(?:角色|职务|职位)(?:[/／](?:角色|职务|职位))?$|^role$/.test(bare)) return "role";
  // Moka asks a one-line 「职责」 (<input maxlength="255">) next to a 「项目中职责」 textarea: the one-line input is the role.
  if (/^(?:担任)?职责$/.test(bare) && field && field.tag === "input") return "role";
  if (/^(?:自|开始(?:时间|日期|年月)?|起始(?:时间|日期|年月)?|立项(?:时间|日期|年月)?|start(?:date)?)$/.test(bare)) return "start";
  if (/^(?:至|结束(?:时间|日期|年月)?|截止(?:时间|日期|年月)?|结项(?:时间|日期|年月)?|end(?:date)?)$/.test(bare)) return "end";
  if (RANGE_LABEL.test(bare)) return "range";
  if (/职责|负责|贡献|成果|业绩|成就|产出|个人工作|本人工作|主要工作|承担|responsibilit|achievement/.test(bare)) return "responsibilities";
  if (/描述|简介|介绍|内容|简述|概述|description/.test(bare)) return "description";
  return null;
}

const EXAM_NAMES = { cet4: "CET-4", cet6: "CET-6", tem4: "专业四级", tem8: "专业八级", ielts: "雅思", toefl: "托福", gre: "GRE", gmat: "GMAT", toeic: "托业", jlpt: "日语能力考试" };

function examKey(text) {
  const value = String(text || "");
  for (const [key, pattern] of [["tem8", /tem\s*-?\s*8|专业?(?:英语)?八级|专八/i], ["tem4", /tem\s*-?\s*4|专业(?:英语)?四级|专四/i], ["cet6", /cet\s*-?\s*6|六级/i], ["cet4", /cet\s*-?\s*4|四级/i], ["ielts", /ielts|雅思/i], ["toefl", /toefl|托福/i], ["gre", /\bgre\b/i], ["gmat", /gmat/i], ["toeic", /toeic|托业/i], ["jlpt", /jlpt|日语能力|日语\s*n[1-5]/i]]) if (pattern.test(value)) return key;
  return "";
}

// 语种 / 考试类型 / 分数 / 考试时间 inside a 语言能力 block, or a box named after
// one exam ("六级成绩", "IELTS") anywhere — that box asks for the score.
function languageFieldKind(field, haystack, bare = "", inSection = false) {
  if (PROGRAMMING.test(haystack) || PROGRAMMING.test(field.section || "")) return null;
  // 京东's lone "语言考试成绩" box is typed as "CET-6 560": the exam with its score, one exam per box.
  if (/^(?:语言|外语|英语)考试(?:成绩|情况)$/.test(bare) && !field.options && (field.tag === "textarea" || field.tag === "richtext" || !field.maxLength || field.maxLength >= 12)) return "name";
  if (/^(?:语言能力|外语能力|外语水平|语言水平|语言成绩|外语成绩|英语水平|languages?|languageskills?|languageproficiency)$/i.test(bare)) return inSection && (field.tag === "textarea" || field.tag === "richtext") ? "summary" : null;
  const named = EXAM_WORDS.test(bare);
  // "语言分数" ×2 without a heading (海尔): each box is a row's score.
  const looseScore = /^(?:(?:语言|外语|英语)(?:考试)?|考试)(?:分数|成绩|得分)$/.test(bare);
  if (!inSection && !named && !looseScore) return null;
  if (/是否|有无|证书编号|编号|准考证|number|\bid\b/i.test(haystack)) return null;
  if (/时间|日期|年月|年份|date|when|year/i.test(haystack)) return "date";
  if (/成绩|分数|得分|总分|分值|score|marks?\b|result|grade/i.test(haystack) || (named && (!field.options || isScoreBandChoice(field.options)))) return "score";
  // 掌握程度 / 精通程度 / 听说 / 读写 (中微、上海微电子、飞书): how well, read from the exam.
  if (/程度|熟练|精通|掌握|听说|读写|口语|书面|听力|阅读|写作|proficiency|fluency/i.test(bare) && !/考试|证书|exam|certific/i.test(haystack)) return "level";
  if (/语种|^(?:语言|外语)(?:类型|种类|类别|名称)?$|^language$|language(?:type|name)/i.test(bare)) return "language";
  if (/考试|证书|等级|级别|水平|类型|类别|名称|exam|test|certificat|level|type|name/i.test(haystack) || named) return "name";
  return null;
}

const SKILL_CATEGORY_PATTERNS = {
  office: /office|excel|word|ppt|powerpoint|wps|飞书|钉钉|visio|notion|xmind|思维导图|办公软件/i,
  ai: /\bai\b|gpt|chatgpt|claude|gemini|deepseek|cursor|copilot|midjourney|stable\s*diffusion|coze|dify|kimi|豆包|通义|文心|大模型|llm|prompt/i,
  design: /\bps\b|photoshop|figma|sketch|illustrator|\bpr\b|premiere|\bae\b|after\s*effects|cad|autocad|blender|c4d|canva|剪映|indesign|axure|蓝湖|墨刀/i,
};
function skillCategoryOfLabel(text) {
  if (/办公软件/.test(text)) return "office";
  if (/ai\s*工具|人工智能工具/i.test(text)) return "ai";
  if (/设计软件|平面设计|视频剪辑软件/.test(text)) return "design";
  return "";
}
// 技能名称 / 掌握程度 / 技能类别 rows. Language levels belong to 英语, certificates elsewhere.
function skillFieldKind(field, haystack, bare = "", inSection = false) {
  if (/语言|外语|英语|语种|证书|language|certific/i.test(haystack) && !PROGRAMMING.test(haystack)) return null;
  const toolCat = skillCategoryOfLabel(bare || haystack);
  if (toolCat) {
    if (/程度|水平|等级|熟练|level|proficiency/i.test(haystack)) return `level:${toolCat}`;
    if (/名称|名$|工具|软件|name/i.test(bare || haystack)) return `name:${toolCat}`;
  }
  if (/^(?:专业技能|技能特长|个人技能|掌握技能|技能|专业特长|(?:其它|其他|个人)?特长|skills?)$/i.test(bare)) return inSection && field.tag !== "textarea" && field.tag !== "richtext" ? "name" : "summary";
  const named = /技能|skill/i.test(haystack);
  if (!inSection && !named) return null;
  if (/类别|类型|分类|category|type/i.test(haystack)) return "category";
  if (/程度|水平|等级|熟练|level|proficiency/i.test(haystack)) return "level";
  if (/描述|说明|介绍|详情|备注|description|detail/i.test(haystack)) return "description";
  // 使用时长 / 年限: not something 网申资料 keeps.
  if (/时长|年限|时间|月数|duration|years?|months?/i.test(haystack)) return null;
  if (/名称|名$|^名|name/i.test(bare) || (inSection && /^(?:内容|技能项)$/.test(bare))) return "name";
  return null;
}

// 学术成果（论文 / 专著 / 专利）字段识别：区分论文与专利子槽位（如三一重工），防止互串。
function paperFieldKind(field, haystack, bare = "", inSection = false) {
  const explicit = /论文|专著|专利|学术成果|科研成果|期刊|刊物|发表时间|发布时间|作者顺序|作者排名|通讯作者|通信作者|第[一二12].*作者|publication|journal|patent|author/i.test(haystack);
  if (!inSection && !explicit) return null;
  if (/毕业论文|毕业设计|学位论文|thesis|dissertation/i.test(haystack) && !inSection) return null;
  const pick = /专利|patent/i.test(field?.label || bare) ? "patent"
    : /论文|期刊|刊物|paper|journal/i.test(field?.label || bare) ? "paper"
      : /专利|patent/i.test(field?.section || "") && !/论文|专著|著作/.test(field?.section || "") ? "patent"
        : "";
  const make = (kind) => (pick ? { kind, pick } : { kind, pick: "" });
  if (/是否.*(?:第一|一作|第二|二作|通讯|通信|主要)作者|is.?first|corresponding.?author/i.test(haystack)) return make("isFirstOrCorresponding");
  if (/是否|有无/.test(haystack)) return null;
  if (inSection && /^(?:详细描述|论文(?:发表)?情况|发表情况|学术成果|科研成果|著作发表情况|毕业论文(?:[/／]设计[/／]作品)?|publications?)$/.test(bare)) return make("summary");
  if (/专利号|公开号|申请号|patent\s*(?:no|number)/i.test(haystack)) return make("patentNo");
  if (/学术级别|学术水平|成果级别|学术等级|academic\s*level/i.test(haystack)) return make("academicLevel");
  if (/期刊类型|刊物类型|刊物级别|期刊级别|收录情况|索引类型|journal\s*type/i.test(haystack)) return make("journalType");
  if (/所属期刊|发表期刊|发表刊物|期刊名称|刊物名称|会议名称|出版单位|出版社|公开号|专利号|期刊|刊物|会议|journal|venue|publisher|conference/i.test(haystack)) return make("journal");
  if (/作者顺序|作者排名|作者排序|第几作者|本人排名|署名顺序|author\s*(?:order|rank|position)/i.test(haystack)) return make("authorOrder");
  if (/发表时间|发布时间|发表日期|发布日期|出版时间|出版日期|申请时间|授权时间|公开日期|publish\s*date|publication\s*date/i.test(haystack) || (inSection && /时间|日期|年月|date|year/i.test(haystack))) return make("publishDate");
  if (/(?:成果|论文|专利|著作|出版物)?(?:类型|类别|种类)|publication\s*type|patent\s*type/i.test(haystack)) return make("type");
  if (/(?:论文|专利|专著|著作|成果|出版物)(?:名称|题目|标题)|(?:paper|publication|patent)[\s_-]*(?:title|name)/i.test(haystack) || (inSection && /^(?:名称|题目|标题|name|title)$/.test(bare))) return make("title");
  if (/简介|摘要|概述|说明|介绍|描述|内容|abstract|summary|description/i.test(haystack)) return make("description");
  return null;
}

// 技能证书 / 资格证书字段识别（兼容旧版 certificates 字段与新结构 certifications 数组）。
function certificationFieldKind(field, haystack, bare = "", inSection = false) {
  if (/语言|外语|英语|cet|ielts|toefl|雅思|托福|毕业证书|学位证书|学历证书|language/i.test(haystack)) return null;
  if (/是否|有无/.test(haystack)) return null;
  const explicit = /证书|资格证|资质证|职业资格|技能证|发证机构|发证单位|发证日期|证书编号|certification|certificate|license/i.test(haystack);
  if (!inSection && !explicit) return null;
  if (/^(?:技能证书|资格证书|所持证书|获得证书|证书情况|职业资格证书|certifications?|certificates?)$/.test(bare) && (!inSection || field?.tag === "textarea" || field?.tag === "richtext")) return "summary";
  if (/证书编号|证书号|编号|证号|credential\s*id|license\s*(?:no|number)|certificate\s*(?:no|number)/i.test(haystack)) return "number";
  if (/发证(?:机构|单位)|颁发(?:机构|单位)|授予(?:机构|单位)|认证(?:机构|单位)|颁证(?:机构|单位)|issuer|issuing|authority|organi[sz]ation/i.test(haystack)) return "issuer";
  if (/成绩|分数|得分|等级|级别|score|grade|level/i.test(haystack)) return "score";
  if (/(?:证书|资格)?(?:类型|类别|种类)|certificate\s*type|category/i.test(haystack)) return "type";
  if (/有效(?:期|日期)?(?:至|截止|结束|到)|到期(?:时间|日期)|截止(?:时间|日期)|失效(?:时间|日期)|expir|valid\s*(?:until|to|thru)/i.test(haystack)) return "expiryDate";
  if (/发证(?:时间|日期)|获得(?:时间|日期)|获证(?:时间|日期)|颁发(?:时间|日期)|取得(?:时间|日期)|时间|日期|年月|date|year/i.test(haystack)) return "date";
  if (/描述|说明|简介|介绍|内容|备注|description|details/i.test(haystack)) return "description";
  if (/(?:证书|资格|资质|技能证)(?:名称|名)|(?:certificate|certification|license)[\s_-]*name/i.test(haystack) || (inSection && /^(?:名称|证书|资格名称|name|title)$/.test(bare))) return "name";
  return null;
}

// Classifies a field and consumes its row. `rowIndexes` counts rows per
// "group:kind" across the whole scan (prefilled fields included), so it must
// be called once for every scanned field, in page order.
function isWorkYearsChoice(field) {
  return (field.tag === "custom-select" || field.tag === "select" || field.tag === "radio") && /^工作(?:经验|年限)$/.test(bareLabel(field));
}

function resolveRepeatField(field, rowIndexes) {
  if (isWorkYearsChoice(field)) return null;
  // A family member's 工作单位 is not one of the applicant's internships.
  if (isSplitNameField(field) || isThirdPartyField(field)) return null;
  const bare = bareLabel(field);
  const isPaperYesNoQ = /是否.*(?:第一|一作|第二|二作|通讯|通信|主要)作者|is.?first|corresponding.?author/i.test(field.label || bare);
  const isEduYesNoQ = /^是否为?第一学历$/.test(bare)
    || /是否为?(?:您的?)?最高学历|是否.*最高学历|highest\s*education\s*(?:or\s*not|\?)/i.test(field.label || bare)
    || (/是否.*专升本|专升本/.test(bare) && !/说明|备注|学校|院校|专业/.test(bare))
    || (TIER_YES_LABEL.test(bare) && !TIER_NOT.test(bare))
    || isPaperYesNoQ;
  if (!isEduYesNoQ && /[?？]|为什么|为何|谈谈|你(?:的|在|如何)|如何|遇到|挑战|收获|\bwhy\b|\bhow\b|tell us/i.test(field.label || "")) return null;
  // "是否 211 院校" / "有无海外经历" ask about a row; they are never its school or name.
  // 「本科学历类型」 asks 全日制 or not, like 学历类型; 「其他学校」 is only for a school
  // the list lacks (51job), not a second copy of the one just picked.
  if (/^(?:本科|硕士|博士|研究生|最高|第一)?学历(?:类型|性质)$|^培养方式$/.test(bare.replace(/[（(][^）)]*[）)]/g, ""))) return null;
  // 「留学生学历学位是否通过教育部认证」 asks about certification, not for a degree.
  if (/认证|验证|鉴定/.test(bare) && /学历|学位/.test(bare)) return null;
  if (isOtherChoiceBox(field)) return null;
  if (!isEduYesNoQ && (/^(?:是否|有无|是不是)/.test(bare) || (field.options?.length && field.options.every((option) => /^(?:是|否|有|无|yes|no)$/i.test(String(option).trim()))))) return null;
  const haystack = fieldHaystack(field);
  const section = String(field.section || "");
  const group = sectionGroup(section);
  let info = null;
  const languageKind = !group || group === "language" ? languageFieldKind(field, haystack, bare, group === "language") : null;
  if (languageKind) info = { group: "language", kind: languageKind, exam: examKey(bare) };
  if (!info && (!group || group === "paper" || (group === "education" && /论文|专利|期刊|刊物|会议|作者|publication|journal|patent|author/i.test(haystack)))) {
    const paperHit = paperFieldKind(field, haystack, bare, group === "paper");
    if (paperHit) info = { group: "paper", kind: paperHit.kind, ...(paperHit.pick ? { pick: paperHit.pick } : {}) };
  }
  if (!info && (!group || group === "certification")) {
    const certKind = certificationFieldKind(field, haystack, bare, group === "certification");
    if (certKind) info = { group: "certification", kind: certKind };
  }
  const awardKind = info ? null : awardFieldKind(haystack, bare, group === "award");
  // 奖学金 / 评优表彰 are lists of their own on 京东: each takes only its own kind of award.
  if (awardKind) info = { group: "award", kind: awardKind, pick: awardPick(`${section} ${field.label || ""}`) };
  const projectKind = info ? null : projectFieldKind(haystack, bare, group === "project", field);
  if (!info && projectKind) info = { group: "project", kind: projectKind };
  if (!info && (!group || group === "skill")) {
    const kind = skillFieldKind(field, haystack, bare, group === "skill");
    if (kind) info = { group: "skill", kind };
  }
  if (!info && ((group !== "experience" && group !== "education") || CAMPUS_SUMMARY.test(bare))) {
    const kind = campusFieldKind(haystack, bare, group === "campus");
    if (kind) info = { group: "campus", kind };
  }
  if (!info && group === "experience") {
    const kind = experienceFieldKind(haystack, true, bare);
    if (kind) info = { group: "experience", kind };
  }
  if (!info) {
    const kind = educationFieldKind(haystack, group === "education", bare);
    // A 校园经历 card heading (「…研究生会 | 学术部部长」) can read as an education section: no 曾任职务 there.
    if (kind === "roles" && /学生会|研究生会|社团|校园|校内|协会|组织|部长|主席|委员|\||(?:会|社|部|团|队|中心)$/.test(section)) return null;
    if (kind) info = { group: "education", kind };
  }
  if (!info) {
    const kind = experienceFieldKind(haystack, false, bare);
    if (kind) info = { group: "experience", kind };
  }
  if (!info) return null;
  const rangePart = field.rangePart || (
    info.kind === "range"
      ? (/开始|起始|入职|入学|\bstart\b|\bfrom\b/i.test(field.placeholder || "") && !/结束|至今|离职|毕业|\bend\b|\bto\b/i.test(field.placeholder || "")
        ? "start"
        : /结束|离职|毕业|终止|\bend\b|\bto\b/i.test(field.placeholder || "") && !/开始|起始|入职|入学|\bstart\b|\bfrom\b/i.test(field.placeholder || "")
          ? "end"
          : "")
      : ""
  );
  if (rangePart && info.kind === "range") info = { ...info, kind: rangePart };
  // A stray "预计毕业时间" in 基本信息 must not push the education blocks
  // below it down a row, so in-block and loose fields count separately.
  if (info.group === "experience" && rowIndexes?.get("__expSplit")) {
    const pick = experienceSectionPick(section);
    if (pick) info = { ...info, pick };
  }
  const pickTag = info.pick ? `:${info.pick}` : "";
  // 听说 and 读写 are two levels of the same language row, each counted on its own.
  // 学历 (本科/硕士) and 学位 (工学硕士) are two boxes of the same row: each counts on its own.
  // 同块内的「竞赛名称」与「奖项名称」、「项目中职责」与「项目成果」分别计数，防止行号翻倍跳行。
  const kindTag = info.kind === "level" && info.group === "language" ? `level:${bare}`
    : info.kind === "degree" && info.group === "education" && isDegreeTitleField(field) ? "degree:title"
    : info.kind === "name" && info.group === "award" && /竞赛名称/.test(bare) ? "name:contest"
    : info.kind === "responsibilities" && info.group === "project" && /成果|业绩|成就|achievement/i.test(bare) ? "responsibilities:result"
    : info.kind === "tierYes" ? `tierYes:${tierAsked(bare).join("/")}`
    : info.kind;
  const key = `${info.group}${pickTag}:${kindTag}:${group === info.group ? "in" : "out"}`;
  // The 月 / 日 dropdown of a split date continues its 年 dropdown's row; so does
  // the second of two dropdowns under one label (51job: 省份 then 学校, 门类 then 专业).
  const choice = (item) => item.tag === "select" || item.tag === "custom-select" || !!item.options;
  const last = rowIndexes?.get("__last");
  const cascade = !!last && choice(field) && last.choice && last.section === section && last.blockKey === (field.blockKey || "") && last.key === `${info.group}:${info.kind}` && (["school", "major", "department"].includes(info.kind) || (info.group === "language" && info.kind === "name")) && !field.datePart;
  rowIndexes?.set("__last", { label: field.label, section, blockKey: field.blockKey || "", key: `${info.group}:${info.kind}`, choice: choice(field) });
  const continuesDate = field.datePart === "month" || field.datePart === "day" || cascade;
  // The degree field's own label ("学历（本科及以上）") is a requirement, not a row.
  // 「硕士、博士学历需填写本科教育经历」是一句说明，不是「这一栏是硕士」；但其中的「需填写本科…」指明该栏应填本科行。
  const degreeHeading = group === "education" && section.length <= 14 && !/需|须|请|填写|、/.test(section) ? section : "";
  const instructedEduDegree = group === "education" && !degreeHeading
    ? (/(?:需|须|请)(?:要)?填写\s*(本科|硕士|博士|大专|专科)(?:教育|学历|阶段)/.exec(section)?.[1] || "")
    : "";
  // 国企 forms ask 第一学历 / 第二学历 (院校、专业、学历) as boxes of their own: the degrees in the
  // order they were earned. They name their row, so they use none of the counted rows.
  const nthMatch = info.group === "education" && !["firstDegree", "highest"].includes(info.kind)
    ? /第\s*([一二三123])\s*(?:学历|学位)/.exec(`${field.label || ""} ${degreeHeading}`)
    : null;
  const nthDegree = nthMatch ? ({ 一: 1, 二: 2, 三: 3 }[nthMatch[1]] || Number(nthMatch[1])) : 0;
  // 「是否985」「院校类型」 outside an education block are one question about the applicant: they
  // name their row (本科 / 第一学历 / 最高) or ask of all of them, and use none of the counted rows.
  const loose = info.group === "education" && (info.kind === "tier" || info.kind === "tierYes") && group !== "education" && !field.blockKey;
  const counted = continuesDate ? Math.max(0, (rowIndexes?.get(key) || 1) - 1) : rowIndexes?.get(key) || 0;
  if (!continuesDate && !nthDegree && !loose) rowIndexes?.set(key, counted + 1);
  const anchor = info.group === "experience" ? "company" : info.group === "education" ? "school" : info.group === "paper" ? "title" : "name";
  const anchorKey = `${info.group}${pickTag}:anchor:${group === info.group ? "in" : "out"}`;
  if (info.kind === anchor && kindTag === anchor && !nthDegree) rowIndexes?.set(anchorKey, counted);
  const ordinal = sectionOrdinal(section);
  const hint = info.group === "education" && !nthDegree ? degreeLevel(`${info.kind === "degree" ? "" : field.label || ""} ${degreeHeading || instructedEduDegree}`) : 0;
  let row = loose ? 0 : ordinal ?? (info.kind === "summary" ? counted : Math.max(counted, rowIndexes?.get(anchorKey) || 0));
  // Align a paired out-of-section Major right after School (e.g. ATS card) even if an earlier orphan 学科专业 picker bumped education:major:out.
  if (info.group === "education" && group !== "education" && !nthDegree && !field.blockKey && rowIndexes) {
    if (info.kind === "school") {
      rowIndexes.set("__outEduSchoolRow", row);
      rowIndexes.set("__outEduSchoolHasMajor", 0);
      rowIndexes.set("__outEduSchoolSection", section);
    } else if (info.kind === "major") {
      const sRow = rowIndexes.get("__outEduSchoolRow");
      const hasM = rowIndexes.get("__outEduSchoolHasMajor");
      const sSec = rowIndexes.get("__outEduSchoolSection");
      if (sRow !== undefined && !hasM && sSec === section && row > sRow) {
        row = sRow;
      }
      rowIndexes.set("__outEduSchoolHasMajor", 1);
    }
  }
  if (field.blockKey && rowIndexes) {
    const block = `block:${info.group}:${field.blockKey}`;
    if (!rowIndexes.has(block)) {
      const next = rowIndexes.get(`blocks:${info.group}`) || 0;
      rowIndexes.set(block, ordinal ?? next); rowIndexes.set(`blocks:${info.group}`, next + 1);
    }
    row = rowIndexes.get(block);
  }
  // A box for the whole list inside another module (智联's 校内活动 in 教育经历) takes all of it.
  return { ...info, row, degreeHint: hint, ...(nthDegree ? { nthDegree } : {}), ...(loose ? { loose: true } : {}), foreign: !!group && group !== info.group, blockKey: field.blockKey || `${info.group}${pickTag}:${nthDegree ? `nth${nthDegree}` : hint ? `degree${hint}` : row}` };
}

// The education row a box names: by level (本科院校 → the 本科 row) or by order (第一学历 → the
// first degree earned, 本科 or 大专; 第二学历 → the next one). undefined when it names none.
function namedEducationRow(rows, info) {
  if (info?.nthDegree) {
    const ranked = rows.filter((row) => degreeLevel(row.degree) >= 1)
      .sort((a, b) => degreeLevel(a.degree) - degreeLevel(b.degree) || String(a.start || "").localeCompare(String(b.start || "")));
    return ranked[info.nthDegree - 1] || null;
  }
  if (info?.degreeHint) return rows.find((item) => degreeLevel(item.degree) === info.degreeHint) || null;
  return undefined;
}

// 「XX大学（985）化工学院」: a school saved with its tags and its college. Forms want the bare
// school in 学校 (a picker searches for it) and the college in 学院. The tag, or a space / 「·」 /
// 「-」 between them, marks where the school ends: 「浙江大学城市学院」 with neither is one school.
const SCHOOL_TAG = /\s*[（(【\[][^（()）【】\[\]]{0,16}?(?:985|211|双一流|一流(?:大学|学科)?|qs\s*\d*|us\s*news|世界排名|排名|重点|一本|二本|c9)[^（()）【】\[\]]{0,16}?[）)】\]]\s*/i;
const SCHOOL_TAIL_TAG = /\s*(?:985|211|双一流)(?:\s*[/／、,，&]?\s*(?:985|211|双一流))*\s*(?:院校|高校|工程)?$/i;
const DEPARTMENT_NAME = /^.{1,24}?(?:学院|学部|系|研究生院|研究院|研究所|书院|school|department|faculty)$/i;
const SCHOOL_THEN_PART = /^(.{2,}?(?:大学|学院|学校|分校))(?:\s+|\s*[·•\-—–/／|｜,，]\s*)(.+)$/;

function splitSchoolName(raw) {
  let text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return { school: "", department: "" };
  let rest = "";
  if (SCHOOL_TAG.test(text)) {
    const pieces = text.split(new RegExp(SCHOOL_TAG.source, "gi")).map((piece) => piece.trim());
    const first = pieces.findIndex(Boolean);
    text = first >= 0 ? pieces[first] : "";
    rest = pieces.slice(first + 1).filter(Boolean).join(" ");
  } else {
    const parts = SCHOOL_THEN_PART.exec(text);
    if (parts && DEPARTMENT_NAME.test(parts[2].trim())) { text = parts[1].trim(); rest = parts[2].trim(); }
  }
  text = text.replace(SCHOOL_TAIL_TAG, "").trim() || text;
  return { school: text, department: rest && DEPARTMENT_NAME.test(rest) ? rest : "" };
}

// 交换 / 访学 / 夏校 rows hold no degree: they come after the degree rows, and no block is added
// for them, so 本科 is not pushed to the third block by a semester abroad.
const NON_DEGREE_TEXT = /^(?:其他|其它|无|交换生?|交流生?|访学|访问学生|非学历|进修|培训|exchange|visiting|other|none|n\/?a)?$/i;
const EXCHANGE_TEXT = /交换|交流学习|交流生|访学|访问学生|联合培养|游学|夏校|暑校|暑期学校|summer\s*school|exchange|visiting\s*student|study\s*abroad/i;
function isNonDegreeRow(row) {
  if (degreeLevel(row?.degree)) return false;
  return NON_DEGREE_TEXT.test(String(row?.degree || "").trim()) || EXCHANGE_TEXT.test(`${row?.degree || ""} ${row?.school || ""} ${row?.major || ""} ${row?.department || ""}`);
}

// Highest degree first (the order most forms and resume extraction use), then rows that are no
// degree at all (交换); if any other row's degree is unreadable, the user's own order stands.
function educationRows(profile) {
  const saved = (profile.education || []).filter((row) => row && Object.values(row).some(Boolean));
  const rows = saved.length ? saved.map((row) => ({ ...row })) : [{
    school: profile.school || "",
    major: profile.major || "",
    degree: profile.degree || "",
    gpa: profile.gpa || "",
    start: profile.educationStart || "",
    end: profile.educationEnd || "",
  }];
  for (const row of rows) {
    const { school, department } = splitSchoolName(row.school);
    if (school) row.school = school;
    if (department && !row.department) row.department = department;
  }
  if (rows.length > 1 && rows.every((row) => degreeLevel(row.degree))) {
    rows.sort((a, b) => degreeLevel(b.degree) - degreeLevel(a.degree));
  } else if (rows.length > 1 && rows.some((row) => degreeLevel(row.degree)) && rows.every((row) => degreeLevel(row.degree) || isNonDegreeRow(row))) {
    const degrees = rows.filter((row) => degreeLevel(row.degree)).sort((a, b) => degreeLevel(b.degree) - degreeLevel(a.degree));
    const others = rows.filter((row) => !degreeLevel(row.degree));
    for (const row of others) Object.defineProperty(row, "__nonDegree", { value: true });
    // 交换 goes right after the degree it was part of (硕士 → 交换 → 本科), the way people list it
    // when the form has room for every row. A page with fewer 教育经历 slots than rows
    // (`__eduRoom`, set from the scan) gets the degrees first, so 本科 is never squeezed out.
    const month = (text) => { const d = dateParts(text); return d ? d.y * 12 + (d.m || 1) : null; };
    const room = profile.__eduRoom || 0;
    const ordered = [...degrees];
    const tail = [];
    for (const row of others) {
      const at = month(row.start);
      const host = at == null || (room && room < rows.length) ? -1 : ordered.findIndex((item) => !item.__nonDegree && month(item.start) != null && month(item.start) <= at && (month(item.end) == null || at <= month(item.end)));
      if (host < 0) { tail.push(row); continue; }
      let place = host + 1;
      while (ordered[place]?.__nonDegree) place++;
      ordered.splice(place, 0, row);
    }
    rows.splice(0, rows.length, ...ordered, ...tail);
  }
  rows[0].school = rows[0].school || splitSchoolName(profile.school).school || profile.school || "";
  rows[0].end = rows[0].end || (profile.graduationYear ? String(profile.graduationYear) : "");
  return rows.filter((row) => Object.values(row).some(Boolean));
}

function highestEducation(profile) {
  return educationRows(profile)[0] || null;
}

const DEGREE_SYNONYMS = {
  4: ["博士", "博士研究生", "博士学位", "PhD", "Doctor"],
  3: ["硕士", "硕士研究生", "研究生", "硕士学位", "Master"],
  2: ["本科", "学士", "大学本科", "本科/学士", "Bachelor"],
  1: ["大专", "专科", "高职", "Associate"],
};

// Custom dropdowns only reveal their options once opened in the page, so the
// synonyms travel with the value and fillCustomSelects tries each in turn.
function degreeAlternatives(field, value) {
  if (field.tag !== "custom-select" || !/学历|学位|degree|education/i.test(fieldHaystack(field))) return undefined;
  return DEGREE_SYNONYMS[degreeLevel(value)]?.filter((item) => item !== value);
}

// 学科门类 a major belongs to: 机械工程 / 测控技术与仪器 → 工学, 统计学 → 理学.
const DISCIPLINES = ["哲学", "经济学", "法学", "教育学", "文学", "历史学", "理学", "工学", "农学", "医学", "军事学", "管理学", "艺术学"];
function disciplineOfMajor(major) {
  const text = String(major || "");
  if (!text.trim()) return null;
  for (const [re, cats] of MAJOR_TO_CATEGORY) {
    if (!re.test(text)) continue;
    const found = cats.find((cat) => DISCIPLINES.includes(cat));
    if (found) return found;
  }
  return null;
}
const DEGREE_WORDS = { 4: "博士", 3: "硕士", 2: "学士" };
// A 学位 box (not 学历) wants the degree with its discipline: 工学硕士, 理学学士.
function isDegreeTitleField(field) {
  const bare = bareLabel(field);
  return /学位/.test(bare) && !/学历/.test(bare) && !/日期|时间|年月|证书|编号|类型|类别|授予单位|是否/.test(bare);
}
function degreeValueFor(field, row) {
  if (!row) return null;
  const level = degreeLevel(row.degree);
  const discipline = disciplineOfMajor(row.major);
  return isDegreeTitleField(field) && discipline && DEGREE_WORDS[level] ? `${discipline}${DEGREE_WORDS[level]}` : row.degree;
}

function matchDegreeOption(field, value, row = null) {
  if (!value) return null;
  const level = degreeLevel(value);
  if (field.options && level) {
    const sameLevel = field.options.filter((option) => degreeLevel(option) === level);
    const exact = sameLevel.find((option) => option === value);
    if (exact) return exact;
    // 经济学学士 … 工学学士 … 工商管理硕士 … 工学硕士: the discipline decides, never the first in the list
    // (「硕士」 is inside 「工商管理硕士」 too).
    const titled = sameLevel.filter((option) => DISCIPLINES.some((d) => String(option).startsWith(d)) || /工商管理|公共管理|工程|法律|会计|金融|翻译|教育|临床|MBA|MPA/i.test(String(option).replace(/(?:硕士|学士|博士).*$/, "")));
    if (titled.length >= 2) {
      const discipline = DISCIPLINES.find((d) => String(value).startsWith(d)) || disciplineOfMajor(row?.major);
      return discipline ? titled.find((option) => String(option).startsWith(discipline)) || null : null;
    }
    return sameLevel.find((option) => option.includes(value)) || sameLevel[0] || null;
  }
  return matchFieldOption(field, value);
}

// 「曾任职务」 of one education row: the 校园经历 posts held while there. Posts
// with no dates go to the row named in them, else to the 本科 row (where 学生会 /
// 团支书 posts usually are); a row with none gets 「无」.
function campusRolesFor(profile, rows, row) {
  const month = (value) => { const m = /(\d{4})\D{0,3}(\d{1,2})?/.exec(String(value || "")); return m ? `${m[1]}-${String(m[2] || 1).padStart(2, "0")}` : ""; };
  const campus = (profile.campus || []).filter((item) => item && (item.role || item.name));
  const home = (item) => rows.find((r) => r.school && `${item.name || ""} ${item.description || ""}`.includes(r.school))
    || rows.find((r) => degreeLevel(r.degree) === 2) || rows[rows.length - 1];
  const mine = campus.filter((item) => {
    const start = month(item.start);
    if (!start) return home(item) === row;
    const from = month(row.start);
    const to = month(row.end) || "9999-12";
    return !!from && start >= from && start <= to;
  });
  const posts = [...new Set(mine.map((item) => String(item.role || item.name).trim()).filter(Boolean))];
  return posts.length ? posts.join("、") : "无";
}

const UNTIL_NOW = /^(?:至今|今|现在|目前|在读|在职|present|now|current|ongoing)$/i;

function ageFromBirthDate(raw, now = new Date()) {
  const parts = dateParts(raw);
  if (!parts?.y) return null;
  const month = Number(parts.m) || 1, day = Number(parts.d) || 1;
  let age = now.getFullYear() - Number(parts.y);
  if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) age--;
  return age >= 14 && age <= 80 ? String(age) : null;
}

function dateParts(raw) {
  const m = /(\d{4})(?:\s*[-./年]\s*(\d{1,2}))?(?:\s*[-./月]\s*(\d{1,2}))?/.exec(String(raw || ""));
  return m ? { y: m[1], m: m[2] ? m[2].padStart(2, "0") : "", d: m[3] ? m[3].padStart(2, "0") : "" } : null;
}

// What a date field expects: its own example ("2020.09", or "09/2024" on
// English forms), a format string ("YYYY-MM-DD", "MM/YYYY"), the picker's
// own type, its input type, or its wording (选择日期 → day, 月份 → month,
// 毕业年份 → year). Unknown fields keep yyyy-MM, the profile's own format.
function dateFormatFor(field) {
  const hint = `${field.placeholder || ""} ${field.label || ""} ${field.hint || ""}`;
  // (?!\d): in "2020.09-2024.06" the "-20" is the next year, not a day.
  const sample = /\d{4}\s*([-./年])\s*\d{1,2}(?:\s*([-./月])\s*\d{1,2}(?!\d))?/.exec(hint);
  if (sample) return { precision: sample[2] ? "day" : "month", sep: sample[1], order: "ymd" };
  const monthFirst = /(?<!\d)(\d{1,2})\s*([-./])\s*(?:(\d{1,2})\s*\2\s*)?\d{4}(?!\d)/.exec(hint);
  if (monthFirst) return { precision: monthFirst[3] ? "day" : "month", sep: monthFirst[2], order: monthFirst[3] ? (Number(monthFirst[1]) > 12 ? "dmy" : "mdy") : "my" };
  const pattern = /y{4}\s*([-./年])\s*m{2}(?:\s*[-./月]\s*d{2})?/i.exec(hint);
  if (pattern) return { precision: /d{2}/i.test(pattern[0]) ? "day" : "month", sep: pattern[1], order: "ymd" };
  const reversed = /\b(mm|dd)\s*([-./])\s*(?:(mm|dd)\s*\2\s*)?y{4}\b/i.exec(hint);
  if (reversed) return { precision: reversed[3] ? "day" : "month", sep: reversed[2], order: reversed[3] ? (reversed[1].toLowerCase() === "mm" ? "mdy" : "dmy") : "my" };
  // 「YYYY」 on its own (飞书's 获奖时间) is a year picker: it turns 2023-11 down.
  if (/(?:^|[^a-z])y{4}(?![a-z])/i.test(hint)) return { precision: "year", sep: "-", order: "ymd" };
  if (/^year/.test(field.pickerType || "")) return { precision: "year", sep: "-", order: "ymd" };
  if (/^month/.test(field.pickerType || "")) return { precision: "month", sep: "-", order: "ymd" };
  if (/^(?:date|week)/.test(field.pickerType || "")) return { precision: "day", sep: "-", order: "ymd" };
  if (field.type === "date") return { precision: "day", sep: "-", order: "ymd" };
  if (field.type === "month") return { precision: "month", sep: "-", order: "ymd" };
  if (/年份|(?:^|\W)year(?:\W|$)/i.test(hint)) return { precision: "year", sep: "-", order: "ymd" };
  if (/月份|年月(?!日)|month/i.test(hint)) return { precision: "month", sep: "-", order: "ymd" };
  if (/年月日|日期|date|生日|birthday/i.test(hint)) return { precision: "day", sep: "-", order: "ymd" };
  return { precision: "month", sep: "-", order: "ymd" };
}

function formatDateForField(field, raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (UNTIL_NOW.test(value)) return "至今";
  const parts = dateParts(value);
  if (!parts) return value;
  const format = dateFormatFor(field);
  if (format.precision === "year") return parts.y;
  // A bare year can't become a month without inventing one.
  if (!parts.m) return field.type === "date" || field.type === "month" ? "" : parts.y;
  // The profile keeps yyyy-MM; a field that wants a full date gets the 1st.
  const day = parts.d || "01";
  if (format.sep === "年") return `${parts.y}年${parts.m}月${format.precision === "day" ? `${day}日` : ""}`;
  if (format.order === "my") return [parts.m, parts.y].join(format.sep);
  if (format.order === "mdy") return [parts.m, day, parts.y].join(format.sep);
  if (format.order === "dmy") return [day, parts.m, parts.y].join(format.sep);
  return [parts.y, parts.m, ...(format.precision === "day" ? [day] : [])].join(format.sep);
}

// "2021.09 - 2025.06" in one box, following the field's own example joiner.
function dateRangeValue(field, start, end) {
  if (field.type === "date" || field.type === "month") return "";
  const text = { ...field, type: "text" };
  const from = formatDateForField(text, start);
  const to = formatDateForField(text, end);
  if (!from || !to) return "";
  const joiner = /\d\s*(~|～|至|—|–|-)\s*(?:\d{4}|至今)/.exec(field.placeholder || "")?.[1];
  const separator = joiner ? (joiner === "至" ? " 至 " : ` ${joiner} `) : dateFormatFor(text).sep === "-" ? " 至 " : " - ";
  return `${from}${separator}${to}`;
}

// 具体学制 from a row's own dates: 2024-09 to 2026-06 is 2 年, 2020-09 to 2024-06 is 4 年.
const CHINESE_YEARS = ["", "一", "二", "三", "四", "五", "六", "七", "八"];
function studyYearsOption(field, row) {
  const a = dateParts(row.start), b = dateParts(row.end);
  if (!a || !b || !a.m || !b.m) return null;
  const years = Math.round(((Number(b.y) - Number(a.y)) * 12 + Number(b.m) - Number(a.m)) / 12);
  if (years < 1 || years > 8) return null;
  if (!field.options) return `${years}年`;
  const says = (option) => {
    const text = String(option).replace(/\s+/g, "");
    if (text === String(years)) return true;
    const digit = /(\d+(?:\.\d+)?)\s*年/.exec(text);
    if (digit) return Number(digit[1]) === years;
    return new RegExp(`^${CHINESE_YEARS[years]}${years === 2 ? "|^两" : ""}`).test(text) || new RegExp(`[^一二三四五六七八两]${CHINESE_YEARS[years]}年`).test(` ${text}`);
  };
  return field.options.find(says) || null;
}

function rowDateValue(field, kind, row) {
  if (kind === "range") return dateRangeValue(field, row.start, row.end);
  if (kind === "start" || kind === "end") return formatDateForField(field, row[kind]);
  return row[kind];
}

function repeatFieldValue(field, info, profile, allFields = null) {
  if (info.unmatched) {
    if (info.group === "education" && info.kind === "years" && info.pageDates) return studyYearsOption(field, info.pageDates);
    // No row abroad at all: whichever block this is, its 海外学习时长 is 无.
    if (info.group === "education" && info.kind === "abroadDuration" && educationRows(profile).length && !educationRows(profile).some((row) => /海外|留学|境外|国外|abroad|overseas/i.test(`${row.mode || ""} ${row.country || ""}`) || (row.country && !/中国|china/i.test(String(row.country))))) return matchFieldOption(field, "无");
    return null;
  }
  if (info.record) {
    const list = listKey(info.group);
    return repeatFieldValue(field, { ...info, record: null, row: 0, degreeHint: 0, pick: "" }, { ...profile, [list]: [info.record] }, allFields);
  }
  if (info.all && info.kind === "summary") {
    if (info.summaryText) return info.summaryText;
    const rows = repeatRowsFor(profile, info);
    return rows.map((_, row) => repeatFieldValue(field, { ...info, all: false, row }, profile, allFields)).filter(Boolean).join(info.group === "skill" ? "；" : "\n\n") || profile.summaries?.[info.group] || null;
  }
  if (info.group === "paper") {
    const allPapers = paperRows(profile);
    const isPatent = (item) => /专利|patent/i.test(`${item?.type || ""} ${item?.title || ""}`);
    const pool = info.pick === "patent"
      ? allPapers.filter(isPatent)
      : info.pick === "paper"
        ? allPapers.filter((item) => !isPatent(item))
        : allPapers;
    const row = pool[info.row];
    if (!row) return null;
    if (info.kind === "summary") {
      return [row.title, row.type && row.type !== "论文" ? row.type : "", row.journal, row.publishDate, row.authorOrder, row.summary].filter(Boolean).join("；") || null;
    }
    if (info.kind === "description") return row.summary || null;
    if (info.kind === "publishDate") return formatDateForField(field, row.publishDate) || null;
    if (info.kind === "journalType") {
      const meta = `${row.journal || ""} ${row.type || ""} ${row.summary || ""}`;
      const hints = /\bsci\b/i.test(meta) ? ["SCI", "SCI一区", "SCI二区", "SCI收录", "国际期刊", "核心期刊"]
        : /\bei\b/i.test(meta) ? ["EI", "EI收录", "核心期刊", "国际会议"]
          : /ccf|顶会|ieee|acm|cvpr|icra|neurips|icml|acl|aaai|conference|会议/i.test(meta) ? ["国际会议", "会议论文", "EI", "核心期刊", "其他"]
            : /cssci|cscd|北大核心|中文核心|核心/i.test(meta) ? ["中文核心", "核心期刊", "国内核心", "CSSCI", "CSCD"]
              : [];
      if (field.options?.length) {
        for (const h of hints) {
          const hit = matchFieldOption(field, h);
          if (hit) return hit;
        }
        return matchFieldOption(field, row.journal || row.type || null);
      }
      return hints[0] || row.journal || null;
    }
    if (info.kind === "type") {
      const rawType = row.type || (isPatent(row) ? "专利" : /专著|著作|book|monograph/i.test(`${row.title || ""} ${row.journal || ""}`) ? "专著" : "论文");
      if (field.options?.length) {
        const direct = matchFieldOption(field, rawType);
        if (direct) return direct;
        if (/专利/.test(rawType)) {
          const detail = `${row.type || ""} ${row.title || ""} ${row.summary || ""}`;
          for (const pType of ["发明专利", "实用新型", "外观设计"]) {
            if (detail.includes(pType.slice(0, 2))) {
              const hit = matchFieldOption(field, pType);
              if (hit) return hit;
            }
          }
          return null;
        }
      }
      return rawType;
    }
    if (info.kind === "isFirstOrCorresponding") {
      if (row.isFirstOrCorresponding != null && String(row.isFirstOrCorresponding).trim() !== "") {
        const raw = String(row.isFirstOrCorresponding).trim();
        const ans = /^(?:true|1|yes|是)$/i.test(raw) ? "是" : /^(?:false|0|no|否)$/i.test(raw) ? "否" : raw;
        return yesNoAnswer(field, ans, true) || matchFieldOption(field, ans);
      }
      const ao = String(row.authorOrder || "").trim();
      if (!ao) return null;
      const lbl = String(field.label || "");
      const allowSecond = /二|2|second/i.test(lbl);
      const hit = allowSecond
        ? /第一|一作|共一|第\s*1|第二|二作|第\s*2|独立|通讯|通信|first|second|correspond/i.test(ao)
        : /第一|一作|共一|第\s*1|独立|通讯|通信|first|correspond/i.test(ao);
      const ans = hit ? "是" : "否";
      return yesNoAnswer(field, ans, true) || matchFieldOption(field, ans);
    }
    if (info.kind === "patentNo") return matchFieldOption(field, row.patentNo || row.journal || null);
    if (info.kind === "academicLevel") return matchFieldOption(field, row.academicLevel || null);
    if (info.kind === "authorOrder") return matchFieldOption(field, row.authorOrder || null);
    return matchFieldOption(field, row[info.kind]);
  }
  if (info.group === "certification") {
    const row = certificationRows(profile)[info.row];
    if (!row) return null;
    if (info.kind === "expiryDate") return formatDateForField(field, row.expiryDate || row.validUntil) || null;
    if (info.kind === "date") return formatDateForField(field, row.date) || null;
    if (info.kind === "summary") {
      return [row.name, row.issuer, row.date, row.score, row.number ? `证书编号：${row.number}` : "", row.description].filter(Boolean).join("；") || null;
    }
    if (info.kind === "description") {
      return row.description || [row.issuer, row.score, row.number ? `编号：${row.number}` : ""].filter(Boolean).join("；") || null;
    }
    if (info.kind === "type") {
      if (row.category) {
        const direct = field.options?.length ? matchFieldOption(field, row.category) : row.category;
        if (direct) return direct;
      }
      const text = `${row.category || ""} ${row.name || ""} ${row.issuer || ""}`;
      const cats = /计算机|软件|软考|aws|azure|gcp|linux|rhce|ccna|pmp|信息系统|程序员|网络工程师|数据库|python|java/i.test(text)
        ? ["计算机", "信息技术", "IT", "计算机类", "专业技能"]
        : /会计|cpa|cfa|frm|证券|基金|银行|期货|税务|审计|经济师|金融|精算/i.test(text)
          ? ["金融", "财会", "财务", "会计", "经济"]
          : /教师|法律|司法|医师|执业|注册|建造|造价|安全工程师|人力资源|心理咨询/i.test(text)
            ? ["职业资格", "执业资格", "专业资格", "资格证书"]
            : ["其他", "其它"];
      if (field.options?.length) return field.options.find((opt) => cats.some((c) => String(opt).toLowerCase().includes(c.toLowerCase()))) || null;
      return cats[0] === "其他" ? null : cats[0];
    }
    return matchFieldOption(field, row[info.kind]);
  }
  if (info.group === "language") {
    const rows = languageRows(profile);
    // "雅思成绩" takes the 雅思 row whatever its position; none saved, nothing.
    const row = info.exam ? rows.find((item) => examKey(item.name) === info.exam) : rows[info.row];
    if (!row) return null;
    if (info.kind === "summary") return rows.map((item) => [item.name, item.score].filter(Boolean).join(" ")).join("；");
    if (info.kind === "date") return formatDateForField(field, row.date) || null;
    if (info.kind === "score") {
      if (field.options) return matchFieldOption(field, row.score);
      if (!row.score) return null;
      // A lone 「英语成绩」 outside a 语言 block, for a 雅思 / 托福 score: 「6」 alone means nothing.
      const bareScore = info.exam || sectionGroup(field.section || "") === "language" || !/英语|外语|english/i.test(bareLabel(field)) || /cet|[四六八]级|专[四八]|tem/i.test(row.name || "");
      return bareScore ? row.score : `${row.name} ${row.score}`.trim();
    }
    if (info.kind === "language") {
      const language = row.language || (examKey(row.name) && examKey(row.name) !== "jlpt" ? "英语" : "");
      if (!language) return null;
      if (field.options) return field.options.find((option) => option === language) || field.options.find((option) => option.includes(language) || (/英语/.test(language) && /^english$/i.test(option))) || null;
      return /[㐀-鿿]/.test(field.label || "") || !/英语/.test(language) ? language : "English";
    }
    if (info.kind === "level") {
      const lbl = String(field.label || "");
      const explicitLevel = /听说|口语|听力/.test(lbl) && row.listeningSpeaking
        ? row.listeningSpeaking
        : /读写|书面|阅读|写作/.test(lbl) && row.readingWriting
          ? row.readingWriting
          : row.proficiency || null;
      return skillLevelOption(field, explicitLevel || ["一般", "良好", "熟练"][languageLevelRank(row)]);
    }
    if (field.options) return englishValue({ ...field, label: "等级", placeholder: "", section: "" }, row.certificateName || row.name);
    // A 等级 / 水平 text box takes the level with its score ("CET-6 560"); 考试 / 证书名称 just the name.
    return /等级|水平|level|考试成绩|考试情况/i.test(fieldHaystack(field)) ? [row.certificateName || row.name, row.score].filter(Boolean).join(" ") : (row.certificateName || row.name);
  }
  if (info.group === "skill") {
    const rawSkills = Array.isArray(profile.skills) ? profile.skills : [];
    const catMatch = /^(name|level):(office|ai|design)$/.exec(info.kind);
    if (catMatch) {
      const [, baseKind, cat] = catMatch;
      const pattern = SKILL_CATEGORY_PATTERNS[cat];
      const matched = rawSkills.filter((item) => {
        const text = typeof item === "string" ? item : `${item?.name || ""} ${item?.category || ""} ${item?.description || ""}`;
        return pattern && pattern.test(text);
      });
      if (!matched.length) return null;
      // Only fill the first row of that category (e.g. "可填写多个" joins all matching tools), leave extra rows blank.
      if (info.row > 0) return null;
      if (baseKind === "name") {
        const names = matched.map((item) => (typeof item === "string" ? item : item?.name || "")).filter(Boolean);
        return names.length ? names.join("、") : null;
      }
      const levels = matched.map((item) => (typeof item === "string" ? "" : item?.level || "")).filter(Boolean);
      const bestLevel = levels.sort((a, b) => skillLevelRank(b) - skillLevelRank(a))[0];
      return bestLevel ? skillLevelOption(field, bestLevel) : null;
    }
    // 「编程语言名称」 (中兴) takes the saved skills that are programming languages, in their order.
    const programming = PROGRAMMING.test(`${field.label || ""} ${field.section || ""}`);
    const pool = programming ? rawSkills.filter((item) => PROGRAMMING_LANGUAGE.test(typeof item === "string" ? item : item?.name || "")) : rawSkills;
    const row = pool[info.row];
    if (!row) return null;
    if (typeof row === "string") return info.kind === "name" || info.kind === "summary" ? row : null;
    if (info.kind === "summary") return [row.name, row.level && `（${row.level}）`, row.description && `：${row.description}`].filter(Boolean).join("");
    if (info.kind === "level") return skillLevelOption(field, row.level);
    return matchFieldOption(field, row[info.kind]);
  }
  if (info.group === "award") {
    const normalizedAwards = (profile.awards || []).map((item) => (typeof item === "string" ? { name: item } : item)).filter((item) => item && (item.name || item.description));
    let pool = [];
    if (info.pick === "certificate") {
      if (Array.isArray(profile.certificates)) pool = profile.certificates.map((item) => (typeof item === "string" ? { name: item } : item)).filter(Boolean);
      else if (typeof profile.certificates === "string" && profile.certificates.trim()) {
        pool = profile.certificates.split(/[\n；;、,，]+/).map((s) => s.trim()).filter(Boolean).map((name) => ({ name }));
      }
      if (!pool.length) pool = normalizedAwards.filter((item) => CERT_AWARD.test(item?.name || ""));
    } else {
      pool = normalizedAwards.filter((item) => !info.pick || (info.pick === "scholarship" ? SCHOLARSHIP_AWARD : HONOR_AWARD).test(item?.name || ""));
    }
    const award = pool[info.row];
    if (!award) return null;
    const isGradeBox = info.kind === "level" && /等级|奖等|名次|grade/i.test(fieldHaystack(field)) && !/级别|奖级/.test(field.label || "");
    const awardGrade = () => {
      if (award.grade) return award.grade;
      const m = /(特等奖|一等奖|二等奖|三等奖|金奖|银奖|铜奖|优秀奖|优胜奖|一等|二等|三等|第[一二三四五六七八九十\d]+名)/.exec(String(award.name || ""));
      return m ? m[1] : (award.level || null);
    };
    if (info.kind === "type") {
      const name = String(award.name || "");
      const kinds = SCHOLARSHIP_AWARD.test(name) ? ["奖学金"]
        : /竞赛|比赛|大赛|挑战杯|建模|杯|competition|contest/i.test(name) ? ["竞赛", "比赛", "学科竞赛", "竞赛获奖"]
          : /优秀|三好|标兵|先进|称号|荣誉|团员|干部/.test(name) ? ["荣誉称号", "荣誉", "评优", "称号"]
            : ["其他", "其它"];
      if (!field.options) return kinds[0];
      return field.options.find((option) => kinds.some((k) => String(option).includes(k))) || null;
    }
    const value = info.kind === "date" ? formatDateForField(field, award.date)
      : isGradeBox ? awardGrade()
      : info.kind === "summary" ? [award.name, award.level, award.issuer, award.date, award.description].filter(Boolean).join("；")
      // 北森 asks 「获奖描述」 for every award; most saved awards have only a name. Say what is known, nothing more.
      : info.kind === "description" && !String(award.description || "").trim() && !field.options?.length ? awardSentence(award)
      : award[info.kind];
    return matchFieldOption(field, value);
  }
  if (info.group === "campus") {
    const row = profile.campus?.[info.row];
    if (!row) return null;
    const value = ["start", "end", "range"].includes(info.kind) ? rowDateValue(field, info.kind, row) : info.kind === "summary"
      ? [row.name, row.role, row.level, [row.start, row.end].filter(Boolean).join(" 至 "), row.description].filter(Boolean).join("；")
      : row[info.kind];
    return matchFieldOption(field, value);
  }
  if (info.group === "project") {
    const project = profile.projects?.[info.row];
    if (!project) return null;
    const rawVal = info.kind === "summary"
      ? [project.name, project.role, project.description, project.responsibilities, project.outcome].filter(Boolean).join("；")
      : info.kind === "responsibilities" && !project.responsibilities && info.fallbackDescription
        ? project.description
        : info.kind === "outcome"
          ? (project.outcome || project.responsibilities || null)
          : project[info.kind];
    const value = ["start", "end", "range"].includes(info.kind) ? rowDateValue(field, info.kind, project) : rawVal;
    return matchFieldOption(field, value);
  }
  if (info.group === "experience") {
    const experience = experienceRows(profile, info.pick)[info.row];
    if (!experience) return null;
    if (info.kind === "city") return matchFieldOption(field, experience.city || experience.location || null);
    if (info.kind === "jobType") {
      const text = `${field.section || ""} ${experience.company || ""} ${experience.role || ""} ${experience.description || ""}`;
      return matchFieldOption(field, /实习|intern/i.test(text) ? "实习" : "全职");
    }
    return matchFieldOption(field, info.kind === "summary" ? [experience.company, experience.role, [experience.start, experience.end].filter(Boolean).join(" 至 "), experience.description].filter(Boolean).join("；") : rowDateValue(field, info.kind, experience));
  }
  const rows = educationRows(profile);
  // "本科院校" must never receive the 硕士 row just because it came first.
  const named = namedEducationRow(rows, info);
  const row = named === undefined ? rows[info.row] : named;
  if (!row) return null;
  if (info.kind === "summary") return [row.school, row.degree, row.major, [row.start, row.end].filter(Boolean).join(" 至 "), row.gpa && `GPA ${row.gpa}`].filter(Boolean).join("；");
  if (info.kind === "years") return (row.duration ? matchFieldOption(field, row.duration) : null) || studyYearsOption(field, row) || (info.pageDates ? studyYearsOption(field, info.pageDates) : null);
  // The school one studies at now: 网申资料's 所在校区 belongs to the latest row only.
  if (info.kind === "campusZone") return row === rows[0] ? matchFieldOption(field, row.campusZone || profile.campusZone || null) : null;
  if (info.kind === "masterType") return degreeLevel(row.degree) === degreeLevel("硕士") ? matchFieldOption(field, row.degreeType || profile.masterType || null) : null;
  if (info.kind === "advisor") return row.advisor || null;
  if (info.kind === "courses") return row.courses || null;
  if (info.kind === "degreeStatus") return matchFieldOption(field, row.degreeStatus || null);
  if (info.kind === "isExchange") return row.isExchange != null ? (yesNoAnswer(field, String(row.isExchange), true) || matchFieldOption(field, String(row.isExchange))) : null;
  if (info.kind === "abroadDuration") {
    if (row.overseasDuration) return matchFieldOption(field, row.overseasDuration);
    const abroad = /海外|留学|境外|国外|abroad|overseas/i.test(`${row.mode || row.studyMode || ""} ${row.country || ""}`) || (row.country && !/中国|china/i.test(String(row.country)));
    return abroad ? null : matchFieldOption(field, "无");
  }
  if (info.kind === "mode") return studyFormValue(field, row.studyMode && !row.mode ? { ...row, mode: row.studyMode } : row);
  if (info.kind === "country") return schoolCountryValue(field, row);
  if (info.kind === "location") return matchFieldOption(field, row.schoolCity || row.location || row.city || schoolPlace(row.school));
  if (info.kind === "tier") {
    const tier = schoolTier(row.school);
    if (!tier || tier === "其他") return null;
    if (!field.options?.length) return tier;
    for (const item of [tier, ...(SCHOOL_TIER_SYNONYMS[tier] || [])]) {
      const hit = matchFieldOption(field, item);
      if (hit) return hit;
    }
    return null;
  }
  if (info.kind === "tierYes") {
    const asked = tierAsked(bareLabel(field));
    const answer = (school) => {
      const tier = schoolTier(school);
      if (!tier) return null;
      if (asked.includes(tier)) return "是";
      // 双一流 is longer than the list kept here: a Chinese school missing from it is unknown.
      return tier === "其他" && asked.includes("双一流") ? null : "否";
    };
    // 「是否985」 naming no row asks of the applicant: answered only when every school gives the same answer.
    const ofAll = info.loose && named === undefined && !/最高/.test(bareLabel(field));
    const answers = ofAll ? [...new Set(rows.filter((item) => item.school).map((item) => answer(item.school)))] : [answer(row.school)];
    if (answers.length !== 1 || !answers[0]) return null;
    return yesNoAnswer(field, answers[0], true) || matchFieldOption(field, answers[0]);
  }
  if (info.kind === "department") return matchFieldOption(field, row.department || row.college || null);
  if (info.kind === "firstDegree") {
    const lv = degreeLevel(row.degree);
    if (!lv) return null;
    const levels = rows.map((item) => degreeLevel(item.degree)).filter(Boolean);
    if (!levels.length) return null;
    const lowest = Math.min(...levels);
    const ans = lv === lowest && (lv === 1 || lv === 2) ? "是" : lv > lowest ? "否" : null;
    return ans ? (yesNoAnswer(field, ans, true) || matchFieldOption(field, ans)) : null;
  }
  if (info.kind === "isUpgrade") {
    const text = `${row.school || ""} ${row.degree || ""} ${row.major || ""} ${row.studyMode || ""} ${profile.studyMode || ""}`;
    if (/专升本|专科起点/.test(text)) {
      return yesNoAnswer(field, "是", true) || matchFieldOption(field, "是");
    }
    const hasJuniorCollege = rows.some((item) => degreeLevel(item.degree) === 1);
    if (hasJuniorCollege) return null;
    return yesNoAnswer(field, "否", true) || matchFieldOption(field, "否");
  }
  if (info.kind === "highest") {
    const lv = degreeLevel(row.degree);
    const levels = rows.map((item) => degreeLevel(item.degree)).filter(Boolean);
    if (!lv || !levels.length) return null;
    const ans = lv === Math.max(...levels) ? "是" : "否";
    return yesNoAnswer(field, ans, true) || matchFieldOption(field, ans);
  }
  if (info.kind === "gpa") {
    const adaptedGpa = deriveGpaForField(field, row.gpa, row.rank || profile.rank, allFields, row.gpaScale);
    return matchFieldOption(field, adaptedGpa);
  }
  if (info.kind === "thesis") {
    // 仅填充最高学历行（row 0），避免将硕士论文误填到本科教育经历。
    return info.row === 0 ? (profile.thesis || paperRows(profile)[0]?.title || null) : null;
  }
  if (info.kind === "roles") return row.schoolRole || campusRolesFor(profile, rows, row);
  return info.kind === "degree" ? matchDegreeOption(field, degreeValueFor(field, row), row) : matchFieldOption(field, rowDateValue(field, info.kind, row));
}

const NO_REFERRAL = /^(?:无|否|没有|无推荐|非内推|自主投递|自主申请|none|no)$/i;

// A saved rank as a top percentage: "前15%", "top 15%", "3/40" (3rd of 40).
function rankPercent(rank) {
  const text = String(rank || "").replace(/\s+/g, "");
  const percent = /(\d+(?:\.\d+)?)%/.exec(text);
  if (percent) return Number(percent[1]);
  const place = /^(?:第|前)?(\d+)(?:名)?[/／](\d+)(?:人|名)?$/.exec(text);
  if (place && Number(place[2]) > 0) return (Number(place[1]) / Number(place[2])) * 100;
  return null;
}

// 飞书招聘's 成绩排名 offers 前 5% / 前 10% / 前 20% / 前 30% / 其他.
function rankBucketOption(options, rank) {
  const percent = rankPercent(rank);
  if (percent == null) return null;
  const buckets = options.map((option) => ({ option, top: /(?:前|top)\s*(\d+(?:\.\d+)?)\s*%/i.exec(String(option))?.[1] })).filter((item) => item.top).map((item) => ({ ...item, top: Number(item.top) })).sort((a, b) => a.top - b.top);
  if (!buckets.length) return null;
  return buckets.find((item) => percent <= item.top)?.option || options.find((option) => /^(?:其他|其它|other)$/i.test(String(option).trim())) || null;
}

// 了解 < 熟悉 < 熟练 < 精通, with each portal's own words for the four steps.
const SKILL_LEVELS = [
  ["了解", "一般", "入门", "初级", "基础", "basic", "beginner"],
  ["熟悉", "良好", "中级", "较熟练", "日常会话", "日常交流", "intermediate", "good"],
  ["熟练", "掌握", "较好", "商务会话", "商务交流", "工作语言", "流利", "advanced", "proficient"],
  ["精通", "专家", "高级", "母语", "expert", "master", "fluent", "native"],
];

// A language row's level step from its exam: 雅思 7 / 六级 550 / 专八 → 熟练,
// a pass → 良好, a low score → 一般. Never 精通 — that is the applicant's call.
function languageLevelRank(row) {
  const key = examKey(row.name);
  const score = Number.parseFloat(row.score);
  const known = Number.isFinite(score);
  const strong = { ielts: 7, toefl: 100, cet6: 550, toeic: 850 }[key];
  const pass = { ielts: 5.5, toefl: 80, cet6: 425, cet4: 425, toeic: 600 }[key];
  if (key === "tem8" || (strong && known && score >= strong)) return 2;
  if (pass && known && score < pass) return 0;
  return 1;
}

// The longest word decides: "较熟练" is a step below "熟练".
function skillLevelRank(text) {
  const value = String(text || "").toLowerCase();
  let best = { rank: -1, length: 0 };
  SKILL_LEVELS.forEach((words, rank) => { for (const word of words) if (value.includes(word) && word.length > best.length) best = { rank, length: word.length }; });
  return best.rank;
}

/** Words to try in a dropdown for a saved level: the same step first, then the nearest. */
function skillLevelAlternatives(level) {
  const rank = skillLevelRank(level);
  if (rank < 0) return [];
  return [...SKILL_LEVELS[rank], ...(SKILL_LEVELS[rank + 1] || []), ...(SKILL_LEVELS[rank - 1] || [])].filter((word) => word !== level);
}

function skillLevelOption(field, level) {
  if (!level) return null;
  if (!field.options) return level;
  const direct = matchFieldOption(field, level);
  if (direct) return direct;
  const rank = skillLevelRank(level);
  if (rank < 0) return null;
  const ranked = field.options.map((option) => ({ option, rank: skillLevelRank(option) })).filter((item) => item.rank >= 0).sort((a, b) => Math.abs(a.rank - rank) - Math.abs(b.rank - rank) || b.rank - a.rank);
  // 一样近时往上取：六级在「入门 / 熟练 / 精通」里是熟练，不是入门。
  return ranked[0]?.option || null;
}

function stableMemoryHash(value) {
  let hash = 14695981039346656037n;
  for (const char of value) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0))) * 1099511628211n);
  return hash.toString(16);
}

function rowsForGroup(profile, group, includeLibrary = false) {
  const list = listKey(group);
  const rows = group === "education" ? educationRows(profile)
    : group === "language" ? languageRows(profile)
      : group === "paper" ? paperRows(profile)
        : group === "certification" ? certificationRows(profile)
          : [...(profile[list] || [])];
  if (includeLibrary) for (const entry of profile.library || []) {
    if (entry.category !== group || entry.content.text) continue;
    for (const [index, content] of [entry.content, ...(entry.alternatives || []).map((item) => item.content)].entries()) {
      const row = { ...content };
      Object.defineProperty(row, "__memoryRef", { value: `row:${group}:memory:${entry.id}:${stableMemoryHash(JSON.stringify(Object.entries(content).sort(([a], [b]) => a.localeCompare(b))))}` });
      Object.defineProperty(row, "__memoryLabel", { value: index ? `资料库 · 其他版本 ${index}` : "资料库 · 默认版" });
      rows.push(row);
    }
  }
  return rows;
}

// 学术论文 / 专著 / 专利 rows；新数组为空时兼容回退到旧单条毕业论文 thesis。
function paperRows(profile) {
  const saved = (profile?.papers || []).filter((row) => row && (row.title || row.journal || row.summary));
  if (saved.length) return saved.map((row) => ({ ...row }));
  const legacyThesis = String(profile?.thesis || "").trim();
  if (legacyThesis && !/^(?:无|暂无|没有|none|n\/a)$/i.test(legacyThesis)) {
    return [{ title: legacyThesis, type: "论文", journal: "", publishDate: "", authorOrder: "", summary: "" }];
  }
  return [];
}

// 技能 / 资格证书 rows；优先读取新数组 certifications，为空时依次回退到旧数组/文本 certificates 与获奖中的证书条目。
function certificationRows(profile) {
  const saved = (profile?.certifications || []).filter((row) => row && (row.name || row.issuer || row.number || row.score));
  if (saved.length) return saved.map((row) => ({ ...row }));
  if (Array.isArray(profile?.certificates) && profile.certificates.length) {
    return profile.certificates.filter((row) => row && (row.name || row.description || row.issuer)).map((row) => ({ ...row }));
  }
  if (typeof profile?.certificates === "string" && profile.certificates.trim() && !/^(?:无|暂无|没有|none|n\/a)$/i.test(profile.certificates.trim())) {
    return profile.certificates
      .split(/[\n；;、,，]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name, issuer: "", date: "", score: "", number: "" }));
  }
  return (profile?.awards || [])
    .filter((item) => CERT_AWARD.test(item?.name || ""))
    .map((item) => ({ name: item.name, issuer: item.issuer || "", date: item.date || "", score: item.level || "", number: "", description: item.description || "" }));
}

// 语言成绩 rows; with none saved, the single 英语水平 text read as exams ("CET-6 580，雅思 7.0").
function languageRows(profile) {
  const saved = (profile.languages || []).filter((row) => row && row.name);
  if (saved.length) return saved.map((row) => ({ ...row }));
  return String(profile.english || "").split(/[，,；;、\/]|\s{2,}/).map((part) => part.trim()).filter(Boolean).map((part) => {
    const score = /(?:^|[\s：:])(\d{1,3}(?:\.\d)?)\s*分?$/.exec(part);
    const name = (score ? part.slice(0, score.index) : part).replace(/[：:\s]+$/, "").trim();
    return examKey(name) ? { name, language: "", score: score ? score[1] : "", date: "" } : null;
  }).filter(Boolean);
}

function recordReference(group, row) {
  if (row.__memoryRef) return row.__memoryRef;
  const raw = `row:${group}:${encodeURIComponent(JSON.stringify([row.school || row.company || row.title || row.name || "", row.role || row.degree || row.level || row.journal || "", row.start || row.date || row.publishDate || "", row.end || row.issuer || row.authorOrder || ""]))}`;
  return raw.length <= 96 ? raw : `row:${group}:h:${stableMemoryHash(raw)}`;
}

/** One source per DOM block, aligned with existing names/dates instead of
 * blindly filling remaining fields from the first saved experience. */
// Portals where each 经历 must be saved before 「添加」 offers the next one
// show the saved ones as plain text cards, with one empty form below. Which
// saved records are already on the page as such a card: its name (school /
// company / project) plus its role, major or start month in the page text.
function normalizedPageText(text) {
  return String(text || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

// The same for any module taken one entry at a time (语言、证书、技能、
// 校园活动…): the value about to go into the empty form is already in one of
// the entries saved above it. A name-like value decides; with none, all must.
const ENTRY_IDENTITY = /名称|名字|标题|活动|社团|组织|证书|语种|语言|技能|课程|学校|院校|公司|单位|项目|奖|职位|岗位|name|title|language|skill|certific/i;
const ENTRY_DETAIL = /时间|日期|年月|描述|内容|介绍|职责|角色|职务|等级|级别|程度|分数|成绩|说明|time|date|description|level|score/i;

function savedEntryHas(entries, value) {
  const key = normalizedPageText(value).slice(0, 40);
  return key.length >= 2 && entries.some((entry) => normalizedPageText(entry).includes(key));
}

function repeatsSavedEntry(entries, items) {
  const distinct = items.filter((item) => normalizedPageText(item.value).length >= 2);
  if (!distinct.length) return false;
  const identity = distinct.filter((item) => ENTRY_IDENTITY.test(item.label || "") && !ENTRY_DETAIL.test(item.label || ""));
  return identity.length ? identity.some((item) => savedEntryHas(entries, item.value)) : distinct.every((item) => savedEntryHas(entries, item.value));
}

function savedRecordsOnPage(profile, pageText) {
  const saved = new Map();
  const text = normalizedPageText(pageText);
  if (!text) return saved;
  const has = (value) => {
    const key = normalizedPageText(value);
    return key.length >= 2 && text.includes(key);
  };
  const month = (value) => {
    const match = /(\d{4})\D{0,3}(\d{1,2})/.exec(String(value || ""));
    return match ? `${match[1]}${match[2].padStart(2, "0")}` : "";
  };
  for (const group of ["education", "experience", "project", "award", "campus", "skill", "language", "paper", "certification"]) {
    const rows = rowsForGroup(profile, group);
    const found = new Set();
    rows.forEach((row, index) => {
      const name = group === "education" ? row.school : group === "experience" ? row.company : group === "paper" ? row.title : row.name;
      if (!name || !has(name)) return;
      const second = [row.major, row.role, row.level, row.degree, row.category, row.score, row.journal, row.issuer, row.authorOrder, row.number].filter(Boolean).some(has) || [row.start, row.date, row.publishDate].map(month).some((value) => value && text.includes(value));
      if (second) found.add(index);
    });
    // The same school twice (本科 + 硕士 at one university) cannot be told apart
    // by name; only trust the text when it is not ambiguous.
    const names = rows.map((row) => normalizedPageText(group === "education" ? row.school : group === "experience" ? row.company : group === "paper" ? row.title : row.name));
    for (const index of [...found]) if (names.filter((name) => name === names[index]).length > 1 && !(normalizedPageText(rows[index].major || rows[index].role || rows[index].journal || rows[index].issuer || "") && has(rows[index].major || rows[index].role || rows[index].journal || rows[index].issuer))) found.delete(index);
    if (found.size) saved.set(group, found);
  }
  return saved;
}

// `savedGroups`: modules this run just saved an entry of. Their cards count
// even with the form gone (a pop-up closes once its entry is saved).
// A box inside a 实习 / 工作经历 list: not Moka's 「工作经验」 dropdown (在校生 / 应届毕业生) in 个人信息,
// whose own label is all the section it has.
function inExperienceList(field) {
  const section = String(field.section || "").replace(/[\s*＊:：]/g, "");
  return sectionGroup(field.section || "") === "experience" && !isWorkYearsChoice(field) && section !== String(field.label || "").replace(/[\s*＊:：]/g, "");
}

// A page with a 实习经历 module and a 工作经历 module of its own: the two count their rows apart.
function markExperienceSplit(fields, rowIndexes) {
  const picks = new Set((fields || []).filter(inExperienceList).map((field) => experienceSectionPick(field.section)).filter(Boolean));
  if (picks.has("intern") && picks.has("work")) rowIndexes.set("__expSplit", 1);
}

function classifyRepeatBlocks(fields, profile, pageText = "", savedGroups = []) {
  const rowIndexes = new Map(), repeats = new Map(), blocks = new Map();
  markExperienceSplit(fields, rowIndexes);
  for (const field of fields) {
    const info = resolveRepeatField(field, rowIndexes);
    if (!info) continue;
    repeats.set(field.id, info);
    if (!blocks.has(info.blockKey)) blocks.set(info.blockKey, { id: info.blockKey, group: info.group, row: info.row, fields: [], ...(info.pick && info.group === "experience" ? { pick: info.pick } : {}) });
    blocks.get(info.blockKey).fields.push(field);
  }
  // How many 教育经历 slots the page has: an exchange row only gets one when every row fits.
  const eduRoom = [...blocks.values()].filter((block) => block.group === "education").length;
  if (profile && typeof profile === "object") Object.defineProperty(profile, "__eduRoom", { value: eduRoom, writable: true, configurable: true });
  // 只有当同一页面/模块里同时区分了「论文」和「专利」两套子字段（如三一重工）时才按 pick 过滤；
  // 通用「论文/专著」列表里每一行同时承载论文和专利，不按字段文案里的「论文简介/所属期刊」过滤掉专利行。
  const paperPicks = new Set([...repeats.values()].filter((info) => info.group === "paper" && info.pick).map((info) => info.pick));
  if (!(paperPicks.has("paper") && paperPicks.has("patent"))) {
    // 只问专利的框（「专利」模块、「专利名称」）不在通用列表里：论文和毕业论文都不是专利，这个区分要留着。
    const patentOnly = (text) => /专利|patent/i.test(text || "") && !/论文|专著|著作|成果|期刊|刊物|paper|publication|journal|research/i.test(text || "");
    for (const field of fields) {
      const info = repeats.get(field.id);
      if (info?.group !== "paper" || !info.pick) continue;
      const section = field.section || "";
      if (info.pick === "patent" && (patentOnly(section) || (patentOnly(field.label) && !/论文|专著|著作|成果|期刊|刊物|paper|publication|journal|research/i.test(section)))) continue;
      info.pick = "";
    }
  }
  const reserved = new Map();
  const deferredAmbiguous = [];
  for (const block of blocks.values()) {
    const rows = repeatRowsFor(profile, block);
    const known = block.fields.filter((field) => field.hasValue && field.currentValue && ["name", "title", "company", "school", "major", "role", "degree", "journal", "issuer", "number", "start", "end", "date", "publishDate"].includes(repeats.get(field.id).kind));
    if (!known.length) continue;
    const normalized = (value) => String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
    const cleanOrg = (value) => normalized(value).replace(/(?:科技|信息|网络|技术|软件|电子|数据)?(?:有限)?(?:责任)?公司|股份有限公司|集团|（[^）]*）|\([^)]*\)/g, "");
    // 学士 on the page for 本科 in 网申资料, 2020.09 for 2020-09: the same fact.
    const same = (field, value) => {
      if (!value) return false;
      if (normalized(value) === normalized(field.currentValue)) return true;
      const kind = repeats.get(field.id).kind;
      if (kind === "degree") return !!degreeLevel(value) && degreeLevel(value) === degreeLevel(field.currentValue);
      if (["school", "company"].includes(kind)) {
        const a = cleanOrg(value), b = cleanOrg(field.currentValue);
        const ratio = a && b ? Math.min(a.length, b.length) / Math.max(a.length, b.length) : 0;
        if (a && b && (a === b || (a.length >= 4 && b.length >= 4 && ratio >= 0.6 && (a.includes(b) || b.includes(a))))) return true;
      }
      if (kind === "major") {
        const a = normalized(value), b = normalized(field.currentValue);
        if (a && b && a === b) return true;
        const sem = getSemantics();
        const ratio = a && b ? Math.min(a.length, b.length) / Math.max(a.length, b.length) : 0;
        if (a && b && a.length >= 3 && b.length >= 3 && !(sem?.hasNegationMismatch?.(a, b)) && ((ratio >= 0.75 && (a.includes(b) || b.includes(a))) || (sem?.textSimilarity && sem.textSimilarity(a, b) >= 0.85))) return true;
      }
      if (["start", "end", "date", "publishDate"].includes(kind)) {
        const a = dateParts(value), b = dateParts(field.currentValue);
        return !!a && !!b && a.y === b.y && (a.m || "") === (b.m || "");
      }
      return false;
    };
    const scored = rows.map((row, index) => ({ row, index, misses: known.filter((field) => !same(field, repeatFieldValue(field, { ...repeats.get(field.id), row: index, degreeHint: 0 }, profile))) }));
    let candidates = scored.filter(({ misses }) => !misses.length);
    // A page that read the résumé itself (飞书 parses the upload) can get one fact
    // wrong: the row its school and dates point to is still this block's row, and
    // the odd one out is reported, never overwritten.
    if (!candidates.length && known.length >= 3) {
      const near = scored.filter(({ misses }) => misses.length === 1 && !["school", "company", "name", "title"].includes(repeats.get(misses[0].id).kind));
      if (near.length === 1) {
        candidates = near;
        const [field] = near[0].misses;
        const wanted = repeatFieldValue(field, { ...repeats.get(field.id), row: near[0].index, degreeHint: 0 }, profile);
        block.conflict = `「${displayLabel(field)}」（页面：${String(field.currentValue).slice(0, 20)}，资料：${String(wanted).slice(0, 20)}）`;
      }
    }
    if (candidates.length === 1) {
      block.unmatched = false;
      block.row = candidates[0].index;
      if (!reserved.has(listOf(block))) reserved.set(listOf(block), new Set());
      reserved.get(listOf(block)).add(block.row);
      block.anchored = true;
    } else if (candidates.length > 1) {
      deferredAmbiguous.push({ block, candidates });
    } else {
      block.unmatched = true;
      block.anchored = true;
    }
  }
  // When multiple education/experience rows share the same school/company (e.g., Bachelor + Master
  // at the same university), disambiguate sequentially across page blocks by unused row index / degree order.
  for (const { block, candidates } of deferredAmbiguous) {
    if (!reserved.has(listOf(block))) reserved.set(listOf(block), new Set());
    const used = reserved.get(listOf(block));
    const unused = candidates.filter((c) => !used.has(c.index));
    const blockDegreeHint = block.fields.map((f) => repeats.get(f.id)?.degreeHint || 0).find(Boolean) || 0;
    const picked = (blockDegreeHint ? unused.find((c) => degreeLevel(c.row?.degree) === blockDegreeHint) : null) || unused[0] || null;
    if (picked) {
      block.unmatched = false;
      block.row = picked.index;
      used.add(picked.index);
    } else {
      block.unmatched = true;
    }
    block.anchored = true;
  }
  // Records already saved as cards on the page are taken too, so the empty
  // form below them gets the next one instead of the first one again.
  const savedOnPage = savedRecordsOnPage(profile, pageText);
  for (const [group, indexes] of savedOnPage) {
    // Only for a group whose fields are on the page, and never a record an
    // input block on the page already holds (it is that block's text).
    const held = reserved.get(group) || new Set();
    const cards = [...indexes].filter((index) => !held.has(index));
    if (!cards.length || !(savedGroups.includes(group) || [...blocks.values()].some((block) => block.group === group))) continue;
    rowIndexes.set(`${group}:saved`, cards.length);
    reserved.set(group, new Set([...held, ...cards]));
  }
  // Unanchored blocks keep their row unless an anchored block took it.
  // Blocks sharing a nominal row share the record: one 教育 block whose
  // fields straddle two table rows is still one block, not two.
  const remapped = new Map();
  for (const block of blocks.values()) {
    if (!block.anchored) {
      const key = `${listOf(block)}:${block.row}`;
      if (!remapped.has(key)) {
        const used = reserved.get(listOf(block)) || new Set();
        const rows = repeatRowsFor(profile, block);
        let row = block.row;
        // Past the last record because earlier blocks the page already filled
        // with something else used up the count (埃夫特: 工作经历 ×2 parsed from
        // the résumé, then an empty 实习经历): the first record nobody holds.
        if (used.has(row) || row >= rows.length) row = rows.findIndex((_, index) => !used.has(index));
        if (row >= 0) { used.add(row); reserved.set(listOf(block), used); }
        // Every record is already saved on the page: nothing left for this
        // empty form (filling the first one again would duplicate it).
        else if (rowIndexes.get(`${block.group}:saved`)) row = rows.length;
        remapped.set(key, row >= 0 ? row : block.row);
      }
      block.row = remapped.get(key);
    }
    const groupBlocks = [...blocks.values()].filter((other) => other.group === block.group);
    // 就读时间 already shown in this block (2020.09 / 2024-06 …): first and last date.
    const pageDates = block.group !== "education" ? null : (() => {
      const dates = [];
      for (const other of block.fields) {
        if (!["start", "end", "range"].includes(repeats.get(other.id)?.kind) || !other.hasValue) continue;
        for (const m of String(other.currentValue || "").matchAll(/((?:19|20)\d{2})\s*[-./年]\s*(\d{1,2})/g)) dates.push(`${m[1]}-${m[2].padStart(2, "0")}`);
      }
      dates.sort();
      return dates.length >= 2 && dates[0] !== dates[dates.length - 1] ? { start: dates[0], end: dates[dates.length - 1] } : null;
    })();
    for (const field of block.fields) {
      const info = repeats.get(field.id);
      info.row = block.row; info.unmatched = block.unmatched;
      if (pageDates && info.kind === "years") info.pageDates = pageDates;
      info.all = info.kind === "summary" && (info.foreign || (groupBlocks.length === 1 && block.fields.length === 1));
      const summaryMapping = info.all && (profile.mappings || []).find((item) => item.fieldKey === field.mappingKey && (item.ref === `summary:${block.group}` || item.ref?.startsWith(`summary:${block.group}:`)));
      if (summaryMapping) {
        info.summaryText = profileChoices(profile).find((choice) => choice.ref === summaryMapping.ref)?.value;
        info.summaryRef = summaryMapping.ref;
      }
    }
    if (!block.anchored) {
      const refs = new Set(block.fields.map((field) => (profile.mappings || []).find((item) => item.fieldKey === field.mappingKey)?.ref).filter((ref) => ref?.startsWith(`row:${block.group}:`)).map((ref) => ref.slice(0, ref.lastIndexOf(":"))));
      if (refs.size === 1) {
        const record = repeatRowsFor(profile, block, true).find((row) => refs.has(recordReference(block.group, row)));
        if (record) for (const field of block.fields) repeats.get(field.id).record = record;
      }
    }
  }
  return { repeats, blocks: [...blocks.values()], rowIndexes };
}

function previewRecordBlocks(blocks, repeats, profile) {
  const labels = { education: "教育经历", experience: "实习 / 工作", project: "项目经历", award: "获奖情况", campus: "校园经历", skill: "专业技能", language: "语言成绩", paper: "学术论文 / 专利", certification: "技能 / 资格证书" };
  return blocks.map((block, index) => ({
    id: block.id, label: `${labels[block.group]} · ${block.fields[0].section || `第 ${index + 1} 段`}`,
    note: block.unmatched ? "网页已有的名称或日期无法唯一匹配，请核对这段经历后选择来源" : "整段选择一条经历，已有内容保持不动",
    fieldIds: block.fields.map((field) => field.id),
    choices: repeatRowsFor(profile, block, true).map((row, rowIndex) => {
      const ref = recordReference(block.group, row);
      const one = { ...profile, [listKey(block.group)]: [row] };
      return { ref, label: [row.school || row.company || row.title || row.name || `经历 ${rowIndex + 1}`, row.role || row.degree || row.level || row.journal || row.issuer, row.start || row.date || row.publishDate, row.__memoryLabel].filter(Boolean).join(" · "),
        values: Object.fromEntries(block.fields.map((field) => [field.id, { value: repeatFieldValue(field, { ...repeats.get(field.id), record: null, summaryText: null, row: 0, degreeHint: 0, pick: "", unmatched: false, all: false }, one) || "", ref: `${ref}:${repeats.get(field.id).kind}` }])) };
    }).filter((choice) => block.fields.filter((field) => field.hasValue && field.currentValue && ["name", "title", "company", "school", "role", "degree", "start", "end", "date", "publishDate"].includes(repeats.get(field.id).kind)).every((field) => {
      const normalize = (value) => String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
      return normalize(choice.values[field.id]?.value) === normalize(field.currentValue);
    })).concat(block.fields.length === 1 && repeats.get(block.fields[0].id).all ? profileChoices(profile).filter((choice) => choice.ref === `summary:${block.group}` || choice.ref.startsWith(`summary:${block.group}:`)).map((choice) => ({ ref: choice.ref, label: choice.label, values: { [block.fields[0].id]: { value: choice.value, ref: choice.ref } } })) : []),
  }));
}

// One line per scanned field for the 逐字段结果 list: where the value came
// from, so checking a filled form means reading the AI and 需手填 rows, not
// every field. `source` drives the colour dot and grouping in the UI.
// "*姓名：" reads as 姓名 in our own lists.
function displayLabel(field) {
  return String(field.label || field.placeholder || field.name || "").replace(/^[*＊\s]+|[*＊：:\s]+$/g, "") || "未命名字段";
}

// 51job's 「其他学校」 / 「其他专业」 / 「其他资质/证书」 are only for a value the dropdown list lacks.
function isOtherChoiceBox(field) {
  return /^(?:本科|硕士|博士|研究生)?(?:其他|其它)(?:学校|院校|专业|院系|学院|资质(?:[/／]证书)?|证书|行业|城市|地点)(?:名称|说明)?\d*$/.test(bareLabel(field));
}

// 「实习经历」和「工作经历」分成两个模块的页面（Moka、国企）：每段经历只进一边。
const INTERN_SECTION = /实习|internship/i;
const WORK_SECTION = /工作经历|工作经验|全职|职业经历|工作履历|职业履历|从业经历|任职履历|work experience|employment/i;
function experienceSectionPick(section) {
  const text = String(section || "");
  if (INTERN_SECTION.test(text) && !WORK_SECTION.test(text)) return "intern";
  if (WORK_SECTION.test(text) && !INTERN_SECTION.test(text)) return "work";
  return "";
}
function monthNumber(value) {
  const match = /(\d{4})(?:\D{1,3}(\d{1,2}))?/.exec(String(value || ""));
  return match ? Number(match[1]) * 12 + (Number(match[2] || 1) - 1) : null;
}
/** 实习 or 全职: the title says so, else whether it began while she was studying (a summer
 *  between two degrees still counts; years of work between them do not). */
function isInternshipRow(row, profile) {
  const text = `${row?.role || ""} ${row?.company || ""}`;
  if (/实习|intern/i.test(text)) return true;
  if (/全职|正式员工|full.?time/i.test(text)) return false;
  const start = monthNumber(row?.start);
  const spans = (profile?.education || [])
    .map((edu) => [monthNumber(edu?.start), /至今|现在|now|present/i.test(String(edu?.end || "")) ? Infinity : monthNumber(edu?.end)])
    .filter(([from, to]) => from !== null || to !== null)
    .map(([from, to]) => [from ?? -Infinity, to ?? Infinity])
    .sort((a, b) => a[0] - b[0]);
  if (start === null || !spans.length) return true;
  const merged = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span[0] - last[1] <= 6) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  }
  return merged.some(([from, to]) => start >= from - 3 && start <= to);
}
function experienceRows(profile, pick, rows = profile?.experiences || []) {
  return pick === "intern" ? rows.filter((row) => isInternshipRow(row, profile)) : pick === "work" ? rows.filter((row) => !isInternshipRow(row, profile)) : rows;
}
/** The saved rows a repeated box (or block) takes its value from: on a split page, 实习 or 全职 only. */
function repeatRowsFor(profile, info, includeLibrary = false) {
  const rows = rowsForGroup(profile, info.group, includeLibrary);
  return info.group === "experience" && info.pick ? experienceRows(profile, info.pick, rows) : rows;
}
/** On a page with 实习经历 and 工作经历 apart, the name of the one this box is in when nothing saved
 *  belongs there (no full-time job, say); "" otherwise. */
function emptySplitList(field, rowIndexes, profile) {
  if (!rowIndexes?.get("__expSplit") || !inExperienceList(field)) return "";
  const pick = experienceSectionPick(field.section);
  if (!pick || experienceRows(profile, pick).length) return "";
  return pick === "work" ? "毕业后的全职工作经历" : "实习经历";
}
/** The page list a box belongs to: 「experience:intern」 and 「experience:work」 on a split page. */
function listOf(info) {
  return info?.group === "experience" && info.pick ? `experience:${info.pick}` : info?.group;
}

// How many saved rows a repeated box could take its value from (专利 only counts patents).
function repeatPoolSize(profile, info) {
  if (info.group === "paper") {
    const all = paperRows(profile);
    const isPatent = (item) => /专利|patent/i.test(`${item?.type || ""} ${item?.title || ""}`);
    return (info.pick === "patent" ? all.filter(isPatent) : info.pick === "paper" ? all.filter((item) => !isPatent(item)) : all).length;
  }
  if (info.group === "award" && info.pick === "certificate") return certificationRows(profile).length + (profile.awards || []).filter((item) => CERT_AWARD.test(item?.name || "")).length;
  if (info.group === "award" && info.pick) return (profile.awards || []).filter((item) => (info.pick === "scholarship" ? SCHOLARSHIP_AWARD : HONOR_AWARD).test(item?.name || "")).length;
  return repeatRowsFor(profile, info).length;
}
const EMPTY_MODULE_NAMES = { paper: "论文、专利", award: "获奖", certification: "证书", campus: "校园经历", project: "项目经历", experience: "实习经历", skill: "技能", language: "语言成绩" };

// 推荐码 / 内推码: filled from 内推码保险箱 when one is saved for the company; otherwise left empty on purpose.
const REFERRAL_CODE_BOX = /^(?:内推码|推荐码|内推人?编码|推荐人?编码|内推编号|推荐编号|内推code|referral\s*code)[*＊]?$/i;

function fillDetail(field, pair, filledSet, failedSet, reasons = {}, manualReason = "") {
  const own = displayLabel(field);
  const label = field.section && !own.includes(field.section) && (sectionGroup(field.section) || THIRD_PARTY.test(field.section)) ? `${field.section} · ${own}` : own;
  if (field.hasValue || field.userEdited) return { label, state: field.userEdited ? "手动修改过，保持不动" : "页面已有内容，未改动", source: "prefilled", confidence: "high" };
  if (field.agreement && pair?.agreementTick && filledSet.has(field.id)) return { label, state: "已按你的设置勾选，请确认协议内容", source: "profile", confidence: "medium" };
  if (field.agreement) return { label, state: pair?.agreementTick ? "没能勾上，请手动勾选" : "需本人亲自勾选确认（不会自动勾选；可在填写设置里打开「协议也帮我勾」）", source: "manual", deliberate: !pair?.agreementTick, confidence: "low" };
  if (pair && filledSet.has(field.id)) {
    const previewVal = pair.value ? String(pair.value).replace(/\s+/g, " ").trim().slice(0, 60) : undefined;
    if (pair.shortened) return { label, state: `来自网申资料，按网页 ${pair.shortened} 字上限截短了，请核对`, source: "profile", confidence: "medium", value: previewVal };
    if (pair.source === "profile") return { label, state: "来自网申资料", source: "profile", confidence: "high", value: previewVal };
    if (pair.source === "remembered-field") return { label, state: "来自记忆库", source: "memory", confidence: "high", value: previewVal };
    if (pair.remembered) return { label, state: "复用你确认过的回答", source: "memory", confidence: "medium", value: previewVal };
    return { label, state: pair.reused ? "AI 草稿（复用），请核对" : "AI 生成，请核对", source: "ai", confidence: "medium", value: previewVal };
  }
  if (field.multiple || field.tag === "multi-select") return { label, state: field.tag === "checkbox-group" ? "多选框没有匹配项，请在网页上勾选" : "多选下拉框，请在网页上点选", source: "manual", deliberate: true, confidence: "low" };
  if (isThirdPartyField(field) && !pair) return { label, state: "家庭成员 / 联系人等他人信息，请手填", source: "manual", deliberate: true, confidence: "low" };
  if (field.readonlyPicker) return { label, state: field.suggestion ? `日期需在网页上点选：${field.suggestion}` : "日期需在网页上点选", source: "manual", confidence: "low" };
  if (isSplitNameField(field)) return { label, state: "需分开填写名和姓，请核对后手填", source: "manual", deliberate: true, confidence: "low" };
  if (isNeverGuessField(field)) return { label, state: "敏感或需核对，请手填", source: "manual", deliberate: true, confidence: "low" };
  if (isOtherChoiceBox(field) && !pair) return { label, state: "列表里选不到时才需要填", source: "manual", deliberate: true, confidence: "low" };
  if (!pair && REFERRAL_CODE_BOX.test(bareLabel(field))) return { label, state: "没有这家公司的内推码，空着就行", source: "manual", deliberate: true, confidence: "low" };
  if (manualReason && !pair) return { label, state: manualReason, source: "manual", deliberate: true, confidence: "low" };
  if (pair && failedSet.has(pair.label || pair.id)) return { label, state: reasons[pair.label || pair.id] || "写入没成功，请手填", source: "manual", confidence: "low" };
  return { label, state: "没有对应资料，请手填", source: "manual", confidence: "low" };
}

// "有 2 段教育经历，页面只有 1 组" — most portals render one empty block and
// hide the rest behind an 添加 button, which autofill deliberately never clicks.
// 自动补齐栏目时的软上限：避免 20+ 条技能或 15+ 条获奖在单页上无限狂点「添加」把表单撑爆。
const AUTO_EXPAND_LIMITS = { skill: 6, award: 8, paper: 6, certification: 6 };
function missingRepeatCounts(profile, rowIndexes, all = false, forExpand = false) {
  // Cards already saved on the page count as shown.
  // Blocks on the page are what counts: 基本信息's loose 「毕业院校」「本科毕业院校」 are not two blocks.
  const seen = (group, kind) => {
    const primary = (rowIndexes.get(`${group}:${kind}:in`) || 0) || (rowIndexes.get(`${group}:${kind}:out`) || 0);
    const extra = group === "paper"
      ? Math.max(primary, rowIndexes.get("paper:paper:title:in") || 0, rowIndexes.get("paper:patent:title:in") || 0, rowIndexes.get("blocks:paper") || 0)
      : group === "project" || group === "education" || group === "experience" || group === "experience:intern" || group === "experience:work"
        ? Math.max(primary, rowIndexes.get(`blocks:${group}`) || 0)
        : primary;
    return extra + (rowIndexes.get(`${group}:saved`) || 0);
  };
  const cap = (group, n) => (forExpand && AUTO_EXPAND_LIMITS[group] ? Math.min(n, AUTO_EXPAND_LIMITS[group]) : n);
  const checks = [
    // A 交换 row is asked for too (she lists it on forms that take every row); a page that can't
    // add the slot puts the degrees first instead (see educationRows).
    ["education", "school", cap("education", educationRows(profile).length), "教育经历"],
    ...(rowIndexes?.get("__expSplit")
      ? [["experience:intern", "company", experienceRows(profile, "intern").length, "实习经历"], ["experience:work", "company", experienceRows(profile, "work").length, "工作经历"]]
      : [["experience", "company", cap("experience", (profile.experiences || []).length), "实习/工作经历"]]),
    ["project", "name", cap("project", (profile.projects || []).length), "项目经历"],
    ["award", "name", cap("award", (profile.awards || []).length), "获奖情况"],
    ["campus", "name", cap("campus", (profile.campus || []).length), "校园经历"],
    ["skill", "name", cap("skill", (profile.skills || []).length), "专业技能"],
    ["language", "name", cap("language", languageRows(profile).length), "语言成绩"],
    ["paper", "title", cap("paper", paperRows(profile).length), "学术论文/专利"],
    ["certification", "name", cap("certification", certificationRows(profile).length), "技能/资格证书"],
  ];
  const rows = checks.map(([group, kind, saved, label]) => ({ group, label, saved, shown: seen(group, kind) }));
  return all ? rows : rows.filter(({ saved, shown }) => shown > 0 && saved > shown);
}

// Modules the page shows with no row at all, only an 「添加」 (飞书's 社交账号 and
// 自我评价, an empty 获奖情况): one is added like any missing row, and passed over
// quietly when the page has no such module.
const SOCIAL_TYPE = /^社交(?:平台|账号类型|软件)$/;
function emptyModules(profile, rowIndexes, fields) {
  // Any box of the module counts, not just its name: 海康's 学校 is a pop-up picker the scan can't see.
  const present = (group) => [...rowIndexes.keys()].some((key) => key.startsWith(`${group}:`) && rowIndexes.get(key) > 0);
  const lists = [
    ["education", (profile.education || []).filter((row) => row?.school).length, "教育经历"],
    ...(rowIndexes?.get("__expSplit")
      ? [["experience:intern", experienceRows(profile, "intern").length, "实习经历"], ["experience:work", experienceRows(profile, "work").length, "工作经历"]]
      : [["experience", (profile.experiences || []).length, "实习/工作经历"]]),
    ["project", (profile.projects || []).length, "项目经历"],
    ["award", (profile.awards || []).length, "获奖情况"],
    ["campus", (profile.campus || []).length, "校园经历"],
    ["skill", (profile.skills || []).length, "专业技能"],
    ["language", languageRows(profile).length, "语言能力"],
    ["paper", paperRows(profile).length, "学术论文/专利"],
    ["certification", certificationRows(profile).length, "技能/资格证书"],
  ];
  const empty = lists.filter(([group, saved]) => saved > 0 && !present(group)).map(([group, saved, label]) => ({ group, label, saved, shown: 0 }));
  const accounts = SOCIAL_ACCOUNTS.filter((account) => String(account.get(profile) || "").trim()).length;
  const socialShown = fields.filter((field) => SOCIAL_TYPE.test(bareLabel(field))).length;
  if (accounts > socialShown) empty.push({ group: "social", label: "社交账号", saved: accounts, shown: socialShown });
  const selfIntroRules = BASIC_FIELD_RULES.filter((rule) => rule.learn === "selfIntro");
  if (profile.selfIntro && !fields.some((field) => selfIntroRules.some((rule) => basicRuleMatches(rule, field)))) empty.push({ group: "selfIntro", label: "自我评价", saved: 1, shown: 0 });
  return empty;
}
/** The 填写范围 module a page module belongs to. */
function moduleOfGroup(group) {
  group = String(group || "").split(":")[0];
  return group === "social" || group === "language" ? "basic" : group === "selfIntro" ? "questions" : group === "paper" || group === "certification" ? "award" : group;
}

function missingRepeatBlocks(profile, rowIndexes) {
  return missingRepeatCounts(profile, rowIndexes).map(({ saved, shown, label }) => `有 ${saved} 段${label}、页面只有 ${shown} 组`);
}

// Injected: clicks the page's own "添加教育经历 / + 新增" button for one list.
// Only short button-like labels starting with 添加/新增/增加 count, and the
// button (or the block heading it sits under) must name the list, so an
// "添加附件" or another section's "+ 添加" is never pressed. Reports whether a
// modal opened, because a modal block has to be saved by the applicant before
// the next one can be added.
async function clickAddBlock(group, dryRun = false) {
  const GROUP_WORDS = {
    social: /社交|social/i,
    selfIntro: /自我评价|自我介绍|个人评价|自我描述|self.?(?:evaluation|introduction)/i,
    education: /教育|学历|学习经历|教育背景|高等教育|education/i,
    experience: /实习|工作经历|工作经验|专业经验|社会实践|实践经历|任职|过往经历|从业经历|职业经历|工作履历|职业履历|任职履历|internship|work experience|employment/i,
    project: /项目|课题|科研|project/i,
    award: /获奖|奖项|荣誉|奖励|奖学金|评优|award|honou?r|scholarship/i,
    campus: /校园|校内|在校|学生工作|学生干部|社团|实践|任职|campus/i,
    skill: /技能|特长|skill/i,
    language: /语言|外语|英语|language/i,
    paper: /论文|专著|专利|学术成果|科研成果|著作|出版物|publications?|papers?|patents?/i,
    certification: /技能证书|资格证书|职业资格|专业证书|证书|certifications?|certificates?|licenses?/i,
  };
  // 「experience:intern」 / 「experience:work」: a page with both modules, each with its own 「添加」.
  const [baseGroup, listPick] = String(group).split(":");
  group = baseGroup;
  const words = listPick === "intern" ? /实习|internship/i
    : listPick === "work" ? /工作经历|工作经验|全职|职业经历|工作履历|职业履历|从业经历|任职履历|work experience|employment/i
      : GROUP_WORDS[group];
  const ADD = /^(?:[+＋]\s*)?(?:点击)?(?:添加|新增|增加|继续添加|再添加|再加一条|加一条|追加|新建|补充|add(?:\s+another)?\b)|^[+＋]\s*(?:教育|学历|实习|工作|项目|课题|获奖|荣誉|校园|实践|社团|技能|语言|证书|论文|专著|专利|学术|一条|一段)/i;
  const NEVER_ADD = /附件|简历|作品集|文件|图片|照片|头像|标签|备注|提交|投递|保存|删除|取消|清空|attachment|resume|file|upload|submit|delete|remove/i;
  const HINT_ONLY = /^(?:[*＊]?\s*)?(?:必填|选填|非必填|可不填|暂无(?:内容|数据|记录|信息)?|无|请按时间(?:倒序|顺序)?填写.*|最多(?:可)?(?:添加|填写)\s*\d+\s*[条项段个].*|至少(?:需)?(?:添加|填写)\s*\d+\s*[条项段个].*|支持(?:添加|填写).*|提示[:：].*|说明[:：].*)$/i;
  const allGroupWords = Object.values(GROUP_WORDS);
  const isHintOnly = (text) => HINT_ONLY.test(text) && !allGroupWords.some((re) => re.test(text)) && !NEVER_ADD.test(text);
  const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
  const context = (el) => {
    let node = el;
    let fallback = "";
    for (let depth = 0; node && node !== document.body && depth < 12; depth++, node = node.parentElement) {
      let sibling = node.previousElementSibling;
      for (let hops = 0; sibling && hops < 16; hops++, sibling = sibling.previousElementSibling) {
        if (sibling.querySelector("input, select, textarea, .card, [class*='card']")) continue;
        if (sibling.children && sibling.children.length > 1 && !/^H[1-6]$/.test(sibling.tagName)) {
          // 飞书: the module name sits in a title box next to an (empty) description line.
          const title = sibling.querySelector("h1, h2, h3, h4, h5, legend, [class*='title'], [class*='Title']");
          const titleText = title ? (title.textContent || "").replace(/\s+/g, " ").trim() : "";
          if (titleText && titleText.length <= 40) {
            if (!isHintOnly(titleText)) return titleText;
            if (!fallback) fallback = titleText;
          }
          continue;
        }
        const text = (sibling.textContent || "").replace(/\s+/g, " ").trim();
        if (text && text.length <= 100) {
          if (!isHintOnly(text)) return text;
          if (!fallback) fallback = text;
        }
      }
      const heading = node.querySelector && node.querySelector(":scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > legend, :scope > [class*='title'], :scope > [class*='Title'], :scope > [class*='header'], :scope > [class*='Header']");
      if (heading && !heading.contains(el) && !heading.querySelector("input, select, textarea")) {
        const text = (heading.textContent || "").replace(/\s+/g, " ").trim();
        if (text && text.length <= 100) {
          if (!isHintOnly(text)) return text;
          if (!fallback) fallback = text;
        }
      }
    }
    return fallback;
  };
  const qAll = (selector) => {
    const out = [document];
    for (let i = 0; i < out.length; i++) Array.from(out[i].querySelectorAll ? out[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) out.push(node.shadowRoot); });
    return out.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(selector) : []));
  };
  const otherWords = Object.entries(GROUP_WORDS).filter(([k]) => k !== group).map(([, re]) => re);
  const candidates = qAll("button, a, [role='button'], .ant-btn, .el-button, .phoenix-button, [id$='_addButton'], span, div")
    .filter((el) => {
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 28 || !ADD.test(text) || NEVER_ADD.test(text) || !visible(el)) return false;
      // Innermost element carrying the text; its clickable ancestor is used below.
      if (Array.from(el.children).some((child) => ADD.test((child.textContent || "").trim()))) return false;
      const ctx = context(el);
      if (NEVER_ADD.test(ctx) && !words.test(text)) return false;
      // 「技能证书」下面的添加是加证书，表单里长不出技能或获奖的框；反之亦然。
      if (group === "skill" && /证书/.test(`${text} ${ctx}`)) return false;
      if (group === "award" && /技能证书|资格证书|职业资格|专业证书/.test(`${text} ${ctx}`) && !/获奖|荣誉|奖项/.test(text)) return false;
      if (group === "certification" && /语言|外语|英语/.test(`${text} ${ctx}`) && !/技能证书|资格证书/.test(text)) return false;
      if (group === "experience" && /在校实践|校内实践/.test(`${text} ${ctx}`) && !/实习|工作/.test(text)) return false;
      if (listPick === "work" && /实习|internship/i.test(`${text} ${ctx}`)) return false;
      if (listPick === "intern" && /工作经历|工作经验|全职|work experience|employment/i.test(text)) return false;
      if (words.test(text)) return true;
      // If the button text itself explicitly names another module (e.g. "+ 添加获奖情况"), never click it via ctx.
      if (otherWords.some((re) => re.test(text))) return false;
      return words.test(ctx);
    })
    .map((el) => el.closest("button, a, [role='button'], .ant-btn, .el-button, .phoenix-button, [id$='_addButton']") || el);
  const target = candidates.find((el) => !el.disabled && el.getAttribute("aria-disabled") !== "true" && !el.classList?.contains("phoenix-button--disabled"));
  if (dryRun) return { found: !!target };
  if (!target) return { clicked: false };
  const controlCountBefore = qAll("input:not([type='hidden']), textarea, select, [role='combobox'], .phoenix-select").filter(visible).length;
  target.scrollIntoView({ block: "center" });
  target.click();
  // Wait dynamically for newly added block controls or modal to settle (min 200ms, max 1200ms).
  let modal = false;
  for (let waited = 0; waited < 1200; waited += 100) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    modal = qAll(".ant-modal-wrap, .el-dialog__wrapper, .el-overlay-dialog, .phoenix-modal, .phoenix-drawer, .phoenix-dialog, [role='dialog'][aria-modal='true']").some(visible);
    const controlCountNow = qAll("input:not([type='hidden']), textarea, select, [role='combobox'], .phoenix-select").filter(visible).length;
    if (waited >= 200 && (modal || controlCountNow > controlCountBefore)) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      break;
    }
  }
  return { clicked: true, text: (target.textContent || "").trim().slice(0, 20), modal };
}

// Injected: presses the page's own 「保存 / 确定」 for the one entry that was just
// filled, so the next 项目经历 / 获奖 can be added without the applicant saving
// each by hand. `ids` are the boxes this round wrote. With a pop-up open the
// button is looked for inside the pop-up; otherwise inside the smallest block
// that holds those boxes and nothing else. Never a 提交 / 投递 / 下一步: only a
// button whose whole text is 保存 / 确定 / 确认 / 完成. Nothing is pressed while
// a required box in the block is empty or the page flags one of them.
async function saveFilledBlock(ids, issues = []) {
  const SAVE = /^(?:保\s*存|确\s*定|确\s*认|完\s*成|保存本条|保存并关闭|save|ok|confirm|done)$/i;
  const NEVER = /提交|投递|申请|下一步|发布|submit|apply|next/i;
  const clean = (text) => String(text || "").replace(/\s+/g, " ").trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const MODAL = ".ant-modal-wrap, .el-dialog__wrapper, .el-overlay-dialog, .vxe-modal--box, .ant-drawer-open, .el-drawer, .phoenix-modal, .phoenix-drawer, .phoenix-dialog, [role='dialog'][aria-modal='true']";
  const allRoots = () => {
    const out = [document];
    for (let i = 0; i < out.length; i++) Array.from(out[i].querySelectorAll ? out[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) out.push(node.shadowRoot); });
    return out;
  };
  const qAll = (selector) => allRoots().flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(selector) : []));
  const openModals = () => qAll(MODAL).filter(visible);
  const marked = (root) => root === document ? qAll("[data-cp-fill-id]") : Array.from(root.querySelectorAll("[data-cp-fill-id]"));
  const idOf = (el) => el.getAttribute("data-cp-fill-id").replace(/:\d+$/, "");
  const mine = new Set(ids);
  const own = marked(document).filter((el) => mine.has(idOf(el)));
  if (!own.length) return { found: false };
  const buttonsIn = (root) => Array.from(root.querySelectorAll("button, a, [role='button'], .ant-btn, .el-button, .phoenix-button, input[type='button']"))
    .filter((el) => visible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true" && SAVE.test(clean(el.textContent || el.value)));
  const modal = openModals().pop();
  let scope = null;
  if (modal) {
    if (!own.some((el) => modal.contains(el))) return { found: false };
    scope = modal;
  } else {
    // The entry's own block: grows from the filled boxes until it holds them
    // all, and stops before it would take in a box of another entry.
    for (let node = own[0].parentElement || own[0].getRootNode?.()?.host, depth = 0; node && node !== document.body && depth < 10; node = node.parentElement || node.getRootNode?.()?.host, depth++) {
      if (marked(node).some((el) => !mine.has(idOf(el)))) break;
      if (own.every((el) => node.contains(el)) && buttonsIn(node).length) { scope = node; break; }
    }
    if (!scope) return { found: false };
  }
  const buttons = buttonsIn(scope).filter((el) => !NEVER.test(clean(el.textContent || el.value)));
  // 「保存」 over 「确定」 when the pop-up has both; two of the same is not ours to pick.
  const pick = buttons.filter((el) => /保\s*存|save/i.test(clean(el.textContent || el.value)));
  const candidates = pick.length ? pick : buttons;
  if (candidates.length !== 1) return { found: true, saved: false, reason: buttons.length ? "ambiguous" : "nobutton" };
  // A date / option picker still open inside the block would swallow the click.
  const flagged = new Set(issues);
  const empties = [];
  for (const el of scope.querySelectorAll("input, textarea, select")) {
    if (!visible(el) || el.disabled || ["hidden", "button", "submit", "checkbox", "radio", "file"].includes(el.type)) continue;
    const row = el.closest(".ant-form-item, .el-form-item, .form-group, [class*='form-item'], [class*='formItem']");
    const label = clean(row?.querySelector("label, [class*='label']")?.textContent || el.getAttribute("aria-label") || el.placeholder || "");
    const required = el.required || el.getAttribute("aria-required") === "true" || !!row?.querySelector(".ant-form-item-required, [class*='required']") || !!el.closest(".is-required") || /^\*|\*$/.test(label);
    const shown = el.tagName === "SELECT" ? el.value : (el.value || clean(row?.querySelector(".ant-select-selection-item, .ant-select-selection-selected-value, .atsx-select-selection-selected-value, .el-select__selected-item, .phoenix-select__tipEle, .ud__select__selector__selectItem, [class*='sd-Input-display-value']")?.textContent));
    if (required && !clean(shown)) empties.push(label.replace(/[*：:]/g, "").trim() || "必填项");
  }
  if (empties.length) return { found: true, saved: false, reason: "required", labels: [...new Set(empties)].slice(0, 3) };
  if (marked(scope).some((el) => flagged.has(idOf(el)))) return { found: true, saved: false, reason: "invalid" };
  const target = candidates[0];
  const before = own.map((el) => String(el.value ?? el.textContent ?? ""));
  target.scrollIntoView({ block: "center" });
  target.click();
  for (let tries = 0; tries < 12; tries++) {
    await wait(250);
    if (modal) {
      if (!modal.isConnected || !visible(modal)) return { found: true, saved: true, modal: true };
    } else if (own.every((el) => !el.isConnected || !visible(el)) || (before.some(Boolean) && own.every((el) => !el.isConnected || !String(el.value ?? "").trim()))) {
      return { found: true, saved: true, modal: false };
    }
  }
  const message = clean(scope.querySelector(".ant-form-item-explain-error, .el-form-item__error, [role='alert']")?.textContent).slice(0, 40);
  return { found: true, saved: false, reason: "stuck", message };
}

// Resume pages that show what was saved as plain text (海康威视's 个人中心 简历)
// only grow boxes after a section's own 「编辑」. With no box on the page,
// press one: the first section this tab hasn't opened yet, starting over once
// all were. Such sites allow one open section at a time (the others turn
// `unedit`), so one per run — save it, press 一键填写 again for the next.
async function openEditSection() {
  const EDIT = /^(?:编辑|修改|编辑信息|编辑资料|编辑简历|去编辑|完善|去完善|完善信息|立即完善|edit)$/i;
  const clean = (text) => String(text || "").replace(/\s+/g, " ").trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
  const blocked = (el) => el.disabled || el.getAttribute("aria-disabled") === "true" || /disabled|unedit|forbid|readonly/i.test(String(el.className || ""));
  const parentOf = (node) => node.parentElement || (node.parentNode && node.parentNode.host) || null;
  const qAll = (selector) => {
    const out = [document];
    for (let i = 0; i < out.length; i++) Array.from(out[i].querySelectorAll ? out[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) out.push(node.shadowRoot); });
    return out.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(selector) : []));
  };
  // The section's own heading, for the message: the nearest short text before
  // the button that names a module (not 「导入简历」 beside it).
  const MODULE = /信息|资料|经历|经验|教育|学历|项目|获奖|奖项|荣誉|证书|技能|特长|语言|外语|求职|意向|实践|校园|家庭|自我|评价|附件|作品|其他|其它|information|education|experience|project|award|skill|language/i;
  const sectionOf = (el) => {
    for (let node = el, depth = 0; node && node !== document.body && depth < 6; depth++, node = parentOf(node)) {
      for (let sibling = node.previousElementSibling, hops = 0; sibling && hops < 4; hops++, sibling = sibling.previousElementSibling) {
        const walker = document.createTreeWalker(sibling, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          const value = clean(text.textContent);
          if (value.length >= 2 && value.length <= 16 && MODULE.test(value)) return value;
        }
      }
    }
    return "";
  };
  const buttons = qAll("button, a, [role='button'], span, div, i")
    .filter((el) => {
      const text = clean(el.textContent) || clean(el.getAttribute("title")) || clean(el.getAttribute("aria-label"));
      if (!EDIT.test(text) || !visible(el)) return false;
      // Innermost element carrying the word; its clickable ancestor is pressed.
      return !Array.from(el.children).some((child) => EDIT.test(clean(child.textContent)));
    })
    .map((el) => el.closest("button, a, [role='button']") || el)
    .filter((el, index, list) => list.indexOf(el) === index && !blocked(el) && !el.closest("[role='dialog'], [role='menu'], nav, header"))
    // Only a résumé module's own button: a bare 「修改」 beside 账号 / 密码 is not one.
    .filter((el) => sectionOf(el) && !/账号|帐号|密码|安全|绑定|account|password/i.test(sectionOf(el)));
  if (!buttons.length) return { clicked: false };
  const keyOf = (el) => sectionOf(el) + "#" + buttons.indexOf(el);
  let opened = [];
  try { opened = JSON.parse(sessionStorage.getItem("cp-opened-edit") || "[]"); } catch { opened = []; }
  let target = buttons.find((el) => !opened.includes(keyOf(el)));
  if (!target) { opened = []; target = buttons[0]; }
  opened.push(keyOf(target));
  try { sessionStorage.setItem("cp-opened-edit", JSON.stringify(opened)); } catch { /* storage blocked: next run starts at the top */ }
  target.scrollIntoView({ block: "center" });
  target.click();
  await new Promise((resolve) => setTimeout(resolve, 700));
  return { clicked: true, section: sectionOf(target), more: buttons.some((el) => el !== target && !opened.includes(keyOf(el))) };
}

// Long-text kinds may still go to the AI when the saved row lacks them. Short
// facts (school, dates, company) only do when nothing is saved for that list
// and it's the first block — the AI can't tell which row a second "学校" means
// and would repeat the first one.
// 交换 / 访学 / 暑校那一段没有学位：同一段里的每个框都只认这一行自己写了的内容。
// 学历下拉里没有「其他」时留给本人，不让 AI 挑一个「硕士研究生」；论文、排名也不是这一段的。
function nonDegreeBlockFields(fields, repeats, profile) {
  const rows = educationRows(profile);
  const ids = new Set();
  const keys = new Set();
  for (const field of fields) {
    const info = repeats.get(field.id);
    if (info?.group !== "education" || info.unmatched) continue;
    const named = namedEducationRow(rows, info);
    const row = info.record || (named === undefined ? rows[info.row] : named);
    if (!row || !isNonDegreeRow(row)) continue;
    ids.add(field.id);
    if (field.blockKey) keys.add(field.blockKey);
  }
  for (const field of fields) if (field.blockKey && keys.has(field.blockKey)) ids.add(field.id);
  return ids;
}

// 校验自愈用的取值：先看这一栏属于第几段经历，再取那一段的内容。只看栏目名的话，
// 海外暑校那一段的「学历」会拿到最高学历「硕士」，「班级排名」会拿到研究生的排名。
function blockAwareMatcher(fields, profile) {
  if (!profile) return matchBasicField;
  const { repeats } = classifyRepeatBlocks(fields, profile, "", []);
  const noDegree = nonDegreeBlockFields(fields, repeats, profile);
  return (field, source) => {
    const info = repeats.get(field.id);
    if (noDegree.has(field.id) && (!info || info.kind === "degree")) return null;
    return info ? repeatFieldValue(field, info, source, fields) : matchBasicField(field, source, null, fields);
  };
}

// 小欧一次补一批时不碰的框：没有学位的那一段，只能由本人填。
function nonDegreeFieldIds(fields, profile) {
  if (!profile) return new Set();
  return nonDegreeBlockFields(fields, classifyRepeatBlocks(fields, profile, "", []).repeats, profile);
}

function repeatFieldGoesToAi(info, profile) {
  // A missing fact is not a prompt to invent an experience. Open questions
  // remain eligible for AI in their separate pass.
  if (info.group === "certification" || (info.group === "award" && info.pick === "certificate")) {
    return certificationRows(profile).length === 0 && info.row === 0;
  }
  if (info.unmatched || info.record || info.group === "award" || info.group === "campus" || info.group === "skill" || info.group === "language" || info.group === "paper") return false;
  if (info.group === "project" && info.kind === "responsibilities") {
    const row = (profile.projects || [])[info.row];
    return !!(row && !row.responsibilities && row.description);
  }
  if (["description", "responsibilities", "summary", "link", "teamSize", "thesis", "tier", "tierYes"].includes(info.kind)) return false;
  const saved = info.group === "education" ? educationRows(profile) : info.group === "experience" ? experienceRows(profile, info.pick) : profile.projects || [];
  return saved.length === 0 && info.row === 0 && !info.degreeHint && !info.nthDegree;
}

const SCHOOL_TIER_SYNONYMS = {
  海外: ["海外院校", "海外高校", "境外院校", "国外院校", "国外高校", "海外", "境外", "国外", "QS100", "QS前100", "留学"],
  港澳台: ["港澳台院校", "港澳台高校", "港澳台", "境外院校", "境外高校", "海外院校", "海外"],
  985: ["985", "985高校", "985院校", "985工程", "985/211", "985/211/双一流", "双一流"],
  211: ["211", "211高校", "211院校", "211工程", "双一流"],
  双一流: ["双一流", "双一流院校", "双一流高校", "一流大学"],
};

function customValueAlternatives(value, kind = "", field = null) {
  const v = String(value || "").trim();
  if (!v) return [];
  const out = [...(field ? degreeAlternatives(field, v) || [] : []), ...yesNoAlternatives(v)];
  if (/^(?:公司|企业)?官(?:网|方网站|方网页)$|^公司官方招聘网站$/.test(v)) for (const item of ["公司官网", "企业官网", "官网", "官方网站", "公司官方网站", "企业官方网站", "招聘官网", "公司官网校园招聘页面"]) if (item !== v && !out.includes(item)) out.push(item);
  if (!kind && field && /^(?:学习形式|学习方式|就读方式|教育形式|受教育类型|教育类型|教育方式|培养方式)(?:\s*education\s*type)?$/i.test(bareLabel(field))) kind = "mode";
  // 「10000～15000」 saved, 「10000-15000」 listed: the same range.
  const range = /^(\d+(?:\.\d+)?\s*(?:k|千|w|万|元)?)\s*[-~～—–至到]\s*(\d+(?:\.\d+)?\s*(?:k|千|w|万|元)?)$/i.exec(v);
  if (range) for (const sep of ["-", "~", "～", "至", "—"]) { const item = `${range[1]}${sep}${range[2]}`; if (item !== v && !out.includes(item)) out.push(item); }
  if (kind === "mode") {
    const extras = /海外|留学|境外|国外/i.test(v)
      ? ["海外留学", "海外留学生", "境外学历", "国外学历", "留学归国", "海外", "留学", "全日制", "统招全日制", "普通全日制", "全国普通高等院校全日制", "统招", "非定向"]
      : ["全日制", "统招全日制", "普通全日制", "全国普通高等院校全日制", "普通高等教育", "统招", "非定向", "统招非定向", "非定向培养", "全国统招", ...(/非/.test(v) ? [] : ["全职", "脱产"])];
    for (const item of extras) if (item !== v && !out.includes(item)) out.push(item);
  }
  if (kind === "years") {
    const n = Number((/(\d+)/.exec(v) || [])[1] || 0);
    if (n >= 1 && n <= 8) {
      const cn = CHINESE_YEARS[n];
      for (const item of [`${n}年`, `${n}`, `${cn}年`, `${n}年制`, `${cn}年制`, `${n}.0`, ...(n === 3 ? ["2.5年", "2年", "两年"] : [])]) {
        if (item !== v && !out.includes(item)) out.push(item);
      }
    }
  }
  if (kind === "jobType") {
    const extras = /实习|intern/i.test(v) ? ["实习", "实习生", "兼职/实习"] : ["全职", "正式", "正职", "社招/全职"];
    for (const item of extras) if (item !== v && !out.includes(item)) out.push(item);
  }
  if (/^(?:健康|良好|身体健康|正常)$/.test(v) && (!field || /健康|身体/i.test(fieldHaystack(field)))) {
    for (const item of ["健康", "良好", "身体健康", "正常", "无疾病", "无遗传病及慢性病", "无"]) {
      if (item !== v && !out.includes(item)) out.push(item);
    }
  }
  // 「国家奖学金次数」: 0 → 无 / 0次, 2 → 2次 / 2次及以上.
  if (/^\d$/.test(v) && field && /次数|几次|多少次/.test(fieldHaystack(field))) {
    const n = Number(v);
    const items = n === 0 ? ["0次", "无", "没有", "未获得", "0 次"] : [`${n}次`, `${n} 次`, ...(n >= 2 ? [`${n}次及以上`, `${n}次以上`] : []), ...(n >= 3 ? ["3次及以上", "3次以上"] : [])];
    for (const item of items) if (item !== v && !out.includes(item)) out.push(item);
  }
  if (/^(?:中国|中国大陆|中国内地)$/.test(v) && (!field || /学历所在地|学历所在区域|学历所在地区|院校地点|学校地点|学校所在|学校分布|院校分布|国家|地区|区域/i.test(fieldHaystack(field)))) {
    for (const item of ["中国大陆", "中国内地", "国内", "境内", "大陆", "内地", "中国", "国内院校", "国内高校", "China", "Mainland China"]) {
      if (item !== v && !out.includes(item)) out.push(item);
    }
  }
  if (/^(?:英国|美国|加拿大|澳大利亚|澳洲|日本|韩国|新加坡|德国|法国|瑞士|荷兰|海外|境外|国外)$/.test(v) && field && /学历所在地|学历所在区域|学历所在地区|院校地点|学校地点|学校所在/i.test(fieldHaystack(field))) {
    for (const item of ["海外", "国外", "境外", "海外及港澳台", "国外/境外"]) {
      if (item !== v && !out.includes(item)) out.push(item);
    }
  }
  // 民族简全称双向互转（「汉族」↔「汉」、「回族」↔「回」等），兼容单字选项列表。
  if (/^[\u4e00-\u9fa5]{1,4}族$/.test(v) && (!field || /民族|ethnic/i.test(fieldHaystack(field)))) {
    const shortEth = v.slice(0, -1);
    if (shortEth && !out.includes(shortEth)) out.push(shortEth);
  } else if (/^(?:汉|满|蒙|回|藏|维吾尔|苗|彝|壮|布依|朝鲜|侗|瑶|白|土家|哈尼|哈萨克|傣|黎|傈僳|佤|畲|高山|拉祜|水|东乡|纳西|景颇|柯尔克孜|土|达斡尔|仫佬|羌|布朗|撒拉|毛南|仡佬|锡伯|阿昌|普米|塔吉克|怒|乌孜别克|俄罗斯|鄂温克|德昂|保安|裕固|京|塔塔尔|独龙|鄂伦春|赫哲|门巴|珞巴|基诺)$/.test(v) && (!field || /民族|ethnic/i.test(fieldHaystack(field)))) {
    const fullEth = `${v}族`;
    if (!out.includes(fullEth)) out.push(fullEth);
  }
  if (/^应届/.test(v)) {
    for (const item of ["应届生", "应届毕业生", "应届", "普通应届生", "是"]) if (item !== v && !out.includes(item)) out.push(item);
  } else if (/^往届/.test(v)) {
    for (const item of ["往届生", "往届毕业生", "往届", "非应届", "社会人员", "否"]) if (item !== v && !out.includes(item)) out.push(item);
  }
  if (/cet\s*-?\s*6|六级/i.test(v)) {
    for (const item of ["大学英语六级", "英语六级", "六级", "CET-6", "CET6", "大学英语六级（CET-6）"]) {
      if (item !== v && !out.includes(item)) out.push(item);
    }
  } else if (/cet\s*-?\s*4|(?<!专业|专业英语)四级/i.test(v)) {
    for (const item of ["大学英语四级", "英语四级", "四级", "CET-4", "CET4", "大学英语四级（CET-4）"]) {
      if (item !== v && !out.includes(item)) out.push(item);
    }
  } else if (/ielts|雅思/i.test(v)) {
    for (const item of ["雅思", "IELTS"]) if (item !== v && !out.includes(item)) out.push(item);
  } else if (/toefl|托福/i.test(v)) {
    for (const item of ["托福", "TOEFL"]) if (item !== v && !out.includes(item)) out.push(item);
  }
  if (field && /排名|rank/i.test(fieldHaystack(field))) {
    const pct = rankPercent(v);
    if (pct !== null) {
      const buckets = pct <= 5 ? ["前5%", "前10%", "Top 5%", "5%以内", "前10%以内"]
        : pct <= 10 ? ["前10%", "5%-10%", "前15%", "前20%", "Top 10%", "10%以内", "前10%以内"]
          : pct <= 20 ? ["前20%", "10%-20%", "20%以内", "前30%", "Top 20%"]
            : pct <= 30 ? ["前30%", "20%-30%", "前50%", "Top 30%"]
              : ["前50%", "30%-50%", "Top 50%"];
      for (const item of buckets) if (item !== v && !out.includes(item)) out.push(item);
    }
  }
  for (const [key, list] of Object.entries(SCHOOL_TIER_SYNONYMS)) {
    if (v.includes(key) || /境外|国外|qs/i.test(v) && key === "海外") {
      for (const item of list) if (item !== v && !out.includes(item)) out.push(item);
    }
  }
  // Graduation cohort synonyms: 2026届 ↔ 2026年毕业 ↔ 2026年 ↔ 2026
  const cohortMatch = /^(\d{4})(?:届|年毕业|年)?$/.exec(v);
  if (cohortMatch && (kind === "cohort" || !field || /届|毕业|graduation/i.test(fieldHaystack(field)))) {
    const y = cohortMatch[1];
    for (const item of [`${y}届`, `${y}年毕业`, `${y}年`, y]) if (item !== v && !out.includes(item)) out.push(item);
  }
  // Major category / 教育部一级学科 fallback when exact major/discipline isn't in a fixed dropdown
  if (kind === "major" || kind === "majorCategory" || (field && /专业|学科|major|field of study/i.test(fieldHaystack(field)))) {
    const disc = disciplineOfMajor(v);
    if (disc && disc !== v && !out.includes(disc)) out.push(disc);
    for (const cat of majorCategoryAlternatives(v)) if (cat !== v && !out.includes(cat)) out.push(cat);
  }
  // 论文作者顺序同义词（「第一作者」↔「一作」「第1作者」「1」「独立作者」等）
  if (kind === "authorOrder" || (field && /作者顺序|作者排名|第几作者|author/i.test(fieldHaystack(field)))) {
    const authorGroups = [
      ["第一作者", "一作", "第1作者", "1", "独立作者", "通讯作者", "First Author"],
      ["共同第一作者", "共一", "并列第一作者", "第一作者", "一作", "Co-first Author"],
      ["第二作者", "二作", "第2作者", "2", "Second Author"],
      ["第三作者", "三作", "第3作者", "3", "Third Author"],
      ["通讯作者", "通信作者", "Corresponding Author"],
    ];
    for (const grp of authorGroups) {
      if (grp.some((item) => item.toLowerCase() === v.toLowerCase())) {
        for (const item of grp) if (item !== v && !out.includes(item)) out.push(item);
      }
    }
  }
  // 学术成果类型同义词
  if (kind === "type" && field && /成果|论文|专利|著作/i.test(fieldHaystack(field))) {
    const paperTypeGroups = [
      ["论文", "学术论文", "期刊论文", "会议论文", "Paper"],
      ["专利", "发明专利", "实用新型", "实用新型专利", "专利成果", "Patent"],
      ["专著", "学术专著", "著作", "出版物", "Book"],
    ];
    for (const grp of paperTypeGroups) {
      if (grp.some((item) => item.toLowerCase() === v.toLowerCase())) {
        for (const item of grp) if (item !== v && !out.includes(item)) out.push(item);
      }
    }
  }
  // Rich CN+EN semantic synonym groups (politics, nationality, recruitmentType, availability/duration)
  for (const group of SEMANTIC_SYNONYM_GROUPS) {
    if (group.some((item) => item.toLowerCase() === v.toLowerCase())) {
      for (const item of group) if (item !== v && !out.includes(item)) out.push(item);
    }
  }
  return out;
}

// 年 / 月 / 日 一个下拉一段：Moka 的月份写 1、2 …，别家写 01、1月。
function customDatePart(field, value) {
  const parts = dateParts(value);
  if (!parts) return null;
  const raw = field.datePart === "year" ? parts.y : field.datePart === "month" ? parts.m : parts.d;
  if (!raw) return null;
  const number = String(Number(raw));
  return field.datePart === "year" ? { value: number, alternatives: [`${number}年`] } : { value: number, alternatives: [number.padStart(2, "0"), `${number}月`, `${number.padStart(2, "0")}月`, `${number}日`, `${number}号`] };
}

function matchFieldOption(field, value) {
  if (!value) return null;
  // Empty options on a native <select> means a cascading child (e.g. 51job 市级下拉) whose options populate after its parent changes.
  if (!field.options || !field.options.length) return value;
  // 年 / 月 / 日 dropdowns of a split date take their own part of it.
  if (field.datePart) {
    const parts = dateParts(value);
    const wanted = parts ? Number(field.datePart === "year" ? parts.y : field.datePart === "month" ? parts.m : parts.d) : 0;
    return wanted ? field.options.find((option) => Number((/^\d{1,4}/.exec(option) || [])[0]) === wanted) || null : null;
  }
  const exact = field.options.find((option) => option === value);
  if (exact) return exact;
  const band = scoreBand(field.options, value);
  if (band) return band;
  const sem = getSemantics();
  if (sem?.pickBestOption) {
    const scored = sem.pickBestOption(value, field.options, { minScore: 0.7, ambiguityMargin: 0.06 });
    if (scored.option) return scored.option;
    if (scored.ambiguous) {
      // Allow prefix province resolution (e.g. "广东省深圳市" against ["广东省", "深圳"]) only when unambiguous.
      const prefix = field.options.filter((option) => !sem.hasNegationMismatch(option, value) && String(value).startsWith(option));
      if (prefix.length === 1) return prefix[0];
      return null;
    }
  } else {
    const fuzzy = field.options.filter((option) => option.includes(value) || value.includes(option));
    if (fuzzy.length === 1) return fuzzy[0];
    // e.g. "广东省深圳市" against ["广东省", "深圳"]: prefer the prefix province option.
    if (fuzzy.length > 1) {
      const prefix = fuzzy.filter((option) => String(value).startsWith(option));
      if (prefix.length === 1) return prefix[0];
    }
    // 全日制 between 全日制 / 非全日制: the option that doesn't negate it.
    const plain = /^[非不]/.test(value) ? [] : fuzzy.filter((option) => !option.includes(`非${value}`) && !option.includes(`不${value}`));
    if (plain.length === 1) return plain[0];
  }
  // Semantic CN+EN synonym & major-category fallback for fixed <select> / radio lists.
  const alts = customValueAlternatives(value, "", field);
  for (const alt of alts) {
    const exactAlt = field.options.find((o) => o.toLowerCase() === alt.toLowerCase() && !(sem?.hasNegationMismatch?.(o, value)));
    if (exactAlt) return exactAlt;
  }
  for (const alt of alts) {
    if (sem?.hasNegationMismatch?.(alt, value)) continue;
    const partialAlt = field.options.filter((o) => !(sem?.hasNegationMismatch?.(o, value)) && !(sem?.hasNegationMismatch?.(o, alt)) && ((alt.length >= 2 && o.toLowerCase().includes(alt.toLowerCase())) || (o.length >= 2 && alt.toLowerCase().includes(o.toLowerCase()))));
    const nonNeg = /^[非不]/.test(alt) ? partialAlt : partialAlt.filter((o) => !o.includes(`非${alt}`) && !o.includes(`不${alt}`));
    if (nonNeg.length === 1) return nonNeg[0];
  }
  return null;
}

// 「0-424 / 425-649 / 650-710」「550分以上」: score bands. A bare score (560, 7.0)
// takes the band it falls in; anything else isn't a score.
function scoreBounds(option) {
  const text = String(option || "").replace(/\s|分/g, "");
  let m = /^(\d+(?:\.\d+)?)[-~～—–至到](\d+(?:\.\d+)?)$/.exec(text);
  if (m) return [Number(m[1]), Number(m[2])];
  m = /^(?:[>≥]=?|大于等于|不低于|不少于)?(\d+(?:\.\d+)?)(?:及以上|以上|\+|或以上)?$/.exec(text);
  if (m && /以上|\+|[>≥]|大于等于|不低于|不少于/.test(text)) return [Number(m[1]), Infinity];
  m = /^(?:[<]|低于|小于|不足)?(\d+(?:\.\d+)?)(?:以下|及以下)?$/.exec(text);
  if (m && /以下|[<]|低于|小于|不足/.test(text)) return [-Infinity, Number(m[1])];
  return null;
}
function isScoreBandChoice(options) {
  const real = (options || []).filter((option) => !/^(?:请选择|未参加|未考|无|没有|暂无|其他)$/.test(String(option).trim()));
  return real.length >= 2 && real.every((option) => scoreBounds(option));
}
function scoreBand(options, value) {
  const score = /^\s*(\d+(?:\.\d+)?)\s*分?\s*$/.exec(String(value || ""));
  if (!score || !isScoreBandChoice(options)) return null;
  const n = Number(score[1]);
  return options.find((option) => { const b = scoreBounds(option); return b && n >= b[0] && n <= b[1]; }) || null;
}

// 是 / 否 questions. 「接受」 saved for 是否接受调剂 answers 是; a dropdown of
// 是 / 否 or 接受 / 不接受 takes the option that says the same thing.
const YES_NO_OPTION = /^(?:是|否|有|无|没有|yes|no|接受|不接受|服从|不服从|愿意|不愿意|同意|不同意|可以|不可以|能|不能)$/i;
function answerPolarity(value) {
  const text = String(value || "").replace(/[\s。.!！，,]/g, "");
  if (!text || text.length > 8) return null;
  if (/^(?:否|不|无|没有|暂无|no|none|n\/?a|false)/i.test(text)) return "no";
  if (/^(?:是|有|对|接受|服从|愿意|同意|可以|能|yes|y|true|ok)/i.test(text)) return "yes";
  return null;
}
function isYesNoQuestion(field) {
  return /^(?:是否|能否|可否|有无|是不是)|吗$/.test(bareLabel(field));
}
// What a yes / no field takes for `value`: the option that agrees, or 是 / 否
// in a 是否 text box. undefined: not a yes / no field, keep the value as it is.
// `describing`: a saved description (an exchange) means 是, 「无」 means 否.
function yesNoAnswer(field, value, describing = false) {
  const options = field.options?.length ? field.options : null;
  // 「是否全日制」 offering 「全日制 / 非全日制」: 是 is the option that says it, 否 the one that negates it.
  const asked = /^(?:是否|是不是)(?:为|是)?(.{2,8})$/.exec(String(bareLabel(field) || "").replace(/[?？]$/, ""))?.[1];
  if (options && asked && !options.every((option) => YES_NO_OPTION.test(String(option).trim()))) {
    const negated = (option) => new RegExp(`(?:非|不|未|无)${asked}`).test(option) || /^(?:否|no)\b/i.test(option);
    const says = options.filter((option) => option.includes(asked) && !negated(option));
    const denies = options.filter((option) => negated(option));
    if (says.length === 1 && denies.length === 1) {
      const polarity = answerPolarity(value) || (describing ? "yes" : null);
      return polarity === "yes" ? says[0] : polarity === "no" ? denies[0] : null;
    }
  }
  // 「接受（含海外）（1个月以上）/ 接受（1个月以内）/ 不接受」: once the brackets go every option has a side.
  const unbracketed = (option) => String(option).replace(/[（(][^）)]*[）)]/g, "").trim();
  if (options && options.length >= 2 && !options.every((option) => YES_NO_OPTION.test(String(option).trim())) && options.every((option) => YES_NO_OPTION.test(unbracketed(option)) && answerPolarity(unbracketed(option)))) {
    const polarity = answerPolarity(value) || (describing ? "yes" : null);
    return polarity ? options.find((option) => answerPolarity(unbracketed(option)) === polarity) || null : null;
  }
  if (options ? !options.every((option) => YES_NO_OPTION.test(String(option).trim())) : !isYesNoQuestion(field) || field.tag === "textarea" || field.tag === "richtext") return undefined;
  // A box keeps a saved description (「是否有海外经历（如有请说明）」); only a dropdown reads it as 是.
  const polarity = answerPolarity(value) || (describing && options ? "yes" : null);
  if (!polarity) return options ? null : undefined;
  if (options) return options.find((option) => answerPolarity(option) === polarity) || null;
  return polarity === "yes" ? "是" : "否";
}
// A custom dropdown whose options aren't read yet: every way of saying the same answer.
function yesNoAlternatives(value) {
  const polarity = answerPolarity(value);
  return polarity === "yes" ? ["是", "接受", "服从", "愿意", "同意", "可以", "有", "Yes"] : polarity === "no" ? ["否", "不接受", "不服从", "不愿意", "不同意", "无", "No"] : [];
}

// How many characters a box takes: its maxlength, or what it says in words or
// with a counter (「限300字」「200字以内」「0/500」).
const TEXT_LIMIT = /(?:限|不超过|不多于|最多|至多|控制在|少于)\s*(\d{2,5})\s*个?(?:汉)?字|(\d{2,5})\s*个?字(?:以内|之内|以下|内)|(?:^|[^\d/])0\s*\/\s*(\d{2,5})(?!\d)/;
function textLimitFor(field) {
  if (field.maxLength) return field.maxLength;
  // The text after a box can be the next row's caption: only a hint that starts with the limit counts.
  const hint = /^[\s（(]*(?:(?:限|不超过|不多于|最多|至多|控制在|少于)?\s*\d{2,5}\s*个?(?:汉)?字|0\s*\/\s*\d)/.test(field.hint || "") ? field.hint : "";
  const m = TEXT_LIMIT.exec(`${field.label || ""} ${field.placeholder || ""} ${hint}`);
  const limit = m ? Number(m[1] || m[2] || m[3]) : 0;
  return limit >= 10 ? limit : null;
}

// Saved text cut back to the whole sentences (or, for a short box, the whole
// phrases) that fit the limit. null: nothing sensible fits.
function fitToLimit(value, limit) {
  const text = String(value || "").trim();
  if (!limit || text.length <= limit) return text;
  for (const pattern of [/(?<=[。！？!?；;\n])/, /(?<=[，,、])/]) {
    let out = "";
    for (const piece of text.split(pattern)) {
      if ((out + piece).trim().length > limit) break;
      out += piece;
    }
    out = out.trim().replace(/[，,、；;]$/, "");
    // Prose cut at a comma still ends as a sentence.
    if (limit > 30 && out && !/[。！？!?.]$/.test(out) && out.length < limit) out += "。";
    if (out.length >= 2 && (limit <= 30 || out.length >= limit * 0.3)) return out;
  }
  return null;
}

// A mainland mobile is wanted as its 11 digits by nearly every form;
// anything else only loses its spacing when the box is too short for it.
function toHalfWidthPhoneText(raw) {
  return String(raw || "")
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/＋/g, "+")
    .replace(/[－—–]/g, "-")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .trim();
}

function normalizePhone(field, value) {
  const raw = toHalfWidthPhoneText(value);
  const compact = raw.replace(/[\s\-()]/g, "");
  if (/^(?:\+?86|0086)?1[3-9]\d{9}$/.test(compact)) {
    const bare11 = compact.replace(/^(?:\+?86|0086)/, "");
    const hint = `${field?.placeholder || ""} ${field?.hint || ""}`;
    if (/00\s*及?\s*国际区号|号码前请加\s*00|前加\s*00|0086/i.test(hint) && (!field?.maxLength || field.maxLength >= 15)) {
      return `0086${bare11}`;
    }
    if (/\+\s*86[\s-]*1\d/.test(hint) && (!field?.maxLength || field.maxLength >= 14)) {
      return `+86${bare11}`;
    }
    return bare11;
  }
  return field.maxLength && raw.length > field.maxLength ? compact : raw;
}

// Most specific first: 专业八级 before 四级, CET-6 before CET-4.
const ENGLISH_LEVELS = [
  [/tem\s*-?\s*8|专业?(?:英语)?八级|专八/i, /八级|tem\s*-?\s*8|专八/i],
  [/tem\s*-?\s*4|专业(?:英语)?四级|专四/i, /专业(?:英语)?四级|专四|tem\s*-?\s*4/i],
  [/cet\s*-?\s*6|六级/i, /六级|cet\s*-?\s*6/i],
  [/cet\s*-?\s*4|(?<!专业|专业英语)四级/i, /(?<!专业|专业英语)四级|cet\s*-?\s*4/i],
  [/ielts|雅思/i, /ielts|雅思/i],
  [/toefl|托福/i, /toefl|托福/i],
];

// "CET-6 560" against what the field actually asks: the level dropdown
// (大学英语六级), the score box (560) or the language itself (英语).
// 「CET-6 560」 out of the saved 语言成绩 rows, for a score box when 英语水平 alone has no number.
function englishExamText(profile) {
  const row = languageRows(profile).find((item) => String(item?.score || "").trim() && /cet|[四六]级|专[四八]|tem|ielts|雅思|toefl|托福|toeic|托业|pte|多邻国|duolingo|英语|english/i.test(`${item?.name || ""} ${item?.language || ""}`));
  return row ? `${row.name || row.language || ""} ${row.score}`.trim() : "";
}
const ASKS_SCORE = /成绩|分数|得分|score|marks?\b/i;

function englishExamFamily(text) {
  const s = String(text || "").trim();
  if (!s) return "";
  if (/tem\s*-?\s*8|专八|专业八级/i.test(s)) return "tem8";
  if (/tem\s*-?\s*4|专四|专业四级/i.test(s)) return "tem4";
  if (/cet\s*-?\s*6|六级|英语六级/i.test(s)) return "cet6";
  if (/cet\s*-?\s*4|四级|英语四级/i.test(s)) return "cet4";
  if (/ielts|雅思/i.test(s)) return "ielts";
  if (/toefl|托福/i.test(s)) return "toefl";
  if (/toeic|托业/i.test(s)) return "toeic";
  if (/\bgre\b/i.test(s)) return "gre";
  if (/\bgmat\b/i.test(s)) return "gmat";
  if (/\bpte\b/i.test(s)) return "pte";
  if (/多邻国|duolingo/i.test(s)) return "duolingo";
  return "";
}

function precedingEnglishLevel(field, allFields) {
  if (!Array.isArray(allFields) || !allFields.length) return "";
  const idx = allFields.findIndex((item) => item === field || (field?.id && item?.id === field.id));
  if (idx <= 0) return "";
  const sec = String(field?.section || "").trim();
  for (let i = idx - 1; i >= Math.max(0, idx - 3); i--) {
    const prev = allFields[i];
    if (!prev) continue;
    if (sec && String(prev.section || "").trim() && String(prev.section || "").trim() !== sec) break;
    const label = `${prev.label || ""} ${prev.placeholder || ""}`;
    if (/成绩|分数|得分|score|文件|上传|附件/i.test(label)) continue;
    if (/英语等级|外语等级|英语水平|语言等级|外语水平|英语考试|考试类型|考试名称/i.test(label)) {
      return String(prev.currentValue || "").trim();
    }
  }
  return "";
}

function englishValue(field, value, context = null) {
  const text = fieldHaystack(field);
  if (/成绩|分数|得分|score|marks?\b/i.test(text)) {
    const expectedFamily = englishExamFamily(context?.precedingLevel || "");
    const actualFamily = englishExamFamily(value);
    if (expectedFamily && actualFamily && expectedFamily !== actualFamily) return null;
    // 「CET-6 560」→ 560, 「雅思 6.5」→ 6.5: the exam's own number is not the score.
    const rest = String(value).replace(/cet\s*-?\s*[46]|[四六八]级|专[四八]|tem\s*-?\s*[48]|n[1-5]\b/gi, " ");
    const score = (/\d{1,3}(?:\.\d)?/.exec(rest) || [null])[0];
    if (field.options) return scoreBand(field.options, score);
    if (!score) return null;
    if (expectedFamily && actualFamily && expectedFamily === actualFamily) return score;
    // A box asking the level too (「英语等级成绩」), or a score that means nothing without its exam (雅思 6), keeps the name.
    const named = /等级|水平|级别|证书|level/i.test(text) || (/雅思|ielts|托福|toefl|gre|gmat|多邻国|duolingo|托业|toeic|pte/i.test(value) && !/cet|[四六]级/i.test(value));
    return named ? String(value).trim() : score;
  }
  if (/语种|language/i.test(text) && !/水平|等级|能力|level|proficiency|skill/i.test(text)) {
    if (field.options) return field.options.find((option) => /^(?:英语|english)$/i.test(option)) || null;
    return /[㐀-鿿]/.test(field.label || "") ? "英语" : "English";
  }
  if (!field.options) return value;
  for (const [has, option] of ENGLISH_LEVELS) {
    if (!has.test(value)) continue;
    const found = field.options.filter((item) => option.test(item));
    if (found.length === 1) return found[0];
  }
  return matchFieldOption(field, value);
}

// A dropdown under a 手机 / 电话 label is never where the number goes: it is the 区号 next to it.
function isPhoneCodeChoice(field) {
  if (field.tag !== "custom-select" && field.tag !== "select") return false;
  const text = fieldHaystack(field);
  // 「手机号码归属地」「手机运营商」 ask a place or a carrier, not the 区号.
  if (!/手机|电话|phone|mobile/i.test(text) || /类型|type|device|是否|有无|归属地|所在地|所在城市|省份|运营商|carrier|operator/i.test(text)) return false;
  return !field.options?.length || field.options.some((option) => /\+\s*\d{1,4}|区号|中国大陆|china/i.test(option));
}

// Deterministic answers for the phone type and country-code choices that
// sit next to a mainland mobile number on English forms.
function matchPhoneChoice(field, profile) {
  if (!/^(?:\+?86|0086)?1[3-9]\d{9}$/.test(toHalfWidthPhoneText(profile.phone || "").replace(/[\s\-()]/g, ""))) return null;
  const text = fieldHaystack(field);
  const labelText = `${field?.label || ""} ${field?.name || ""}`.toLowerCase();
  const codeRe = /country.{0,12}code|phone.{0,6}code|dialing code|国家.{0,4}代码|地区.{0,4}代码|国际区号|国家\/地区号码/;
  const asksPrefixInNumber = /号码前请加|前加\s*(?:00|\+|国际|区号)|请.*(?:加|带).*(?:00|区号)|with\s+(?:country|area)\s+code|include\s+(?:country|area)\s+code/i.test(`${field?.placeholder || ""} ${field?.hint || ""}`);
  if (codeRe.test(labelText) || (codeRe.test(text) && !(field.tag === "input" && asksPrefixInNumber))) {
    if (field.options) return field.options.filter((option) => /\+\s*86(?!\d)|中国大陆|^中国|china/i.test(option) && !/香港|澳门|台湾|hong kong|macau|macao|taiwan/i.test(option)).sort((a, b) => a.length - b.length)[0] || null;
    return field.tag === "custom-select" || field.tag === "input" ? "+86" : null;
  }
  // 51job pairs a <select> labeled "手机号码 *" with options ["中国大陆（+86）", "其他地区手机号"].
  if (field.options && /手机|电话|phone|mobile/i.test(text)) {
    const cn = field.options.find((option) => /\+\s*86(?!\d)|中国大陆/i.test(option) && !/香港|澳门|台湾/.test(option));
    if (cn) return cn;
  }
  // Moka / 顺丰: a closed dropdown labeled 「手机号码」 beside the number box is its 区号.
  if (isPhoneCodeChoice(field)) return "+86";
  if (field.options && /phone.{0,8}(?:device|type)|电话类型|号码类型/.test(text)) return field.options.find((option) => /^(?:mobile|cell|手机|移动电话)/i.test(option)) || null;
  return null;
}

// Places as an English form wants them: "上海" → "Shanghai", "新加坡" → "Singapore".
const PLACE_NAMES = { 中国: "China", 中国大陆: "China", 新加坡: "Singapore", 香港: "Hong Kong", 澳门: "Macao", 台湾: "Taiwan", 美国: "United States", 英国: "United Kingdom", 日本: "Japan", 韩国: "South Korea", 马来西亚: "Malaysia", 澳大利亚: "Australia", 加拿大: "Canada", 德国: "Germany", 法国: "France",
  北京: "Beijing", 上海: "Shanghai", 深圳: "Shenzhen", 广州: "Guangzhou", 杭州: "Hangzhou", 南京: "Nanjing", 苏州: "Suzhou", 成都: "Chengdu", 武汉: "Wuhan", 西安: "Xi'an", 天津: "Tianjin", 重庆: "Chongqing", 长沙: "Changsha", 厦门: "Xiamen", 青岛: "Qingdao", 合肥: "Hefei", 无锡: "Wuxi", 宁波: "Ningbo", 郑州: "Zhengzhou", 济南: "Jinan", 大连: "Dalian", 沈阳: "Shenyang", 珠海: "Zhuhai", 东莞: "Dongguan", 佛山: "Foshan", 福州: "Fuzhou", 昆明: "Kunming", 南昌: "Nanchang", 常州: "Changzhou", 潍坊: "Weifang", 烟台: "Yantai" };
const OVERSEAS_PLACES = { 新加坡: "新加坡", 香港: "香港", 澳门: "澳门", 台湾: "台湾", 美国: "美国", 英国: "英国", 日本: "日本", 韩国: "韩国", 马来西亚: "马来西亚", 澳大利亚: "澳大利亚", 加拿大: "加拿大", 德国: "德国", 法国: "法国" };

/** The country a saved 现居城市 is in: 新加坡 → 新加坡, a mainland city → 中国. */
function countryFromCity(city) {
  const text = String(city || "").replace(/[市省]$/, "").trim();
  if (!text) return null;
  const overseas = Object.keys(OVERSEAS_PLACES).find((name) => text.includes(name));
  if (overseas) return overseas;
  return Object.keys(PLACE_NAMES).some((name) => !OVERSEAS_PLACES[name] && text.includes(name)) ? "中国" : null;
}

// 「期望工作地（提示：只能填写一个城市）」「例：浙江杭州(最多3个,空格隔开)」:
// a box that says how many cities it takes gets that many, in the separator it
// names; one that says nothing gets the whole list as saved.
const CITY_COUNT = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
function citiesForField(field, value) {
  const text = String(value || "");
  const hint = `${field.label || ""} ${field.placeholder || ""} ${field.hint || ""}`;
  const cities = text.split(/[\s,，、/;；|]+/).filter(Boolean);
  if (cities.length < 2) return text;
  const numeral = "([1-9一二两三四五六])";
  const found = new RegExp(`只[能可]\\s*(?:填写|选择|填|选|输入)?\\s*${numeral}?\\s*个|(?:最多|至多|不超过|限)\\s*(?:填写|选择|填|选|输入)?\\s*${numeral}\\s*个|${numeral}\\s*个(?:城市|地点|工作地)?以内`).exec(hint);
  const limit = found ? Number(found[1] || found[2] || found[3]) || CITY_COUNT[found[1] || found[2] || found[3]] || 1 : 0;
  const kept = limit ? cities.slice(0, limit) : cities;
  if (!limit && !/空格|逗号|顿号|分号|分隔|隔开/.test(hint)) return text;
  const separator = /空格/.test(hint) ? " " : /顿号/.test(hint) ? "、" : /分号/.test(hint) ? "；" : /逗号/.test(hint) ? "," : (/[,，]/.exec(text)?.[0] ?? "、");
  return kept.join(separator);
}

function placeForField(field, value) {
  const text = String(value || "").trim();
  if (!/[㐀-鿿]/.test(text)) return text;
  const own = `${field.label || ""}${field.placeholder || ""}`;
  const english = (/[a-z]/i.test(own) && !/[㐀-鿿]/.test(own)) || (field.options?.length && field.options.every((option) => !/[㐀-鿿]/.test(option)));
  if (!english) return text;
  const name = Object.keys(PLACE_NAMES).sort((a, b) => b.length - a.length).find((key) => text.replace(/[市省]$/, "") === key || text.startsWith(key));
  if (!name) return text;
  if (field.options) return field.options.find((option) => option.toLowerCase() === PLACE_NAMES[name].toLowerCase()) || field.options.find((option) => option.toLowerCase().startsWith(PLACE_NAMES[name].toLowerCase())) || PLACE_NAMES[name];
  return PLACE_NAMES[name];
}

function matchFlatField(field, rawProfile, allFields = null) {
  if (isThirdPartyField(field)) return null;
  const profile = enrichProfileWithDerived(rawProfile);
  const haystack = fieldHaystack(field);
  const englishCtx = allFields ? { precedingLevel: precedingEnglishLevel(field, allFields) } : null;
  // Broad English tokens often occur inside a different question's label.
  if (/company.?name|employer.?name|school.?name|岗位名称|公司名称|企业名称/.test(haystack)) return null;
  // 「是否获得国家奖学金」「是否获得过校级荣誉」: answered from the saved awards, once there are any.
  const awardQ = /^是否(?:曾)?(?:获得|获|荣获)过?(.{2,12}?)(?:奖励)?$/.exec(bareLabel(field) || "");
  if (awardQ && /奖|荣誉|称号|三好|优秀|标兵|竞赛/.test(awardQ[1]) && (profile.awards || []).some((item) => item?.name)) {
    const wanted = awardQ[1].replace(/^(?:过|的)/, "");
    const tier = /(国家|国际|省|市|校|院)级/.exec(wanted)?.[0];
    const generic = /^(?:任何|相关)?(?:奖项|奖励|荣誉|获奖)$/.test(wanted);
    // 「国家级奖项」 is about the level, not a name: 「全国大学生…竞赛一等奖」 with level 国家级 counts.
    const has = (profile.awards || []).some((item) => {
      const text = `${item?.name || ""} ${item?.level || ""}`;
      return generic || (tier ? text.includes(tier) || (tier === "国家级" && /全国|国家/.test(item?.name || "")) : text.includes(wanted));
    });
    return yesNoAnswer(field, has ? "是" : "否", true) || matchFieldOption(field, has ? "是" : "否");
  }
  const phoneChoice = matchPhoneChoice(field, profile);
  if (phoneChoice) return phoneChoice;
  // Inside a 语言能力 module the bare 语种 / 等级 / 证书 boxes are about English.
  if (profile.english && /语言|外语|英语|language/i.test(field.section || "") && /语种|等级|证书|成绩|分数|水平|level|score|certificat|language/i.test(haystack)) {
    const english = englishValue(field, String(profile.english), englishCtx) || (ASKS_SCORE.test(haystack) && englishExamText(profile) ? englishValue(field, englishExamText(profile), englishCtx) : null);
    if (english) return english;
  }
  // GPA scale / rank percentage numeric transform
  if (/(?:gpa|绩点).{0,6}(?:满分|满绩|总分|制|scale|out\s*of)|(?:满分|满绩).{0,6}(?:gpa|绩点)/i.test(haystack)) {
    const scale = deriveGpaForField(field, latestEducation(profile)?.gpa || profile.gpa, null);
    if (scale) return scale;
  }
  const applyRuleMatch = (rule) => {
    let value = rule.get(profile, field);
    if (!value) return null;
    if (rule.cohort && field.options) {
      const cohort = deriveGraduationCohort(profile);
      if (cohort) {
        const hit = [cohort.cohort, `${cohort.year}年毕业`, `${cohort.year}年`, cohort.year].map((v) => matchFieldOption(field, v)).find(Boolean);
        if (hit) return hit;
      }
    }
    if (rule.recruitmentType && field.options) {
      const hit = matchFieldOption(field, value);
      if (hit) return hit;
    }
    if (rule.rank && (field.type === "number" || /%|百分比|百分位/.test(haystack))) {
      const pct = rankPercent(value);
      if (pct !== null) return String(pct);
    }
    if (rule.studyForm) {
      const form = studyFormValue(field, latestEducation(profile));
      return form || null;
    }
    if (rule.phone) value = normalizePhone(field, value);
    if (rule.english) {
      const english = englishValue(field, String(value), englishCtx) || (ASKS_SCORE.test(haystack) && englishExamText(profile) ? englishValue(field, englishExamText(profile), englishCtx) : null);
      return english || null;
    }
    // Dates follow the field's own precision and format (出生年月 → 2002-03).
    if (rule.exactDay && !dateParts(value)?.d && dateFormatFor(field).precision === "day" && !field.options) return null;
    if (rule.date) {
      if (field.options?.length) {
        const dm = /(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/.exec(String(value || "").trim());
        const REL_RE = /随时|立即|一周内|1周内|两周内|2周内|半个月|一个月内|1个月内|一月内|三个月内|3个月内|三月内|三个月以上|3个月以上|三个月后|3个月后|半年|面议|待定|asap|immediately/i;
        if (dm && field.options.filter((o) => REL_RE.test(String(o))).length >= 2) {
          const targetDate = new Date(Number(dm[1]), Number(dm[2]) - 1, dm[3] ? Number(dm[3]) : 1);
          const now = new Date();
          const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          const diffDays = Math.ceil((targetDate.getTime() - today.getTime()) / 86400000);
          const pats = diffDays <= 0
            ? [/随时|立即|即刻|asap|immediately/i, /一周内|1周内|7天内|一星期内/i, /一个月内|1个月内|一月内/i]
            : diffDays <= 7
              ? [/一周内|1周内|7天内|一星期内/i, /随时|立即/i, /两周内|2周内|半个月/i, /一个月内|1个月内|一月内/i]
              : diffDays <= 31
                ? [/一个月内|1个月内|一月内|30天内|1月内/i, /两周内|2周内|半个月/i, /三个月内|3个月内|三月内|1[-~～至到]3个月/i]
                : diffDays <= 93
                  ? [/三个月内|3个月内|三月内|1[-~～至到]3个月|两个月内|2个月内/i, /三个月以上|3个月以上|三个月后|3个月后/i]
                  : [/三个月以上|3个月以上|三个月后|3个月后|大于3个月|超过3个月|半年/i, /面议|待定|协商/i];
          for (const re of [...pats, /面议|待定|协商|其他/i]) {
            const hit = field.options.find((o) => re.test(String(o)));
            if (hit) return hit;
          }
        }
      }
      value = formatDateForField(field, value) || (field.options ? value : "");
    }
    if (!value) return null;
    if (rule.englishName) value = placeForField(field, value);
    if (rule.cities) value = citiesForField(field, value);
    // A yes / no question takes 是 / 否 (or its own wording of them), whatever the saved phrasing.
    const yesNo = rule.yesNo === "options-only" && !field.options?.length ? undefined : yesNoAnswer(field, value, !!rule.yesNo);
    if (yesNo !== undefined) return yesNo || null;
    if (rule.noReferral) return field.options.find((option) => NO_REFERRAL.test(String(option).trim())) || null;
    if (rule.workYears && field.options) {
      if (profile.workYears) {
        const direct = matchFieldOption(field, value);
        if (direct) return direct;
        const years = Number(String(value).match(/\d+(?:\.\d+)?/)?.[0]);
        if (Number.isFinite(years)) {
          const range = field.options.find((option) => {
            const nums = String(option).match(/\d+/g)?.map(Number);
            if (!nums?.length) return false;
            if (/以下|以内|under|less/i.test(option)) return years <= nums[0];
            if (/以上|\+|more|over/i.test(option)) return years >= nums[0];
            if (nums.length >= 2) return years >= nums[0] && years <= nums[1];
            return years === nums[0];
          });
          if (range) return range;
        }
      }
      if (!studyingNow(profile)) return null;
      return field.options.find((option) => /应届/.test(String(option).trim())) || field.options.find((option) => /无工作|无经验|^无$|^0\s*年?$|在校/.test(String(option).trim())) || field.options.find((option) => /1\s*年以下|一年以下|1年以内/.test(String(option))) || null;
    }
    // 「前 20%」-style buckets: the narrowest one the saved rank fits in.
    if (rule.rank && field.options) {
      const bucket = rankBucketOption(field.options, value);
      if (bucket) return bucket;
    }
    if (rule.nationality && field.options) {
      const own = field.options.find((option) => /^(?:中国|中国大陆|中华人民共和国|china|chinese)$/i.test(String(option).trim()));
      if (own) return own;
    }
    // A choice field still has to hit one of its own options.
    return rule.degree ? matchDegreeOption(field, isDegreeTitleField(field) ? degreeValueFor(field, highestEducation(profile)) || value : value, highestEducation(profile)) : matchFieldOption(field, value);
  };
  for (const rule of BASIC_FIELD_RULES) {
    if (!basicRuleMatches(rule, field)) continue;
    const matched = applyRuleMatch(rule);
    if (matched) return matched;
  }
  // Guarded canonical semantic fallback for noisily formatted labels (never touches sensitive/third-party/conflicting labels).
  const sem = getSemantics();
  if (sem?.matchedCanonicalKey && !isNeverGuessField(field) && !isThirdPartyField(field)) {
    const rawLabel = String(field.label || field.placeholder || field.name || "").trim();
    const normLabel = sem.normalizeLabel ? sem.normalizeLabel(rawLabel) : rawLabel;
    const canon = sem.matchedCanonicalKey(rawLabel) || (normLabel && sem.matchedCanonicalKey(normLabel));
    if (canon) {
      for (const rule of BASIC_FIELD_RULES) {
        if (rule.not && rule.not.test(rule.phone ? sanitizePhoneHintForNot(haystack) : haystack)) continue;
        if (rule.when && !rule.when(field)) continue;
        const keyHit = rule.keys.find((k) => sem.matchedCanonicalKey(k) === canon);
        if (!keyHit) continue;
        if (sem.hasQuestionSemanticConflict?.(keyHit, rawLabel)?.conflict) continue;
        if (sem.hasNegationMismatch?.(keyHit, rawLabel)) continue;
        const matched = applyRuleMatch(rule);
        if (matched) return matched;
      }
    }
  }
  // Fallback for explicit input[type="tel"] or autocomplete="tel"/"tel-national" when visual labels are absent/ambiguous.
  const isTelHint =
    !field.options &&
    (field.type === "tel" || /^(?:(?:billing|shipping|home|mobile)\s+)?tel(?:-national)?$/i.test(String(field.autocomplete || "").trim()));
  if (isTelHint && profile.phone) {
    const notHaystack = sanitizePhoneHintForNot(haystack);
    const blocked = /固定电话|座机|固话|家庭电话|办公电话|单位电话|传真|区号|分机|归属地|运营商|验证码|动态码|密码|landline|home phone|work phone|office phone|fax|area code|country code|dialing code|extension|carrier|operator|otp|captcha|code|password/i.test(notHaystack);
    if (!blocked) return normalizePhone(field, profile.phone);
  }
  return null;
}

function matchBasicField(field, profile, rowIndexes, allFields = null) {
  // A saved full name cannot safely be split into first/last/given/family
  // names (especially for bilingual forms). Leave these for the applicant.
  if (isSplitNameField(field)) return null;
  const repeat = resolveRepeatField(field, rowIndexes);
  if (repeat) return repeatFieldValue(field, repeat, profile);
  return matchFlatField(field, profile, allFields);
}

// The 网申资料 field a hand-typed answer in this box would fill: the same
// rule that fills the box, so nothing is learned that would not be used.
function learnableProfileKey(field) {
  if (isThirdPartyField(field)) return null;
  const haystack = fieldHaystack(field);
  if (/company.?name|employer.?name|school.?name|岗位名称|公司名称|企业名称/.test(haystack)) return null;
  const rule = BASIC_FIELD_RULES.find((item) => basicRuleMatches(item, field));
  if (!rule || !rule.learn) return null;
  // User's own 身份证 / 证件类型 / 护照 hand-typed on a form can be learned directly
  // into their local profile; other restricted fields (password, bank, captcha) stay blocked.
  if (isNeverGuessField(field) && !["idType", "idNumber", "passportNumber"].includes(rule.learn)) return null;
  // A score box ("英语成绩 580") holds part of the level, not the level.
  if (rule.english && /成绩|分数|得分|score/i.test(haystack)) return null;
  return rule.learn;
}

function isNeverGuessField(field) {
  const haystack = fieldHaystack(field);
  return isSplitNameField(field) || NEVER_GUESS_KEYWORDS.some((k) => haystack.includes(k.toLowerCase()));
}

function portalContext(rawUrl) {
  const url = new URL(rawUrl);
  const suMatch = /\/SU([a-f0-9]{16,40})(?:\/|$)/i.exec(url.pathname);
  if (suMatch && (/(^|\.)(dayee\.com|hotjob\.cn)$/i.test(url.hostname) || /\/(?:pb|wecruit)\//i.test(url.pathname))) {
    return `tenant:v2:${url.origin}/SU${suMatch[1]}`;
  }
  const sharedHost = /(?:^|\.)(?:mokahr\.com|beisen\.com|zhiye\.com|italent\.cn|dayee\.com|hotjob\.cn|feishu\.cn|jobs\.feishu\.cn|zhaopin\.com|zhipin\.com|liepin\.com|51job\.com|lagou\.com|nowcoder\.com|shixiseng\.com)$/i.test(url.hostname);
  const tenant = [...url.searchParams].filter(([key]) => /^(?:company|companyId|tenant|tenantId|organization|orgid|brand|recruitment)$/i.test(key)).sort(([a], [b]) => a.localeCompare(b));
  // An explicit tenant on a recognised shared portal is stable across steps.
  // Unknown hosts, query-routed tenants and SPA routes stay page-specific.
  // v2 prevents reuse of legacy origin-only memories; never truncate identity.
  if (sharedHost && tenant.length) return `tenant:v2:${url.origin}?${new URLSearchParams(tenant)}`;
  for (const key of [...url.searchParams.keys()]) if (/^(utm_.+|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return `page:v2:${url.href}`;
}


// Injected (extension only): attaches the resume to the inputs that
// markResumeFileInputs tagged. Chrome extensions can't pass a local path the
// way Electron's CDP does, so the bytes arrive base64-encoded and become a
// File set through DataTransfer — the same thing a drag-and-drop produces.
function attachResumeFile(base64, filename, mimeType) {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const inputs = roots.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll('input[type="file"][data-cp-resume-upload="1"]') : []));
  if (!inputs.length) return 0;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  let attached = 0;
  for (const input of inputs) {
    if (input.disabled || input.files?.length) continue;
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], filename, { type: mimeType || "application/octet-stream" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    if (input.files && input.files.length) attached++;
  }
  return attached;
}

function attachTypedFile(role, base64, filename, mimeType) {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const sel = `input[type="file"][data-cp-upload-role="${CSS.escape(role)}"]`;
  const inputs = roots.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(sel) : []));
  if (!inputs.length) return 0;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  let attached = 0;
  for (const input of inputs) {
    if (input.disabled || input.files?.length) continue;
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], filename, { type: mimeType || "application/octet-stream" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    if (input.files && input.files.length) attached++;
  }
  return attached;
}

// Injected (extension only, top frame): the extension's progress/result box.
// The popup closes as soon as the applicant clicks into the page, so the
// outcome is shown on the page itself, in a shadow root the site's CSS can't
// restyle. `payload` is the same {phase, message, details} status object.
function showPageStatus(payload) {
  const HOST_ID = "jobcompass-autofill-status";
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "position:fixed;top:16px;right:16px;z-index:2147483647;";
    host.attachShadow({ mode: "open" });
    document.documentElement.appendChild(host);
  }
  const root = host.shadowRoot;
  root.textContent = "";
  const style = document.createElement("style");
  style.textContent = ".box{box-sizing:border-box;width:356px;max-height:64vh;overflow:auto;padding:12px 14px;border-radius:14px;background:#fff;color:#1f2328;border:1px solid #d0d7de;box-shadow:0 10px 28px rgba(0,0,0,.18);font:13px/1.55 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif}.error{border-color:#f5a3a3;background:#fff5f5}.head{display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:600;margin-bottom:6px}.close{cursor:pointer;border:0;background:none;font-size:16px;line-height:1;color:#57606a}.chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 6px}.chip{font-size:11px;padding:2px 7px;border-radius:999px;background:#f3f4f6;color:#374151}.chip.ok{background:#ede9fe;color:#5b21b6}.chip.warn{background:#fef3c7;color:#92400e}.chip.err{background:#fee2e2;color:#b91c1c}ul{margin:6px 0 0;padding-left:18px}li{margin:1px 0}.manual{margin-top:6px;color:#b42318}@media(prefers-color-scheme:dark){.box{background:#1c1c1e;color:#f5f5f7;border-color:rgba(255,255,255,.16);box-shadow:0 12px 32px rgba(0,0,0,.45)}.error{border-color:#8b2c2c;background:#2c181a}.close{color:#a1a1aa}.chip{background:rgba(255,255,255,.1);color:#e4e4e7}.chip.ok{background:rgba(139,92,246,.28);color:#ddd6fe}.chip.warn{background:rgba(245,158,11,.22);color:#fde68a}.chip.err{background:rgba(239,68,68,.22);color:#fca5a5}.manual{color:#ff8080}}";
  const box = document.createElement("div");
  box.className = "box" + (payload.phase === "error" ? " error" : "");
  const head = document.createElement("div");
  head.className = "head";
  const title = document.createElement("span");
  title.textContent = payload.phase === "done" ? "求职罗盘 · 填写完成" : payload.phase === "error" ? "求职罗盘 · 没能填写" : "求职罗盘 · 填写中…";
  const close = document.createElement("button");
  close.className = "close";
  close.textContent = "×";
  close.addEventListener("click", () => host.remove());
  head.append(title, close);
  box.append(head);
  if (payload.summary && payload.phase === "done") {
    const chips = document.createElement("div");
    chips.className = "chips";
    const addChip = (text, cls) => { const s = document.createElement("span"); s.className = `chip ${cls || ""}`; s.textContent = text; chips.appendChild(s); };
    addChip(`已填 ${payload.summary.filled || 0}`, "ok");
    if (payload.summary.healed) addChip(`自愈 ${payload.summary.healed}`, "ok");
    if (payload.summary.uploaded) addChip(`附件 ${payload.summary.uploaded}`, "ok");
    if (payload.summary.manual) addChip(`待核对 ${payload.summary.manual}`, "warn");
    if (payload.summary.preflight?.validationErrors) addChip(`报错 ${payload.summary.preflight.validationErrors}`, "err");
    box.append(chips);
  }
  const message = document.createElement("div");
  message.textContent = payload.message || "";
  box.append(message);
  const manual = (payload.details || []).filter((item) => item.source === "manual");
  if (manual.length) {
    const note = document.createElement("div");
    note.className = "manual";
    note.textContent = `需要你手填（${manual.length}）：`;
    const list = document.createElement("ul");
    for (const item of manual.slice(0, 12)) {
      const li = document.createElement("li");
      li.textContent = item.label;
      list.appendChild(li);
    }
    box.append(note, list);
  }
  root.append(style, box);
  return true;
}

// Self-contained Shadow-DOM In-Page Floating Field Inspector HUD.
// Stamps field metadata onto autofilled/unfilled controls and mounts a single
// isolated floating pill when hovering/focusing/clicking them, dispatching
// `jobcompass:inspector-action` (caught safely by browser-guest-preload.js).
function installFieldInspector(metaById = {}, nonce = "") {
  const _nonce = typeof nonce === "string" ? nonce : "";
  if (_nonce || typeof document.__cpInspectorNonce !== "string") {
    document.__cpInspectorNonce = _nonce;
  }
  const HOST_ID = "jobcompass-field-inspector";
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const findOne = (sel) => { for (const root of roots) { const hit = root.querySelector?.(sel); if (hit) return hit; } return null; };
  const findAll = (sel) => roots.flatMap((root) => Array.from(root.querySelectorAll ? root.querySelectorAll(sel) : []));
  const esc = (s) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, "\\$&"));
  const store = (document.__cpInspectorMeta = Object.assign(document.__cpInspectorMeta || {}, metaById || {}));
  let tagged = 0;
  for (const [id, meta] of Object.entries(metaById || {})) {
    const el = findOne(`[data-cp-fill-id="${esc(id)}"]`) || findOne(`[data-cp-fill-id="${esc(id)}:0"]`);
    if (!el) continue;
    const isMember = el.getAttribute("data-cp-fill-id")?.includes(":");
    const hostEl = isMember
      ? (el.parentElement?.closest?.("[data-cp-fill-id]:not([data-cp-fill-id*=':']), [role='radiogroup'], .ant-radio-group, .el-radio-group, .phoenix-radio-group, .ant-checkbox-group, .el-checkbox-group, .arco-radio-group, .semi-radio-group, fieldset") || el.closest?.("label") || el.parentElement || el)
      : el;
    hostEl.classList?.remove("jc-filled", "jc-low-conf", "jc-unfilled");
    const cls = meta.source === "manual" ? "jc-unfilled" : meta.confidence === "low" || meta.source === "ai" ? "jc-low-conf" : "jc-filled";
    hostEl.classList?.add(cls);
    hostEl.setAttribute("data-cp-hud-state", cls);
    hostEl.setAttribute("data-cp-hud-id", id);
    tagged++;
  }
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "position:fixed;top:0;left:0;z-index:2147483646;pointer-events:none;";
    host.attachShadow({ mode: "open" });
    document.documentElement.appendChild(host);
  }
  const shadow = host.shadowRoot;
  if (!shadow.querySelector(".jc-hud-pill")) {
    shadow.textContent = "";
    const style = document.createElement("style");
    style.textContent =
      ".jc-hud-pill{position:fixed;display:none;pointer-events:auto;flex-direction:column;gap:6px;padding:6px 10px;border-radius:12px;background:rgba(24,24,27,.95);color:#fafafa;border:1px solid rgba(255,255,255,.16);box-shadow:0 8px 24px rgba(0,0,0,.32);font:12px/1.3 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;backdrop-filter:blur(8px);max-width:340px}" +
      ".jc-hud-row{display:flex;align-items:center;gap:6px;white-space:nowrap}" +
      ".jc-hud-lbl{max-width:130px;overflow:hidden;text-overflow:ellipsis;font-weight:600}" +
      ".jc-hud-badge{font-size:10px;padding:1px 6px;border-radius:999px;background:rgba(139,92,246,.32);color:#e9d5ff}" +
      ".jc-hud-badge.low{background:rgba(245,158,11,.28);color:#fde68a}" +
      ".jc-hud-badge.manual{background:rgba(239,68,68,.28);color:#fecaca}" +
      ".jc-hud-btn{cursor:pointer;border:0;border-radius:999px;padding:3px 8px;font:11px/1.3 inherit;background:rgba(255,255,255,.12);color:#fff;transition:background .12s}" +
      ".jc-hud-btn:hover{background:rgba(255,255,255,.24)}" +
      ".jc-hud-btn.ai{background:rgba(168,85,247,.42)}" +
      ".jc-hud-btn.primary{background:#16a34a;color:#fff}" +
      ".jc-hud-btn.primary:hover{background:#15803d}" +
      ".jc-hud-editor{display:none;flex-direction:column;gap:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.12);min-width:250px}" +
      ".jc-hud-editor.open{display:flex}" +
      ".jc-hud-input{box-sizing:border-box;width:100%;padding:5px 8px;border-radius:6px;border:1px solid rgba(255,255,255,.24);background:rgba(255,255,255,.08);color:#fff;font:12px/1.35 inherit;outline:none}" +
      ".jc-hud-input:focus{border-color:#a78bfa}" +
      ".jc-hud-chips{display:flex;flex-wrap:wrap;gap:4px;max-height:76px;overflow:auto}" +
      ".jc-hud-chip{cursor:pointer;border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:2px 7px;font:11px/1.2 inherit;background:rgba(255,255,255,.08);color:#e4e4e7}" +
      ".jc-hud-chip:hover,.jc-hud-chip.active{background:rgba(139,92,246,.45);border-color:#c4b5fd;color:#fff}" +
      ".jc-hud-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}" +
      ".jc-hud-check{display:flex;align-items:center;gap:4px;font-size:11px;color:#d4d4d8;cursor:pointer;user-select:none}" +
      ".jc-hud-actions{display:flex;align-items:center;gap:5px}";
    const pill = document.createElement("div");
    pill.className = "jc-hud-pill";
    pill.setAttribute("role", "toolbar");
    pill.setAttribute("aria-label", "求职罗盘字段操作");
    const row = document.createElement("div");
    row.className = "jc-hud-row";
    const lbl = document.createElement("span");
    lbl.className = "jc-hud-lbl";
    const badge = document.createElement("span");
    badge.className = "jc-hud-badge";
    const mkBtn = (text, action, extraCls = "") => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `jc-hud-btn ${extraCls}`.trim();
      btn.textContent = text;
      btn.dataset.action = action;
      return btn;
    };
    const undoBtn = mkBtn("撤回此项", "undo-field");
    const rememberBtn = mkBtn("修正并记住", "remember-field");
    const askBtn = mkBtn("问小欧", "ask-xiaoou", "ai");
    row.append(lbl, badge, undoBtn, rememberBtn, askBtn);

    const editor = document.createElement("div");
    editor.className = "jc-hud-editor";
    const editorInput = document.createElement("input");
    editorInput.type = "text";
    editorInput.className = "jc-hud-input";
    editorInput.placeholder = "输入正确的值…";
    const chipsBox = document.createElement("div");
    chipsBox.className = "jc-hud-chips";
    const foot = document.createElement("div");
    foot.className = "jc-hud-foot";
    const checkLbl = document.createElement("label");
    checkLbl.className = "jc-hud-check";
    const crossSiteCb = document.createElement("input");
    crossSiteCb.type = "checkbox";
    crossSiteCb.className = "jc-hud-cross-site";
    crossSiteCb.checked = true;
    checkLbl.append(crossSiteCb, document.createTextNode("跨公司通用记住"));
    const actions = document.createElement("div");
    actions.className = "jc-hud-actions";
    const cancelBtn = mkBtn("取消", "cancel-remember");
    const saveBtn = mkBtn("保存并记住", "confirm-remember", "primary");
    actions.append(cancelBtn, saveBtn);
    foot.append(checkLbl, actions);
    editor.append(editorInput, chipsBox, foot);

    pill.append(row, editor);
    shadow.append(style, pill);
  }
  if (!document.__cpFieldInspectorInstalled) {
    document.__cpFieldInspectorInstalled = true;
    const pill = shadow.querySelector(".jc-hud-pill");
    const lbl = shadow.querySelector(".jc-hud-lbl");
    const badge = shadow.querySelector(".jc-hud-badge");
    const undoBtn = shadow.querySelector('[data-action="undo-field"]');
    const editor = shadow.querySelector(".jc-hud-editor");
    const editorInput = shadow.querySelector(".jc-hud-input");
    const chipsBox = shadow.querySelector(".jc-hud-chips");
    const crossSiteCb = shadow.querySelector(".jc-hud-cross-site");
    let activeTarget = null;
    let activeMeta = null;
    let hideTimer = null;
    let editorOpen = false;
    const PLACEHOLDER_RE = /^(?:请|点击|點擊)?(?:选择|选取|输入|填写|搜索)|^(?:select|choose|search|please (?:select|choose|enter))\b|^(?:--|—)|^(?:此项|该项|本项)?必填|未填写$|不能为空$|^(?:this field is )?required\b|^(?:invalid\s*date|nan)$/i;
    const clean = (s) => String(s || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
    const readHudFieldValue = (el, meta) => {
      if (!el) return "";
      const hudId = meta?.id || el.getAttribute?.("data-cp-hud-id") || (el.getAttribute?.("data-cp-fill-id") || "").replace(/:\d+$/, "");
      if (hudId) {
        const members = findAll(`[data-cp-fill-id^="${esc(hudId)}:"]`);
        if (members.length) {
          const optTxt = (m) => clean(m.closest?.("label")?.textContent || m.value);
          if (members[0].type === "checkbox") return members.filter((m) => m.checked).map(optTxt).filter(Boolean).join("、");
          const checked = members.find((m) => m.checked);
          return checked ? optTxt(checked) : "";
        }
      }
      const tag = el.tagName?.toLowerCase() || "";
      if (tag === "select") {
        const opt = el.options?.[el.selectedIndex];
        const t = clean(opt?.textContent);
        return opt?.value && !PLACEHOLDER_RE.test(t) ? t : "";
      }
      if (el.getAttribute?.("role") === "radiogroup") return clean(el.querySelector?.("[role='radio'][aria-checked='true']")?.textContent);
      if (el.classList?.contains?.("phoenix-radio-group")) {
        const ch = Array.from(el.querySelectorAll?.(".phoenix-radio") || []).find((c) => c.classList?.contains("phoenix-radio--checked") || !!c.querySelector?.(".phoenix-radio__circle--checked, .phoenix-radio__dot--checked"));
        return clean((ch?.querySelector?.(".phoenix-radio__radio-text") || ch)?.textContent);
      }
      if (el.isContentEditable && tag !== "input" && tag !== "textarea") return clean(el.innerText ?? el.textContent);
      if (tag === "input" || tag === "textarea") return String(el.value || "").trim();
      const multiTags = Array.from(el.querySelectorAll?.(".ant-select-multiple .ant-select-selection-item-content, .ant-select-multiple .ant-select-selection-item, .atsx-select-multiple .atsx-select-selection-item, .el-select__tags .el-select__tags-text, .semi-select-multiple .semi-tag-content, .arco-select-view-multiple .arco-tag-content, .next-select-multiple .next-tag-body, .mtd-select-multiple .mtd-tag-text, .select__multi-value__label, .phoenix-select__tag, .ud__select__tag") || []).map((n) => clean(n.textContent)).filter((t) => t && !PLACEHOLDER_RE.test(t));
      if (multiTags.length) return [...new Set(multiTags)].join("、");
      const primary = el.querySelector?.(".ant-select-selection-item, .atsx-select-selection-item, .ant-select-selection-selected-value, .atsx-select-selection-selected-value, .sd-Select-singleValue, [class*='singleValue'], .ud__select__selector__selectItem, .ud__select__tag, .phoenix-select__tipEle, .semi-select-selection-text, .arco-select-view-value, .n-base-selection-input__content, .n-base-selection-tag-wrapper, .t-select__single, .next-select-values em, .next-select-values, .mtd-select-tags-text, .select__single-value, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__placeholder):not(.el-select__input-wrapper), .el-select__placeholder:not(.is-transparent), .el-select__tags-text, .select2-selection__rendered, .chosen-single span");
      if (primary) {
        const val = clean(primary.textContent || primary.getAttribute?.("title"));
        if (val && !PLACEHOLDER_RE.test(val)) return val;
      }
      const rendered = el.querySelector?.(".ant-select-selection__rendered");
      if (rendered && typeof rendered.cloneNode === "function") {
        const copy = rendered.cloneNode(true);
        copy.querySelectorAll?.("[class*='placeholder'], [hidden], [aria-hidden='true']").forEach((n) => n.remove());
        const val = clean(copy.textContent);
        if (val && !PLACEHOLDER_RE.test(val)) return val;
      }
      const ariaSel = el.querySelector?.("[aria-selected='true']:not([role='option']), span[title]:not([class*='clear']):not([class*='arrow']):not([aria-hidden='true'])");
      if (ariaSel && !ariaSel.closest?.("[role='listbox'], [role='option'], ul, ol")) {
        const val = clean(ariaSel.getAttribute?.("title") || ariaSel.textContent);
        if (val && !PLACEHOLDER_RE.test(val) && !/^(?:clear|close|remove|delete|清除|清空|关闭|删除|取消)$/i.test(val)) return val;
      }
      const innerInp = el.querySelector?.("input:not([type='hidden'])");
      if (innerInp && clean(innerInp.value) && !PLACEHOLDER_RE.test(clean(innerInp.value))) return clean(innerInp.value);
      return "";
    };
    const readHudFieldOptions = (el, meta) => {
      if (Array.isArray(meta?.options) && meta.options.length) return meta.options;
      if (!el) return [];
      const hudId = meta?.id || el.getAttribute?.("data-cp-hud-id") || (el.getAttribute?.("data-cp-fill-id") || "").replace(/:\d+$/, "");
      if (hudId) {
        const members = findAll(`[data-cp-fill-id^="${esc(hudId)}:"]`);
        if (members.length) return members.map((m) => clean(m.closest?.("label")?.textContent || m.value)).filter(Boolean);
      }
      if (el.tagName?.toLowerCase() === "select") {
        return Array.from(el.options || []).filter((o) => !o.disabled && !!o.value && !PLACEHOLDER_RE.test(clean(o.textContent))).map((o) => clean(o.textContent)).filter(Boolean);
      }
      if (el.getAttribute?.("role") === "radiogroup") {
        return Array.from(el.querySelectorAll?.("[role='radio']") || []).map((c) => clean(c.textContent)).filter(Boolean);
      }
      return [];
    };
    const findVisibleRect = (node) => {
      if (!node || typeof node.getBoundingClientRect !== "function") return null;
      const direct = node.getBoundingClientRect();
      if (direct.width > 0 && direct.height > 0) return direct;
      const child = node.querySelector?.("input, span, label, div");
      if (child && typeof child.getBoundingClientRect === "function") {
        const cr = child.getBoundingClientRect();
        if (cr.width > 0 && cr.height > 0) return cr;
      }
      let p = node.parentElement;
      for (let d = 0; p && d < 4; d++, p = p.parentElement) {
        const pr = p.getBoundingClientRect?.();
        if (pr && pr.width > 0 && pr.height > 0) return pr;
      }
      return null;
    };
    const closeEditor = () => {
      editorOpen = false;
      editor.classList.remove("open");
    };
    const cancelHide = () => { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } };
    const scheduleHide = () => {
      if (editorOpen) return;
      cancelHide();
      hideTimer = setTimeout(() => { if (!editorOpen) pill.style.display = "none"; }, 260);
    };
    const showFor = (el) => {
      if (!el || !el.isConnected || editorOpen) return;
      const hudId = el.getAttribute("data-cp-hud-id") || (el.getAttribute("data-cp-fill-id") || "").replace(/:\d+$/, "");
      const meta = (document.__cpInspectorMeta && document.__cpInspectorMeta[hudId]) || null;
      const filledSrc = el.getAttribute("data-cp-filled");
      if (!meta && !filledSrc) return;
      const rect = findVisibleRect(el);
      if (!rect) return;
      cancelHide();
      activeTarget = el;
      activeMeta = meta || { id: hudId, label: el.getAttribute("data-cp-fill-label") || "字段", source: filledSrc || "profile", confidence: "high", mappingKey: el.getAttribute("data-cp-mapping-key") || "" };
      lbl.textContent = activeMeta.label || "字段";
      const srcMap = { profile: "资料", memory: "记忆", ai: "AI草稿", manual: "需手填" };
      const confMap = { high: "高", medium: "中", low: "低" };
      badge.textContent = `${srcMap[activeMeta.source] || "已填"} · ${confMap[activeMeta.confidence] || "中"}`;
      badge.className = "jc-hud-badge" + (activeMeta.source === "manual" ? " manual" : activeMeta.confidence === "low" || activeMeta.source === "ai" ? " low" : "");
      undoBtn.style.display = activeMeta.source === "manual" ? "none" : "inline-block";
      closeEditor();
      const top = Math.max(8, rect.top - 36);
      const left = Math.max(8, Math.min(window.innerWidth - 350, rect.left));
      pill.style.top = `${top}px`;
      pill.style.left = `${left}px`;
      pill.style.display = "inline-flex";
    };
    const writeEditedValue = async (el, meta, nextVal) => {
      if (!el) return;
      const stampEl = (node) => {
        if (!node || typeof node.setAttribute !== "function") return;
        node.setAttribute("data-cp-user-edited", "1");
        node.setAttribute("data-cp-user-edited-at", String(Date.now()));
        node.setAttribute("data-cp-memory-pending", "1");
        node.setAttribute("data-cp-filled", "remembered");
        node.style?.setProperty("outline", "2px solid #16a34a", "important");
      };
      const hudId = meta?.id || el.getAttribute?.("data-cp-hud-id") || (el.getAttribute?.("data-cp-fill-id") || "").replace(/:\d+$/, "");
      const members = hudId ? findAll(`[data-cp-fill-id^="${esc(hudId)}:"]`) : [];
      if (members.length) {
        const want = clean(nextVal).toLowerCase();
        for (const m of members) {
          const optTxt = clean(m.closest?.("label")?.textContent || m.value).toLowerCase();
          const shouldOn = m.type === "checkbox" ? want.split(/[、,，]+/).some((t) => optTxt === t.trim()) : optTxt === want || optTxt.includes(want);
          if (m.type === "radio" && shouldOn && !m.checked) m.click();
          else if (m.type === "checkbox" && m.checked !== shouldOn) m.click();
          stampEl(m);
        }
        stampEl(el);
        return;
      }
      const tag = el.tagName?.toLowerCase() || "";
      if (tag === "input" || tag === "textarea") {
        const proto = tag === "textarea" ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
        const setter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null;
        const prev = el.value;
        if (setter) setter.call(el, nextVal); else el.value = nextVal;
        if (el._valueTracker && typeof el._valueTracker.setValue === "function") el._valueTracker.setValue(prev);
        el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: nextVal }) : new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        if (typeof FocusEvent === "function") el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        stampEl(el);
      } else if (tag === "select") {
        const want = clean(nextVal).toLowerCase();
        const opt = Array.from(el.options || []).find((o) => clean(o.textContent).toLowerCase() === want || clean(o.textContent).toLowerCase().includes(want));
        if (opt) { el.value = opt.value; el.dispatchEvent(new Event("change", { bubbles: true })); }
        stampEl(el);
      } else if (el.isContentEditable) {
        el.textContent = nextVal;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        stampEl(el);
      } else {
        stampEl(el);
        // Best-effort custom-select option click when container is a custom dropdown
        const trigger = el.querySelector?.(".ant-select-selector, .el-select__wrapper, .semi-select-selection, .arco-select-view") || el;
        trigger.dispatchEvent?.(new MouseEvent("mousedown", { bubbles: true }));
        trigger.click?.();
        await new Promise((r) => setTimeout(r, 120));
        const optNodes = findAll(".ant-select-item-option, .atsx-select-dropdown-menu-item, .el-select-dropdown__item, .arco-select-option, .semi-select-option, [role='option']");
        const want = clean(nextVal).toLowerCase();
        const hit = optNodes.find((n) => clean(n.textContent).toLowerCase() === want) || optNodes.find((n) => clean(n.textContent).toLowerCase().includes(want));
        if (hit) {
          hit.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          hit.click();
        }
      }
      if (hudId && document.__cpInspectorMeta?.[hudId]) {
        document.__cpInspectorMeta[hudId] = { ...document.__cpInspectorMeta[hudId], source: "memory", confidence: "high" };
      }
    };
    const findHudHost = (event) => {
      const path = event.composedPath ? event.composedPath() : [event.target];
      for (const node of path) {
        if (node && node.nodeType === 1 && (node.hasAttribute?.("data-cp-hud-id") || node.hasAttribute?.("data-cp-filled"))) return node;
      }
      return null;
    };
    document.addEventListener("pointerover", (e) => { const target = findHudHost(e); if (target) showFor(target); }, true);
    document.addEventListener("focusin", (e) => { const target = findHudHost(e); if (target) showFor(target); }, true);
    document.addEventListener("pointerout", (e) => { if (findHudHost(e)) scheduleHide(); }, true);
    pill.addEventListener("pointerenter", cancelHide);
    pill.addEventListener("pointerleave", scheduleHide);
    const submitRemember = async () => {
      if (!activeMeta) return;
      const nextVal = String(editorInput.value || "").trim();
      if (!nextVal) { editorInput.focus(); return; }
      const crossSite = !!crossSiteCb.checked;
      await writeEditedValue(activeTarget, activeMeta, nextVal);
      const detail = {
        action: "remember-field",
        fieldId: activeMeta.id || activeTarget?.getAttribute("data-cp-fill-id") || "",
        mappingKey: activeMeta.mappingKey || activeTarget?.getAttribute("data-cp-mapping-key") || "",
        label: activeMeta.label || "",
        value: nextVal.slice(0, 1000),
        crossSite,
        source: "memory",
        confidence: "high",
      };
      window.__jcInspectorAction = detail;
      window.dispatchEvent(new CustomEvent("jobcompass:inspector-action", { detail }));
      if (typeof window.postMessage === "function") {
        const activeNonce = typeof document.__cpInspectorNonce === "string" ? document.__cpInspectorNonce : _nonce;
        window.postMessage({ __cpInspectorAction: true, nonce: activeNonce, detail }, "*");
      }
      closeEditor();
      pill.style.display = "none";
    };
    editorInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); void submitRemember(); }
      else if (e.key === "Escape") { e.preventDefault(); closeEditor(); pill.style.display = "none"; }
    });
    pill.addEventListener("click", (e) => {
      const chip = e.target?.closest?.(".jc-hud-chip");
      if (chip) {
        e.preventDefault();
        e.stopPropagation();
        editorInput.value = chip.dataset.val || chip.textContent || "";
        for (const c of chipsBox.querySelectorAll(".jc-hud-chip")) c.classList.toggle("active", c === chip);
        editorInput.focus();
        return;
      }
      const btn = e.target?.closest?.("button[data-action]");
      if (!btn || !activeMeta) return;
      e.preventDefault();
      e.stopPropagation();
      const action = btn.dataset.action;
      if (action === "remember-field") {
        cancelHide();
        editorOpen = true;
        const curVal = readHudFieldValue(activeTarget, activeMeta);
        editorInput.value = curVal;
        crossSiteCb.checked = true;
        chipsBox.textContent = "";
        const opts = readHudFieldOptions(activeTarget, activeMeta).slice(0, 12);
        chipsBox.style.display = opts.length ? "flex" : "none";
        for (const opt of opts) {
          const c = document.createElement("button");
          c.type = "button";
          c.className = "jc-hud-chip" + (opt === curVal ? " active" : "");
          c.textContent = opt;
          c.dataset.val = opt;
          chipsBox.appendChild(c);
        }
        editor.classList.add("open");
        editorInput.focus();
        editorInput.select?.();
        return;
      }
      if (action === "cancel-remember") {
        closeEditor();
        pill.style.display = "none";
        return;
      }
      if (action === "confirm-remember") {
        void submitRemember();
        return;
      }
      const currentVal = readHudFieldValue(activeTarget, activeMeta).slice(0, 1000);
      const detail = {
        action,
        fieldId: activeMeta.id || activeTarget?.getAttribute("data-cp-fill-id") || "",
        mappingKey: activeMeta.mappingKey || activeTarget?.getAttribute("data-cp-mapping-key") || "",
        label: activeMeta.label || "",
        value: currentVal,
        source: activeMeta.source || "",
        confidence: activeMeta.confidence || "",
      };
      window.__jcInspectorAction = detail;
      window.dispatchEvent(new CustomEvent("jobcompass:inspector-action", { detail }));
      if (typeof window.postMessage === "function") {
        const activeNonce = typeof document.__cpInspectorNonce === "string" ? document.__cpInspectorNonce : _nonce;
        window.postMessage({ __cpInspectorAction: true, nonce: activeNonce, detail }, "*");
      }
      closeEditor();
      pill.style.display = "none";
    });
  }
  return { installed: true, tagged };
}

// Self-contained DOM quiet-window waiter (used after uploading a resume to auto-parse ATS).
function waitForDomQuiet(quietMs = 450, maxMs = 2500) {
  return new Promise((resolve) => {
    if (typeof MutationObserver !== "function" || !document.documentElement) {
      setTimeout(() => resolve({ settled: true, mutations: 0 }), Math.min(quietMs, 300));
      return;
    }
    let mutations = 0;
    let quietTimer = null;
    const done = (settled) => {
      clearTimeout(quietTimer);
      clearTimeout(maxTimer);
      try { observer.disconnect(); } catch {}
      resolve({ settled, mutations });
    };
    const bump = () => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => done(true), quietMs);
    };
    const observer = new MutationObserver((records) => {
      mutations += records.length;
      bump();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["value", "class", "style"] });
    const maxTimer = setTimeout(() => done(false), maxMs);
    bump();
  });
}

// Self-contained upload-trigger scanner (pierces Shadow DOM) for dynamic uploaders that create
// `<input type="file">` only when clicked, enabling CDP Page.setInterceptFileChooserDialog.
function scanUploadTriggers(role = "resume") {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const qAll = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll ? r.querySelectorAll(sel) : []));
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => { if (!el?.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
  const ROLE_RE = role === "resume"
    ? /上传简历|导入简历|解析简历|选择简历|点击上传.*简历|附件简历|upload\s*(?:resume|cv)|attach\s*(?:resume|cv)|import\s*(?:resume|cv)/i
    : role === "transcript" ? /成绩单|transcript/i
    : role === "portfolio" ? /作品集|portfolio/i
    : role === "photo" ? /证件照|头像|照片|photo/i
    : /上传附件|上传文件|点击上传|upload|attach/i;
  const EXCLUDE_RE = /头像|照片|photo|avatar|logo|验证码/i;
  qAll("[data-cp-upload-trigger]").forEach((el) => el.removeAttribute("data-cp-upload-trigger"));
  const candidates = qAll("button, a, [role='button'], .ant-upload, .el-upload, .arco-upload, .semi-upload, .next-upload, [class*='upload' i]")
    .filter((el) => {
      if (!visible(el) || el.disabled || el.getAttribute("aria-disabled") === "true" || el.closest("header, nav, footer")) return false;
      const text = clean(el.textContent || el.getAttribute("aria-label") || "");
      if (!text || text.length > 60) return false;
      if (role === "resume" && EXCLUDE_RE.test(text) && !/简历|resume|cv/i.test(text)) return false;
      return ROLE_RE.test(text);
    });
  // Prefer innermost clickable control (button / role=button)
  const sorted = candidates.sort((a, b) => {
    const score = (el) => (el.matches("button, [role='button']") ? 4 : 0) + (clean(el.textContent).length <= 16 ? 2 : 0) - (el.querySelectorAll("*").length > 8 ? 2 : 0);
    return score(b) - score(a);
  });
  const target = sorted[0] || null;
  if (!target) return { found: false };
  target.setAttribute("data-cp-upload-trigger", String(role));
  const r = target.getBoundingClientRect();
  return { found: true, text: clean(target.textContent).slice(0, 40), rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } };
}

// Self-contained Auto-Apply Copilot page-state scanner (pierces open Shadow DOM).
// Strictly separates Submit CTAs from Next CTAs and flags CAPTCHA / OTP / Login walls.
function inspectPageState() {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const qAll = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll ? r.querySelectorAll(sel) : []));
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    const st = window.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0";
  };
  const bodyText = clean((document.body && document.body.innerText) || "").slice(0, 12000);

  // 1. CAPTCHA / anti-bot detection (NEVER bypassed — always hard-pauses).
  let captchaReason = null;
  const captchaIframe = qAll("iframe").find((f) => visible(f) && /recaptcha|hcaptcha|turnstile|challenges\.cloudflare|geetest|captcha\.qq\.com|tcaptcha|aliyuncs.*captcha|yidun/i.test(`${f.src || ""} ${f.title || ""} ${f.className || ""}`));
  if (captchaIframe) {
    captchaReason = "检测到第三方人机验证弹窗（reCAPTCHA/Turnstile/极验等），请亲自完成验证";
  }
  if (!captchaReason) {
    const captchaWidget = qAll(".geetest_radar, .geetest_panel, .nc_scale, .nc-container, .yidun_panel, .tcaptcha-transform, .g-recaptcha, .h-captcha, .cf-turnstile, [class*='slider-verify' i], [class*='slide-verify' i], [class*='captcha-box' i], [class*='captcha-modal' i]").find(visible);
    if (captchaWidget) captchaReason = "检测到滑块/拼图人机验证，请亲自完成验证";
  }
  if (!captchaReason) {
    const capText = /(请完成安全验证|向右滑动完成拼图|滑动完成验证|拖动滑块|点击完成人机验证|verify you are human|i['’]m not a robot|complete the security check)/i.exec(bodyText);
    if (capText) captchaReason = `检测到安全验证提示（${capText[1]}），请亲自完成`;
  }

  // 2. OTP detection (distinguishing Email vs SMS accurately; ignoring graphic captchas).
  const OTP_HINT = /验证码|校验码|动态码|邮箱验证|短信验证|email.*code|mail.*code|sms.*code|verif.*code|one-time-code|passcode|\botp\b/i;
  const GRAPHIC_RE = /图形|图片验证|图像|滑块|滑动|slider|image.?captcha/i;
  const EMAIL_RE = /邮箱|电子邮件|邮件|收件箱|发送至.*@|email|e-mail|mail/i;
  const SMS_RE = /短信|手机验证码|手机动态码|发送至手机|手机号|sms|text message|mobile.?code|phone.?code|\+86/i;
  const describe = (el) => [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.getAttribute("autocomplete")].filter(Boolean).join(" ");
  let otpKind = null;
  const visibleInputs = qAll("input").filter((inp) => visible(inp) && !inp.disabled);
  for (const inp of visibleInputs) {
    const t = (inp.getAttribute("type") || "text").toLowerCase();
    if (!/^(?:text|tel|number|)$/.test(t)) continue;
    const desc = describe(inp);
    const wrap = inp.closest("form, [class*='item'], [class*='field'], [class*='row'], [class*='group']") || inp.parentElement;
    const row = clean((wrap && wrap.textContent) || "").slice(0, 140);
    if (GRAPHIC_RE.test(desc) || GRAPHIC_RE.test(row)) continue;
    const isSeg = inp.maxLength === 1 && /验证码|动态码|校验码|otp|code/i.test(row);
    const isOtp = isSeg || inp.getAttribute("autocomplete") === "one-time-code" || OTP_HINT.test(desc) || (/验证码|动态码|校验码|verification code|\botp\b/i.test(row) && !/密码|password/i.test(desc));
    if (isOtp) {
      const ctx = `${desc} ${row}`;
      if (EMAIL_RE.test(ctx) && !SMS_RE.test(desc)) otpKind = "email";
      else if (SMS_RE.test(ctx)) otpKind = "sms";
      else if (!otpKind) otpKind = "unknown";
    }
  }

  // 3. Stepper / Wizard detection.
  let stepInfo = null;
  const stepContainers = qAll(".ant-steps, .el-steps, .arco-steps, .semi-steps, .next-step, .t-steps, [class*='step-bar' i], [class*='wizard-steps' i]").filter(visible);
  for (const sc of stepContainers) {
    const items = Array.from(sc.querySelectorAll(".ant-steps-item, .el-step, .arco-steps-item, .semi-steps-item, .next-step-item, .t-steps-item, [aria-current='step'], li")).filter(visible);
    if (items.length >= 2 && items.length <= 12) {
      const labels = items.map((it) => clean(it.textContent).slice(0, 24));
      let curIdx = items.findIndex((it) =>
        it.getAttribute("aria-current") === "step" ||
        /\b(?:process|active|current)\b/i.test(String(it.className || "")) ||
        !!it.querySelector(".is-process, .ant-steps-item-process, .next-step-item-process")
      );
      if (curIdx < 0) curIdx = 0;
      stepInfo = { current: curIdx + 1, total: items.length, labels };
      break;
    }
  }
  if (!stepInfo) {
    const m = /第\s*(\d{1,2})\s*(?:步|页)\s*[/／共]\s*(\d{1,2})|step\s+(\d{1,2})\s*(?:of|\/)\s*(\d{1,2})/i.exec(bodyText);
    if (m) {
      const cur = Number(m[1] || m[3]);
      const tot = Number(m[2] || m[4]);
      if (cur >= 1 && tot >= 2 && cur <= tot && tot <= 15) stepInfo = { current: cur, total: tot, labels: [] };
    }
  }

  // 4. CTA scanning. Real portals draw their buttons as <div>s (北森 phoenix-button) or put the
  // text in a <span> inside the <button> (飞书 atsx-btn), so walk the short CTA-looking text nodes
  // and climb to the element a person would actually click.
  // 投递 / 申请 / Apply is the way into the form on a job page but the final submit on a form
  // page: it is only ever an "apply" entry when the page holds no form (see below).
  const SUBMIT_RE = /^(?:确认)?(?:提交|立即提交|提交申请|提交简历|提交报名|提交信息|确认提交|确认投递|确认申请|完成投递|完成申请|提交并投递|保存并提交|预览并提交|提交并完成|submit(?:\s+(?:my\s+)?application)?|confirm\s+(?:and\s+)?submit|finish\s+application|complete\s+application|send\s+application)$/i;
  const SUBMIT_CONTAINS = /提交申请|确认投递|立即提交|提交简历|保存并提交|预览并提交|确认提交|提交并投递|submit\s+application|confirm\s+(?:and\s+)?submit/i;
  const NEXT_RE = /^(?:下一步(?:[：:].{0,10})?|保存并继续|保存并下一步|保存[，,]\s*下一步|继续填写|继续下一步|下一项|下一页|next(?:\s+step)?|save\s*(?:&|and)\s*continue|continue)$/i;
  const APPLY_RE = /^(?:投递|立即投递|马上投递|去投递|我要投递|投递简历|投个简历|投递职位|投递该职位|投递此职位|申请|立即申请|马上申请|我要申请|去申请|申请职位|申请该职位|申请此职位|申请岗位|应聘|立即应聘|我要应聘|应聘职位|应聘该职位|立即报名|我要报名|apply|apply\s+now|apply\s+online|apply\s+for\s+(?:this\s+)?(?:job|position|role)|start\s+(?:your\s+)?application)$/i;
  // Sends the résumé the site already holds in one click: never pressed for the user.
  const QUICK_APPLY_RE = /一键投递|快速投递|一键申请|快速申请|极速投递|直接投递|一键应聘|闪电投递|quick\s*apply|1-click\s*apply|one[-\s]click\s*apply/i;
  const UPLOAD_RE = /上传简历|导入简历|解析简历|选择简历|upload\s*(?:resume|cv)|attach\s*(?:resume|cv)/i;
  const APPLIED_RE = /^(?:已投递|已申请|已报名|已应聘|已投递简历|投递成功|applied|already\s+applied)$/i;
  const CTA_HINT = /投|申请|应聘|报名|提交|下一步|下一页|下一项|继续|保存|预览|上传|导入|解析|选择简历|apply|applied|submit|next|continue|upload|attach/i;
  const CLICK_SEL = "button, a, [role='button'], input[type='submit'], input[type='button']";
  const textOf = (el) => clean(el.tagName === "INPUT" ? el.value : (el.innerText || el.textContent || el.getAttribute("aria-label") || ""));
  const isButtonish = (el) => {
    if (el.matches && el.matches(CLICK_SEL)) return true;
    const cls = typeof el.className === "string" ? el.className : "";
    if (/(?:^|[\s_-])(?:btn|button)(?:$|[\s_-])|[a-z](?:Btn|Button)(?:$|[\s_-])/.test(cls)) return true;
    try { return window.getComputedStyle(el).cursor === "pointer"; } catch { return false; }
  };
  // The button is the largest element around the text that still says only that text and looks
  // clickable; the click goes to the innermost element and bubbles up to whichever one listens.
  const clickTarget = (hit) => {
    if (!hit) return null;
    const text = textOf(hit);
    let best = null;
    let el = hit;
    for (let depth = 0; el && el !== document.body && depth < 7; depth++, el = el.parentElement) {
      if (depth > 0 && textOf(el) !== text) break;
      if (isButtonish(el)) {
        best = el;
        if (el.matches && el.matches(CLICK_SEL)) break;
      }
    }
    return best ? { el: best, hit } : null;
  };
  const candidates = [];
  const seenTargets = new Set();
  const consider = (target) => {
    if (!target || seenTargets.has(target.el)) return;
    seenTargets.add(target.el);
    const { el, hit } = target;
    if (!visible(el) || el.closest("header, nav, footer")) return;
    const text = textOf(el);
    if (!text || text.length > 36) return;
    candidates.push({ el, hit, text });
  };
  for (const root of roots) {
    const start = root === document ? document.body : root;
    if (!start) continue;
    const walker = document.createTreeWalker(start, NodeFilter.SHOW_TEXT);
    for (let n = 0; walker.nextNode() && n < 30000; n++) {
      const raw = walker.currentNode.nodeValue;
      if (!raw || raw.length > 60) continue;
      const t = clean(raw);
      if (!t || t.length > 24 || !CTA_HINT.test(t)) continue;
      const parent = walker.currentNode.parentElement;
      if (!parent || parent.closest("script, style, noscript, template, option, select, textarea")) continue;
      consider(clickTarget(parent));
    }
  }
  qAll("input[type='submit'], input[type='button'], button[aria-label], [role='button'][aria-label]").forEach((el) => consider({ el, hit: el }));

  const makeHint = (el) => {
    if (el.id) return `#${el.id}`;
    const autoId = el.getAttribute("data-automation-id");
    if (autoId) return `[data-automation-id="${autoId}"]`;
    const cls = String(el.className || "").trim().split(/\s+/).filter((c) => c && !/^(?:active|hover|focus)/.test(c)).slice(0, 2).join(".");
    return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}`;
  };
  const isDisabled = (el) =>
    !!el.disabled ||
    el.getAttribute("aria-disabled") === "true" ||
    /\b(?:is-disabled|disabled|ant-btn-loading)\b|--disabled\b/.test(String(el.className || ""));
  qAll("[data-cp-cta-kind]").forEach((el) => el.removeAttribute("data-cp-cta-kind"));
  qAll("[data-cp-cta-hit]").forEach((el) => el.removeAttribute("data-cp-cta-hit"));
  const found = { submit: [], next: [], apply: [], quickApply: [], resumeUpload: [], applied: [] };
  // 下一页 in a list's page bar turns the page of jobs; it is not a form step. Class names are
  // read word by word so a wrapper called pageRoot or jquery-box is not taken for a pager / query.
  const classWords = (el) => `${typeof el.className === "string" ? el.className : (el.getAttribute && el.getAttribute("class")) || ""} ${el.id || ""}`.split(/\s+/).filter(Boolean);
  const PAGER_WORD = /(?:^|[-_])(?:pagination|pager|paging)(?:$|[-_])|(?:Pagination|Pager|Paging)(?:$|[-_A-Z])|^(?:pagination|pager|paging)[A-Z]|^semi-page$/;
  const SEARCH_WORD = /(?:^|[-_])(?:search|filters?|query|sift)(?:$|[-_])|(?:Search|Filters?|Query|Sift)(?:$|[-_A-Z])|^(?:search|filters?|query)[A-Z]/;
  const inPager = (el) => {
    for (let p = el, i = 0; p && i < 8; i++, p = p.parentElement) if (classWords(p).some((w) => PAGER_WORD.test(w))) return true;
    return false;
  };
  for (const c of candidates) {
    const { text } = c;
    if (/上一步|上一页|返回|previous|^back$/i.test(text)) continue;
    if (inPager(c.hit) || inPager(c.el)) continue;
    if (SUBMIT_RE.test(text) || SUBMIT_CONTAINS.test(text)) found.submit.push(c);
    else if (QUICK_APPLY_RE.test(text)) found.quickApply.push(c);
    else if (NEXT_RE.test(text) && !/提交|投递|submit/i.test(text)) found.next.push(c);
    else if (APPLY_RE.test(text)) found.apply.push(c);
    else if (APPLIED_RE.test(text)) found.applied.push(c);
    else if (UPLOAD_RE.test(text)) found.resumeUpload.push(c);
  }

  // 5. Lightweight form & validation stats. A job page's own search box and city / 类别 filters
  // are not an application form.
  // Also 分页 / 跳页 boxes, and the boxes of a filter form whose own button is 搜索 / 查询.
  const SEARCHY = /搜索|查找|搜一搜|关键词|关键字|search|keyword|query|筛选|filter/i;
  const searchForms = new Map();
  const isSearchForm = (form) => {
    if (!form) return false;
    if (searchForms.has(form)) return searchForms.get(form);
    const buttons = Array.from(form.querySelectorAll("button, [role='button'], input[type='submit'], input[type='button'], a"));
    const yes = buttons.some((b) => /^(?:搜索|查询|筛选|搜 索|查 询|search|go)$/i.test(clean(b.tagName === "INPUT" ? b.value : b.textContent))) &&
      !buttons.some((b) => /提交|投递|申请|下一步|保存|submit|apply|next/i.test(clean(b.tagName === "INPUT" ? b.value : b.textContent)));
    searchForms.set(form, yes);
    return yes;
  };
  const isSearchControl = (el) => {
    if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
    const own = `${el.getAttribute("placeholder") || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("name") || ""} ${el.id || ""}`;
    if (SEARCHY.test(own)) return true;
    let p = el.parentElement;
    for (let i = 0; p && i < 6; i++, p = p.parentElement) {
      if (p.getAttribute && p.getAttribute("role") === "search") return true;
      if (classWords(p).some((w) => SEARCH_WORD.test(w) || PAGER_WORD.test(w))) return true;
    }
    return isSearchForm(el.closest("form, .el-form, .ant-form, .arco-form, .semi-form"));
  };
  const formControls = qAll("input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='password']):not([type='file']):not([type='checkbox']):not([type='radio']), textarea, select, .ant-select, .el-select, .arco-select, .semi-select, .next-select, .phoenix-select, .select__control, [role='combobox']:not(input):not(select)")
    .filter((el) => visible(el) && !el.closest("header, nav, footer") && !isSearchControl(el));
  const passwordBoxes = qAll("input[type='password']").filter(visible);
  const agreementBoxes = qAll("input[type='checkbox']").filter((cb) => {
    if (cb.disabled || cb.closest("header, nav, footer")) return false;
    const wrap = cb.closest("label") || cb.parentElement;
    if (!visible(cb) && !(wrap && visible(wrap))) return false;
    return /同意|阅读|承诺|隐私|协议|声明|知情|授权|agree|consent|terms|privacy/i.test(clean((wrap && wrap.textContent) || cb.getAttribute("aria-label") || ""));
  });
  const uncheckedAgreements = agreementBoxes.filter((cb) => !cb.checked).length;
  const emptyRequired = formControls.filter((el) => {
    const req = !!el.required || el.getAttribute("aria-required") === "true" || !!el.closest(".ant-form-item-required, .is-required, .next-form-item-required") || !!el.closest(".form-item, .ant-form-item, .el-form-item, .next-form-item, [class*='apply-field']")?.querySelector(".ant-form-item-required, .is-required, .form-item__required, [class*='required-asterisk']");
    if (!req) return false;
    if (el.matches("input, textarea")) return !clean(el.value);
    if (el.matches("select")) return !el.value;
    const txt = clean(el.textContent);
    return !txt || /^(?:请|点击)?(?:选择|输入|填写)|^select\b/i.test(txt);
  }).length;
  const validationErrors = qAll(".ant-form-item-explain-error, .el-form-item__error, .arco-form-message, .semi-form-field-error-message, .next-form-item-help.next-error, [role='alert']").filter((el) => visible(el) && clean(el.textContent).length > 0 && clean(el.textContent).length <= 120).length;
  const fileInputs = qAll("input[type='file']").filter((f) => !f.disabled);
  const uploadMissing = fileInputs.filter((f) => !(f.files && f.files.length)).length;
  const fieldStats = { total: formControls.length, emptyRequired, validationErrors, uncheckedAgreements, uploadMissing };

  // A page that holds a form turns its 投递 / 申请 button into that form's submit: a job page
  // with a two-box quick form (姓名 + 手机 + 简历) sends the application with that button.
  // Several 投递 buttons and no job description is a list of jobs, not a form.
  const fileSlots = fileInputs.filter((f) => visible(f) || !!(f.closest(".ant-upload, .el-upload, .arco-upload, .semi-upload, .next-upload, [class*='upload' i]") && visible(f.closest(".ant-upload, .el-upload, .arco-upload, .semi-upload, .next-upload, [class*='upload' i]")))).length;
  const hasJdText = /(?:岗位职责|工作职责|职位描述|岗位描述|职位详情|岗位详情|工作内容|职位职责|job description|responsibilities|what you(?:['’]ll| will) do)/i.test(bodyText) && /(?:任职要求|岗位要求|职位要求|任职资格|任职条件|岗位资格|应聘条件|requirements|qualifications|what we(?:['’]re| are) looking for)/i.test(bodyText);
  // A job page can repeat its own button (Moka shows 申请职位 three times); a list repeats it per job.
  const hasPagination = qAll("[class*='pagination' i], [class*='pager' i], [class*='paging' i], .semi-page")
    .some((el) => classWords(el).some((w) => PAGER_WORD.test(w)) && visible(el));
  const rawApply = found.apply.length + found.quickApply.length;
  const listOfJobs = formControls.length < 8 && !found.next.length && (
    (rawApply >= 3 && (!hasJdText || rawApply >= 5 || hasPagination)) ||
    (hasPagination && rawApply === 0 && !found.submit.length && fileSlots === 0)
  );
  const formLike = !listOfJobs && (formControls.length + fileSlots >= 2 || (formControls.length >= 1 && (found.next.length > 0 || found.submit.length > 0)));
  if (formLike && found.apply.length) {
    found.submit.push(...found.apply);
    found.apply = [];
  }
  // Which 网申 system draws this page. On these, 投递 / 申请 opens the application form; a
  // company's own site may instead send its stored online resume at once. Known from the host or,
  // on a company's own domain, from where the page loads its code.
  const host = location.hostname.toLowerCase();
  const ATS_HOSTS = [
    ["feishu", /(?:^|\.)jobs\.feishu\.cn$|(?:^|\.)jobs\.bytedance\.com$/],
    ["moka", /(?:^|\.)mokahr\.com$/],
    ["beisen", /(?:^|\.)(?:zhiye\.com|italent\.cn|beisen\.com)$/],
    ["hotjob", /(?:^|\.)hotjob\.cn$/],
    ["workday", /(?:^|\.)myworkday(?:jobs|site)\.com$/],
    ["dayee", /(?:^|\.)(?:dayee\.com|wintalent\.cn)$/],
    ["greenhouse", /(?:^|\.)greenhouse\.io$/],
    ["lever", /(?:^|\.)lever\.co$/],
    ["smartrecruiters", /(?:^|\.)smartrecruiters\.com$/],
    ["icims", /(?:^|\.)icims\.com$/],
    ["successfactors", /successfactors\.(?:com|eu|cn)$|(?:^|\.)jobs\.sap\.com$/],
    ["taleo", /(?:^|\.)taleo\.net$/],
    ["oracle", /(?:^|\.)oraclecloud\.com$/],
    ["avature", /(?:^|\.)avature\.net$/],
  ];
  let ats = (ATS_HOSTS.find(([, re]) => re.test(host)) || [null])[0];
  if (!ats) {
    const assets = Array.from(document.querySelectorAll("script[src], link[href]")).slice(0, 300)
      .map((el) => el.getAttribute("src") || el.getAttribute("href") || "").join(" ");
    if (/atsx-throne|feishucdn\.com\/obj\/atsx/i.test(assets)) ats = "feishu";
    else if (/mokahr\.com/i.test(assets)) ats = "moka";
    else if (/beisen\.com|bstatics\.com/i.test(assets) || /Powered by Beisen/i.test(clean(document.body ? document.body.innerText.slice(-800) : ""))) ats = "beisen";
    else if (/hotjob\.cn/i.test(assets)) ats = "hotjob";
    else if (/myworkday(?:jobs)?\.com/i.test(assets)) ats = "workday";
  }
  // Job boards where 申请职位 / 投递 sends the resume stored on the board right away: never pressed
  // for the applicant, the same as 一键投递.
  const directSendSite = /(?:^|\.)(?:51job\.com|zhaopin\.com|liepin\.com|zhipin\.com|lagou\.com|shixiseng\.com|nowcoder\.com|yingjiesheng\.com|58\.com|ganji\.com|kanzhun\.com|dajie\.com|chinahr\.com|linkedin\.com|indeed\.com|glassdoor\.com|jobsdb\.com|jobstreet\.com|mycareersfuture\.gov\.sg)$/i.test(host);
  if (directSendSite && found.apply.length) {
    found.quickApply.push(...found.apply);
    found.apply = [];
  }
  const pick = (list) => list.find((c) => !isDisabled(c.el)) || list[0] || null;
  const ctas = {};
  const mark = (key, kind, list) => {
    const chosen = pick(list);
    if (!chosen) return;
    chosen.el.setAttribute("data-cp-cta-kind", kind);
    if (chosen.hit && chosen.hit !== chosen.el) chosen.hit.setAttribute("data-cp-cta-hit", kind);
    let disabled = isDisabled(chosen.el);
    for (let p = chosen.hit; !disabled && p && p !== chosen.el; p = p.parentElement) disabled = isDisabled(p);
    ctas[key] = { selectorHint: makeHint(chosen.el), text: chosen.text, disabled, kind };
  };
  mark("submit", "submit", found.submit);
  mark("next", "next", found.next);
  mark("apply", "apply", found.apply);
  mark("quickApply", "quick_apply", found.quickApply);
  mark("resumeUpload", "open_upload", found.resumeUpload);
  const applyCount = found.apply.length + found.quickApply.length;

  // 6. State classification.
  const LOGIN_FIELD = /手机|电话|邮箱|账号|帐号|用户名|登录名|mobile|phone|e-?mail|account|user\s*name|login/i;
  const loginInputs = visibleInputs.filter((inp) => {
    const t = (inp.getAttribute("type") || "text").toLowerCase();
    if (!/^(?:text|tel|email|number|)$/.test(t)) return false;
    return LOGIN_FIELD.test(describe(inp));
  });
  const onLoginUrl =
    /^(?:accounts?|passport|login|sso|auth|signin)\./i.test(location.hostname) ||
    /(?:^|\/|#)(?:login|signin|sign-in|logon|passport|sso)(?:[/?#.]|$)/i.test(`${location.pathname}${location.hash}`);
  const loginDialog = qAll("[role='dialog'], [class*='modal' i], [class*='dialog' i], [class*='login' i]")
    .filter((box) => visible(box) && box.getBoundingClientRect().height > 120)
    .find((box) => Array.from(box.querySelectorAll("input")).some((inp) => visible(inp) && (inp.type === "password" || LOGIN_FIELD.test(describe(inp)))) && /登录|注册|验证码|sign\s*in|log\s*in/i.test(clean(box.textContent).slice(0, 400)));
  // Many 校招 sites (北森 zhiye among them) log in with a WeChat QR code only: no text box at
  // all, just the code and a privacy tick box.
  const QR_LOGIN = /(?:微信|企业微信|钉钉|飞书|app|APP)?扫(?:码|一扫)(?:即可|快速)?(?:登录|登陆|注册)|微信(?:一键)?登录|scan (?:the )?qr code|scan to (?:log ?in|sign in)/i;
  const qrLoginBox = qAll("[role='dialog'], [class*='modal' i], [class*='dialog' i], [class*='login' i], [class*='qrcode' i], [class*='qr-code' i]")
    .filter((box) => visible(box) && box.getBoundingClientRect().height > 120)
    .find((box) => QR_LOGIN.test(clean(box.textContent).slice(0, 400)));
  // A QR box drawn inline next to a 投递 button is only a side widget; a pop-up one is the wall.
  const qrInDialog = !!qrLoginBox && !!qrLoginBox.closest("[role='dialog'], [class*='modal' i], [class*='dialog' i]");
  const loginPageText = QR_LOGIN.test(bodyText.slice(0, 2000)) || /欢迎登录|请(?:先)?登录|登录\s*[\/|或]\s*注册|账号登录|密码登录|验证码登录/.test(bodyText.slice(0, 1500));
  const hasLoginWall =
    (passwordBoxes.length > 0 && formControls.length <= 4) ||
    (onLoginUrl && (loginInputs.length > 0 || passwordBoxes.length > 0)) ||
    (onLoginUrl && loginPageText && formControls.length <= 3 && !ctas.apply && !ctas.quickApply && !ctas.submit) ||
    (!!loginDialog && formControls.length <= 6) ||
    (!!qrLoginBox && formControls.length <= 3 && !ctas.submit && (qrInDialog || (!ctas.apply && !ctas.quickApply))) ||
    (/(?:账号登录|密码登录|手机登录|短信登录|验证码登录|微信扫码登录|扫码登录)/.test(bodyText.slice(0, 1500)) && loginInputs.length > 0 && formControls.length <= 3 && !ctas.submit);
  const hasSuccessText = /(?:投递成功|成功投递|申请成功|成功申请|报名成功|提交成功|简历已投递|申请已提交|投递已完成|已成功投递|application submitted|successfully applied|thank you for applying|your application has been (?:submitted|received))/i.test(bodyText) && formControls.length < 3;
  const hasReviewHeading = /(?:确认信息|预览并提交|核对信息|确认投递|review\s*(?:&|and)\s*submit|application\s+summary)/i.test(bodyText.slice(0, 1500));
  const alreadyApplied = found.applied.length > 0 && !found.apply.length && !found.quickApply.length && !formLike;
  const jobClosed = !ctas.apply && !ctas.quickApply && formControls.length < 2 &&
    /(?:该|此|这个)?(?:职位|岗位)(?:招聘)?已(?:经)?(?:关闭|下线|失效|结束|停止招聘|过期|截止)|(?:职位|岗位)不存在|招聘已(?:经)?结束|已停止招聘|停止(?:接收|投递)简历|this (?:job|position|posting) (?:is )?no longer (?:available|accepting)|(?:job|position|posting) (?:has been |is )?(?:closed|expired)/i.test(bodyText.slice(0, 3000));

  // A 验证码 box on a login page or in a login pop-up is part of logging in: the pause says
  // 登录, and the run picks up again by itself once the login is done.
  const loginFirst = hasLoginWall && (onLoginUrl || !!loginDialog || !!qrLoginBox || passwordBoxes.length > 0);
  if (loginFirst) otpKind = null;
  let state = "UNKNOWN";
  if (captchaReason) state = "CAPTCHA_GATE";
  else if (loginFirst) state = "LOGIN_WALL";
  else if (otpKind) state = "OTP_GATE";
  else if (hasLoginWall) state = "LOGIN_WALL";
  else if (hasSuccessText || alreadyApplied) state = "SUBMITTED_SUCCESS";
  else if (jobClosed) state = "JOB_CLOSED";
  else if ((ctas.resumeUpload || fileInputs.length > 0) && formControls.length <= 2 && !ctas.submit && !ctas.apply && !ctas.quickApply) state = "RESUME_IMPORT_STEP";
  else if (ctas.submit && (!ctas.next || hasReviewHeading)) state = "REVIEW_AND_SUBMIT";
  else if (listOfJobs) state = "JOB_LIST";
  else if (formControls.length >= 2 || ctas.next) state = "FORM_STEP";
  else if (ctas.apply || ctas.quickApply) state = "JOB_LISTING";

  const fieldSig = formControls.slice(0, 8).map((el) => clean(el.getAttribute("name") || el.getAttribute("placeholder") || el.getAttribute("aria-label") || el.id || el.tagName).slice(0, 16)).join(",");
  const pageFingerprint = `${location.origin}${location.pathname}${location.hash}|${state}|${stepInfo ? `${stepInfo.current}/${stepInfo.total}` : "0"}|${formControls.length}|${fieldSig}`;

  return {
    state,
    url: location.href,
    otpKind,
    captchaReason,
    stepInfo,
    ctas,
    fieldStats,
    pageFingerprint,
    ...(alreadyApplied ? { alreadyApplied: true } : {}),
    applyCount,
    ats,
    ...(directSendSite ? { directSendSite: true } : {}),
  };
}

// Self-contained safe Autopilot CTA clicker.
// HARD CODE-LEVEL SAFETY INVARIANT: explicitly REFUSES "submit" or any CAPTCHA element.
function clickAutopilotAction(actionKind, expectedText = "") {
  const ALLOWED = new Set(["apply", "next", "open_upload"]);
  if (!ALLOWED.has(actionKind)) {
    return { clicked: false, refused: true, reason: actionKind === "submit" ? "SAFETY_REFUSED_SUBMIT" : "SAFETY_REFUSED_UNKNOWN_ACTION" };
  }
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const qAll = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll ? r.querySelectorAll(sel) : []));
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => { if (!el?.getBoundingClientRect) return false; const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
  const DANGEROUS_TEXT = /提交申请|确认投递|立即提交|提交简历|保存并提交|预览并提交|确认提交|完成投递|完成申请|一键投递|快速投递|一键申请|快速申请|极速投递|直接投递|submit\s*application|confirm\s*(?:and\s+)?submit|quick\s*apply|滑块|安全验证|人机验证|captcha|robot/i;

  // 投递 / 申请 only opens the form from a job page. Once the page itself holds a form, the
  // same words send the application, so the click is refused (checked again at click time).
  if (actionKind === "apply") {
    const SEARCHY = /搜索|查找|搜一搜|关键词|关键字|search|keyword|query|筛选|filter/i;
    const boxes = qAll("input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='password']):not([type='checkbox']):not([type='radio']), textarea, select")
      .filter((el) => {
        if (!visible(el) || el.closest("header, nav, footer") || el.type === "search") return false;
        if (SEARCHY.test(`${el.getAttribute("placeholder") || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("name") || ""} ${el.id || ""}`)) return false;
        for (let p = el.parentElement, i = 0; p && i < 6; i++, p = p.parentElement) {
          const words = `${typeof p.className === "string" ? p.className : ""} ${p.id || ""}`.split(/\s+/);
          if (words.some((w) => /(?:^|[-_])(?:search|filters?|query|sift|pagination|pager)(?:$|[-_])|(?:Search|Filters?|Query|Sift|Pagination|Pager)(?:$|[-_A-Z])|^(?:search|filters?|query|pagination|pager)[A-Z]/.test(w))) return false;
        }
        return true;
      });
    if (boxes.length >= 2) return { clicked: false, refused: true, reason: "SAFETY_REFUSED_FORM_PRESENT" };
  }

  let target = qAll(`[data-cp-cta-kind="${actionKind}"]`).find(visible) || null;
  if (!target && expectedText) {
    target = qAll("button, a, [role='button'], input[type='button']").find((el) => visible(el) && clean(el.innerText || el.value || el.textContent) === clean(expectedText)) || null;
  }
  if (!target) return { clicked: false, refused: false, reason: "CTA_NOT_FOUND" };
  // Found by its words, but the scanner filed it as something else (提交 / 一键投递): never.
  const filedAs = target.getAttribute("data-cp-cta-kind");
  if (filedAs && filedAs !== actionKind) return { clicked: false, refused: true, reason: "SAFETY_REFUSED_DANGEROUS_TARGET", text: clean(target.innerText || target.textContent) };
  if (target.disabled || target.getAttribute("aria-disabled") === "true") return { clicked: false, refused: false, reason: "CTA_DISABLED" };
  const text = clean(target.tagName === "INPUT" ? target.value : (target.innerText || target.textContent || target.getAttribute("aria-label") || ""));
  if (DANGEROUS_TEXT.test(text) || target.closest("[class*='captcha' i], [id*='captcha' i], .geetest_panel, .nc-container")) {
    return { clicked: false, refused: true, reason: "SAFETY_REFUSED_DANGEROUS_TARGET", text };
  }
  if (expectedText && clean(expectedText) && text !== clean(expectedText) && !text.includes(clean(expectedText))) {
    return { clicked: false, refused: false, reason: "CTA_TEXT_MISMATCH", text };
  }
  // Div buttons (北森 phoenix-button) listen on an inner wrapper: click the innermost element
  // that carries the text and let the event bubble up to whichever one listens.
  const hit = (target.querySelector && target.querySelector(`[data-cp-cta-hit="${actionKind}"]`)) || target;
  for (let p = hit; p && p !== target; p = p.parentElement) {
    if (p.disabled || p.getAttribute?.("aria-disabled") === "true" || /--disabled\b|\bis-disabled\b/.test(String(p.className || ""))) {
      return { clicked: false, refused: false, reason: "CTA_DISABLED" };
    }
  }
  target.scrollIntoView?.({ block: "center" });
  hit.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  hit.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  hit.click();
  return { clicked: true, refused: false, actionKind, text };
}

// ---- orchestration (shared by the desktop browser and the extension) ----
//
// `adapter` hides where the page lives:
//   url()                    current page URL
//   stillOnPage(initialUrl)  false once the page navigated or the tab changed
//   frames()                 Promise<frame handle[]>, top frame first
//   run(frame, fn, args)     run a self-contained page function in one frame
//   api(name, init)          fetch one of the app's autofill endpoints
//                            ("profile?…", "answer-questions", "save-corrections")
//   status(payload)          progress / result for the UI
//   uploadResume(id)         attach the chosen resume; resolves to #inputs filled
//   getDrafts() / setDrafts(list)   AI drafts filled on this tab (for memory)
//   onFilled()               optional hook after a fill

// Injected: the page's visible text (saved 经历 cards are plain text, not inputs).
// 「这页没填好」: the page's form skeleton for reproducing a fill problem,
// with what the applicant wrote taken out. Runs inside the page. Values,
// editable text and anything long or personal-looking in text nodes are
// dropped; labels, layout, classes and option names stay, since those are
// what the fill engine reads.
function formSkeleton() {
  const PERSONAL = /@|\d{5,}|[\w.-]+\.(com|cn|net|org)\b/i;
  const root = document.body ? document.body.cloneNode(true) : document.createElement("body");
  root.querySelectorAll("script, style, noscript, svg, img, video, audio, canvas, iframe, link, meta, template").forEach((node) => node.remove());
  root.querySelectorAll("input, textarea").forEach((el) => {
    el.removeAttribute("value");
    if (el.tagName === "TEXTAREA") el.textContent = "";
    if (el.type === "password" || el.type === "hidden") el.remove();
  });
  root.querySelectorAll("[contenteditable]").forEach((el) => { el.textContent = ""; });
  root.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (/^(on|data-cp-)|^(style|src|href|srcset|value|title|alt|selected|checked)$/i.test(attr.name) || PERSONAL.test(attr.value)) el.removeAttribute(attr.name);
    }
  });
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const node of texts) {
    const text = node.textContent.replace(/\s+/g, " ").trim();
    node.textContent = !text ? "" : text.length > 24 || PERSONAL.test(text) ? "…" : text;
  }
  return root.outerHTML.slice(0, 600000);
}

// What the page shows as text, for 「already saved on the page」: a dropdown's
// own list is left out. 51job lists every school in its 毕业学校 select, so the
// applicant's school is in the page text before anything was filled.
function readPageText() {
  const root = document.body || document.documentElement;
  if (!root) return "";
  const LISTS = "header,nav,footer,[role=banner],[role=navigation],[role=contentinfo],.job-banner,.jd-content,[class*='job-desc'],[class*='job-detail'],[class*='position-desc'],select,datalist,option,optgroup,script,style,noscript,template,textarea,[role=listbox],[role=option],[role=tree],[role=treeitem],[role=menu],[role=menuitem]";
  const shown = new Map();
  const visible = (el) => {
    if (shown.has(el)) return shown.get(el);
    const yes = typeof el.checkVisibility === "function" ? el.checkVisibility({ visibilityProperty: true }) : !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    shown.set(el, yes);
    return yes;
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const el = node.parentElement;
      if (!el || !node.nodeValue.trim() || el.closest(LISTS) || !visible(el)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const parts = [];
  let size = 0;
  for (let node = walker.nextNode(); node && size < 80000; node = walker.nextNode()) {
    const text = node.nodeValue.replace(/\s+/g, " ").trim();
    parts.push(text);
    size += text.length + 1;
  }
  return parts.join("\n").slice(0, 80000);
}

async function scanFrames(adapter, opts = {}) {
  const frames = await adapter.frames();
  const fields = [];
  let pageText = "";
  const frameById = new Map();
  const run = Date.now().toString(36).slice(-4);
  for (let i = 0; i < frames.length; i++) {
    try {
      await adapter.run(frames[i], trackUserEdits, []);
      const found = await adapter.run(frames[i], scanPageFields, [`c${i}${run}-`, false, !!opts.preserveIds]);
      await adapter.run(frames[i], readCurrentApplicationFields, []);
      await adapter.run(frames[i], watchApplicationFields, [adapter.archiveScope?.() || portalContext(adapter.url())]).catch(() => {});
      for (const f of found || []) {
        frameById.set(f.id, frames[i]);
        if (!frameById.mappingKeys) frameById.mappingKeys = new Map();
        frameById.mappingKeys.set(f.id, f.mappingKey);
        fields.push(f);
      }
      if (found && found.length) pageText += `\n${await adapter.run(frames[i], readPageText, []).catch(() => "")}`;
    } catch {
      // A frame that refuses scripts (sandboxed ad iframe, about:blank) has no form anyway.
    }
  }
  return { fields, frameById, pageText };
}

// Ids of the fields inside `region` (the top frame's viewport pixels). A
// child frame counts once the adapter can say where it sits; else it is left out.
async function fieldsInRegion(adapter, region) {
  const ids = new Set();
  const frames = await adapter.frames();
  for (let i = 0; i < frames.length; i++) {
    const offset = i === 0 ? { x: 0, y: 0 } : await adapter.frameOffset?.(frames[i]).catch(() => null);
    if (!offset) continue;
    const rect = { x: region.x - offset.x, y: region.y - offset.y, width: region.width, height: region.height };
    for (const id of (await adapter.run(frames[i], fieldIdsInRect, [rect]).catch(() => [])) || []) ids.add(id);
  }
  return ids;
}

// What each listed custom dropdown offers: { id: [option text, …] }. Dropdowns that
// can't be read (search-only lists, cascaders, very long lists) are simply absent.
async function readSelectOptions(adapter, questions, frameById, initialUrl) {
  const byFrame = new Map();
  for (const q of questions) {
    const frame = frameById.get(q.id);
    if (frame === undefined) continue;
    if (!byFrame.has(frame)) byFrame.set(frame, []);
    byFrame.get(frame).push({ id: q.id, readOptions: true, label: q.label, ...(q.kind === "multi-choice" ? { multiple: true } : {}) });
  }
  const found = {};
  for (const [frame, batch] of byFrame) {
    if (!adapter.stillOnPage(initialUrl)) throw new Error("页面或标签已切换，已停止写入；请在当前页面重新填充");
    try {
      const result = await adapter.run(frame, fillCustomSelects, [batch, adapter.taskId]);
      Object.assign(found, result.options || {});
    } catch (error) {
      if (/填写已停止/.test(String(error?.message))) throw error;
    }
  }
  return found;
}

// 写完回头读一遍：网站把值吞掉（清空、弹回）的框不算填上，不然用户到提交时才发现。
function readBackFilled(ids) {
  const PLACEHOLDER_EXACT_RE = /^(?:[-—–_./\\*·•\s]+|n\/?a|null|undefined|none|nil|tbd|暂无|暂未填写|暂未选择|未填写|未填|未选择|未选|未知|不限|全部|无数据|无选项|无匹配|无结果|待填写|待选择|待完善|待补充|待定|空|请选择|请填写|请输入|请选取|请搜索|请勾选|选择|选取|输入|填写|搜索|勾选|点选|select|choose|pick|search|enter|input|type|invalid\s*date|nan|0{4}[-/.]0{1,2}[-/.]0{1,2}(?:[t\s]0{1,2}:0{1,2}(?::0{1,2})?)?|1900[-/.]0?1[-/.]0?1|1970[-/.]0?1[-/.]0?1|yyyy[-/.]mm(?:[-/.]dd)?|mm[-/.]dd[-/.]yyyy|年\s*[-/]\s*月(?:\s*[-/]\s*日)?)$/i;
  const PLACEHOLDER_PREFIX_RE = /^(?:[-—–\s]*(?:请|点击|點擊|先|麻煩|麻烦)\s*(?:先|您|点击|點擊)?\s*(?:选择|选取|選擇|选填|输入|輸入|填写|填寫|搜索|勾选|点选|上传|完善|补充|提供|指定)|(?:输入|填写)(?:您的|工作|公司|单位|学校|专业|姓名|名称|部门|职位|岗位|内容|信息|文字|关键词|关键字|证明人)|(?:选择|选取|输入|填写|搜索|勾选|点选)\s*(?:一项|选项|内容|这里|此处|关键词|关键字|\.{2,}|…)|[-—–\s]*please\s+(?:select|choose|pick|enter|input|type|fill|search|specify|provide)\b|[-—–\s]*(?:select|choose|pick)\s*(?:an?\b|one\b|your\b|the\b|option\b|item\b|from\b|\.{2,}|…)|search(?:\s*\.{2,}|\s*…|\s+here$)|(?:enter|input|type)\s+(?:here\b|your\b|an?\b|text\b|\.{2,}|…))|^(?:此项|该项|本项)?必填|未填写$|不能为空$|^(?:this field is )?required\b/i;
  const isPlaceholderVal = (value) => {
    const raw = String(value ?? "").normalize("NFKC").trim();
    if (!raw) return true;
    const stripped = raw.replace(/^[「“"'(\[（【\s]+|[」”"')\]）】\s。！!？?]+$/g, "").trim();
    if (!stripped) return true;
    return PLACEHOLDER_EXACT_RE.test(raw) || PLACEHOLDER_EXACT_RE.test(stripped) || PLACEHOLDER_PREFIX_RE.test(raw) || PLACEHOLDER_PREFIX_RE.test(stripped);
  };
  const PLACEHOLDER_TEXT = { test: isPlaceholderVal };
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const find = (selector) => { for (const root of roots) { const hit = root.querySelector(selector); if (hit) return hit; } return null; };
  const clean = (text) => String(text || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
  const readCustomSelected = (container) => {
    const scope = container.shadowRoot || container;
    const multiTags = Array.from(scope.querySelectorAll?.(".ant-select-multiple .ant-select-selection-item-content, .ant-select-multiple .ant-select-selection-item, .atsx-select-multiple .atsx-select-selection-item, .el-select__tags .el-select__tags-text, .semi-select-multiple .semi-tag-content, .arco-select-view-multiple .arco-tag-content, .next-select-multiple .next-tag-body, .mtd-select-multiple .mtd-tag-text, .select__multi-value__label, .phoenix-select__tag, .ud__select__tag") || []).map((n) => clean(n.textContent)).filter((t) => t && !PLACEHOLDER_TEXT.test(t));
    if (multiTags.length) return multiTags.join("、");
    const primary = scope.querySelector?.(".ant-select-selection-item, .atsx-select-selection-item, .ant-select-selection-selected-value, .atsx-select-selection-selected-value, .sd-Select-singleValue, [class*='singleValue'], .ud__select__selector__selectItem, .ud__select__tag, .phoenix-select__tipEle, .semi-select-selection-text, .arco-select-view-value, .n-base-selection-input__content, .n-base-selection-tag-wrapper, .t-select__single, .next-select-values em, .next-select-values, .mtd-select-tags-text, .select__single-value, .sapMSelectListItemText, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__placeholder):not(.el-select__input-wrapper), .el-select__placeholder:not(.is-transparent), .el-select__tags-text, .el-cascader__tags, .select2-selection__rendered, .chosen-single span");
    if (primary) {
      const val = clean(primary.textContent || primary.getAttribute?.("title"));
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const rendered = scope.querySelector?.(".ant-select-selection__rendered");
    if (rendered && typeof rendered.cloneNode === "function") {
      const copy = rendered.cloneNode(true);
      copy.querySelectorAll?.("[class*='placeholder'], [hidden], [aria-hidden='true']").forEach((n) => n.remove());
      const val = clean(copy.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val)) return val;
    }
    const ariaOrTitle = scope.querySelector?.("[aria-selected='true']:not([role='option']), span[title]:not([class*='clear']):not([class*='arrow']):not([aria-hidden='true'])");
    if (ariaOrTitle && !ariaOrTitle.closest?.("[role='listbox'], [role='option'], ul, ol")) {
      const val = clean(ariaOrTitle.getAttribute?.("title") || ariaOrTitle.textContent);
      if (val && !PLACEHOLDER_TEXT.test(val) && !/^(?:clear|close|remove|delete|清除|清空|关闭|删除|取消)$/i.test(val)) return val;
    }
    return "";
  };
  const lost = [];
  for (const id of ids) {
    const el = find('[data-cp-fill-id="' + CSS.escape(id) + '"]');
    if (!el || el.getClientRects().length === 0 || el.hasAttribute("data-cp-until-now")) continue;
    if (el.matches("input, textarea")) { if (!String(el.value || "").trim() || PLACEHOLDER_TEXT.test(el.value)) lost.push(id); continue; }
    if (el.matches("select")) continue;
    if (el.isContentEditable) { if (!String(el.innerText || "").trim()) lost.push(id); continue; }
    if (el.classList?.contains("atsx-date-picker-period-month-label")) {
      const yEl = el.querySelector("[data-cy='year']"), mEl = el.querySelector("[data-cy='month']");
      const y = clean(yEl?.textContent), mo = clean(mEl?.textContent);
      const raw = clean(el.textContent);
      const ok = (/^\d{4}$/.test(y) && /^(?:0?[1-9]|1[0-2])$/.test(mo)) || /^(?:至今|现在|目前|present|now|current)$/i.test(raw) || /^\d{4}\s*[-/.年]\s*\d{1,2}/.test(raw);
      if (!ok) lost.push(id);
      continue;
    }
    const customShown = readCustomSelected(el);
    if (customShown) continue;
    const rootScope = el.shadowRoot || el;
    const input = rootScope.querySelector("input:not([type='hidden']):not([type='checkbox']):not([type='radio'])");
    const shown = clean(el.innerText || (el.shadowRoot ? el.shadowRoot.textContent : ""));
    const val = clean(input?.value);
    if ((!shown || PLACEHOLDER_TEXT.test(shown)) && (!val || PLACEHOLDER_TEXT.test(val))) lost.push(id);
  }
  return lost;
}

async function fillFrames(adapter, pairs, frameById, initialUrl) {
  const byFrame = new Map();
  for (const p of pairs) {
    const frame = frameById.get(p.id);
    if (frame === undefined) continue;
    if (!byFrame.has(frame)) byFrame.set(frame, []);
    byFrame.get(frame).push(p);
  }
  const filled = [];
  const failed = [];
  const skipped = [];
  const reasons = {};
  const failedOptions = {};
  for (const [frame, subset] of byFrame) {
    const originalId = new Map();
    const realId = (id) => originalId.get(id) || id;
    let queue = subset.map((p) => ({ ...p, mappingKey: frameById.mappingKeys?.get(p.id) }));
    for (let pass = 0, stuck = 0; queue.length && pass < 60 && stuck < 2; pass++) {
      if (!adapter.stillOnPage(initialUrl)) throw new Error("页面或标签已切换，已停止写入；请在当前页面重新填充");
      const plain = queue.filter((p) => !/-s\d+$/.test(p.id));
      const custom = queue.filter((p) => /-s\d+$/.test(p.id));
      const missing = [];
      let progress = 0;
      for (const [batch, writer] of [[plain, fillFields], [custom, fillCustomSelects]]) {
        if (!batch.length) continue;
        if (!adapter.stillOnPage(initialUrl)) throw new Error("页面或标签已切换，已停止写入");
        try {
          const result = await adapter.run(frame, writer, [batch, adapter.taskId]);
          let lost = [];
          const checkable = result.filled.filter((id) => !/-[rgk]\d+$/.test(id));
          if (checkable.length) { const back = await adapter.run(frame, readBackFilled, [checkable]).catch(() => null); if (Array.isArray(back)) lost = back; }
          const lostSet = new Set(lost);
          progress += result.filled.length;
          filled.push(...result.filled.filter((id) => !lostSet.has(id)).map(realId));
          failed.push(...result.failed);
          skipped.push(...(result.skipped || []).map(realId));
          Object.assign(reasons, result.reasons || {});
          for (const [id, offered] of Object.entries(result.failedOptions || {})) failedOptions[realId(id)] = offered;
          for (const id of lost) {
            const label = batch.find((p) => p.id === id)?.label || id;
            failed.push(label);
            reasons[label] = "网站没有留下这个值，请在页面上点选或重填";
          }
          const missed = new Set(result.missing || []);
          missing.push(...batch.filter((p) => missed.has(p.id)));
        } catch (error) {
          if (/填写已停止/.test(error?.message || "")) throw error;
          failed.push(...batch.map((p) => p.label || p.id));
        }
      }
      if (!missing.length) { queue = []; break; }
      // 表单重建了：重新扫描，按「栏目 + 题目 + 第几个」把没填的字段认回来。
      let found = [];
      try { found = (await adapter.run(frame, scanPageFields, [`r${pass}${Date.now().toString(36).slice(-3)}-`])) || []; } catch { found = []; }
      const byKey = new Map(found.map((field) => [field.mappingKey, field]));
      queue = [];
      for (const pair of missing) {
        const field = byKey.get(pair.mappingKey);
        // 写进去之后才重建的：扫描时它是空的，现在有值，这一格已经答完。
        if (field?.hasValue && !pair.datePart) { filled.push(realId(pair.id)); progress++; }
        else if (field) {
          originalId.set(field.id, realId(pair.id));
          frameById.set(field.id, frame);
          queue.push({ ...pair, id: field.id });
        } else if (pair.value === "至今") filled.push(realId(pair.id)); // 勾了至今，结束的年月收起来了。
        else failed.push(pair.label || pair.id);
      }
      stuck = progress ? 0 : stuck + 1;
    }
    if (queue.length) failed.push(...queue.map((p) => p.label || p.id));
  }
  return { filled, failed, skipped, reasons, failedOptions };
}

// `options`: { variantId, expandBlocks, saveBlocks } from the UI, plus round/modal/added
// carried between 自动补齐栏目 rounds.
function buildAiProfile(profile) {
  return {
    name: profile.name, phone: profile.phone, email: profile.email, gender: profile.gender, birthDate: profile.birthDate,
    school: profile.school, targetTrack: profile.targetTrack, graduationYear: profile.graduationYear, preferredCities: profile.preferredCities,
    major: profile.major, degree: profile.degree, gpa: profile.gpa, educationStart: profile.educationStart, educationEnd: profile.educationEnd,
    latestCompany: profile.latestCompany, latestRole: profile.latestRole, politics: profile.politics, hometown: profile.hometown,
    ethnicity: profile.ethnicity, english: profile.english, currentCity: profile.currentCity, homeCity: profile.homeCity,
    nationality: profile.nationality, currentIndustry: profile.currentIndustry, currentOccupation: profile.currentOccupation,
    professionalTitle: profile.professionalTitle, targetRole: profile.targetRole,
    secondTargetRole: profile.secondTargetRole, secondTargetCity: profile.secondTargetCity,
    expectedIndustry: profile.expectedIndustry, expectedOccupation: profile.expectedOccupation,
    expectedSalary: profile.expectedSalary, expectedSalaryMonthly: profile.expectedSalaryMonthly, expectedSalaryAnnual: profile.expectedSalaryAnnual,
    availableFrom: profile.availableFrom, researchDirection: profile.researchDirection, researchTopic: profile.researchTopic,
    employmentStatus: profile.employmentStatus, workYears: profile.workYears, noticePeriod: profile.noticePeriod, leaveReason: profile.leaveReason, managementScale: profile.managementScale,
    recruitmentType: profile.recruitmentType, acceptConvert: profile.acceptConvert, roleTransfer: profile.roleTransfer, needHukou: profile.needHukou,
    expatriationWilling: profile.expatriationWilling, expatriationDuration: profile.expatriationDuration, expatriationRegions: profile.expatriationRegions,
    linkedin: profile.linkedin, workAuthorization: profile.workAuthorization, requiresSponsorship: profile.requiresSponsorship,
    selfIntro: profile.selfIntro, extra: profile.extra,
  };
}

const LIKERT_OPTION_RE = /^(?:[1-7]|[1-7]\s*分|非常(?:不)?(?:符合|同意|满意|赞同)|比较(?:不)?(?:符合|同意|满意|赞同)|较(?:不)?(?:符合|同意|满意)|一般|中立|不确定|不太?(?:符合|同意|满意)|strongly\s+(?:agree|disagree)|(?:somewhat\s+)?(?:agree|disagree)|neutral)$/i;

/**
 * Gates fields that should never be sent to an LLM (unset compliance declarations,
 * Likert personality matrices, ID/sensitive fields, generic placeholder labels,
 * referral codes, "other" free-text boxes, unset LinkedIn URLs). Returns a clear
 * manual reason string or null if eligible for cache/AI lookup.
 */
function isLikelyManualOnly(field, question, profile) {
  const qLabel = String(question?.label || "").trim();
  const sem = getSemantics();
  if (!qLabel || sem?.isPlaceholderValue?.(qLabel)) return "字段标题不明确，需本人确认";
  if (field && REFERRAL_CODE_BOX.test(bareLabel(field))) return "涉及内推码，需本人确认";
  if (field && isOtherChoiceBox(field)) return "列表里选不到时才需要填，需本人确认";
  if (field && (isNeverGuessField(field) || isThirdPartyField(field))) return "敏感或他人信息，需本人确认";
  const opts = Array.isArray(question?.options) ? question.options : Array.isArray(field?.options) ? field.options : [];
  if (opts.length >= 3 && opts.every((o) => LIKERT_OPTION_RE.test(String(o || "").trim()))) {
    return "属于测评/量表题，需本人确认";
  }
  const sec = String(field?.section || question?.section || "");
  if (/量表|测评|性格测试|心理测试|likert/i.test(sec) && opts.length >= 3 && opts.every((o) => /\d|符合|同意|满意|一般|中立|agree|neutral/i.test(String(o || "")))) {
    return "属于测评/量表题，需本人确认";
  }
  const hay = `${field?.label || ""} ${qLabel}`;
  if (/重大病史|既往病史|疾病史|传染病|精神疾病|medical\s*history/i.test(hay) && !profile?.medicalHistory) {
    return "涉及健康/病史申报，需本人确认";
  }
  if (/亲友经营|从事本行业|亲属从事本行业|relative\s*in\s*industry|利益冲突|conflict\s*of\s*interest/i.test(hay) && !profile?.relativeInIndustry) {
    return "涉及回避/行业亲友申报，需本人确认";
  }
  if (/处分记录|纪律处分|违纪|被解雇|被开除|违法记录|违法犯罪|犯罪记录|治安处罚|失信记录|不良记录|discipline\s*record|legal\s*record|criminal\s*record/i.test(hay) && !profile?.disciplineRecord && !profile?.legalRecord) {
    return "涉及合规/记录申报，需本人确认";
  }
  if (/竞业协议|竞业限制|non-?compete/i.test(hay) && !profile?.nonCompete) {
    return "涉及竞业协议申报，需本人确认";
  }
  if (opts.length >= 2 && /^(?:证件|证件类型|证件种类|document\s*type|id\s*type)[*＊]?$/i.test(bareLabel(field || { label: qLabel })) && opts.some((o) => /身份证|护照|通行证/.test(String(o || ""))) && !profile?.idType && !profile?.idNumber) {
    return "涉及证件信息，需本人确认";
  }
  if (/\blinkedin\b|领英/i.test(hay) && !profile?.linkedin && !/linkedin\.com/i.test(String(profile?.homepage || ""))) {
    return "未保存 LinkedIn 主页，需本人确认";
  }
  return null;
}

/**
 * Client-side pre-ranks and caps dropdown options sent to `answer-questions`
 * so large lists (up to 300 locally) never ship raw over HTTP to the LLM.
 */
function rankOptionsForAi(question, field, repeat, profile, maxOptions = 40) {
  const opts = Array.isArray(question?.options) ? question.options : [];
  if (opts.length <= maxOptions) return opts;
  const sem = getSemantics();
  const hints = [];
  const pushHint = (v) => {
    const s = String(v || "").trim();
    if (s && !hints.includes(s)) hints.push(s);
  };
  if (repeat && profile) {
    const row = repeat.record || (repeat.group === "education" ? (namedEducationRow(educationRows(profile), repeat) || educationRows(profile)[repeat.row]) : repeatRowsFor(profile, repeat)[repeat.row]);
    if (row) {
      pushHint(row.school);
      pushHint(row.major);
      pushHint(row.degree);
      pushHint(row.company);
      pushHint(row.role);
      pushHint(schoolProvince(row.school, row));
      pushHint(deriveFirstLevelDiscipline(null, row.major));
    }
  }
  if (profile) {
    for (const val of [
      profile.country, profile.currentCity, profile.hometown, profile.homeCity,
      profile.preferredCities, profile.school, profile.major, profile.degree,
      profile.politics, profile.ethnicity, profile.gender, profile.targetRole,
      profile.jobSource, profile.english, profile.expatriationDuration, profile.expatriationRegions,
    ]) {
      if (!val) continue;
      for (const tok of splitMultiValues(val)) pushHint(tok);
    }
    const qLabel = String(question?.label || field?.label || "").trim();
    for (const mem of profile.fieldMemories || []) {
      if (!mem?.questionLabel || !mem?.answer) continue;
      if (sem?.hasQuestionSemanticConflict?.(mem.questionLabel, qLabel)?.conflict) continue;
      const scored = sem?.scoreMemoryMatch?.({ label: qLabel, section: field?.section || "", kind: "field" }, mem);
      if (scored && !scored.rejected && scored.score >= 0.78) pushHint(mem.answer);
    }
  }
  if (!hints.length) return opts.slice(0, maxOptions);
  const scored = opts.map((opt, idx) => {
    const sOpt = String(opt || "");
    const lowOpt = sOpt.toLowerCase();
    let best = 0;
    for (const h of hints) {
      if (sem?.scoreOptionMatch) {
        const res = sem.scoreOptionMatch(h, sOpt);
        if (res.score > best) best = res.score;
      } else {
        const lowH = h.toLowerCase();
        if (lowOpt === lowH) best = Math.max(best, 1);
        else if (lowOpt.startsWith(lowH) || lowH.startsWith(lowOpt)) best = Math.max(best, 0.85);
        else if (lowH.length >= 2 && (lowOpt.includes(lowH) || lowH.includes(lowOpt))) best = Math.max(best, 0.75);
      }
    }
    return { opt, score: best, idx };
  });
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));
  return scored.slice(0, maxOptions).map((e) => e.opt);
}

function suggestValidationRepair(field, pair, issueMessage) {
  if (!field || !pair || !pair.value || field.agreement || field.type === "password" || field.type === "file" || (isNeverGuessField(field) && pair.source !== "profile") || isThirdPartyField(field) || field.readonlyPicker) return null;
  const value = String(pair.value).trim();
  if (!value) return null;
  const issue = String(issueMessage || "");
  const hint = `${issue} ${field.placeholder || ""}`;
  const haystack = `${field.label || ""} ${field.name || ""} ${hint}`;
  const toHalf = (s) =>
    String(s || "")
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/\u3000/g, " ")
      .replace(/。/g, ".");

  // 1. Dynamic length limit from validation message or field maxLength
  const limitMatch = /(?:不超过|最多(?:可?输入|可?填写|填)?|少于|以内)\D*(\d{1,4})\s*(?:个?字|字符|char)?|(\d{1,4})\s*字以内|(?:max(?:imum)?(?:\s*length)?|at\s*most)\D*(\d{1,4})/i.exec(issue);
  const parsedLimit = Number(limitMatch?.[1] || limitMatch?.[2] || limitMatch?.[3] || 0);
  const limit = parsedLimit >= 2 ? parsedLimit : field.maxLength || 0;
  if (limit >= 2 && value.length > limit) {
    const fitted = fitToLimit(value, limit);
    if (fitted && fitted !== value) return { value: fitted, reason: "长度适配" };
  }

  // 2. Date separator / precision format repair (skip native date/month inputs)
  const dateMatch = /^(\d{4})[-/.年](\d{1,2})(?:[-/.月](\d{1,2}))?日?$/.exec(value);
  if (dateMatch && !(field.tag === "input" && (field.type === "date" || field.type === "month"))) {
    const y = dateMatch[1];
    const mo = dateMatch[2].padStart(2, "0");
    const da = dateMatch[3] ? dateMatch[3].padStart(2, "0") : null;
    let formatted = null;
    if (/yyyy\s*\/\s*mm\s*\/\s*dd/i.test(hint)) formatted = `${y}/${mo}/${da || "01"}`;
    else if (/yyyy\s*\/\s*mm(?![/\w])/i.test(hint)) formatted = `${y}/${mo}`;
    else if (/yyyy\s*\.\s*mm\s*\.\s*dd/i.test(hint)) formatted = `${y}.${mo}.${da || "01"}`;
    else if (/yyyy\s*\.\s*mm(?![.\w])/i.test(hint)) formatted = `${y}.${mo}`;
    else if (/\byyyymmdd\b/i.test(hint)) formatted = `${y}${mo}${da || "01"}`;
    else if (/\byyyymm\b/i.test(hint)) formatted = `${y}${mo}`;
    else if (/yyyy\s*年\s*mm?\s*月\s*dd?\s*日/i.test(hint)) formatted = `${y}年${mo}月${da || "01"}日`;
    else if (/yyyy\s*年\s*mm?\s*月(?!\s*dd?)/i.test(hint)) formatted = `${y}年${mo}月`;
    else if (/yyyy\s*-\s*mm\s*-\s*dd/i.test(hint) && !da) formatted = `${y}-${mo}-01`;
    else if (/yyyy\s*-\s*mm(?![-\w])/i.test(hint) && da) formatted = `${y}-${mo}`;
    else if (/格式|日期|时间|date|format|invalid/i.test(issue) && value.includes("-")) formatted = `${y}/${mo}${da ? `/${da}` : ""}`;
    if (formatted && formatted !== value) return { value: formatted, reason: "日期格式" };
  }

  // 3. Phone formatting cleanup (+86 / 0086 international prefix / hyphens / spaces)
  if (/手机|电话|联系方式|mobile|phone|tel/i.test(haystack)) {
    const compact = toHalf(value).replace(/[\s\-()]/g, "");
    if (/^(?:\+?86|0086)?1[3-9]\d{9}$/.test(compact) && /00\s*及?\s*国际区号|号码前请加\s*00|前加\s*00|0086/i.test(`${issue} ${hint}`)) {
      const bare11 = compact.replace(/^(?:\+?86|0086)/, "");
      const next = `0086${bare11}`;
      if (next !== value && (!field.maxLength || field.maxLength >= next.length)) return { value: next, reason: "国际区号格式" };
    }
    if (/[\s\-+()]/.test(value) || /^00861[3-9]\d{9}$/.test(compact)) {
      let digits = value.replace(/\D/g, "");
      if (/^86(\d{11})$/.test(digits)) digits = digits.slice(2);
      else if (/^0086(\d{11})$/.test(digits)) digits = digits.slice(4);
      if (digits.length >= 7 && digits !== value) return { value: digits, reason: "手机号格式" };
    }
  }

  // 4. Numeric / GPA / percentage scale strip when the box expects a pure number
  if (/数字|数值|整数|小数|纯数字|仅限?数字|number|numeric/i.test(issue) || field.type === "number") {
    const ratio = /^\s*(\d+(?:\.\d+)?)\s*\/\s*\d+(?:\.\d+)?\s*$/.exec(value)?.[1];
    if (ratio && ratio !== value) return { value: ratio, reason: "数值格式" };
    const pct = /(?:前|top\s*)?(\d+(?:\.\d+)?)\s*%/i.exec(value)?.[1];
    if (pct && pct !== value) return { value: pct, reason: "百分比数值" };
    const plainNum = /^\s*(\d+(?:\.\d+)?)\s*(?:分|年|个月|月|天|人|万元|万|k|K)?\s*$/.exec(value)?.[1];
    if (plainNum && plainNum !== value) return { value: plainNum, reason: "纯数字格式" };
  }

  // 5. Postcode / 邮编: strip spaces/hyphens to 6 digits (never fabricates)
  if (/邮编|邮政编码|postal|zip/i.test(haystack)) {
    const digits = toHalf(value).replace(/[\s-]+/g, "");
    if (/^\d{6}$/.test(digits) && digits !== value) return { value: digits, reason: "邮编格式" };
  }

  // 6. Email: normalize full-width ＠/。 and strip whitespace (never fabricates)
  if ((/邮箱|电子邮件|email|e-mail/i.test(haystack) || field.type === "email") && !/验证码|校验码|动态码|captcha|otp/i.test(haystack)) {
    const cleaned = toHalf(value).replace(/\s+/g, "");
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned) && cleaned !== value) return { value: cleaned, reason: "邮箱格式" };
  }

  // 7. Existing 18-digit ID card cleanup: strip spaces/hyphens & uppercase trailing x -> X (never fabricates)
  if (/身份证|证件号|id.?card|id.?num/i.test(haystack)) {
    const cleaned = toHalf(value).replace(/[\s-]+/g, "").toUpperCase();
    if (/^\d{17}[\dX]$/.test(cleaned) && cleaned !== value) return { value: cleaned, reason: "证件号格式" };
  }

  return null;
}

async function runAutofillCore(adapter, resumeVersionId, options = {}) {
  const initialUrl = adapter.url();
  const priorPlan = adapter.getPlan?.();
  const assertActive = () => {
    if (!adapter.stillOnPage(initialUrl)) throw new Error(adapter.stopReason?.() || "页面或标签已切换，已停止写入；请在当前页面重新填充");
  };
  try {
    const normalizeAiMode = (m) => (m === "fill" || m === "off" || m === "cache" ? m : "cache");
    const effectiveAiMode = normalizeAiMode(options.aiMode);
    const rootAiMode = options.rootAiMode ? normalizeAiMode(options.rootAiMode) : effectiveAiMode;
    const askedAiKeys = new Set(Array.isArray(options.askedAiKeys) ? options.askedAiKeys : []);
    const aiKeyFor = (field, q) => String(field?.mappingKey || field?.resultKey || `${field?.section || ""}|${q?.label || ""}`);
    const manualReasonById = new Map();
    let aiCalls = 0;
    let aiSkippedCount = 0;
    const modules = new Set(Array.isArray(options.modules) ? options.modules.filter((id) => AUTOFILL_MODULES.includes(id)) : AUTOFILL_MODULES);
    if (!modules.size) throw new Error("请先在「填写范围」里至少勾选一个模块");
    // 框选填写 fills that one block: no attachment, no pressing 添加 for more.
    if (options.region && !["x", "y", "width", "height"].every((key) => Number.isFinite(options.region[key]))) throw new Error("框选的范围不对，请重新框一次");
    if (options.region) modules.delete("resume"), modules.delete("attachment");
    // A follow-up round (`onlyKeys`): only the boxes an earlier choice revealed; the 简历 is already up.
    const onlyKeys = Array.isArray(options.onlyKeys) ? new Set(options.onlyKeys) : null;
    if (onlyKeys) modules.delete("resume"), modules.delete("attachment");
    assertActive();
    adapter.status({ phase: "scanning", message: "正在读取页面…" });

    const profileQuery = new URLSearchParams({
      contextKey: options.positionId ? `job:v1:${options.positionId}` : portalContext(initialUrl),
      url: initialUrl,
    });
    if (options.variantId) profileQuery.set("variantId", options.variantId);
    if (resumeVersionId) profileQuery.set("resumeVersionId", resumeVersionId);
    if (options.recruitmentType) profileQuery.set("recruitmentType", options.recruitmentType);
    const profileRes = await adapter.api(`profile?${profileQuery}`);
    if (!profileRes.ok) throw new Error("拿不到你的资料，先去求职罗盘的账号设置填一下");
    const rawProfile = await profileRes.json();
    const profile = enrichProfileWithDerived(
      options.recruitmentType && !rawProfile.recruitmentType
        ? { ...rawProfile, recruitmentType: options.recruitmentType }
        : rawProfile
    );

    assertActive();
    if (options.forceRefill && !options.round) {
      for (const frame of await adapter.frames()) {
        await adapter.run(frame, resetAutofillInFrame, [true]).catch(() => {});
      }
      assertActive();
    }
    // Resume Auto-Parse Guard: on ATS portals that auto-parse uploaded PDFs (Moka/Beisen/Feishu/Workday/Tencent/Alibaba/Meituan),
    // upload the resume BEFORE filling structured fields and wait briefly for auto-parse mutations to settle,
    // so clean profile values override messy PDF parses rather than getting clobbered afterward.
    let preUploadedResumeCount = 0;
    let preUploadError = null;
    let preUploadFilledKeys = null;
    const shouldPreUploadResume =
      !!resumeVersionId &&
      modules.has("resume") &&
      !options.region &&
      !onlyKeys &&
      !options.round &&
      !options.preExpand?.step &&
      !options.preExpandDone &&
      options.mode !== "preview" &&
      typeof adapter.uploadResume === "function" &&
      (options.resumeUploadFirst === true || (options.resumeUploadFirst !== false && isAutoParseAtsUrl(initialUrl)));
    if (shouldPreUploadResume) {
      try {
        const preSnap = await scanFrames(adapter, { readOnly: true }).catch(() => ({ fields: [] }));
        preUploadFilledKeys = new Set((preSnap.fields || []).filter((f) => f.hasValue || f.userEdited).map((f) => f.mappingKey || f.id).filter(Boolean));
        if (adapter.stillOnPage(initialUrl)) {
          preUploadedResumeCount = await adapter.uploadResume(resumeVersionId);
        }
        if (preUploadedResumeCount > 0 && adapter.stillOnPage(initialUrl)) {
          adapter.status({ phase: "scanning", message: "已优先上传简历，等待页面解析稳定后写入精准资料…" });
          const mainFrame = (await adapter.frames())[0];
          if (mainFrame) await adapter.run(mainFrame, waitForDomQuiet, [450, 2500]).catch(() => {});
        }
      } catch (err) {
        preUploadError = err && err.message ? err.message : "简历附件上传失败";
      }
      assertActive();
    }
    const { fields, frameById, pageText } = await scanFrames(adapter);
    assertActive();
    // 框选填写: only what lies in the box; the rest still counts for which row is which.
    const inRegion = options.region ? await fieldsInRegion(adapter, options.region) : null;
    if (inRegion && !fields.some((field) => inRegion.has(field.id))) throw new Error("框住的地方没有可以填的输入框，换个范围再框一次");
    if (fields.length === 0 && !inRegion && !options.openedSection && adapter.stillOnPage(initialUrl)) {
      for (const frame of await adapter.frames()) {
        assertActive();
        const opened = await adapter.run(frame, openEditSection, []).catch(() => null);
        if (opened && opened.clicked) {
          adapter.status({ phase: "scanning", message: `已点开${opened.section ? `「${opened.section}」的` : "页面上的"}「编辑」，继续填写…` });
          return runAutofillCore(adapter, resumeVersionId, { ...options, openedSection: opened, resumeUploadFirst: false });
        }
      }
    }
    // A page may only contain an upload control. Keep going when a resume
    // is selected so the attachment pass below still gets a chance to run.
    if (fields.length === 0 && !resumeVersionId) throw new Error("这个页面上没找到可以填的表单——如果表单在弹窗里，先把它打开");

    const pairs = [];
    let candidates = []; // fields going to AI: {id, label, kind, options?}
    const { repeats, blocks, rowIndexes } = classifyRepeatBlocks(fields, profile, pageText, Object.keys(options.saveGuard || {}));
    const conflicts = [...blocks.values()].map((block) => block.conflict).filter(Boolean);
    // 先把栏目加够再填：资料里 3 段实习、页面只有 1 组，先点「添加」补出来，再一次填完——
    // 不是填一遍、加一组、再整页填一遍。每轮每类只点一次，重新数过真多出来了才接着点；
    // 没多出来的那类不再点（按钮可能是收起/展开），弹窗式的交给后面的逐段流程。
    const preExpand = options.preExpand || { step: 0, last: {}, stalled: [] };
    if (options.expandBlocks && !options.preExpandDone && !options.round && !options.modal && !inRegion && !onlyKeys && options.mode !== "preview" && preExpand.step < 8 && adapter.stillOnPage(initialUrl)) {
      const cardsOnPage = savedRecordsOnPage(profile, pageText);
      const shownNow = Object.fromEntries(missingRepeatCounts(profile, rowIndexes, true).map(({ group, shown }) => [group, shown]));
      const stalledGroups = new Set(preExpand.stalled);
      for (const [group, before] of Object.entries(preExpand.last)) if ((shownNow[group] || 0) <= before) stalledGroups.add(group);
      const need = [...missingRepeatCounts(profile, rowIndexes, false, true), ...emptyModules(profile, rowIndexes, fields).filter(({ group, saved }) => (cardsOnPage.get(group)?.size || 0) < saved)]
        .filter(({ group }) => modules.has(moduleOfGroup(group)) && !stalledGroups.has(group));
      const clicked = [];
      const last = {};
      let modalGroup = null;
      // Looked for and not found: the round after filling doesn't look again.
      const tried = new Set(need.map(({ group }) => group));
      for (const { group, label } of need) {
        for (const frame of await adapter.frames()) {
          assertActive();
          const result = await adapter.run(frame, clickAddBlock, [group]).catch(() => null);
          if (result && result.clicked) {
            clicked.push(label);
            last[group] = shownNow[group] || 0;
            tried.delete(group);
            if (result.modal) modalGroup = { group, label, shown: shownNow[group] || 0, progress: (shownNow[group] || 0) + (cardsOnPage.get(group)?.size || 0) };
            break;
          }
        }
        if (modalGroup) break;
      }
      const added = [...(options.added || []), ...clicked];
      const pressed = { ...(options.pressed || {}) };
      for (const group of [...stalledGroups, ...(modalGroup ? [] : tried)]) pressed[group] = shownNow[group] || 0;
      if (modalGroup) {
        adapter.status({ phase: "scanning", message: `已点「添加」补出 ${modalGroup.label}（弹窗），继续填写…` });
        return runAutofillCore(adapter, resumeVersionId, { ...options, preExpandDone: true, round: 1, modal: true, modalGroup, pressed, added, resumeUploadFirst: false });
      }
      if (clicked.length) {
        adapter.status({ phase: "scanning", message: `先把栏目加够：已点「添加」补出 ${clicked.join("、")}…` });
        await new Promise((resolve) => setTimeout(resolve, 400));
        return runAutofillCore(adapter, resumeVersionId, { ...options, preExpand: { step: preExpand.step + 1, last, stalled: [...stalledGroups] }, pressed, added, resumeUploadFirst: false });
      }
      options = { ...options, preExpandDone: true, pressed };
    }
    const pageContext = options.positionId ? `job:v1:${options.positionId}` : portalContext(initialUrl);
    let neverGuessCount = 0;
    let alreadyFilled = 0;
    let thirdPartyCount = 0;
    const thirdPartyRows = new Map();
    let pickOnPageCount = 0;
    let multiSelectUnmatchedCount = 0;
    const excluded = new Set();
    const outside = new Set();
    const splitEmpty = new Set();
    const social = socialValues(fields, profile);
    const noDegreeFields = nonDegreeBlockFields(fields, repeats, profile);
    for (const field of fields) {
      // Classify before skipping prefilled fields: a filled first education
      // block still occupies row one, so the next empty "学校" gets row two.
      const repeat = repeats.get(field.id);
      if ((inRegion && !inRegion.has(field.id)) || (onlyKeys && !onlyKeys.has(field.mappingKey))) {
        outside.add(field.id);
        continue;
      }
      if (!modules.has(fieldModule(field, repeat))) {
        excluded.add(field.id);
        continue;
      }
      // 工作经历 of its own beside 实习经历, and no full-time job saved: nothing in it is hers to fill
      // (离职原因、汇报对象 included), so it stays empty instead of borrowing an internship.
      if (!field.hasValue && emptySplitList(field, rowIndexes, profile)) {
        splitEmpty.add(field.id);
        continue;
      }
      const atsKey = field.mappingKey || field.id;
      const atsAutoParsed =
        preUploadedResumeCount > 0 &&
        preUploadFilledKeys &&
        field.hasValue &&
        !field.userEdited &&
        !!atsKey &&
        !preUploadFilledKeys.has(atsKey);
      if ((field.hasValue && !atsAutoParsed) || field.userEdited) {
        alreadyFilled++;
        continue;
      }
      field.module = fieldModule(field, repeat);
      if (field.agreement) {
        if (options.agreeTerms && !field.hasValue) pairs.push({ id: field.id, value: "勾选", source: "profile", label: field.label, tag: "checkbox", agreementTick: true });
        else neverGuessCount++;
        continue;
      }
      if (field.multiple || field.tag === "multi-select" || field.tag === "checkbox-group") {
        const multiHit = matchMultiChoiceField(field, profile);
        if (multiHit?.values?.length) {
          pairs.push({
            id: field.id,
            value: multiHit.value,
            values: multiHit.values,
            multiple: true,
            source: "profile",
            label: field.label,
            tag: field.tag,
            ref: multiHit.ref,
            ...(atsAutoParsed ? { forceOverwrite: true } : {}),
          });
        } else if (atsAutoParsed) {
          alreadyFilled++;
        } else if (!isNeverGuessField(field) && !isThirdPartyField(field)) {
          const memVal = matchRememberedField(field, profile.fieldMemories, pageContext);
          if (memVal) {
            const vals = splitMultiValues(memVal);
            if (vals.length) {
              pairs.push({
                id: field.id,
                value: vals.join("、"),
                values: vals,
                multiple: true,
                source: "remembered-field",
                label: field.label,
                tag: field.tag,
                remembered: true,
              });
              continue;
            }
          }
          const mLabel = field.label || field.placeholder || field.name;
          const mSection = String(field.section || "").replace(/\s+/g, " ").trim().slice(0, 40) || undefined;
          if (field.tag === "checkbox-group" && field.options?.length >= 2 && mLabel) {
            candidates.push({ id: field.id, label: mLabel, kind: "multi-choice", options: field.options, section: mSection });
          } else if (field.tag === "multi-select" && mLabel) {
            candidates.push({ id: field.id, label: mLabel, kind: "multi-choice", options: field.options || [], section: mSection });
          } else {
            multiSelectUnmatchedCount++;
          }
        } else {
          multiSelectUnmatchedCount++;
        }
        continue;
      }
      const explicitPersonal = savedExplicitPersonalValue(field, profile);
      if (explicitPersonal?.value) {
        pairs.push({ id: field.id, value: explicitPersonal.value, source: "profile", label: field.label, tag: field.tag, alternatives: explicitPersonal.alternatives || [], ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
        continue;
      }
      // Deterministic Chinese surname / given name splitting (pure 2-4 char Hanzi only; never guesses English First/Last).
      if (isChineseSplitNameField(field)) {
        const cnDerived = deriveSmartProfileValue(field, profile);
        if (cnDerived?.value) {
          pairs.push({ id: field.id, value: cnDerived.value, source: "profile", label: field.label, tag: field.tag, ref: cnDerived.ref, ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
          continue;
        }
      }
      if (isNeverGuessField(field)) { if (atsAutoParsed) alreadyFilled++; else neverGuessCount++; continue; }
      // Someone else's details (家庭成员, 紧急联系人): never the applicant's, never AI.
      if (isThirdPartyField(field)) {
        const saved = savedThirdPartyValue(field, profile, thirdPartyRows);
        if (saved) pairs.push({ id: field.id, value: saved, source: "profile", label: field.label, tag: field.tag, alternatives: field.tag === "custom-select" ? yesNoAlternatives(saved) : [], ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
        else if (atsAutoParsed) alreadyFilled++;
        else thirdPartyCount++;
        continue;
      }
      if (social.has(field.id)) { pairs.push({ id: field.id, value: social.get(field.id), source: "profile", label: field.label, tag: field.tag, ...(atsAutoParsed ? { forceOverwrite: true } : {}) }); continue; }
      // A read-only calendar box can't be typed into; say what to pick.
      if (field.readonlyPicker) {
        if (atsAutoParsed) { alreadyFilled++; continue; }
        const suggestion = repeat ? repeatFieldValue(field, repeat, profile) : matchFlatField(field, profile, fields);
        if (suggestion) field.suggestion = suggestion;
        pickOnPageCount++;
        continue;
      }
      const mapping = !repeat && (profile.mappings || []).find((m) => m.fieldKey === field.mappingKey);
      const mapped = mapping && profileChoices(profile).find((c) => c.ref === mapping.ref);
      if (mapped?.value) {
        const degAlt = degreeAlternatives(field, mapped.value);
        pairs.push({ id: field.id, value: mapped.value, source: "profile", label: field.label, tag: field.tag, ref: mapped.ref, alternatives: degAlt?.length ? degAlt : yesNoAlternatives(mapped.value), ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
        continue;
      }
      // Saved 网申资料 rows are the source of truth for repeated blocks. A
      // remembered "学校" is one value and would otherwise fill every row.
      const blockHasDescription = repeat?.group === "project" && repeat.kind === "responsibilities"
        ? fields.some((other) => repeats.get(other.id)?.blockKey === repeat.blockKey && repeats.get(other.id)?.kind === "description")
        : true;
      const repeatCtx = repeat?.group === "project" && repeat.kind === "responsibilities" && !blockHasDescription
        ? { ...repeat, fallbackDescription: true }
        : repeat;
      const structured = repeatCtx ? repeatFieldValue(field, repeatCtx, profile, fields) : null;
      if (structured) {
        const named = repeat.group === "education" ? namedEducationRow(educationRows(profile), repeat) : undefined;
        const row = repeat.record || (named === undefined ? repeatRowsFor(profile, repeat)[repeat.row] : named);
        const alts = repeat.group === "skill" && repeat.kind === "level"
          ? skillLevelAlternatives(structured)
          : field.tag === "custom-select" || field.tag === "select"
            ? customValueAlternatives(structured, repeat.kind, field)
            : degreeAlternatives(field, structured);
        pairs.push({ id: field.id, value: structured, source: "profile", label: field.label, tag: field.tag, ref: repeat.all && (repeat.summaryText || !repeatRowsFor(profile, repeat).length) ? repeat.summaryRef || `summary:${repeat.group}` : row && !repeat.all ? `${recordReference(repeat.group, row)}:${repeat.kind}` : "", alternatives: alts, ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
        continue;
      }
      // Confirmed semantic memories can fill row 0 (e.g. school alias) or supplemental
      // non-identity repeat fields (e.g. 培养方式, 获奖级别) when structured rows lack them,
      // while row > 0 core education/work anchors stay guarded against row-0 leakage.
      const rowUniqueMemoryKeys = new Set(["学校", "专业", "学历", "公司", "职位", "开始时间", "结束时间"]);
      // 期望城市 / 期望岗位 / 期望薪资 are wishes, not facts of a past row: an internship's 工作地点 or 薪资
      // never takes them.
      const applicantKeys = new Set(["期望城市", "现居城市", "期望岗位", "期望薪资", "期望年薪", "目前薪资", "所在国家", "最早到岗时间", "实习时长", "每周实习天数"]);
      const memKey = fieldMemoryKey(field);
      // 学硕/专硕 belongs to the 硕士 block, 所在校区 to the school one studies at now.
      const rowRecord = repeat?.group === "education" ? educationRows(profile)[repeat.row] : null;
      if (noDegreeFields.has(field.id)) { if (atsAutoParsed) alreadyFilled++; continue; }
      const notThisRow = !!repeat && ((repeat.group === "education" && repeat.kind === "thesis" && repeat.row > 0) || (repeat.kind === "masterType" && !!rowRecord && degreeLevel(rowRecord.degree) !== degreeLevel("硕士")) || (repeat.kind === "campusZone" && repeat.row > 0) || (applicantKeys.has(memKey) && ["experience", "project", "campus", "education"].includes(repeat.group)));
      const allowRepeatMemory = !notThisRow && (!repeat || (!repeat.unmatched && (
        (repeat.group === "education" && repeat.row === 0 && !repeat.degreeHint && !repeat.nthDegree) ||
        (["mode", "level", "category", "years", "firstDegree", "highest", "isUpgrade"].includes(repeat.kind)) ||
        (memKey && !rowUniqueMemoryKeys.has(memKey))
      )));
      const rememberedValue = allowRepeatMemory ? matchRememberedField(field, profile.fieldMemories, pageContext) : null;
      if (rememberedValue) {
        // It was picked from another site's list: 「中国大陆」 there is 「中国」 here, 「前10%」 is
        // 「Top 10%」, 「统招全日制」 is 「全国普通高等院校全日制」. Only its own spellings are tried: 网申资料's
        // older value is never swapped in for an answer the user picked later (a long list shows
        // 「汉族」 before it scrolls to the one remembered).
        const choiceBox = field.tag === "custom-select" || field.tag === "select";
        const memoryAlts = choiceBox ? [...new Set(customValueAlternatives(rememberedValue, repeat?.kind || "", field))].filter((item) => item && item !== rememberedValue) : [];
        pairs.push({ id: field.id, value: rememberedValue, source: "remembered-field", label: field.label, tag: field.tag, remembered: true, ...(memoryAlts.length ? { alternatives: memoryAlts } : {}), ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
        continue;
      }
      if (isNeverGuessField(field)) {
        if (atsAutoParsed) alreadyFilled++;
        else neverGuessCount++;
        continue;
      }
      // The first of two dropdowns under one label lists 省份 or 专业门类, not schools or
      // majors: solve locally via schoolProvince / deriveFirstLevelDiscipline first; only
      // route to candidates if local resolution found no unambiguous match.
      if (repeat && ["school", "major"].includes(repeat.kind) && field.options?.length >= 3) {
        const raw = repeatFieldValue({ ...field, options: null }, repeat, profile);
        const grouping = repeat.kind === "school" ? /省|市$|自治区|特别行政区|^(?:北京|上海|天津|重庆|香港|澳门|台湾|海外|国外|境外)/ : /类|门类|学科/;
        if (raw && field.options.filter((option) => grouping.test(option)).length >= field.options.length / 2) {
          const localParent = resolveCascadeParentOption(field, raw, repeat, profile);
          if (localParent) {
            pairs.push({ id: field.id, value: localParent, source: "profile", label: field.label, tag: field.tag, ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
            continue;
          }
          if (!atsAutoParsed && (field.label || field.placeholder || field.name)) candidates.push({ id: field.id, label: String(field.label || field.placeholder || field.name), kind: "choice", options: field.options, section: String(field.section || "").trim().slice(0, 40) || undefined });
          else alreadyFilled++;
          continue;
        }
      }
      if (isOtherChoiceBox(field)) { if (atsAutoParsed) alreadyFilled++; continue; }
      if (repeat && !repeatFieldGoesToAi(repeat, profile)) { if (atsAutoParsed) alreadyFilled++; continue; }
      const value = repeat ? null : matchFlatField(field, profile, fields);
      if (value) {
        const flatAlts = field.tag === "custom-select" || field.tag === "select"
          ? [...new Set([...(degreeAlternatives(field, value) || []), ...customValueAlternatives(value, "", field), ...yesNoAlternatives(value), ...(value === "应届生" ? ["应届毕业生", "应届", "在校生", "无工作经验", "无"] : [])])].filter((item) => item !== value)
          : degreeAlternatives(field, value);
        pairs.push({ id: field.id, value, source: "profile", label: field.label, tag: field.tag, alternatives: flatAlts, ...(atsAutoParsed ? { forceOverwrite: true } : {}) });
        continue;
      }
      // Never overwrite an ATS-parsed field with AI guesswork — only deterministic profile values override auto-parse.
      if (atsAutoParsed) { alreadyFilled++; continue; }
      const label = field.label || field.placeholder || field.name;
      if (!label) continue; // nothing to even describe this field to the AI with
      // The section it sits under (「校园经历」「工作经历」) tells the AI which of the resume's entries to look at.
      const section = String(field.section || "").replace(/\s+/g, " ").trim().slice(0, 40) || undefined;
      if (field.tag === "textarea" || field.tag === "richtext") {
        candidates.push({ id: field.id, label, kind: "essay", section });
      } else if (field.tag === "select" || field.tag === "radio") {
        candidates.push({ id: field.id, label, kind: "choice", options: field.options || [], section });
      } else {
        // A custom dropdown's options are read just before asking (below); until
        // then it is a plain value that fillCustomSelects matches on the page.
        candidates.push({ id: field.id, label, kind: "short", section });
      }
    }
    // Fields sharing one module's saved entries are one entry being added.
    // Whatever would repeat a saved entry is left out, from 网申资料 now and
    // from the AI below; the AI is also told what is already there.
    const entryBlocks = new Map();
    for (const field of fields) {
      if (!field.savedEntries || repeats.has(field.id) || excluded.has(field.id)) continue;
      const key = JSON.stringify(field.savedEntries);
      if (!entryBlocks.has(key)) entryBlocks.set(key, { entries: field.savedEntries, ids: new Set() });
      entryBlocks.get(key).ids.add(field.id);
    }
    const repeatsSaved = new Map();
    const dropRepeatedEntries = (from) => {
      for (const block of entryBlocks.values()) {
        const items = pairs.slice(from).filter((pair) => block.ids.has(pair.id));
        if (!items.length || !repeatsSavedEntry(block.entries, items)) continue;
        for (const id of block.ids) repeatsSaved.set(id, block.entries.find((entry) => items.some((item) => savedEntryHas([entry], item.value))) || block.entries[0]);
      }
      for (let i = pairs.length - 1; i >= from; i--) if (repeatsSaved.has(pairs[i].id)) pairs.splice(i, 1);
      candidates = candidates.filter((question) => !repeatsSaved.has(question.id));
    };
    dropRepeatedEntries(0);
    candidates = candidates.map((question) => {
      const field = fields.find((f) => f.id === question.id);
      const rep = field ? repeats.get(field.id) : null;
      return field?.savedEntries && (!rep || rep.pick === "certificate" || rep.group === "certification") ? { ...question, saved: field.savedEntries } : question;
    });
    const tooLong = new Set();
    // Saved text longer than the box allows (自我评价 496 字 into 300) is cut back
    // to whole sentences that fit, and said so; what can't be is left as before.
    const shortened = [];
    function rejectOversize(from = 0) {
      for (let i = pairs.length - 1; i >= from; i--) {
        const field = fields.find((f) => f.id === pairs[i].id);
        const limit = field && options.mode !== "preview" && !field.options ? textLimitFor(field) : null;
        if (!limit || String(pairs[i].value).length <= limit) continue;
        // 「3.8/4.0」 in a box that takes 3 characters: the score without its scale.
        const score = /^\s*(\d+(?:\.\d+)?)\s*\/\s*\d+(?:\.\d+)?\s*$/.exec(String(pairs[i].value))?.[1];
        const fitted = score && score.length <= limit ? score : fitToLimit(pairs[i].value, limit);
        if (fitted) { pairs[i] = { ...pairs[i], value: fitted, shortened: limit }; shortened.push(displayLabel(field)); continue; }
        tooLong.add(field.id);
        pairs.splice(i, 1);
      }
    }
    rejectOversize();
    const basicCount = pairs.length;
    if (!adapter.stillOnPage(initialUrl)) throw new Error("页面或标签已切换，已停止写入；请在当前页面重新填充");
    adapter.status({ phase: "scanning", message: `正在填写 ${basicCount} 个资料字段…` });
    // 年 / 月 / 日 各一个下拉或 Workday spinbutton：每个只收自己那一段（不管值是资料、记忆还是映射来的）。
    for (let at = pairs.length - 1; at >= 0; at--) {
      const field = fields.find((item) => item.id === pairs[at].id);
      if (!field?.datePart || pairs[at].value === "至今") continue;
      if (field.tag !== "custom-select" && !field.spinbutton) continue;
      const part = customDatePart(field, pairs[at].value);
      if (part) {
        const spinVal = field.spinbutton && field.datePart !== "year" ? String(part.value).padStart(2, "0") : part.value;
        pairs[at] = { ...pairs[at], value: spinVal, datePart: field.datePart, spinbutton: !!field.spinbutton, alternatives: part.alternatives };
      } else {
        pairs.splice(at, 1);
      }
    }
    const basicResult = options.mode === "preview" ? { filled: [], failed: [], skipped: [] } : await fillFrames(adapter, pairs, frameById, initialUrl);
    assertActive();
    // 资料里写「前 10%」「硕士」，下拉里是「前10%」「全日制硕士」：看到真实选项后再配一次。
    const retries = [];
    for (const [id, offered] of Object.entries(basicResult.failedOptions || {})) {
      const field = fields.find((item) => item.id === id);
      const pair = pairs.find((item) => item.id === id);
      if (!field || !pair || pair.datePart) continue;
      const known = { ...field, options: offered };
      const repeat = repeats.get(id);
      // A remembered answer gets the same second try with its own spellings against the real list.
      const again = pair.source === "profile" ? (repeat ? repeatFieldValue(known, repeat, profile) || matchFlatField(known, profile, fields) : matchFlatField(known, profile, fields))
        : pair.source === "remembered-field" ? [pair.value, ...(pair.alternatives || [])].map((item) => matchFieldOption(known, item)).find(Boolean) || null
        : null;
      const value = again ? matchFieldOption(known, again) : null;
      if (value && value !== pair.value) { pair.value = value; retries.push(pair); }
      // 还是对不上：让 AI 从真实选项里挑，而不是留给用户。没有学位的那一段除外。
      else if (!noDegreeFields.has(id) && !candidates.some((q) => q.id === id)) candidates.push({ id, label: field.label || field.placeholder || field.name || "", kind: "choice", options: offered, section: field.section || undefined });
    }
    if (retries.length) {
      const again = await fillFrames(adapter, retries.map(({ alternatives, ...pair }) => ({ ...pair, retry: true })), frameById, initialUrl);
      assertActive();
      basicResult.filled.push(...again.filled);
      for (const pair of retries) {
        if (!again.filled.includes(pair.id)) continue;
        const at = basicResult.failed.indexOf(pair.label || pair.id);
        if (at >= 0) basicResult.failed.splice(at, 1);
      }
    }
    let basicPairCount = pairs.length;
    const questionKeys = new Set((options.questionIds || []).map((id) => priorPlan?.fields.find((f) => f.id === id)?.mappingKey).filter(Boolean));
    if (questionKeys.size) {
      for (const field of fields) {
        if (questionKeys.has(field.mappingKey)) continue;
        const priorField = priorPlan.fields.find((f) => f.mappingKey === field.mappingKey);
        const priorPair = priorPlan.pairs.find((p) => p.id === priorField?.id);
        if (priorPair && !pairs.some((p) => p.id === field.id)) pairs.push({ ...priorPair, id: field.id });
      }
      candidates = candidates.filter((q) => questionKeys.has(fields.find((f) => f.id === q.id)?.mappingKey));
    }

    let aiError = null;
    const schemaSuggestions = [];
    let roundUnfilledIds = [];
    const fillLocalOptionPairs = async (batch) => {
      if (!batch.length || options.mode === "preview") return;
      const localRes = await fillFrames(adapter, batch, frameById, initialUrl);
      assertActive();
      for (const id of localRes.filled) {
        if (!basicResult.filled.includes(id)) basicResult.filled.push(id);
        const pair = batch.find((p) => p.id === id);
        if (pair) {
          const at = basicResult.failed.indexOf(pair.label || pair.id);
          if (at >= 0) basicResult.failed.splice(at, 1);
        }
      }
      if (localRes.skipped?.length) basicResult.skipped.push(...localRes.skipped);
      if (localRes.failed?.length) basicResult.failed.push(...localRes.failed);
      if (localRes.reasons) basicResult.reasons = { ...basicResult.reasons, ...localRes.reasons };
    };
    const localOptionPairs = [];
    // No résumé chosen (opened from 清单 / a job page): the AI still answers, from the default résumé.
    if (candidates.length > 0) {
      // Open each custom dropdown (including multi-select) that's about to be asked and read its real choices (cap 300 locally).
      const dropdowns = candidates.filter((q) => /-s\d+$/.test(q.id) && (q.kind === "short" || (q.kind === "multi-choice" && (!q.options || !q.options.length))));
      const offered = {};
      if (dropdowns.length) {
        adapter.status({ phase: "ai", message: `正在查看 ${dropdowns.length} 个下拉框里有哪些选项…` });
        Object.assign(offered, await readSelectOptions(adapter, dropdowns, frameById, initialUrl));
        assertActive();
        candidates = candidates.map((q) => {
          if (!offered[q.id]) return q;
          const fld = fields.find((f) => f.id === q.id);
          if (fld) fld.options = offered[q.id];
          return { ...q, kind: q.kind === "multi-choice" ? "multi-choice" : "choice", options: offered[q.id] };
        });
      }
      // 1) Local re-match pass immediately after readSelectOptions (0 API calls!):
      //    match newly discovered custom dropdown options against profile, memories,
      //    multi-choice split tokens, discipline categories, school provinces, and scored semantics.
      const semLocal = getSemantics();
      const locallyResolvedIds = new Set();
      for (const q of candidates) {
        if (!offered[q.id]?.length) continue;
        const fld = fields.find((f) => f.id === q.id);
        if (!fld || noDegreeFields.has(fld.id) || isThirdPartyField(fld) || isOtherChoiceBox(fld)) continue;
        if (pairs.some((p) => p.id === fld.id)) continue;
        const rep = repeats.get(fld.id);
        if (q.kind === "multi-choice") {
          if (isNeverGuessField(fld)) continue;
          const multiRaw = matchMultiChoiceField(fld, profile);
          const multiHit = multiRaw?.values?.length ? finalizeMultiChoice(fld, multiRaw.values, multiRaw.ref) : null;
          if (multiHit?.values?.length) {
            const pair = { id: fld.id, value: multiHit.value, values: multiHit.values, multiple: true, source: "profile", label: fld.label, tag: fld.tag, ref: multiHit.ref };
            pairs.push(pair); localOptionPairs.push(pair); locallyResolvedIds.add(q.id);
            continue;
          }
          const memVal = matchRememberedField(fld, profile.fieldMemories, pageContext);
          if (memVal) {
            const vals = splitMultiValues(memVal);
            if (vals.length) {
              const pair = { id: fld.id, value: vals.join("、"), values: vals, multiple: true, source: "remembered-field", label: fld.label, tag: fld.tag, remembered: true };
              pairs.push(pair); localOptionPairs.push(pair); locallyResolvedIds.add(q.id);
              continue;
            }
          }
          continue;
        }
        // Single-choice local re-match after options arrived
        let localVal = null;
        let localSource = "profile";
        const parentRaw = rep && ["school", "major"].includes(rep.kind)
          ? repeatFieldValue({ ...fld, options: null }, rep, profile)
          : (/专业|门类|学科/.test(`${q.label || ""} ${fld.placeholder || ""}`) && !/最高/.test(q.label || "")
            ? (educationRows(profile)[0]?.major || profile.major || null)
            : null);
        if (parentRaw) {
          const parentHit = resolveCascadeParentOption(fld, parentRaw, rep, profile);
          if (parentHit) localVal = parentHit;
        }
        if (!localVal && !isNeverGuessField(fld)) {
          localVal = rep ? repeatFieldValue(fld, rep, profile, fields) : null;
        }
        if (!localVal && !isNeverGuessField(fld)) {
          localVal = matchFlatField(fld, profile, fields);
        }
        if (!localVal && !isNeverGuessField(fld)) {
          const memVal = matchRememberedField(fld, profile.fieldMemories, pageContext);
          if (memVal) { localVal = memVal; localSource = "remembered-field"; }
        }
        if (!localVal && !isNeverGuessField(fld) && /专业大类|专业门类|学科门类|一级学科|discipline/i.test(fieldHaystack(fld))) {
          const eduRow = rep?.group === "education" ? (rep.record || educationRows(profile)[rep.row]) : highestEducation(profile);
          localVal = deriveFirstLevelDiscipline(fld, eduRow?.major || profile.major);
        }
        if (!localVal && !isNeverGuessField(fld) && /(?:学校|院校).{0,4}省|所在省份/i.test(fieldHaystack(fld)) && !/户口|户籍|生源|家庭|现居/.test(fieldHaystack(fld))) {
          const eduRow = rep?.group === "education" ? (rep.record || educationRows(profile)[rep.row]) : highestEducation(profile);
          localVal = resolveProvinceOption(fld, eduRow?.school || profile.school, eduRow);
        }
        if (!localVal && !isNeverGuessField(fld) && semLocal?.pickBestOption) {
          const rawHint = rep ? repeatFieldValue({ ...fld, options: null }, rep, profile, fields) : null;
          if (rawHint) {
            const scored = semLocal.pickBestOption(rawHint, fld.options, { minScore: 0.85, ambiguityMargin: 0.06 });
            if (scored.option) localVal = scored.option;
          }
        }
        if (localVal) {
          const pair = {
            id: fld.id,
            value: localVal,
            source: localSource,
            label: fld.label || fld.placeholder || fld.name,
            tag: fld.tag,
            ...(localSource === "remembered-field" ? { remembered: true } : {}),
          };
          pairs.push(pair); localOptionPairs.push(pair); locallyResolvedIds.add(q.id);
        }
      }
      if (locallyResolvedIds.size) {
        candidates = candidates.filter((q) => !locallyResolvedIds.has(q.id));
      }
      // Drop multi-selects whose options could not be read so AI isn't asked blindly.
      candidates = candidates.filter((q) => {
        if (q.kind !== "multi-choice" || q.options?.length) return true;
        multiSelectUnmatchedCount++;
        return false;
      });
      // 2) Cascade 省→市 / 专业门类→专业: solve locally first via schoolProvince /
      //    deriveFirstLevelDiscipline; only relabel for AI if no unambiguous local match.
      const cascadeSolvedIds = new Set();
      candidates = candidates.map((q) => {
        if (!q.options || q.options.length < 3) return q;
        const fld = fields.find((f) => f.id === q.id);
        const rep = fld ? repeats.get(fld.id) : null;
        const isSchoolGroup = rep?.kind === "school";
        const isMajorGroup = rep?.kind === "major" || (/专业|门类|学科/.test(`${q.label || ""} ${fld?.placeholder || ""}`) && !/最高/.test(q.label || ""));
        if (!isSchoolGroup && !isMajorGroup) return q;
        const raw = isSchoolGroup
          ? repeatFieldValue({ ...fld, options: null }, rep, profile)
          : (rep ? repeatFieldValue({ ...fld, options: null }, rep, profile) : null) ||
            (() => {
              const blockField = fld?.blockKey ? fields.find((x) => x.blockKey === fld.blockKey && repeats.get(x.id)) : null;
              const blockRep = blockField ? repeats.get(blockField.id) : null;
              const eduRow = blockRep ? educationRows(profile)[blockRep.row] : educationRows(profile)[0];
              return eduRow?.major || profile.major || null;
            })();
        if (!raw) return q;
        const grouping = isSchoolGroup
          ? /省|市$|自治区|特别行政区|^(?:北京|上海|天津|重庆|香港|澳门|台湾|海外|国外|境外)/
          : /类|门类|学科|^(?:哲学|经济学|法学|教育学|文学|历史学|理学|工学|农学|医学|军事学|管理学|艺术学|交叉学科)$/;
        if (q.options.filter((option) => grouping.test(option)).length >= q.options.length / 2) {
          const localParent = resolveCascadeParentOption(fld, raw, rep, profile);
          if (localParent && fld && !pairs.some((p) => p.id === fld.id)) {
            const pair = { id: fld.id, value: localParent, source: "profile", label: fld.label || q.label, tag: fld.tag };
            pairs.push(pair); localOptionPairs.push(pair); cascadeSolvedIds.add(q.id);
            return q;
          }
          return {
            ...q,
            label: isSchoolGroup ? `「${raw}」所在的省份或地区` : `「${raw}」所属的专业大类`,
          };
        }
        return q;
      });
      if (cascadeSolvedIds.size) {
        candidates = candidates.filter((q) => !cascadeSolvedIds.has(q.id));
      }
      if (localOptionPairs.length) {
        await fillLocalOptionPairs(localOptionPairs);
      }
      basicPairCount = pairs.length;
      // 3) Smart manual-only gate before cache/AI lookup: never send compliance (when unset),
      //    Likert personality matrices, sensitive/ID, referral code, other-choice, or placeholder traps.
      candidates = candidates.filter((q) => {
        const fld = fields.find((f) => f.id === q.id);
        const reason = isLikelyManualOnly(fld, q, profile);
        if (reason) {
          manualReasonById.set(q.id, reason);
          aiSkippedCount++;
          return false;
        }
        return true;
      });
      if (effectiveAiMode === "fill") {
        // Guarantee at most 1 LLM call per unique unseen field signature across the whole run.
        candidates = candidates.filter((q) => {
          const fld = fields.find((f) => f.id === q.id);
          return !askedAiKeys.has(aiKeyFor(fld, q));
        });
      }
      const eligibleQuestions = candidates.filter((q) => typeof q.label === "string" && q.label.trim());
      roundUnfilledIds = eligibleQuestions.map((q) => q.id);
      const answeredByCacheOrAi = new Set();
      if (eligibleQuestions.length > 0 && effectiveAiMode !== "off") {
        const isCacheOnly = effectiveAiMode === "cache";
        if (isCacheOnly) {
          adapter.status({ phase: "scanning", message: `已本地填入 ${basicResult.filled.length} 个字段，正在查询缓存记忆…` });
        } else {
          adapter.status({ phase: "ai", message: `已验证填入 ${basicResult.filled.length} 个资料字段，正在用 AI 生成 ${eligibleQuestions.length} 个字段的内容…` });
        }
        try {
          const aiProfile = buildAiProfile(profile);
          const filteredChoices = profileChoices(profile)
            .filter((c) => !/^(?:idNumber|passportNumber|landline|homeAddress|householdAddress|certificateNo|disciplineRecord|legalRecord|medicalHistory|relativeInIndustry)$/.test(c.ref) && !/:(?:salary|referenceName|referenceContact)$/.test(c.ref));
          const semForRank = getSemantics();
          const rankedChoices = semForRank?.rankProfileChoices
            ? semForRank.rankProfileChoices(filteredChoices, eligibleQuestions, 60)
            : filteredChoices.slice(0, 60);
          const safeChoicesForSchema = rankedChoices
            .map(({ ref, label }) => ({
              ref: String(ref || "").slice(0, 480),
              label: String(label || "").slice(0, 180),
            }))
            .filter((c) => c.ref && c.label);
          const slimmedQuestions = candidates.filter((q) => typeof q.label === "string" && q.label.trim()).map((q) => {
            const field = fields.find((f) => f.id === q.id);
            const rep = field ? repeats.get(field.id) : null;
            const siblings = field
              ? fields
                  .filter((other) => other.id !== field.id && other.section === field.section)
                  .map((other) => displayLabel(other))
                  .filter(Boolean)
                  .slice(0, 8)
              : [];
            const slimOptions = Array.isArray(q.options) && q.options.length > 40
              ? rankOptionsForAi(q, field, rep, profile, 40)
              : q.options;
            return {
              ...q,
              ...(slimOptions ? { options: slimOptions } : {}),
              placeholder: field?.placeholder ? String(field.placeholder).slice(0, 120) : undefined,
              siblingLabels: siblings.length ? siblings : undefined,
              fieldKey: field?.mappingKey ? String(field.mappingKey).slice(0, 400) : undefined,
              maxLength: (field && textLimitFor(field)) || undefined,
            };
          });
          if (!isCacheOnly) {
            for (const q of eligibleQuestions) {
              const fld = fields.find((f) => f.id === q.id);
              askedAiKeys.add(aiKeyFor(fld, q));
            }
            aiCalls++;
          }
          const answerRes = await adapter.api("answer-questions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              questions: slimmedQuestions,
              resumeVersionId,
              profile: aiProfile,
              recruitmentType: profile.recruitmentType || undefined,
              profileChoices: safeChoicesForSchema.length ? safeChoicesForSchema : undefined,
              contextKey: pageContext,
              positionId: options.positionId,
              jdContext: !options.positionId && options.jdContext ? options.jdContext : undefined,
              regenerate: isCacheOnly ? false : options.regenerate,
              answerLength: options.answerLength,
              ...(isCacheOnly ? { cacheOnly: true } : {}),
            }),
          });
          if (answerRes?.ok) {
            const resBody = await answerRes.json();
            const { answers } = resBody || {};
            if (Array.isArray(resBody?.schemaSuggestions)) {
              schemaSuggestions.push(...resBody.schemaSuggestions);
            }
            const kindById = new Map(eligibleQuestions.map((c) => [c.id, c.kind]));
            const seenAnswers = new Set();
            const splitMultiValues = (raw) => String(raw || "").split(/[,，、;；\n|]+/).map((s) => s.trim()).filter(Boolean);
            for (const a of Array.isArray(answers) ? answers : []) {
              if (!a) continue;
              const kind = kindById.get(a.id);
              if (!kind || seenAnswers.has(a.id)) continue;
              const ansText = Array.isArray(a.answer) ? a.answer.join("、") : typeof a.answer === "string" ? a.answer : "";
              const rawValues = Array.isArray(a.values) ? a.values : Array.isArray(a.answer) ? a.answer : null;
              if (kind === "multi-choice") {
                const vals = (rawValues && rawValues.length ? rawValues : splitMultiValues(ansText))
                  .map((s) => String(s || "").trim())
                  .filter((s) => s && s.toUpperCase() !== NEEDS_MANUAL_INPUT && !/简历里没有相关信息|需要自己填/.test(s));
                if (!vals.length) continue;
                const field = fields.find((f) => f.id === a.id);
                if (!field) continue;
                seenAnswers.add(a.id);
                answeredByCacheOrAi.add(a.id);
                pairs.push({
                  id: a.id,
                  value: vals.join("、"),
                  values: vals,
                  multiple: true,
                  source: a.remembered ? "remembered" : "ai",
                  label: field.label || field.placeholder || field.name,
                  tag: field.tag,
                  answerId: a.answerId,
                  reused: a.reused,
                  remembered: a.remembered,
                  ...(a.suggestedProfileRef ? { ref: a.suggestedProfileRef } : {}),
                });
                continue;
              }
              if (!ansText.trim()) continue;
              const isSentinel = ansText.trim().toUpperCase() === NEEDS_MANUAL_INPUT;
              if (isSentinel || /简历里没有相关信息|需要自己填/.test(ansText)) continue;
              const field = fields.find((f) => f.id === a.id);
              if (!field || !kind) continue;
              seenAnswers.add(a.id);
              answeredByCacheOrAi.add(a.id);
              pairs.push({
                id: a.id,
                value: ansText,
                source: a.remembered ? "remembered" : "ai",
                label: field.label || field.placeholder || field.name,
                tag: field.tag,
                answerId: a.answerId,
                reused: a.reused,
                remembered: a.remembered,
                ...(a.suggestedProfileRef ? { ref: a.suggestedProfileRef } : {}),
                ...(field.tag === "custom-select" || field.tag === "select"
                  ? { alternatives: customValueAlternatives(ansText, "", field) }
                  : {}),
              });
            }
          } else if (!isCacheOnly) {
            const body = await answerRes?.json?.().catch(() => ({})) || {};
            aiError = body.error || "AI 生成失败";
          }
        } catch {
          if (!isCacheOnly) aiError = "AI 生成失败";
        }
      }
      roundUnfilledIds = eligibleQuestions.filter((q) => !answeredByCacheOrAi.has(q.id)).map((q) => q.id);
    }

    const isAllSavedOnPage = (field, filledIds) => {
      const repeat = repeats.get(field.id);
      return !!repeat && !field.hasValue && !(filledIds && filledIds.has(field.id)) && !!rowIndexes.get(`${repeat.group}:saved`) && repeat.row >= repeatRowsFor(profile, repeat).length;
    };
    const getEmptyModuleName = (field, filledIds) => {
      if (splitEmpty.has(field.id)) return emptySplitList(field, rowIndexes, profile);
      const repeat = repeats.get(field.id);
      if (!repeat || !EMPTY_MODULE_NAMES[repeat.group] || field.hasValue || field.userEdited || (filledIds && filledIds.has(field.id)) || pairs.some((p) => p.id === field.id)) return "";
      return repeatPoolSize(profile, repeat) === 0 ? (repeat.group === "paper" && repeat.pick === "patent" ? "专利" : repeat.group === "experience" && repeat.pick === "work" ? "毕业后的全职工作经历" : repeat.group === "experience" && repeat.pick === "intern" ? "实习经历" : EMPTY_MODULE_NAMES[repeat.group]) : "";
    };

    if (!adapter.stillOnPage(initialUrl)) throw new Error("页面或标签已切换，已停止写入；请在当前页面重新填充");
    if (options.mode === "preview") {
      const choices = profileChoices(profile);
      const restored = await adapter.api(`application-draft?${new URLSearchParams({ contextKey: pageContext, url: initialUrl, resumeVersionId: resumeVersionId || "", variantId: options.variantId || "" })}`).then((r) => r.ok ? r.json() : null).catch(() => null);
      const plan = { id: adapter.taskId || String(Date.now()), url: initialUrl, at: Date.now(), fields, pairs, frameById, profile, options, resumeVersionId };
      const proposals = fields.filter((field) => !outside.has(field.id)).map((field) => {
        const pair = pairs.find((p) => p.id === field.id);
        const eligible = !excluded.has(field.id) && !field.hasValue && !field.userEdited && (!isNeverGuessField(field) || pairs.some((p) => p.id === field.id)) && (!isThirdPartyField(field) || pairs.some((p) => p.id === field.id)) && !field.readonlyPicker;
        const oldField = priorPlan?.fields.find((f) => f.mappingKey === field.mappingKey);
        // A blank box the page auto-save captured is not an answer to restore;
        // only typed content or an edit made in this preview comes back.
        const stored = !priorPlan && restored?.content?.url === initialUrl && (restored.content?.resumeVersionId || "") === (resumeVersionId || "") && (restored.content?.variantId || "") === (options.variantId || "") && (Array.isArray(restored.content?.fields) ? restored.content.fields.find((f) => f && typeof f.value === "string" && f.fieldKey === field.mappingKey && (f.value.trim() || !f.captured || f.edited)) : null);
        const candidateEdit = options.previewEdits?.find((row) => row.id === oldField?.id);
        const sameContext = priorPlan?.url === initialUrl && priorPlan?.resumeVersionId === resumeVersionId && priorPlan?.options.variantId === options.variantId && priorPlan?.options.positionId === options.positionId;
        const edit = stored || (sameContext && !questionKeys.has(field.mappingKey) && (!options.regenerate || questionKeys.size || candidateEdit?.edited) && candidateEdit);
        return { ...(edit || {}), id: field.id, fieldKey: field.mappingKey, label: displayLabel(field), section: field.section, value: edit ? edit.value : pair?.value || "", selected: eligible && (edit ? edit.selected : !!pair && pair.source !== "ai"), eligible,
          source: pair?.source || "manual", ref: edit?.ref || pair?.ref || "", required: field.required, maxLength: field.maxLength, options: Array.isArray(field.options) && field.options.length ? field.options.slice(0, 80) : undefined,
          note: field.userEdited ? "手动修改过，保持不动" : field.hasValue ? "已有内容，保持不动" : excluded.has(field.id) ? "未选择此模块" : isThirdPartyField(field) ? "家庭成员 / 联系人等他人信息，请在网页上填写" : field.readonlyPicker ? `日期需在网页上点选${field.suggestion ? `：${field.suggestion}` : ""}` : !eligible ? "需在网页上手动填写" : stored?.captured ? "来自本次申请的网页草稿，请核对后选择填写" : pair?.source === "ai" ? "AI 草稿，请核对后勾选" : pair ? "来自已保存资料或回答" : (aiError || "请选择资料或输入内容") };
      });
      const previewUnfilledForAi = roundUnfilledIds.filter((id) => {
        const fld = fields.find((f) => f.id === id);
        if (!fld || fld.readonlyPicker || fld.agreement || fld.multiple || fld.tag === "multi-select" || fld.tag === "checkbox-group") return false;
        if (isNeverGuessField(fld) || isThirdPartyField(fld) || isOtherChoiceBox(fld) || manualReasonById.has(id) || repeatsSaved.has(id)) return false;
        if (isAllSavedOnPage(fld, null) || getEmptyModuleName(fld, null)) return false;
        return true;
      }).length;
      const result = { phase: "preview", message: "填写建议已准备好，勾选并核对后再写入；网页内容尚未改动", aiMode: rootAiMode, aiCalls, aiSkippedCount, unfilledForAi: previewUnfilledForAi, plan: { id: plan.id, url: initialUrl, proposals, choices, blocks: previewRecordBlocks(blocks, repeats, profile), resumeVersionId, positionId: options.positionId, uploadResume: modules.has("resume") && !!resumeVersionId, uploadAttachments: modules.has("attachment"), contextKey: pageContext, variantId: options.variantId } };
      plan.preview = result.plan; await adapter.setPlan(plan);
      adapter.status(result); return result;
    }
    dropRepeatedEntries(basicPairCount);
    rejectOversize(basicPairCount);
    const aiResult = await fillFrames(adapter, pairs.slice(basicPairCount), frameById, initialUrl);
    if (!adapter.stillOnPage(initialUrl)) throw new Error("页面或标签已切换，已停止写入；请在当前页面重新填充");
    const filled = [...basicResult.filled, ...aiResult.filled];
    const failed = [...basicResult.failed, ...aiResult.failed];
    const skipped = [...basicResult.skipped, ...aiResult.skipped];
    const filledSet = new Set(filled);
    const rememberedDrafts = pairs.filter((p) => p.source !== "profile" && p.source !== "remembered-field" && p.answerId && filledSet.has(p.id) && isOpenEndedQuestionField(fields.find((f) => f.id === p.id) || p))
      .map((p) => ({ id: p.id, answerId: p.answerId, label: p.label, filledValue: p.value }));
    const newIds = new Set(rememberedDrafts.map((draft) => draft.answerId));
    adapter.setDrafts([...adapter.getDrafts().filter((draft) => !newIds.has(draft.answerId)), ...rememberedDrafts]);
    const basicFilled = pairs.filter((p) => (p.source === "profile" || p.source === "remembered-field") && filledSet.has(p.id)).length;
    const isEssay = (p) => p.tag === "textarea" || p.tag === "richtext";
    const essayFilled = pairs.filter((p) => isEssay(p) && p.source !== "profile" && p.source !== "remembered-field" && filledSet.has(p.id)).length;
    const shortFilled = filled.length - basicFilled - essayFilled;
    const rememberedFilled = pairs.filter((p) => isEssay(p) && p.source !== "remembered-field" && p.remembered && filledSet.has(p.id)).length;
    const essayReused = pairs.filter((p) => isEssay(p) && p.reused && filledSet.has(p.id)).length;
    const aiReused = essayReused - rememberedFilled;
    const failedSet = new Set(failed);
    const reasons = { ...basicResult.reasons, ...aiResult.reasons };
    const skippedSet = new Set(skipped);
    // An empty form below saved cards with no record left for it.
    const allSavedOnPage = (field) => isAllSavedOnPage(field, filledSet);
    const emptyModule = (field) => getEmptyModuleName(field, filledSet);
    const details = fields.map((field) => excluded.has(field.id)
      ? { label: field.section ? `${field.section} · ${displayLabel(field)}` : displayLabel(field), id: field.id, state: "未勾选此模块，已跳过", source: "excluded" }
      : skippedSet.has(field.id)
      ? { label: displayLabel(field), state: "填写期间已有修改，已保留", source: "prefilled" }
      : repeatsSaved.has(field.id) && !field.hasValue && !filledSet.has(field.id)
      ? { label: displayLabel(field), id: field.id, state: `上面已保存过「${repeatsSaved.get(field.id).slice(0, 30)}」，这一组没重复填`, source: "prefilled" }
      : { ...fillDetail(field, pairs.find((p) => p.id === field.id), filledSet, failedSet, reasons, manualReasonById.get(field.id) || ""), id: field.id, ...(allSavedOnPage(field) ? { state: "这类经历已全部保存在页面上，这一组不用再填", source: "prefilled" } : emptyModule(field) ? { state: `网申资料里没有${emptyModule(field)}，没有可以空着`, source: "manual", deliberate: true, confidence: "low" } : {}) });
    const previous = options.accumulated || { filled: 0, uploaded: 0, dynamicFilled: 0, aiFilled: 0, aiCalls: 0, aiSkippedCount: 0, unfilledForAi: 0, unfilledForAiKeys: [], details: [], shortened: [] };
    const earlier = new Map(previous.details.map((d) => [d.key, d]));
    const merged = new Map(earlier);
    let priorFillsOnPage = 0;
    details.forEach((detail, index) => {
      const field = fields[index];
      // A follow-up round leaves what the earlier rounds said about the other boxes.
      if (onlyKeys && outside.has(field.id)) return;
      const key = field.resultKey || field.id;
      const prior = earlier.get(key);
      const wasFilled = prior && ["profile", "memory", "ai"].includes(prior.source);
      if (detail.source === "prefilled" && wasFilled) {
        priorFillsOnPage++;
        merged.set(key, prior);
      } else merged.set(key, { ...detail, key });
    });
    let validation = [...await validateFrames(adapter, frameById), ...[...tooLong].map((id) => ({ id, message: "内容超过网页字数上限，已跳过，请缩短后填写" }))];
    let healedCount = 0;
    if (validation.length > 0 && !options.skipSelfHeal && adapter.stillOnPage(initialUrl)) {
      const beforeIssueIds = new Set(validation.map((v) => v.id));
      const ruleRepairs = [];
      const aiRepairQueue = [];
      for (const issue of validation) {
        const field = fields.find((f) => f.id === issue.id);
        const pair = pairs.find((p) => p.id === issue.id);
        if (!field || !pair || pair.healed || tooLong.has(field.id) || (isNeverGuessField(field) && pair.source !== "profile") || isThirdPartyField(field) || field.readonlyPicker) continue;
        const fix = suggestValidationRepair(field, pair, issue.message);
        if (fix && fix.value !== pair.value) {
          pair.value = fix.value;
          pair.healed = true;
          ruleRepairs.push({ ...pair, retry: true });
        } else if (!field.datePart) {
          aiRepairQueue.push({ field, pair, issueMessage: issue.message });
        }
      }
      const applyHealBatch = async (batch) => {
        if (!batch.length || !adapter.stillOnPage(initialUrl)) return;
        const healRes = await fillFrames(adapter, batch, frameById, initialUrl);
        assertActive();
        for (const id of healRes.filled) {
          if (!filledSet.has(id)) { filled.push(id); filledSet.add(id); }
          const f = fields.find((x) => x.id === id);
          const p = pairs.find((x) => x.id === id);
          if (f && p) {
            failedSet.delete(f.id);
            failedSet.delete(f.label || f.id);
            merged.set(f.resultKey || f.id, { ...fillDetail(f, p, filledSet, failedSet, reasons), id: f.id, key: f.resultKey || f.id });
          }
        }
      };
      if (ruleRepairs.length) {
        adapter.status({ phase: "scanning", message: `检测到 ${ruleRepairs.length} 项格式报错，正在自动修正重试…` });
        await applyHealBatch(ruleRepairs);
        await new Promise((r) => setTimeout(r, 120));
        validation = [...await validateFrames(adapter, frameById), ...[...tooLong].map((id) => ({ id, message: "内容超过网页字数上限，已跳过，请缩短后填写" }))];
      }
      const remainingIds = new Set(validation.map((v) => v.id));
      const needAiHeal = effectiveAiMode === "fill" ? aiRepairQueue.filter((item) => remainingIds.has(item.field.id) && !isLikelyManualOnly(item.field, { label: displayLabel(item.field), options: item.field.options }, profile)).slice(0, 12) : [];
      if (needAiHeal.length && adapter.stillOnPage(initialUrl)) {
        adapter.status({ phase: "ai", message: `有 ${needAiHeal.length} 项未通过网页校验，正结合报错提示让 AI 修正…` });
        try {
          const healQuestions = needAiHeal.map(({ field, pair, issueMessage }) => {
            const rep = repeats.get(field.id);
            const rawOpts = field.options?.length ? field.options : undefined;
            const slimOpts = rawOpts && rawOpts.length > 40 ? rankOptionsForAi({ label: displayLabel(field), options: rawOpts }, field, rep, profile, 40) : rawOpts;
            return {
              id: field.id,
              label: displayLabel(field),
              kind: field.tag === "textarea" || field.tag === "richtext" ? "essay" : field.options?.length ? "choice" : "short",
              options: slimOpts,
              section: String(field.section || "").replace(/\s+/g, " ").trim().slice(0, 40) || undefined,
              maxLength: textLimitFor(field) || undefined,
              validationError: String(issueMessage || "").slice(0, 300),
              previousValue: String(pair.value || "").slice(0, 500),
            };
          });
          aiCalls++;
          const healRes = await adapter.api("answer-questions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ questions: healQuestions, resumeVersionId, profile: buildAiProfile(profile), contextKey: pageContext, positionId: options.positionId, jdContext: !options.positionId && options.jdContext ? options.jdContext : undefined, regenerate: true, answerLength: options.answerLength }),
          });
          if (healRes?.ok) {
            const body = await healRes.json().catch(() => null);
            const aiRepairs = [];
            for (const a of Array.isArray(body?.answers) ? body.answers : []) {
              if (!a || typeof a.answer !== "string" || !a.answer.trim()) continue;
              if (a.answer.trim().toUpperCase() === NEEDS_MANUAL_INPUT || /简历里没有相关信息|需要自己填/.test(a.answer)) continue;
              const pair = pairs.find((p) => p.id === a.id);
              if (!pair || a.answer.trim() === pair.value) continue;
              pair.value = a.answer.trim();
              pair.healed = true;
              aiRepairs.push({ ...pair, retry: true });
            }
            if (aiRepairs.length) {
              await applyHealBatch(aiRepairs);
              await new Promise((r) => setTimeout(r, 120));
              validation = [...await validateFrames(adapter, frameById), ...[...tooLong].map((id) => ({ id, message: "内容超过网页字数上限，已跳过，请缩短后填写" }))];
            }
          }
        } catch {
          // Best-effort validation healing never breaks an otherwise completed fill.
        }
      }
      const afterIssueIds = new Set(validation.map((v) => v.id));
      healedCount = [...beforeIssueIds].filter((id) => !afterIssueIds.has(id)).length;
    }
    for (const issue of validation) { const field = fields.find((f) => f.id === issue.id); if (field) merged.set(field.resultKey || field.id, { id: field.id, label: field.label || field.placeholder || field.name, state: issue.message, source: "manual" }); }
    const allDetails = [...merged.values()];
    let uploadedResumeCount = preUploadedResumeCount;
    let uploadedAttachmentLabels = [];
    let uploadedAttachmentCount = 0;
    let uploadError = preUploadError;
    if (resumeVersionId && modules.has("resume") && !preUploadedResumeCount) {
      try {
        if (!adapter.stillOnPage(initialUrl)) throw new Error("页面已切换，已停止上传简历");
        uploadedResumeCount = await adapter.uploadResume(resumeVersionId);
      } catch (err) {
        uploadError = err && err.message ? err.message : "简历附件上传失败";
      }
    }
    if (modules.has("attachment") && typeof adapter.uploadAttachments === "function") {
      try {
        if (adapter.stillOnPage(initialUrl)) {
          const attResult = await adapter.uploadAttachments();
          uploadedAttachmentCount = attResult?.count || 0;
          uploadedAttachmentLabels = Array.isArray(attResult?.labels) ? attResult.labels : [];
        }
      } catch (err) {
        if (!uploadError) uploadError = err && err.message ? err.message : "求职证明附件上传失败";
      }
    }
    if (adapter.onFilled) await adapter.onFilled();

    const parts = [`已验证填入 ${basicFilled} 个基础字段${profile.variantName ? `（资料方案「${profile.variantName}」）` : ""}`];
    if (healedCount > 0) parts.push(`已根据网页报错自动修正 ${healedCount} 个字段`);
    if (essayFilled > 0) {
      const fresh = essayFilled - essayReused;
      const bits = [];
      if (rememberedFilled > 0) bits.push(`${rememberedFilled} 道复用了你的回答`);
      if (aiReused > 0) bits.push(`${aiReused} 道复用了 AI 草稿`);
      if (fresh > 0) bits.push(`${fresh} 道新生成`);
      parts.push(`${essayFilled} 道问答题已填（${bits.join("，")}）`);
    }
    if (shortFilled > 0) parts.push(`AI 从简历里补全了 ${shortFilled} 个其他字段`);
    const savedCards = ["education", "experience", "project", "award", "campus"].reduce((sum, group) => sum + (rowIndexes.get(`${group}:saved`) || 0), 0);
    if (savedCards > 0 && !(options.savedBlocks || []).length) parts.push(`页面上已保存的 ${savedCards} 段经历没有重复填，空白的一组接着填了下一段`);
    const repeatedEmpty = fields.filter((field) => repeatsSaved.has(field.id) && !field.hasValue && !field.userEdited).length;
    if (repeatedEmpty > 0) parts.push(`${repeatedEmpty} 个字段要填的内容上面已保存过，没重复填；还有别的要加就手填这一组`);
    if (uploadedResumeCount > 0) parts.push(`已上传简历附件到 ${uploadedResumeCount} 个位置`);
    if (uploadedAttachmentCount > 0) parts.push(`已自动附带 ${uploadedAttachmentLabels.join("、") || `${uploadedAttachmentCount} 份证明附件`}`);
    if (uploadError) parts.push(uploadError);
    // After an 添加 round the earlier rounds' own fills count as "已有内容".
    if (alreadyFilled > 0 && !options.round) parts.push(`${alreadyFilled} 个已有内容的字段没动`);
    if (skipped.length > 0) parts.push(`${skipped.length} 个填写期间已有修改的字段已保留`);
    if (excluded.size > 0) parts.push(`${excluded.size} 个不在填写范围内的字段已跳过`);
    if (failed.length > 0) {
      parts.push(`${failed.length} 个字段未通过写入验证（${failed.slice(0, 3).join("、")}${failed.length > 3 ? "…" : ""}），需要手填`);
    }
    if (neverGuessCount > 0) parts.push(`${neverGuessCount} 个需核对的姓名拆分或敏感字段，没有自动填`);
    if (thirdPartyCount > 0) parts.push(`${thirdPartyCount} 个家庭成员 / 联系人等他人信息字段留给你填`);
    if (pickOnPageCount > 0) parts.push(`${pickOnPageCount} 个日期只能在网页上点选`);
    if (multiSelectUnmatchedCount > 0) parts.push(`${multiSelectUnmatchedCount} 个多选框没有对应资料，请在网页上点选`);
    const totalAiCalls = (previous.aiCalls || 0) + aiCalls;
    const totalAiSkipped = (previous.aiSkippedCount || 0) + aiSkippedCount;
    const detailById = new Map(allDetails.filter((d) => d.id).map((d) => [d.id, d]));
    const isFieldAiEligible = (fld, detail) => {
      if (!fld || !detail || detail.source !== "manual" || detail.deliberate) return false;
      if (fld.readonlyPicker || fld.agreement || isNeverGuessField(fld) || isThirdPartyField(fld) || isOtherChoiceBox(fld)) return false;
      if (allSavedOnPage(fld) || emptyModule(fld) || repeatsSaved.has(fld.id) || manualReasonById.has(fld.id)) return false;
      const pair = pairs.find((p) => p.id === fld.id);
      if (pair && failedSet.has(pair.label || pair.id)) return false;
      return true;
    };
    const roundEligibleKeySet = new Set(
      roundUnfilledIds
        .map((id) => {
          const fld = fields.find((f) => f.id === id);
          return isFieldAiEligible(fld, detailById.get(id)) ? (fld.resultKey || fld.id) : "";
        })
        .filter(Boolean)
    );
    const priorEligibleKeySet = new Set(
      Array.isArray(previous.unfilledForAiKeys)
        ? previous.unfilledForAiKeys.filter((key) => {
            const d = merged.get(key);
            return !!d && d.source === "manual" && !d.deliberate && !!onlyKeys && outside.has(d.id);
          })
        : []
    );
    const unfilledForAiKeys = [...new Set([...priorEligibleKeySet, ...roundEligibleKeySet])];
    const finalUnfilledForAi = unfilledForAiKeys.length;
    const attempted = repeatedEmpty + filled.length + neverGuessCount + thirdPartyCount + pickOnPageCount + multiSelectUnmatchedCount + alreadyFilled + failed.length + skipped.length;
    const stillManual = fields.length - excluded.size - splitEmpty.size - attempted;
    if (stillManual > 0) {
      if (rootAiMode !== "fill" && finalUnfilledForAi > 0) {
        parts.push(`本地 0 API 完成，还有 ${finalUnfilledForAi} 项可点「AI 补填」`);
      } else {
        parts.push(aiError ? `${stillManual} 个字段没能自动填（${aiError}）` : `${stillManual} 个字段简历里没有对应信息，需要自己填`);
      }
    }
    const added = options.added || [];
    const missing = missingRepeatCounts(profile, rowIndexes, false, true).filter(({ group }) => modules.has(moduleOfGroup(group)));
    // 整类经历都已经以卡片存在页面上（上次存好的）：不再点「添加」弹一张空表出来。
    const cardsOnPage = savedRecordsOnPage(profile, pageText);
    const empty = emptyModules(profile, rowIndexes, fields).filter(({ group, saved }) => modules.has(moduleOfGroup(group)) && (cardsOnPage.get(group)?.size || 0) < saved);
    const round = options.round || 0;
    // 逐段自动保存：一段填干净了就替你点它自己的「保存」，再接着加下一段。
    // 保存后页面上认不出多了一段（`saveGuard`）就停，不会把同一段存两遍。
    const maxRounds = options.saveBlocks ? 24 : 12;
    const roundAiFilled = pairs.filter((p) => p.source === "ai" && filledSet.has(p.id)).length;
    const roundDynamicFilled = onlyKeys ? filled.length : 0;
    const accumulated = {
      filled: previous.filled + filled.length,
      uploaded: previous.uploaded + uploadedResumeCount + uploadedAttachmentCount,
      dynamicFilled: (previous.dynamicFilled || 0) + roundDynamicFilled,
      aiFilled: (previous.aiFilled || 0) + roundAiFilled,
      aiCalls: totalAiCalls,
      aiSkippedCount: totalAiSkipped,
      unfilledForAi: finalUnfilledForAi,
      unfilledForAiKeys,
      details: allDetails,
      shortened: [...(previous.shortened || []), ...shortened],
    };
    const shownOf = (group) => missingRepeatCounts(profile, rowIndexes, true).find((row) => row.group === group)?.shown || 0;
    const progressOf = (group) => shownOf(group) + (cardsOnPage.get(group)?.size || 0);
    const saveGuard = options.saveGuard || {};
    const stalled = (group) => group in saveGuard && progressOf(group) <= saveGuard[group];
    const savedBlocks = options.savedBlocks || [];
    let saveStop = "";
    const trySave = async (group, label, ids, guard) => {
      if (!ids.length || !filled.length) return null;
      const blockPairs = pairs.filter((p) => ids.includes(p.id));
      const idFailed = failed.some((item) => ids.includes(item) || blockPairs.some((p) => (p.label || p.id) === item));
      if (idFailed) { saveStop = "有字段没写进去"; return null; }
      let outcome = null;
      for (const frame of await adapter.frames()) {
        assertActive();
        outcome = await adapter.run(frame, saveFilledBlock, [ids, validation.map((issue) => issue.id)]).catch(() => null);
        if (outcome && outcome.found) break;
      }
      if (outcome?.saved) {
        adapter.status({ phase: "scanning", message: `已保存一段${label}，继续下一段…` });
        return runAutofillCore(adapter, resumeVersionId, { ...options, aiMode: "cache", rootAiMode, askedAiKeys: [...askedAiKeys], round: round + 1, modal: false, modalGroup: undefined, saveGuard: { ...saveGuard, [group]: guard }, savedBlocks: [...savedBlocks, label], accumulated });
      }
      saveStop = !outcome?.found ? "" : outcome.reason === "required" ? `「${outcome.labels.join("」「")}」还空着` : outcome.reason === "invalid" ? "网页提示有内容没通过校验" : outcome.reason === "stuck" ? `点了保存但网页没收下${outcome.message ? `（${outcome.message}）` : ""}` : "没找到唯一的保存按钮";
      return null;
    };
    if (options.saveBlocks && options.modal && options.modalGroup && !options.region && !onlyKeys && round < maxRounds && adapter.stillOnPage(initialUrl)) {
      const next = await trySave(options.modalGroup.group, options.modalGroup.label, filled, options.modalGroup.progress ?? options.modalGroup.shown);
      if (next) return next;
    }
    let guardStop = "";
    if (options.expandBlocks && !options.region && !onlyKeys && (missing.length || empty.length) && round < maxRounds && !options.modal && adapter.stillOnPage(initialUrl)) {
      const clicked = [];
      let modal = false;
      let modalGroup;
      // 按了「添加」却没长出这一类栏目（吉利的证书不是技能）：同一个按钮不再按，不留一排空白组。
      const pressed = { ...(options.pressed || {}) };
      for (const { group, label, shown } of [...missing, ...empty]) {
        if (stalled(group)) { guardStop = label; continue; }
        if (group in pressed && pressed[group] >= shown) continue;
        pressed[group] = shown;
        for (const frame of await adapter.frames()) {
          assertActive();
          const result = await adapter.run(frame, clickAddBlock, [group]).catch(() => null);
          if (result && result.clicked) {
            clicked.push(label);
            modal = modal || result.modal;
            if (result.modal) modalGroup = { group, label, shown, progress: progressOf(group) };
            break;
          }
        }
        if (modal) break;
      }
      if (clicked.length) {
        adapter.status({ phase: "scanning", message: `已点页面上的「添加」补出 ${clicked.join("、")}，继续填写…` });
        return runAutofillCore(adapter, resumeVersionId, { ...options, aiMode: "cache", rootAiMode, askedAiKeys: [...askedAiKeys], round: round + 1, modal, modalGroup, pressed, added: [...added, ...clicked], accumulated });
      }
    }
    // 没有「添加」可点：这类栏目一次只有一张空表，存了这段才出下一段。
    // 这一轮替你存过的栏目，最后一段也一并存上，不留半截。
    if (options.saveBlocks && !options.region && !onlyKeys && !options.modal && round < maxRounds && adapter.stillOnPage(initialUrl)) {
      const rows = missingRepeatCounts(profile, rowIndexes, true).filter(({ group }) => modules.has(moduleOfGroup(group)));
      for (const { group, label, shown } of rows.filter(({ group }) => missing.some((row) => row.group === group) || group in saveGuard)) {
        const blockKeys = new Set(filled.filter((id) => listOf(repeats.get(id)) === group).map((id) => repeats.get(id).blockKey));
        if (!blockKeys.size) continue;
        if (stalled(group)) { guardStop = label; continue; }
        const ids = fields.filter((field) => blockKeys.has(repeats.get(field.id)?.blockKey)).map((field) => field.id);
        const next = await trySave(group, label, ids, progressOf(group));
        if (next) return next;
        if (saveStop) break;
      }
    }
    if (added.length) {
      const counts = added.reduce((map, label) => map.set(label, (map.get(label) || 0) + 1), new Map());
      parts.unshift(`已自动添加 ${[...counts].map(([label, n]) => `${n} 组${label}`).join("、")}`);
      if (options.modal) parts.push(saveStop ? `新栏目在弹窗里，${saveStop}，没替你保存：补好后点弹窗的保存，再点一次一键填写继续下一段` : "新栏目在弹窗里：核对后点弹窗的保存，再点一次一键填写继续下一段");
    }
    if (!options.modal && saveStop) parts.push(`这一段${saveStop}，没替你保存：补好后点网页上的保存，再点一次一键填写继续下一段`);
    if (guardStop) parts.push(`刚保存的${guardStop}没在页面上认出来，为免重复先停在这里：看一眼页面，没问题再点一次一键填写`);
    if (savedBlocks.length) {
      const counts = savedBlocks.reduce((map, label) => map.set(label, (map.get(label) || 0) + 1), new Map());
      parts.unshift(`已替你逐段保存 ${[...counts].map(([label, n]) => `${n} 段${label}`).join("、")}（只点了每段自己的「保存」，没有提交申请）`);
    }
    const missingBlocks = missing.map(({ saved, shown, label }) => `有 ${saved} 段${label}、页面只有 ${shown} 组`);
    if (missingBlocks.length && !options.region && !saveStop && !guardStop && !options.modal) {
      parts.push(options.expandBlocks
        ? `网申资料里${missingBlocks.join("、")}，没找到能自动点的「添加」按钮——请手动添加后再点一次一键填写`
        : `网申资料里${missingBlocks.join("、")}，但这页的对应栏目不够——先点页面上的「添加」再点一次一键填写，或勾选「自动补齐栏目」`);
    }
    // With 自动补齐栏目 off, say which modules have an 「添加」 waiting (looked up, not pressed).
    const emptyOnPage = [];
    if (!options.expandBlocks && !options.region && (missing.length || empty.length) && adapter.stillOnPage(initialUrl)) {
      for (const item of [...missing, ...empty]) {
        for (const frame of await adapter.frames()) {
          const probe = await adapter.run(frame, clickAddBlock, [item.group, true]).catch(() => null);
          if (probe?.found) { emptyOnPage.push(item); break; }
        }
      }
      if (emptyOnPage.length) parts.push(`这页的${emptyOnPage.map(({ label }) => `「${label}」`).join("")}还少几组，要先点「添加」——点「补齐栏目再填」或勾选「自动补齐栏目」`);
    }
    parts.push("你手填的内容：网申资料里还空着的会直接记进去（可撤销），其余的先放进待核对；提交前请核对所有填入内容");

    assertActive();
    const totalFillable = allDetails.filter((d) => d.source !== "excluded").length;
    const unfilledRequiredIds = fields.filter((f) => f.required && !f.hasValue && !filledSet.has(f.id) && !excluded.has(f.id)).map((f) => f.id);
    const unfilledIds = allDetails.filter((d) => d.source === "manual" && !d.deliberate && d.id).map((d) => d.id);
    const summary = {
      filled: previous.filled + filled.length,
      totalFillable,
      manual: allDetails.filter((d) => d.source === "manual").length,
      deliberate: allDetails.filter((d) => d.source === "manual" && d.deliberate).length,
      preserved: Math.max(0, alreadyFilled - priorFillsOnPage) + skipped.length,
      excluded: allDetails.filter((d) => d.source === "excluded").length,
      uploaded: previous.uploaded + uploadedResumeCount + uploadedAttachmentCount,
      uploadedAttachments: uploadedAttachmentLabels,
      ...(accumulated.dynamicFilled > 0 ? { dynamicFilled: accumulated.dynamicFilled } : {}),
      ...(accumulated.aiFilled > 0 ? { aiFilled: accumulated.aiFilled } : {}),
      ...(added.length > 0 ? { addedBlocks: added.length } : {}),
      ...(unfilledRequiredIds.length > 0 ? { unfilledRequiredIds } : {}),
      ...(unfilledIds.length > 0 ? { unfilledIds } : {}),
      ...(healedCount > 0 ? { healed: healedCount } : {}),
    };
    if (round) parts.unshift(`本次累计填入 ${summary.filled} 个字段、上传 ${summary.uploaded} 个附件；以下为最后一轮说明`);
    const openedSection = options.openedSection;
    // What needs the applicant's next step, shown on the result bar itself (the
    // full message only shows on hover there).
    const notes = [];
    if (healedCount > 0) notes.push(`检测到校验报错并自动修正了 ${healedCount} 个字段`);
    if (openedSection) {
      const line = `已点开${openedSection.section ? `「${openedSection.section}」的` : ""}「编辑」并填写${openedSection.more ? "——核对后点网页上的保存，再点一次一键填写会打开下一栏" : "——核对后记得点网页上的保存"}`;
      parts.unshift(line);
      notes.push(line);
    }
    if (savedBlocks.length) notes.push(`已替你逐段保存 ${savedBlocks.length} 段经历（没有提交申请），提交前在页面上看一眼`);
    if (saveStop) notes.push(`有一段${saveStop}，没替你保存：补好后点它的保存，再点一次一键填写`);
    if (guardStop) notes.push(`刚保存的${guardStop}没在页面上认出来，先停下了：没问题再点一次一键填写`);
    const expandable = options.expandBlocks ? [] : emptyOnPage.map(({ label }) => label);
    if (expandable.length) notes.push(`这页还少${expandable.map((label) => `「${label}」`).join("")}，要先点页面上的「添加」`);
    const allShortened = [...(previous.shortened || []), ...shortened];
    if (allShortened.length) notes.push(`${allShortened.length} 项按网页字数上限截短了（${allShortened.slice(0, 2).join("、")}${allShortened.length > 2 ? "…" : ""}），核对一下`);
    if (conflicts.length) notes.push(`页面上已有的${conflicts.slice(0, 2).join("、")}和你的网申资料不一样，没改动，核对一下`);
    const carried = options.carried;
    if (carried) {
      for (const note of carried.notes || []) if (!notes.includes(note)) notes.push(note);
      for (const label of carried.expandable || []) if (!expandable.includes(label)) expandable.push(label);
      parts.splice(1, 0, ...(carried.parts || []).filter((part) => !parts.includes(part)));
    }
    // 多轮动态联动自动补填（Multi-Pass Auto-Reconcile，最多 3 轮，严格防死循环）：
    // 1) 填完“是否有实习经历=是” / “最高学历=硕士”等字段后新露出的联动字段；
    // 2) 级联父子下拉（省→市→区、国家→省→校、专业大类→子类）中，子下拉已存在于首轮 DOM，
    //    但父下拉选好后子下拉 options 才刷新出来，自动在 Pass 2/3 重新补填。
    const reconcilePass = options.reconcilePass || 0;
    const seenKeys = new Set(options.seenKeys || []);
    const optionsSigByKey = { ...(options.optionsSigByKey || {}) };
    const retriedKeySigs = { ...(options.retriedKeySigs || {}) };
    const failedKeysThisPass = new Set();
    let anySelectorFilledThisPass = false;
    for (const field of fields) {
      if (!field.mappingKey) continue;
      seenKeys.add(field.mappingKey);
      const optSig = Array.isArray(field.options) ? field.options.join("|") : "";
      if (!(field.mappingKey in optionsSigByKey)) optionsSigByKey[field.mappingKey] = optSig;
      if (filledSet.has(field.id) && (field.tag === "select" || field.tag === "custom-select" || field.tag === "radio")) {
        anySelectorFilledThisPass = true;
      }
      const pair = pairs.find((p) => p.id === field.id);
      if (pair && failedSet.has(pair.label || pair.id)) failedKeysThisPass.add(field.mappingKey);
    }
    if (!options.region && filled.length && reconcilePass < 3 && round < maxRounds && adapter.stillOnPage(initialUrl)) {
      await new Promise((r) => setTimeout(r, 260));
      assertActive();
      const fresh = new Set();
      const nextOptionsSigByKey = { ...optionsSigByKey };
      const nextRetriedKeySigs = { ...retriedKeySigs };
      for (const frame of await adapter.frames()) {
        const now = await adapter.run(frame, scanPageFields, ["r-", true]).catch(() => []);
        for (const field of now || []) {
          if (!field.mappingKey || field.hasValue || field.userEdited) continue;
          // Case A: brand-new dynamically revealed field.
          if (!field.resultKey && !seenKeys.has(field.mappingKey)) {
            fresh.add(field.mappingKey);
            continue;
          }
          // Case B: dependent cascading child select whose options refreshed after parent changed.
          if (field.tag === "select" || field.tag === "custom-select") {
            const curSig = Array.isArray(field.options) ? field.options.join("|") : "";
            const prevSig = optionsSigByKey[field.mappingKey] ?? "";
            const optionsChanged = curSig !== prevSig && curSig.length > 0;
            const dependentCustomRetry = anySelectorFilledThisPass && field.tag === "custom-select" && failedKeysThisPass.has(field.mappingKey) && !retriedKeySigs[field.mappingKey];
            if ((optionsChanged && retriedKeySigs[field.mappingKey] !== curSig) || dependentCustomRetry) {
              fresh.add(field.mappingKey);
              nextOptionsSigByKey[field.mappingKey] = curSig;
              nextRetriedKeySigs[field.mappingKey] = curSig || `__retry_${reconcilePass + 1}`;
            }
          }
        }
      }
      if (fresh.size) {
        adapter.status({ phase: "scanning", message: `选好的选项让网页联动更新了 ${fresh.size} 个字段，第 ${reconcilePass + 1} 轮自动补填…` });
        return runAutofillCore(adapter, resumeVersionId, {
          ...options,
          aiMode: "cache",
          rootAiMode,
          askedAiKeys: [...askedAiKeys],
          round: round + 1,
          reconcilePass: reconcilePass + 1,
          seenKeys: [...seenKeys],
          optionsSigByKey: nextOptionsSigByKey,
          retriedKeySigs: nextRetriedKeySigs,
          onlyKeys: [...fresh],
          added,
          accumulated,
          carried: { parts: parts.slice(0, -1), notes, expandable },
        });
      }
    }
    summary.notes = notes;
    summary.expandable = expandable;
    summary.aiMode = rootAiMode;
    summary.aiCalls = totalAiCalls;
    summary.aiSkippedCount = totalAiSkipped;
    summary.unfilledForAi = finalUnfilledForAi;
    if (schemaSuggestions.length > 0) summary.schemaSuggestions = schemaSuggestions;
    const requiredMissing = fields.filter((f) => f.required && !f.hasValue && !filledSet.has(f.id) && !excluded.has(f.id)).length;
    summary.preflight = {
      requiredMissing,
      validationErrors: validation.length,
      conflicts: conflicts.length,
      shortened: allShortened.length,
      reviewCount: allDetails.filter((d) => d.confidence === "medium").length,
      uploaded: summary.uploaded,
    };
    const result = {
      phase: "done",
      message: parts.join("；"),
      details: allDetails,
      summary,
      aiMode: rootAiMode,
      aiCalls: totalAiCalls,
      aiSkippedCount: totalAiSkipped,
      unfilledForAi: finalUnfilledForAi,
    };
    adapter.status(result);
    return result;
  } catch (err) {
    const result = { phase: "error", message: adapter.stopReason?.() || (err && err.message ? err.message : "自动填充失败") };
    adapter.status(result);
    return result;
  }
}

async function frameHasUserEdits(adapter) {
  for (const frame of await adapter.frames()) {
    if (await adapter.run(frame, hasUserEditedFields, []).catch(() => false)) return true;
  }
  return false;
}

// Remember manually entered facts and essays; never save untouched drafts.
async function saveCorrectionsCore(adapter, resumeVersionId, onlyUserEdited = false, variantId, discover = true, opts = {}) {
  const flushImmediately = !!(opts && opts.flushImmediately);
  const immediateConfirm = opts?.immediateConfirm !== undefined ? !!opts.immediateConfirm : !!onlyUserEdited;
  const pageUrl = adapter.url();
  // Fast path on idle 2.5s ticks: if a draft for this page was already captured
  // and no field carries a user-edited mark, skip scanning all frames.
  if (onlyUserEdited && !flushImmediately && adapter.getDraftSignature?.()) {
    const hasEdits = await frameHasUserEdits(adapter).catch(() => true);
    if (!hasEdits) return { saved: 0, draftSaved: true };
  }
  const filledList = adapter.getDrafts();
  const answers = [];
  const records = [];
  const withdrawals = [];
  const savedFields = [];
  const emptyEdits = [];
  // Record boxes the applicant typed (not the ones 一键填写 filled from 网申资料).
  let recordsTyped = 0;
  // A fresh scan (preserving existing data-cp-fill-id so focus/preview stay valid) also includes answers the user wrote entirely by hand.
  const { fields, frameById } = await scanFrames(adapter, { preserveIds: true });
  const rowIndexes = new Map();
  markExperienceSplit(fields, rowIndexes);
  const snapshots = {};
  // One IPC/script call per frame, rather than one per field.
  for (const frame of new Set(frameById.values())) {
    const ids = fields.filter((field) => frameById.get(field.id) === frame).map((field) => field.id);
    Object.assign(snapshots, await adapter.run(frame, readFieldValues, [ids]).catch(() => ({})));
  }
  const groups = new Map();
  for (const field of fields) {
    if (field.agreement || field.tag === "checkbox") continue;
    const repeat = resolveRepeatField(field, rowIndexes);
    const label = field.label || field.placeholder || field.name;
    const directLearnKey = !repeat ? learnableProfileKey(field) : null;
    if (!label || (isForbiddenMemoryField(field) && !directLearnKey)) continue;
    const frame = frameById.get(field.id);
    if (frame === undefined) continue;
    const snapshot = snapshots[field.id] || {};
    if (snapshot.userEdited && snapshot.memorySaved !== "" && !String(snapshot.value || "").trim() && (flushImmediately || (!snapshot.active && Date.now() - snapshot.editedAt >= 2500))) {
      emptyEdits.push({ frame, id: field.id, value: "" });
      if (!repeat && field.mappingKey) withdrawals.push({ kind: "answer", fieldKey: field.mappingKey });
    }
    if (repeat) {
      // Structured descriptions never enter the generic essay library.
      const key = `${field.id.split("-")[0]}:${repeat.blockKey}`;
      if (!groups.has(key)) groups.set(key, { category: repeat.group, captureKey: repeat.blockKey, fields: [] });
      groups.get(key).fields.push({ field, info: repeat, snapshot, frame });
      continue;
    }
    // A field copied from saved facts isn't a newly confirmed answer, and
    // an unchanged AI draft stays unconfirmed even after another autofill.
    const candidate = memoryCandidate(snapshot, filledList, onlyUserEdited, flushImmediately);
    if (!candidate || label.length < 2 || label.length > 500 || candidate.value.length > 10000) continue;
    // An AI-filled field the applicant never typed in is still a draft, even
    // when the draft list is gone (the extension's worker can be suspended,
    // the app restarted) and memoryCandidate can't recognise it.
    if (snapshot.answerId && !snapshot.userEdited) continue;
    const openEnded = isOpenEndedQuestionField(field) && !isSensitiveMemoryField(field);
    if (!openEnded && !snapshot.userEdited) continue;
    const key = openEnded ? label : fieldMemoryKey(field) || (directLearnKey ? (bareLabel(field) || label) : null);
    if (!key) continue;
    // Typed by the applicant (not a default the page showed): may fill a blank in 网申资料.
    const profileKey = snapshot.userEdited ? directLearnKey : null;
    const answerKind = openEnded
      ? (field.tag === "textarea" || field.tag === "richtext" ? "essay" : "short")
      : (field.tag === "select" || field.tag === "custom-select" || field.tag === "radio" || field.tag === "multi-select" || field.tag === "checkbox-group" ? "choice" : "field");
    answers.push({ questionLabel: key, fieldKey: field.mappingKey, answer: candidate.value, answerId: openEnded ? candidate.answerId : undefined, kind: answerKind, userEdited: !!snapshot.userEdited, ...(profileKey ? { profileKey } : {}) });
    savedFields.push({ frame, id: field.id, value: candidate.value });
  }
  for (const group of groups.values()) {
    const content = {}, members = [];
    let edited = 0;
    const captureKey = group.fields[0].field.mappingKey ? `field:${stableMemoryHash(group.fields[0].field.mappingKey)}` : group.captureKey;
    const candidates = group.fields.filter(({ snapshot }) => memoryCandidate(snapshot, filledList, onlyUserEdited, flushImmediately) && (!snapshot.answerId || snapshot.userEdited));
    const cleared = group.fields.some(({ snapshot }) => snapshot.userEdited && snapshot.memorySaved !== "" && !String(snapshot.value || "").trim() && (flushImmediately || Date.now() - snapshot.editedAt >= 2500));
    if ((!candidates.length && !cleared) || (onlyUserEdited && !flushImmediately && group.fields.some(({ snapshot }) => snapshot.active || (snapshot.userEdited && Date.now() - snapshot.editedAt < 2500)))) continue;
    // A portal may expose the whole module as one textarea. Preserve its
    // original text, without interpreting it as a project name or an essay.
    if (group.fields.length === 1 && group.fields[0].info.kind === "summary") {
      if (!candidates.length) { withdrawals.push({ kind: "record", category: group.category, captureKey }); continue; }
      const { field, snapshot, frame } = candidates[0];
      const candidate = memoryCandidate(snapshot, filledList, onlyUserEdited, flushImmediately);
      if (candidate.value.length >= 2 && candidate.value.length <= 10000) {
        records.push({ category: group.category, content: { text: candidate.value }, captureKey });
        if (snapshot.userEdited) recordsTyped++;
        savedFields.push({ frame, id: field.id, value: candidate.value });
      }
      continue;
    }
    for (const { field, info, snapshot, frame } of group.fields) {
      const value = String(snapshot.value || "").trim();
      if (!value || value.length > 10000 || (snapshot.answerId && !snapshot.userEdited) || ["summary"].includes(info.kind)) continue;
      if (info.kind === "range") {
        const dates = value.match(/\d{4}(?:[-./年]\d{1,2}(?:月)?(?:[-./月]\d{1,2}(?:日)?)?)?|至今|现在|present/gi);
        if (dates?.length === 2) { content.start = dates[0]; content.end = dates[1]; }
      } else if (!content[info.kind]) content[info.kind] = value;
      else if (content[info.kind] !== value) continue;
      members.push({ frame, id: field.id, value });
      if (snapshot.userEdited) edited++;
    }
    // "IELTS 6.5" typed into a box named after the exam: the exam is the row's name.
    if (group.category === "language" && !content.name) {
      const exam = group.fields.map(({ info }) => info.exam).find(Boolean);
      if (exam && EXAM_NAMES[exam]) content.name = EXAM_NAMES[exam];
    }
    const anchor = group.category === "education" ? "school" : group.category === "experience" ? "company" : group.category === "paper" ? "title" : "name";
    if (!content[anchor] || !Object.entries(content).some(([key, value]) => key !== anchor && value)) {
      withdrawals.push({ kind: "record", category: group.category, captureKey });
      savedFields.push(...members);
      // A lone basic education field remains useful even when this page has
      // no complete education block. Other experiences need their name.
      if (group.category === "education") for (const { field, info, snapshot, frame } of candidates) {
        const candidate = memoryCandidate(snapshot, filledList, onlyUserEdited, flushImmediately);
        const key = fieldMemoryKey(field);
        if (candidate && snapshot.userEdited && info.row === 0 && !info.degreeHint && ["学校", "专业", "学历"].includes(key)) { answers.push({ questionLabel: key, fieldKey: field.mappingKey, answer: candidate.value, kind: "field", userEdited: true }); savedFields.push({ frame, id: field.id, value: candidate.value }); }
      }
      continue;
    }
    records.push({ category: group.category, content, captureKey });
    recordsTyped += edited;
    savedFields.push(...members);
  }
  if (adapter.url() !== pageUrl || adapter.stillOnPage?.(pageUrl) === false) return { saved: 0 };
  const contextKey = adapter.jobId?.() ? `job:v1:${adapter.jobId()}` : portalContext(pageUrl);
  const draft = { contextKey, url: pageUrl, positionId: adapter.jobId?.(), resumeVersionId, variantId,
    fields: fields.filter((field) => !isForbiddenMemoryField(field) && snapshots[field.id] && String(snapshots[field.id].value || "").length <= 20000).slice(0, 250).map((field) => ({ label: String(field.label || field.placeholder || field.name || "字段").slice(0, 500), fieldKey: String(field.mappingKey || "").slice(0, 1000), section: field.section ? String(field.section).slice(0, 200) : undefined, value: String(snapshots[field.id].value || ""), selected: false, remember: false, edited: !!snapshots[field.id].userEdited, captured: true })) };
  const signature = JSON.stringify(draft);
  // Real user-edited answers (field, essay, short, choice, multi-select, checkbox-group)
  // count cleanly even on compact 1-2 field forms, while untouched 3-box search pages do not.
  const formFields = fields.filter((field) => !SEARCH_BOX.test(`${field.label || ""} ${field.placeholder || ""} ${field.name || ""}`));
  const nonSearchEdited = answers.filter((answer) => answer.userEdited && !SEARCH_BOX.test(answer.questionLabel || "")).length;
  const handTyped = discover
    ? (nonSearchEdited > 0 || recordsTyped > 0
        ? nonSearchEdited + recordsTyped
        : (formFields.length >= 3 ? answers.filter((answer) => answer.kind === "field" && !SEARCH_BOX.test(answer.questionLabel || "")).length : 0))
    : 0;
  // Which boxes those are: saving runs on every blur, so the caller counts each box once per page
  // (summing handTyped on every blur had 填写统计 show thousands of typed boxes on one Moka form).
  const typedKeyOf = (answer) => `${answer.fieldKey || ""}|${answer.questionLabel || ""}`;
  const handTypedKeys = !discover ? []
    : nonSearchEdited > 0 || recordsTyped > 0
      ? [...answers.filter((answer) => answer.userEdited && !SEARCH_BOX.test(answer.questionLabel || "")).map(typedKeyOf), ...records.map((record) => `record|${record.captureKey || record.category}`)]
      : formFields.length >= 3 ? answers.filter((answer) => answer.kind === "field" && !SEARCH_BOX.test(answer.questionLabel || "")).map(typedKeyOf) : [];
  if (!discover) { answers.length = 0; records.length = 0; withdrawals.length = 0; savedFields.length = 0; emptyEdits.length = 0; }
  if (!answers.length && !records.length && !withdrawals.length && (!draft.fields.length || adapter.getDraftSignature?.() === signature)) return { saved: 0, draftSaved: draft.fields.length > 0 && adapter.getDraftSignature?.() === signature };
  savedFields.push(...emptyEdits);

  const res = await adapter.api("save-corrections", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "stage", resumeVersionId, variantId, sourceUrl: pageUrl, contextKey, immediateConfirm, draft, answers, records, withdrawals }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "保存回答失败");
  const body = await res.json();
  if (body.draftSaved) adapter.setDraftSignature?.(signature);
  if (discover && (body.processed ?? body.saved) === answers.length + records.length) {
    for (const frame of new Set(savedFields.map((field) => field.frame))) {
      const entries = savedFields.filter((field) => field.frame === frame).map(({ id, value }) => ({ id, value }));
      await adapter.run(frame, clearSavedUserEdits, [entries]).catch(() => {});
    }
    // Staging is not confirmation. Retain AI draft provenance so a later
    // capture cannot mistake an untouched generated value for a user answer.
  }
  return { handTyped, handTypedKeys, saved: body.saved ?? 0, pending: body.pending ?? 0, autoConfirmed: body.autoConfirmed ?? 0, pendingTotal: body.pendingTotal, draftSaved: body.draftSaved, unchanged: body.unchanged ?? 0, learned: Array.isArray(body.learned) ? body.learned : [] };
}

// Values are referenced from the saved profile, never reconstructed by the model.
function profileChoices(profile) {
  const choices = [];
  const labels = { name: "姓名", idType: "证件类型", idNumber: "身份证号", passportNumber: "护照号", idIssueCountry: "证件签发国家/地区", nationality: "国籍", needHukou: "是否落户", phone: "手机", landline: "固定电话", email: "邮箱", gender: "性别", birthDate: "出生日期", currentCity: "现居地", homeCity: "家庭所在城市", country: "所在国家 / 地区", postalCode: "邮政编码", englishName: "英文名", exchange: "交换 / 海外经历", targetRole: "期望岗位", secondTargetRole: "第二意向岗位", secondTargetCity: "第二意向城市", expectedIndustry: "期望行业", expectedOccupation: "期望职业", currentIndustry: "目前行业", currentOccupation: "目前职业", professionalTitle: "职称", selfIntro: "自我评价", politics: "政治面貌", hometown: "籍贯", ethnicity: "民族", english: "英语水平", wechat: "微信号", qq: "QQ 号", expectedSalary: "期望薪资", expectedSalaryMonthly: "期望月薪", expectedSalaryAnnual: "期望年薪", availableFrom: "最早到岗时间", internshipDuration: "可实习时长", address: "通讯地址", homeAddress: "家庭住址", householdAddress: "户口地址", gaokaoScore: "高考成绩", gaokaoTotal: "高考总分", gaokaoRank: "高考省排名", certificateNo: "证书编号", appliedBefore: "是否曾应聘", researchDirection: "研究方向", researchTopic: "研究方向（简短）", rank: "成绩排名", acceptAdjust: "是否接受调剂", roleTransfer: "岗位调剂意愿", acceptConvert: "是否接受转正", expatriationWilling: "是否接受外派", expatriationDuration: "可接受外派时长", expatriationRegions: "可接受外派地区", jobSource: "招聘信息来源", courses: "主修课程", homepage: "个人主页 / 作品链接", linkedin: "LinkedIn", workAuthorization: "工作授权", requiresSponsorship: "是否需要签证担保", lab: "实验室 / 课题组", hobbies: "兴趣爱好", thesis: "毕业论文", employmentStatus: "目前状态", workYears: "工作年限", currentSalary: "目前薪资", noticePeriod: "离职 / 到岗周期", leaveReason: "离职原因", managementScale: "管理团队规模", nonCompete: "竞业协议" };
  for (const [ref, label] of Object.entries(labels)) if (profile[ref]) choices.push({ ref, label, value: String(profile[ref]) });
  for (const item of profile.customFields || []) {
    if (item?.label && item?.value) choices.push({ ref: `custom:${item.id || item.label}`, label: item.label, value: String(item.value) });
  }
  const columns = { school: "学校", schoolCity: "学校城市", major: "专业", majorCategory: "专业大类", department: "院系 / 部门", degree: "学历", degreeType: "学位类型", degreeStatus: "学位状态", studyMode: "学习形式", duration: "学制", campusZone: "校区", advisor: "导师", courses: "主修课程", gpa: "GPA", gpaScale: "绩点满分", rank: "成绩排名", overseasDuration: "海外学习时长", start: "开始时间", end: "结束时间", company: "公司", location: "工作地点", industry: "行业", supervisor: "汇报对象", assessment: "评价", role: "角色/职位", name: "名称", title: "题目 / 名称", type: "类型", journal: "期刊 / 会议 / 公开号", patentNo: "专利号", academicLevel: "学术级别", publishDate: "发表日期", authorOrder: "作者顺序", isFirstOrCorresponding: "是否第一/通讯作者", summary: "简介", description: "描述", responsibilities: "职责", outcome: "成果", link: "项目链接", teamSize: "参加人数", issuer: "颁发单位", level: "等级 / 程度", category: "类别", date: "日期", expiryDate: "有效期至", validUntil: "有效期至", language: "语种", proficiency: "熟练度", listeningSpeaking: "听说能力", readingWriting: "读写能力", certificateName: "证书名称", score: "分数 / 等级", number: "证书编号" };
  for (const [group, label] of [["education", "教育"], ["experience", "工作/实习"], ["project", "项目"], ["award", "获奖"], ["campus", "校园经历"], ["skill", "技能"], ["language", "语言"], ["paper", "学术成果"], ["certification", "技能证书"]]) {
    rowsForGroup(profile, group, true).forEach((row, index) => { for (const [key, text] of Object.entries(columns)) if (row[key]) choices.push({ ref: `${recordReference(group, row)}:${key}`, label: `${label} ${index + 1}（${row.school || row.company || row.title || row.name || row.degree || ""}）${row.__memoryLabel ? ` · ${row.__memoryLabel}` : ""} · ${text}`, value: String(row[key]) }); });
    const text = (profile.library || []).find((entry) => entry.category === group && entry.content.text)?.content.text || profile.summaries?.[group];
    if (text) choices.push({ ref: `summary:${group}`, label: `${label} · 整段原文`, value: String(text) });
    for (const entry of profile.library || []) {
      if (entry.category !== group || !entry.content.text) continue;
      for (const [index, content] of [entry.content, ...(entry.alternatives || []).map((item) => item.content)].entries()) {
        if (!content.text) continue;
        choices.push({ ref: `summary:${group}:memory:${entry.id}:${stableMemoryHash(content.text)}`, label: `${label} · 整段原文 · ${index ? `其他版本 ${index}` : "资料库默认版"}`, value: String(content.text) });
      }
    }
  }
  return choices;
}

function focusFormField(id) {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const selector = '[data-cp-fill-id="' + CSS.escape(id) + '"], [data-cp-fill-id^="' + CSS.escape(id) + ':"]';
  let el = null;
  for (const root of roots) { el = root.querySelector(selector); if (el) break; }
  if (!el) return false;
  // A radio pill or hidden native input is shown by its label.
  const target = el.type === "radio" && el.closest("label") ? el.closest("label") : el;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  el.focus({ preventScroll: true });
  if (target.__cpFlashTimer) clearTimeout(target.__cpFlashTimer);
  if (target.__cpPrevOutline === undefined) {
    target.__cpPrevOutline = target.style.getPropertyValue("outline");
    target.__cpPrevOutlinePriority = target.style.getPropertyPriority("outline");
  }
  target.style.setProperty("outline", "3px solid #f59e0b", "important");
  target.__cpFlashTimer = setTimeout(() => {
    target.__cpFlashTimer = null;
    if (target.__cpPrevOutline) target.style.setProperty("outline", target.__cpPrevOutline, target.__cpPrevOutlinePriority || "");
    else target.style.removeProperty("outline");
    delete target.__cpPrevOutline;
    delete target.__cpPrevOutlinePriority;
  }, 2400);
  return true;
}

// Highlights all remaining unfilled fields in red and scrolls/focuses the primary target.
function highlightUnfilledFields(ids, focusId) {
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (!list.length) return { highlighted: 0, focused: false };
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const findTarget = (id) => {
    const selector = '[data-cp-fill-id="' + CSS.escape(id) + '"], [data-cp-fill-id^="' + CSS.escape(id) + ':"]';
    for (const root of roots) {
      const el = root.querySelector(selector);
      if (el) return el;
    }
    return null;
  };
  let highlighted = 0;
  let focused = false;
  const primaryId = focusId || list[0];
  for (const id of list) {
    const el = findTarget(id);
    if (!el) continue;
    highlighted++;
    const target = el.type === "radio" && el.closest("label") ? el.closest("label") : el;
    if (target.__cpUnfilledTimer) clearTimeout(target.__cpUnfilledTimer);
    if (target.__cpPrevOutline === undefined) {
      target.__cpPrevOutline = target.style.getPropertyValue("outline");
      target.__cpPrevOutlinePriority = target.style.getPropertyPriority("outline");
    }
    const isPrimary = id === primaryId;
    target.style.setProperty("outline", isPrimary ? "3px solid #ef4444" : "2px solid #f87171", "important");
    target.style.setProperty("outline-offset", "2px", "important");
    if (isPrimary) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      if (typeof el.focus === "function") el.focus({ preventScroll: true });
      focused = true;
    }
    target.__cpUnfilledTimer = setTimeout(() => {
      target.__cpUnfilledTimer = null;
      if (target.__cpPrevOutline) target.style.setProperty("outline", target.__cpPrevOutline, target.__cpPrevOutlinePriority || "");
      else target.style.removeProperty("outline");
      target.style.removeProperty("outline-offset");
      delete target.__cpPrevOutline;
      delete target.__cpPrevOutlinePriority;
    }, 5000);
  }
  return { highlighted, focused };
}

function validatePageFields() {
  const issues = [];
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  const visibleErr = (node) => {
    if (!node || node.querySelector("input, textarea, select")) return "";
    if (typeof node.getClientRects === "function" && !node.getClientRects().length) return "";
    const text = String(node.textContent || "").replace(/\s+/g, " ").trim();
    return text && text.length <= 120 ? text : "";
  };
  const ERR_SEL = ".ant-form-item-explain-error, .el-form-item__error, .ud__form-item-explain-error, .arco-form-message, .t-form__error, .phoenix-form-explain, .form-item__error, .sd-Form-error, [role='alert']:not([aria-live='off']), [class*='error-msg'], [class*='error-text'], [class*='errorTip'], [class*='explain-error']";
  const PICKER_WRAP = ".ant-picker, .el-date-editor, .el-range-editor, .arco-picker, .ivu-date-picker, .t-date-picker, .ud__picker, .atsx-date-picker, .ant-calendar-picker, .atsx-calendar-picker, [class*='sd-Dropdown-container']";
  const seenIssueIds = new Set();
  for (const el of roots.flatMap((root) => Array.from(root.querySelectorAll("[data-cp-fill-id]")))) {
    const inPicker = !!el.closest?.(PICKER_WRAP);
    if (el.disabled || (el.readOnly && !inPicker) || !el.getBoundingClientRect().width) continue;
    const id = String(el.getAttribute("data-cp-fill-id") || "").replace(/:\d+$/, "");
    if (!id || seenIssueIds.has(id)) continue;
    const row = el.closest(".ant-form-item, .el-form-item, .ud__form-item, .arco-form-item, .t-form__item, .form-group, [class*='form-item'], [class*='form-field'], [class*='apply-field']");
    let message = "";
    if (row) {
      for (const candidate of row.querySelectorAll(ERR_SEL)) {
        const text = visibleErr(candidate);
        if (text) { message = text; break; }
      }
    }
    const hasSdInputError = (typeof el.matches === "function" && el.matches("[class*='sd-Input-error']")) || !!el.closest?.("[class*='sd-Input-error']");
    const hasPhoenixInputError = (typeof el.matches === "function" && el.matches(".phoenix-input--statusError, .phoenix-input__input--statusError, .phoenix-select--statusError, .phoenix-textarea--statusError")) || !!el.closest?.(".phoenix-input--statusError, .phoenix-select--statusError, .phoenix-textarea--statusError");
    const hasFilledValue = !!(String(el.value || "").trim() || (el.isContentEditable && String(el.innerText || "").trim()));
    const isStaleRequiredOnly = hasFilledValue && /^(?:必填|此项必填|必填项|不能为空|不得为空|请填写|请输入|请选择|required|this field is required)[!！。.]*$/i.test(message);
    if ((message && !isStaleRequiredOnly) || (!isStaleRequiredOnly && (el.getAttribute("aria-invalid") === "true" || hasSdInputError || hasPhoenixInputError))) {
      seenIssueIds.add(id);
      issues.push({ id, message: `网页提示：${message || "内容未通过校验"}` });
    }
    // React Aria's hidden date twin carries step="60" (meant as seconds, read as 60 days).
    else if (el.validity && !el.validity.valid && !(el.type === "date" && el.validity.stepMismatch && !el.validity.valueMissing && !el.validity.badInput && !el.validity.typeMismatch && !el.validity.rangeUnderflow && !el.validity.rangeOverflow)) {
      seenIssueIds.add(id);
      issues.push({ id, message: el.validity.valueMissing ? "必填项尚未填写" : `格式需核对：${el.validationMessage || "网页校验未通过"}` });
    }
  }
  return issues;
}

async function validateFrames(adapter, frameById) {
  const issues = [];
  for (const frame of new Set(frameById.values())) issues.push(...((await adapter.run(frame, validatePageFields, []).catch(() => [])) || []));
  return issues;
}

// Explicitly captured only when the user records a submitted application.
function readCurrentApplicationFields() {
  // A named function can register itself without eval. MV3's isolated world
  // disallows constructing functions from strings, even for our own code.
  window.__cpReadApplicationFields = readCurrentApplicationFields;
  const fields = [];
  const seen = new Set();
  const roots = [document];
  for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => { if (node.shadowRoot) roots.push(node.shadowRoot); });
  for (const el of roots.flatMap((root) => Array.from(root.querySelectorAll("[data-cp-fill-id]")))) {
    if (el.type === "password") continue;
    const fillId = el.getAttribute("data-cp-fill-id");
    const radios = el.type === "radio" ? roots.flatMap((root) => Array.from(root.querySelectorAll('[data-cp-fill-id^="' + fillId.split(":")[0] + ':"]'))) : null;
    // One entry per radio group, read from its first (labelled) member.
    if (radios && radios[0] !== el) continue;
    if (!(radios ? radios.some((r) => (r.closest("label") || r).getBoundingClientRect().width) : el.getBoundingClientRect().width)) continue;
    const label = el.getAttribute("data-cp-fill-label") || el.getAttribute("aria-label") || (el.id && el.getRootNode().querySelector('label[for="' + CSS.escape(el.id) + '"]')?.textContent) || el.closest(".ant-form-item, .el-form-item, .form-group")?.querySelector("label, [class*='label']")?.textContent || el.name || el.placeholder || "字段";
    if (/密码|验证码|证件|身份证|银行卡|护照|家庭住址|password|captcha|passport|social security|bank account/i.test(label)) continue;
    let value = el.value || el.querySelector?.(".ant-select-selection-item, .atsx-select-selection-selected-value, .ud__select__selector__selectItem, .phoenix-select__tipEle, [class*='sd-Input-display-value'], .el-select__selected-item:not(.el-select__input-wrapper), .semi-select-selection-text, .arco-select-view-value, .n-base-selection-input__content, .t-select__single")?.textContent || "";
    if (radios) {
      const checked = radios.find((r) => r.checked);
      value = checked?.closest("label")?.textContent || checked?.value || "";
    } else if (el.tagName === "SELECT") value = el.options[el.selectedIndex]?.textContent || "";
    else if (el.getAttribute("role") === "radiogroup") value = el.querySelector("[role='radio'][aria-checked='true']")?.textContent || "";
    else if (el.isContentEditable && el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") value = el.innerText || "";
    value = String(value).trim();
    if (!value || fields.length >= 250 || /\d{17}[\dXx]/.test(value)) continue;
    const key = `${label}:${value}`;
    if (!seen.has(key)) fields.push({ label: String(label).trim().slice(0, 200), value: value.slice(0, 20000) });
    seen.add(key);
  }
  return fields;
}

// What the form says right now, for the record of a 网申 just sent: the engine's
// own reading, which knows component dropdowns, radio groups and date pickers.
// A read-only scan, so it marks nothing on the page. Private fields never leave.
function readFormAnswers(scan = scanPageFields) {
  const fields = [];
  const list = scan("readonly-", true);
  const labelOf = (field) => String(field.label || field.placeholder || field.name || "").replace(/\s+/g, " ").trim().replace(/^[*＊\s]+|[*＊:：\s]+$/g, "").slice(0, 200);
  for (let i = 0; i < list.length; i++) {
    const field = list[i];
    const label = labelOf(field);
    let value = String(field.currentValue || "").trim().slice(0, 5000);
    // 年 and 月 as separate dropdowns are one date: 2024 9 2026 6 → 2024-09 ~ 2026-06.
    if (field.datePart) {
      const dates = [];
      let j = i;
      for (; j < list.length && list[j].datePart && labelOf(list[j]) === label; j++) {
        const part = String(list[j].currentValue || "").replace(/\D/g, "");
        if (!part) continue;
        if (list[j].datePart === "year" || !dates.length) dates.push(part);
        else dates[dates.length - 1] += "-" + part.padStart(2, "0");
      }
      i = j - 1;
      value = dates.join(" ~ ");
    }
    if (!label || !value || field.type === "password" || field.type === "file") continue;
    if (/密码|验证码|证件|身份证|银行卡|护照|家庭住址|password|captcha|passport|social security|bank account/i.test(label) || /\d{17}[\dXx]/.test(value)) continue;
    // +86 in front of a phone box is its own little dropdown, not an answer.
    if (/^\+\d{1,4}$/.test(value)) continue;
    // One box read twice in a row is one answer. Two records with the same date or level are two.
    const last = fields[fields.length - 1];
    if ((last && last.label === label && last.value === value) || fields.length >= 250) continue;
    fields.push({ label, value });
  }
  return fields;
}

// Cache only values already present on the visited page, for the success screen.
function watchApplicationFields(contextKey) {
  if (window.__cpArchiveContextKey !== contextKey) { try { sessionStorage.removeItem("cp-submission-fields"); } catch {} }
  window.__cpArchiveContextKey = contextKey;
  if (window.__cpArchiveWatch) return true;
  const collect = window.__cpReadApplicationFields;
  if (typeof collect !== "function") return false;
  const capture = () => { try { const fields = collect(); if (fields.length) sessionStorage.setItem("cp-submission-fields", JSON.stringify({ at: Date.now(), url: location.href, fields, contextKey: window.__cpArchiveContextKey })); } catch { /* Storage can be disabled by the site. */ } };
  window.__cpArchiveWatch = true;
  document.addEventListener("submit", capture, true);
  document.addEventListener("click", (event) => { if (event.target.closest?.("button, input[type='submit'], [role='button']")) capture(); }, true);
  window.addEventListener("beforeunload", capture);
  return true;
}
function collectApplicationFields(contextKey) {
  const current = typeof window.__cpReadApplicationFields === "function" ? window.__cpReadApplicationFields() : [];
  if (current.length) return current;
  try { const stored = JSON.parse(sessionStorage.getItem("cp-submission-fields") || "null"); if (stored && stored.contextKey === contextKey && Date.now() - stored.at < 3600000 && Array.isArray(stored.fields)) return stored.fields.slice(0, 250); } catch { /* No readable previous step. */ }
  return [];
}

async function applyAutofillPlan(adapter, input) {
  const plan = adapter.getPlan();
  try {
    if (!plan || plan.id !== input.planId || Date.now() - plan.at > 10 * 60000 || !adapter.stillOnPage(plan.url)) throw new Error("预览已过期或页面已变化，请重新扫描");
    const choices = profileChoices(plan.profile);
    const live = await scanFrames(adapter, { preserveIds: true });
    const liveByOldId = new Map(plan.fields.map((f) => [f.id, live.fields.find((current) => f.resultKey ? current.resultKey === f.resultKey : current.id === f.id || current.mappingKey === f.mappingKey)]));
    const pairs = [];
    const selected = new Set();
    for (const row of (input.approved || []).slice(0, 500)) {
      const field = plan.fields.find((f) => f.id === row.id);
      if (!field || field.hasValue || field.userEdited || field.agreement || field.multiple || field.tag === "multi-select" || (isNeverGuessField(field) && !plan.pairs.some((p) => p.id === row.id)) || (isThirdPartyField(field) && !plan.pairs.some((p) => p.id === row.id)) || field.readonlyPicker || selected.has(row.id)) continue;
      const current = liveByOldId.get(row.id);
      if (!current) throw new Error("网页表单已变化，请重新扫描预览");
      if (current.hasValue || current.userEdited) { selected.add(row.id); continue; }
      const original = plan.pairs.find((p) => p.id === row.id);
      const choice = row.ref && choices.find((c) => c.ref === row.ref);
      // A reference selects a source; editing the suggested text afterwards
      // must not be discarded when the user clicks Confirm.
      const value = String(row.value || "").trim();
      if (!value || value.length > 20000) continue;
      if (field.maxLength && value.length > field.maxLength) throw new Error(`「${field.label || field.name}」超过 ${field.maxLength} 字，请缩短后再填`);
      if (!plan.options.modules?.includes((field.module || fieldModule(field))) && plan.options.modules) continue;
      const changed = !original || value !== original.value;
      const datePartObj = field.tag === "custom-select" && field.datePart && value !== "至今" ? customDatePart(field, value) : null;
      const finalValue = datePartObj?.value ?? value;
      const recomputedAlts = datePartObj?.alternatives
        ? datePartObj.alternatives
        : changed
          ? [...(degreeAlternatives(field, finalValue) || []), ...(field.tag === "custom-select" || field.tag === "select" ? [...customValueAlternatives(finalValue, "", field), ...yesNoAlternatives(finalValue)] : [])]
          : original?.alternatives;
      pairs.push({ ...original, id: current.id, label: field.label, tag: field.tag, value: finalValue, alternatives: recomputedAlts, ...(field.datePart ? { datePart: field.datePart } : {}), manualConfirmed: !choice && value !== original?.value, source: choice || value !== original?.value ? "profile" : original?.source || "profile" });
      selected.add(row.id);
    }
    const wantAttachments = input.uploadAttachments !== undefined ? !!input.uploadAttachments : plan.preview?.uploadAttachments !== false;
    if (!pairs.length && !selected.size && !(input.uploadResume && plan.resumeVersionId) && !wantAttachments) throw new Error("请至少勾选一个有内容的字段或简历附件");
    const result = await fillFrames(adapter, pairs, live.frameById, plan.url);
    const issues = await validateFrames(adapter, live.frameById);
    const filledSet = new Set(result.filled);
    adapter.setDrafts([...adapter.getDrafts(), ...pairs.filter((p) => filledSet.has(p.id) && p.answerId && p.value === plan.pairs.find((o) => liveByOldId.get(o.id)?.id === p.id)?.value).map((p) => ({ id: p.id, answerId: p.answerId, label: p.label, filledValue: p.value }))]);
    // Store reference mappings only for fields that actually accepted the chosen value;
    // saving failure must not abort resume/attachment uploads or leaving preview mode.
    const mappings = (input.approved || []).filter((row) => row.remember && row.ref && filledSet.has(liveByOldId.get(row.id)?.id)).map((row) => ({ fieldKey: plan.fields.find((f) => f.id === row.id)?.mappingKey || "", ref: row.ref })).filter((m) => m.fieldKey);
    let mappingSaveFailed = false;
    if (mappings.length) {
      try {
        const mapRes = await adapter.api("field-mapping", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contextKey: plan.options.positionId ? `job:v1:${plan.options.positionId}` : portalContext(plan.url), url: plan.url, mappings }) });
        if (!mapRes?.ok) mappingSaveFailed = true;
      } catch {
        mappingSaveFailed = true;
      }
    }
    let uploaded = 0;
    let uploadedAttachments = [];
    if (input.uploadResume && plan.resumeVersionId && adapter.stillOnPage(plan.url)) uploaded = await adapter.uploadResume(plan.resumeVersionId);
    if (wantAttachments && typeof adapter.uploadAttachments === "function" && adapter.stillOnPage(plan.url)) {
      const attResult = await adapter.uploadAttachments().catch(() => null);
      if (attResult?.count) {
        uploaded += attResult.count;
        uploadedAttachments = attResult.labels || [];
      }
    }
    const details = plan.fields.map((field) => {
      const current = liveByOldId.get(field.id) || field;
      const issue = issues.find((i) => i.id === current.id);
      const isFailed = result.failed.includes(current.id) || (field.label && result.failed.includes(field.label)) || (current.label && result.failed.includes(current.label));
      return { id: current.id, label: field.section ? `${field.section} · ${field.label || field.name}` : field.label || field.name || "字段", source: issue || isFailed ? "manual" : filledSet.has(current.id) ? "profile" : current.hasValue || current.userEdited || result.skipped.includes(current.id) ? "prefilled" : "excluded", state: issue?.message || (filledSet.has(current.id) ? "已写入；提交前核对网页" : isFailed ? "写入未通过，需要手填" : current.hasValue || current.userEdited || result.skipped.includes(current.id) ? "已有或手改内容，已保留" : "本次未选择") };
    });
    const status = { phase: "done", message: `已写入 ${result.filled.length} 项，网页校验发现 ${issues.length} 项需处理；未替你保存或提交${mappingSaveFailed ? "（字段对应关系保存失败，不影响已填内容与附件）" : ""}`, details, summary: { filled: result.filled.length, manual: details.filter((d) => d.source === "manual").length, preserved: details.filter((d) => d.source === "prefilled").length, excluded: details.filter((d) => d.source === "excluded").length, uploaded, uploadedAttachments } };
    await adapter.setPlan(null); if (adapter.onFilled) await adapter.onFilled(); adapter.status(status); return status;
  } catch (error) { const valid = plan && plan.id === input.planId && Date.now() - plan.at <= 10 * 60000 && adapter.stillOnPage(plan.url); const status = { phase: "error", message: error.message || "填写失败", ...(valid && plan.preview ? { plan: plan.preview } : {}) }; if (!valid) await adapter.setPlan(null); adapter.status(status); return status; }
}

module.exports = {
  studyYearsOption,
  isOtherChoiceBox,
  fieldIdsInRect,
  iframeOffsets,
  insertIntoLastField,
  lastFieldFocusAt,
  pickPageRegion,
  nonDegreeBlockFields, nonDegreeFieldIds, blockAwareMatcher,
  isThirdPartyField, displayLabel, basicRuleMatches, normalizePhone, englishValue, matchPhoneChoice,
  classifyRepeatBlocks, savedRecordsOnPage, repeatsSavedEntry, previewRecordBlocks, formSkeleton, rowsForGroup, recordReference, awardFieldKind,
  profileChoices, applyAutofillPlan, validatePageFields, suggestValidationRepair, focusFormField, highlightUnfilledFields, collectApplicationFields, readCurrentApplicationFields, readFormAnswers, watchApplicationFields,
  AUTOFILL_MODULES,
  socialValues,
  fillDetail,
  fieldModule,
  attachResumeFile,
  attachTypedFile,
  markTypedFileInputs,
  showPageStatus,
  fillFrames,
  frameHasUserEdits,
  runAutofillCore,
  saveCorrectionsCore,
  scanFrames,
  BASIC_FIELD_RULES,
  CHINESE_ORDINALS,
  DEGREE_LEVELS,
  DEGREE_SYNONYMS,
  END_LABEL,
  NEEDS_MANUAL_INPUT,
  NEVER_GUESS_KEYWORDS,
  RANGE_LABEL,
  START_LABEL,
  UNTIL_NOW,
  bareLabel,
  capturePageText,
  clearFillMarks,
  resetAutofillInFrame,
  undoSingleField,
  installFieldInspector,
  waitForDomQuiet,
  scanUploadTriggers,
  inspectPageState,
  clickAutopilotAction,
  splitChineseName,
  deriveEnglishSplitName,
  parseChineseIdCard,
  enrichProfileWithDerived,
  deriveGraduationCohort,
  deriveGpaForField,
  deriveSmartProfileValue,
  isChineseSplitNameField,
  majorCategoryAlternatives,
  deriveFirstLevelDiscipline,
  paperRows,
  certificationRows,
  paperFieldKind,
  certificationFieldKind,
  splitMultiValues,
  matchMultiChoiceField,
  schoolProvince,
  isLikelyManualOnly,
  rankOptionsForAi,
  isAutoParseAtsUrl,
  clearSavedUserEdits,
  clickAddBlock,
  isInternshipRow,
  experienceSectionPick,
  saveFilledBlock,
  openEditSection,
  emptyModules,
  fitToLimit,
  textLimitFor,
  yesNoAnswer,
  studyingNow,
  studyMode,
  shortTopic,
  countFillableFields,
  dateFormatFor,
  citiesForField,
  dateParts,
  customDatePart,
  customValueAlternatives,
  savedThirdPartyValue,
  ageFromBirthDate,
  dateRangeValue,
  degreeAlternatives,
  degreeLevel,
  detectApplicationSuccess,
  educationFieldKind,
  educationRows,
  experienceFieldKind,
  fieldHaystack,
  fieldMemoryKey,
  fillCustomSelects,
  fillDetail,
  fillFields,
  formatDateForField,
  hasUserEditedFields,
  highestEducation,
  isForbiddenMemoryField,
  isNeverGuessField,
  isOpenEndedQuestionField,
  learnableProfileKey,
  isSensitiveMemoryField,
  isSplitNameField,
  markResumeFileInputs,
  matchBasicField,
  matchDegreeOption,
  matchFieldOption,
  matchFlatField,
  matchRememberedField,
  memoryCandidate,
  missingRepeatBlocks,
  missingRepeatCounts,
  portalContext,
  profileSecrets,
  projectFieldKind,
  readFieldValues,
  repeatFieldGoesToAi,
  repeatFieldValue,
  resolveRepeatField,
  rowDateValue,
  savedExplicitPersonalValue,
  scanPageFields,
  scanUploadSlots,
  sectionGroup,
  sectionOrdinal,
  skillFieldKind,
  countryFromCity,
  placeForField,
  languageFieldKind,
  languageRows,
  examKey,
  skillLevelAlternatives,
  skillLevelOption,
  snapshotFormStructure,
  trackUserEdits,
};
