const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../electron/autofill-core.js");

const SYNTHETIC_PROFILE = {
  name: "林测试",
  gender: "女",
  birthDate: "2002-05-15",
  phone: "13800138000",
  email: "test.lin@example.com",
  idType: "居民身份证",
  idNumber: "440300200205151234",
  politics: "共青团员",
  ethnicity: "汉族",
  hometown: "江苏省南京市",
  householdPlace: "江苏省南京市",
  currentCity: "深圳市",
  preferredCities: "深圳市,上海市",
  nationality: "中国",
  marital: "未婚",
  health: "良好",
  english: "CET-6 560",
  failedCourses: "0",
  jobSource: "校园招聘官网",
  acceptAdjust: "是",
  relativeInCompany: "否",
  education: [
    {
      school: "示例理工大学",
      department: "计算机学院",
      major: "计算机科学与技术",
      degree: "硕士研究生",
      start: "2024-09",
      end: "2027-06",
      gpa: "3.8/4.0",
      studyMode: "全日制",
    },
    {
      school: "示例科技大学",
      department: "软件学院",
      major: "软件工程",
      degree: "本科",
      start: "2020-09",
      end: "2024-06",
      gpa: "3.7/4.0",
      studyMode: "全日制",
    },
  ],
  experiences: [
    {
      company: "示例科技公司",
      role: "算法实习生",
      start: "2025-06",
      end: "2025-09",
      description: "负责模型优化与部署。",
    },
  ],
  projects: [
    {
      name: "智能导航项目",
      role: "核心开发",
      start: "2025-01",
      end: "至今",
      description: "负责核心算法模块设计。",
      responsibilities: "实现关键定位模块，精度提升15%。",
    },
  ],
  campus: [
    {
      name: "校学生会科技部",
      role: "部长",
      level: "校级",
      start: "2022-09",
      end: "2023-06",
      description: "组织校级科创比赛。",
    },
  ],
  awards: [
    {
      name: "全国大学生数学建模竞赛一等奖",
      level: "国家级",
      date: "2023-10",
      issuer: "中国工业与应用数学学会",
      description: "负责建模与算法实现。",
    },
    {
      name: "研究生国家奖学金",
      level: "国家级",
      date: "2025-10",
      issuer: "教育部",
      description: "综合排名前5%。",
    },
  ],
  skills: Array.from({ length: 12 }, (_, i) => ({
    name: `Skill${i + 1}`,
    level: i % 2 === 0 ? "熟练" : "熟悉",
  })),
};

test("v2.3.2 Phoenix DOM: sectionFor skips form-item__title, recognizes 技能, required, Invalid date, radio-group & until-now", async (t) => {
  // Always assert source-level contracts in headless CI where Playwright browsers are not installed.
  const src = fs.readFileSync(path.join(__dirname, "../electron/autofill-core.js"), "utf8");
  assert.match(src, /FORM_ITEM_LABEL_WRAP\s*=.*\.form-item__title/);
  assert.match(src, /phoenix-radio-group/);
  assert.match(src, /form-item__required/);
  assert.match(src, /icon-cus-bitian/);
  assert.match(src, /invalid\\s\*date\|nan/i);
  assert.match(src, /phoenix-checkbox/);
  assert.match(src, /blockKeyCache\s*=\s*new WeakMap/);

  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    return;
  }
  const execPath = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
  if (!execPath || !fs.existsSync(execPath)) {
    return;
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <!doctype html>
      <html>
        <body>
          <div class="section-wrap">
            <div class="section-title">个人信息</div>
            <div class="form-part-body">
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><a class="form-item__required"><i class="icon-cus-bitian"></i></a><label class="form-item__text">性别</label></div>
                <div class="form-item__control">
                  <div class="phoenix-radio-group" id="rg-gender">
                    <div class="phoenix-radio-group__radioItem">
                      <div class="phoenix-radio" onclick="this.closest('.phoenix-radio-group').querySelectorAll('.phoenix-radio').forEach(x=>x.classList.remove('phoenix-radio--checked')); this.classList.add('phoenix-radio--checked');">
                        <div class="phoenix-radio__wrapper"><span class="phoenix-radio__radio-text">男</span></div>
                      </div>
                    </div>
                    <div class="phoenix-radio-group__radioItem">
                      <div class="phoenix-radio" onclick="this.closest('.phoenix-radio-group').querySelectorAll('.phoenix-radio').forEach(x=>x.classList.remove('phoenix-radio--checked')); this.classList.add('phoenix-radio--checked');">
                        <div class="phoenix-radio__wrapper"><span class="phoenix-radio__radio-text">女</span></div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><a class="form-item__required"><i class="icon-cus-bitian"></i></a><label class="form-item__text">紧急联系人</label></div>
                <div class="form-item__control"><input type="text" placeholder="请输入" /></div>
              </div>
            </div>
          </div>

          <div class="section-wrap">
            <div class="section-title">项目经历</div>
            <div class="form-part-body">
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">项目名称</label></div>
                <div class="form-item__control"><input type="text" placeholder="请输入" /></div>
              </div>
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">结束时间</label></div>
                <div class="form-item__control">
                  <div class="phoenix-select" id="proj-end">
                    <div class="phoenix-select__placeHolder">Invalid date</div>
                  </div>
                  <div class="phoenix-checkbox" id="cb-until-now" onclick="this.querySelector('input').checked = true; this.querySelector('.phoenix-checkbox__realInput').classList.add('phoenix-checkbox__realInput--checked');">
                    <span class="phoenix-checkbox__box">
                      <input type="checkbox" class="phoenix-checkbox__input" />
                      <span class="phoenix-checkbox__realInput"></span>
                    </span>
                    <span class="phoenix-checkbox__text">至今</span>
                  </div>
                </div>
              </div>
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">项目成果</label></div>
                <div class="form-item__control"><textarea placeholder="请输入"></textarea></div>
              </div>
            </div>
          </div>

          <div class="section-wrap">
            <div class="section-title">获奖情况</div>
            <div class="form-part-body">
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">竞赛名称</label></div>
                <div class="form-item__control"><input type="text" placeholder="请输入" /></div>
              </div>
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">奖项级别</label></div>
                <div class="form-item__control"><input type="text" placeholder="请输入" /></div>
              </div>
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">奖项等级</label></div>
                <div class="form-item__control"><input type="text" placeholder="请填写几等奖" /></div>
              </div>
            </div>
          </div>

          <div class="section-wrap">
            <div class="section-title">技能</div>
            <div class="form-part-body">
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">技能名称</label></div>
                <div class="form-item__control"><input type="text" placeholder="请输入" /></div>
              </div>
              <div class="form-item form-item--phoenix">
                <div class="form-item__title"><label class="form-item__text">掌握程度</label></div>
                <div class="form-item__control"><input type="text" placeholder="请选择" /></div>
              </div>
            </div>
          </div>
        </body>
      </html>
    `);

    // 1) readOnly=true must still keep stable blockKeys within each repeat block
    const roFields = await page.evaluate(`(${core.scanPageFields.toString()})("f0-", true, false, false)`);
    const roProjName = roFields.find((f) => f.label === "项目名称");
    const roProjOutcome = roFields.find((f) => f.label === "项目成果");
    assert.equal(roProjOutcome.section, "项目经历", "项目成果 should stay inside 项目经历 section");
    assert.ok(roProjName.blockKey && roProjName.blockKey === roProjOutcome.blockKey, "readOnly scan must assign identical blockKey within one block");

    const roEmergency = roFields.find((f) => f.label === "紧急联系人");
    assert.equal(roEmergency.section, "个人信息", "紧急联系人 must not become its own section");
    assert.equal(roEmergency.required, true, "Phoenix .form-item__required / .icon-cus-bitian must mark required=true");

    const roAwardGrade = roFields.find((f) => f.label === "奖项等级");
    assert.equal(roAwardGrade.section, "获奖情况", "奖项等级 must stay inside 获奖情况 section");

    const roSkillLevel = roFields.find((f) => f.label === "掌握程度");
    assert.equal(roSkillLevel.section, "技能", "2-char 技能 heading must be recognized");

    const roProjEnd = roFields.find((f) => f.label === "结束时间");
    assert.equal(roProjEnd.hasValue, false, "Invalid date placeholder must not be treated as hasValue=true");

    const roGender = roFields.find((f) => f.label === "性别");
    assert.equal(roGender.tag, "radio");
    assert.equal(roGender.required, true);
    assert.deepEqual(roGender.options, ["男", "女"]);
    assert.equal(roGender.hasValue, false);

    // 2) Full writable scan + fillFields for Phoenix radio-group + fillCustomSelects for Phoenix until-now checkbox
    const fields = await page.evaluate(`(${core.scanPageFields.toString()})("f0-", false, false, false)`);
    const genderField = fields.find((f) => f.label === "性别");
    const endField = fields.find((f) => f.label === "结束时间");
    const fillRes = await page.evaluate(
      ({ fn, pairs }) => eval(`(${fn})`)(pairs, ""),
      { fn: core.fillFields.toString(), pairs: [{ id: genderField.id, value: "女", source: "profile", label: "性别", tag: "radio" }] }
    );
    assert.deepEqual(fillRes.filled, [genderField.id], "Phoenix radio-group should be clicked and verified");

    const readBack = await page.evaluate(
      ({ fn, ids }) => eval(`(${fn})`)(ids),
      { fn: core.readFieldValues.toString(), ids: [genderField.id] }
    );
    assert.equal(readBack[genderField.id]?.value, "女", "readFieldValues must read back checked Phoenix radio text");

    const selectRes = await page.evaluate(
      ({ fn, pairs }) => eval(`(${fn})`)(pairs, ""),
      { fn: core.fillCustomSelects.toString(), pairs: [{ id: endField.id, value: "至今", source: "profile", label: "结束时间", tag: "custom-select" }] }
    );
    assert.deepEqual(selectRes.filled, [endField.id], "Phoenix .phoenix-checkbox 至今 should be toggled for 至今 end date");

    // 3) Matching verification on scanned fields
    const { repeats } = core.classifyRepeatBlocks(fields, SYNTHETIC_PROFILE, "", []);
    const awardComp = fields.find((f) => f.label === "竞赛名称");
    const awardLevel = fields.find((f) => f.label === "奖项级别");
    const awardGrade = fields.find((f) => f.label === "奖项等级");
    const skillLevel = fields.find((f) => f.label === "掌握程度");
    assert.equal(core.repeatFieldValue(awardComp, repeats.get(awardComp.id), SYNTHETIC_PROFILE), "全国大学生数学建模竞赛一等奖");
    assert.equal(core.repeatFieldValue(awardLevel, repeats.get(awardLevel.id), SYNTHETIC_PROFILE), "国家级");
    assert.equal(core.repeatFieldValue(awardGrade, repeats.get(awardGrade.id), SYNTHETIC_PROFILE), "一等奖");
    assert.equal(core.repeatFieldValue(skillLevel, repeats.get(skillLevel.id), SYNTHETIC_PROFILE), "熟练");
  } finally {
    await browser.close();
  }
});

test("v2.3.2 field matching rules: zhiye.com high-frequency fields, ethnicity alternatives, second major guard & expand caps", () => {
  assert.equal(
    core.matchFlatField({ label: "招聘信息的来源", section: "个人信息", tag: "input" }, SYNTHETIC_PROFILE),
    "校园招聘官网"
  );
  assert.equal(
    core.matchFlatField({ label: "应届/往届", section: "个人信息", tag: "radio", options: ["应届", "往届"] }, SYNTHETIC_PROFILE),
    "应届"
  );
  assert.equal(
    core.matchFlatField({ label: "是否通过英语四级", section: "个人信息", tag: "radio", options: ["是", "否"] }, SYNTHETIC_PROFILE),
    "是"
  );
  assert.equal(
    core.matchFlatField({ label: "是否接受地点调剂", section: "个人信息", tag: "radio", options: ["是", "否"] }, SYNTHETIC_PROFILE),
    "是"
  );
  assert.equal(
    core.matchFlatField({ label: "是否有实习经历", section: "实习经历", tag: "radio", options: ["是", "否"] }, SYNTHETIC_PROFILE),
    "是"
  );
  assert.equal(
    core.matchFlatField({ label: "是否有挂科", section: "教育背景", tag: "radio", options: ["是", "否"] }, SYNTHETIC_PROFILE),
    "否"
  );
  assert.equal(
    core.matchFlatField({ label: "填表人签名", section: "附加信息", tag: "input" }, SYNTHETIC_PROFILE),
    "林测试"
  );
  assert.equal(
    core.matchFlatField({ label: "最高学历院校地点", section: "个人信息", tag: "custom-select" }, SYNTHETIC_PROFILE),
    "中国"
  );

  // Second major must never steal first major
  const rowIndexes = new Map();
  assert.equal(
    core.resolveRepeatField({ id: "f1", label: "第二专业", section: "教育经历", tag: "input" }, rowIndexes),
    null
  );

  // Ethnicity short/full alternatives
  const ethAlts = core.customValueAlternatives("汉族", "", { label: "民族", section: "个人信息" });
  assert.ok(ethAlts.includes("汉"), "汉族 should include short alternative 汉");
  const ethFullAlts = core.customValueAlternatives("汉", "", { label: "民族", section: "个人信息" });
  assert.ok(ethFullAlts.includes("汉族"), "汉 should include full alternative 汉族");

  // Auto-expand cap prevents exploding skill rows (12 saved -> capped to 6 for expand, uncapped for reporting)
  const idx = new Map([["skill:name:in", 1]]);
  const forExpand = core.missingRepeatCounts(SYNTHETIC_PROFILE, idx, false, true);
  const skillExpand = forExpand.find((item) => item.group === "skill");
  assert.equal(skillExpand.saved, 6, "skill auto-expand should cap at 6 rows");
  const fullCounts = core.missingRepeatCounts(SYNTHETIC_PROFILE, idx, false, false);
  const skillFull = fullCounts.find((item) => item.group === "skill");
  assert.equal(skillFull.saved, 12, "non-expand reporting keeps full count");
});
