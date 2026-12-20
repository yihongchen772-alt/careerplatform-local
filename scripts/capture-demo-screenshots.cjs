// Regenerates all 8 showcase screenshots in docs/assets/*.webp using the current
// UI build and 100% fictional demo data in an isolated temporary SQLite database.
// Never reads ~/Library/Application Support/careerplatform/, repo local.db, or .env.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { PrismaClient } = require("@prisma/client");
const { chromium } = require("playwright");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "docs/assets");
const RUNTIME_SERVER = path.join(ROOT, ".local-run/packaging/runtime/server.js");
const MIGRATIONS_DIR = path.join(ROOT, "prisma/migrations");
const TEMP_BASE = path.join(ROOT, ".local-run/demo-shots");

const KEEP_TEMP = process.argv.includes("--keep-temp");
const USER_ID = "local-user";

const VIEWPORT = { width: 1440, height: 900 };
const DEVICE_SCALE = 2; // 2880x1800 Retina output

function pad(n) {
  return String(n).padStart(2, "0");
}

function localDateKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local midnight shifted by `dayOffset` days from `base` (local TZ). */
function dayAt(base, dayOffset, hour = 0, minute = 0) {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + dayOffset,
    hour,
    minute,
    0,
    0
  );
}

/** UTC midnight for a local calendar day (matches date-only fields in app). */
function utcDay(base, dayOffset) {
  const d = dayAt(base, dayOffset);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

/** Same Sunday period formula as src/lib/agent/brief.ts. */
function weeklyPeriod(now) {
  const sunday = new Date(now);
  const back = now.getDay() === 0 ? (now.getHours() >= 17 ? 0 : 7) : now.getDay();
  sunday.setDate(now.getDate() - back);
  return localDateKey(sunday);
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function buildSafeEnv(databaseFile, uploadsDir, origin, port) {
  const allow = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "SYSTEMROOT"];
  const env = {};
  for (const k of allow) {
    if (process.env[k]) env[k] = process.env[k];
  }
  return {
    ...env,
    NODE_ENV: "production",
    DATABASE_URL: `file:${databaseFile.replaceAll("\\", "/")}`,
    LOCAL_UPLOADS_DIR: uploadsDir,
    NEXTAUTH_SECRET: "isolated-demo-screenshot-secret",
    NEXTAUTH_URL: origin,
    PORT: String(port),
    HOSTNAME: "127.0.0.1",
    NEXT_TELEMETRY_DISABLED: "1",
    CAREERPLATFORM_DISABLE_AUTO_SYNC: "1",
  };
}

function applyMigrations(databaseFile) {
  const sql = new DatabaseSync(databaseFile);
  const dirs = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => /^\d/.test(name))
    .sort();
  for (const dir of dirs) {
    const migrationPath = path.join(MIGRATIONS_DIR, dir, "migration.sql");
    if (fs.existsSync(migrationPath)) {
      sql.exec(fs.readFileSync(migrationPath, "utf8"));
    }
  }
  sql.close();
}

async function seedFictionalData(db, uploadsDir, now) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";

  // Placeholder upload files so resume rows reference valid local paths without real PII.
  fs.mkdirSync(uploadsDir, { recursive: true });
  const r1File = path.join(uploadsDir, "demo-resume-ic.pdf");
  const r2File = path.join(uploadsDir, "demo-resume-embedded.pdf");
  const r3File = path.join(uploadsDir, "demo-resume-intern.pdf");
  fs.writeFileSync(r1File, "%PDF-1.4\n% fictional demo placeholder\n%%EOF\n");
  fs.writeFileSync(r2File, "%PDF-1.4\n% fictional demo placeholder\n%%EOF\n");
  fs.writeFileSync(r3File, "%PDF-1.4\n% fictional demo placeholder\n%%EOF\n");

  // 1. Fictional user profile
  await db.user.create({
    data: {
      id: USER_ID,
      email: "me@local",
      name: "陈小舟",
      phone: "13800001234",
      contactEmail: "xiaozhou@example.invalid",
      gender: "男",
      birthDate: "2002-05-18",
      school: "江海大学",
      targetTrack: "数字 IC 验证 / 嵌入式软件 / 硬件研发",
      graduationYear: 2027,
      skills: "SystemVerilog, UVM, C/C++, Python, Verilog, RISC-V, Linux 驱动, RTOS",
      preferredCities: "上海、杭州、苏州、深圳",
      expectedSalaryMin: 24,
      defaultAiProvider: null,
      inboxScanFailStreak: 0,
      emailReminderEnabled: false,
      agentPlan:
        "### 本周求职重点\n- **高优**：星河半导体二面（明天 14:00），复盘 UVM RAL 模型与低功耗验证案例\n- **必做**：云杉科技笔试（明天 19:00），刷 4 道 C 指针/位运算与链表题\n- **跟进**：长庚医疗 Offer 截止沟通、北辰汽车电子一面准备",
      agentPlanAt: now,
      applicationProfile: {
        education: [
          {
            school: "江海大学",
            major: "电子信息工程",
            degree: "硕士",
            startDate: "2024-09",
            endDate: "2027-06",
            gpa: "3.82/4.0",
          },
          {
            school: "江海大学",
            major: "微电子科学与工程",
            degree: "本科",
            startDate: "2020-09",
            endDate: "2024-06",
            gpa: "3.75/4.0",
          },
        ],
        experiences: [
          {
            company: "云岫科技",
            role: "嵌入式开发实习生",
            startDate: "2025-07",
            endDate: "2025-10",
            summary: "负责传感器驱动适配与功耗优化，待机电流降低 22%。",
          },
        ],
        variants: [
          { id: "var-ic", name: "数字 IC / 硬件投递版", resumeVersionId: "res-ic" },
          { id: "var-emb", name: "嵌入式 / 系统软件版", resumeVersionId: "res-emb" },
        ],
      },
    },
  });

  // 2. Resume versions
  const resumes = [
    {
      id: "res-ic",
      name: "陈小舟_数字IC与验证_2027.pdf",
      fileUrl: "/api/files/demo-resume-ic.pdf",
      targetTrack: "数字 IC / 硬件",
      isDefault: true,
      extractedText: "陈小舟 江海大学 电子信息工程 硕士 2027届 SystemVerilog UVM Verilog RISC-V AXI 上海 杭州 苏州",
      createdAt: dayAt(now, -60),
    },
    {
      id: "res-emb",
      name: "陈小舟_嵌入式软件_2027.pdf",
      fileUrl: "/api/files/demo-resume-embedded.pdf",
      targetTrack: "嵌入式 / 后端",
      isDefault: false,
      extractedText: "陈小舟 江海大学 嵌入式软件 C C++ FreeRTOS Linux 驱动 SPI I2C CAN 上海 深圳 杭州",
      createdAt: dayAt(now, -52),
    },
    {
      id: "res-int",
      name: "陈小舟_实习通用版.pdf",
      fileUrl: "/api/files/demo-resume-intern.pdf",
      targetTrack: "实习通用",
      isDefault: false,
      extractedText: "陈小舟 实习简历 FPGA 芯片验证 Python 自动化脚本 杭州 上海 苏州",
      createdAt: dayAt(now, -80),
    },
  ];
  for (const r of resumes) {
    await db.resumeVersion.create({ data: { userId: USER_ID, ...r } });
  }

  // 3. Companies — EVERY company MUST have industry & sector populated so `按行业` is rich!
  const companySpecs = [
    ["星河半导体", "半导体", "硬件/芯片", "https://campus.xinghe-semi.example/2027"],
    ["云杉科技", "软件服务", "科技/软件", "https://careers.yunshan-tech.example/campus"],
    ["北辰汽车电子", "汽车", "汽车/智驾", "https://hr.beichen-auto.example/campus"],
    ["清澜新材料", "能源化工", "制造/材料", "https://campus.qinglan-mat.example"],
    ["栖云云计算", "互联网", "云计算/AI", "https://jobs.qiyun-cloud.example/2027"],
    ["远航新能源", "新能源", "制造/能源", "https://campus.yuanhang-ev.example"],
    ["青石机器人", "机器人", "智能制造", "https://careers.qingshi-bot.example"],
    ["辰光医药", "医药医疗", "医疗健康", "https://jobs.chenguang-med.example"],
    ["瀚海通信", "通信", "硬件/通信", "https://campus.hanhai-comm.example"],
    ["蓝湾半导体", "半导体", "硬件/芯片", "https://careers.lanwan-semi.example"],
    ["明川机器人", "机器人", "智能制造", "https://jobs.mingchuan-bot.example"],
    ["松溪新能源", "新能源", "制造/能源", "https://hr.songxi-energy.example"],
    ["雪松科技", "软件服务", "科技/软件", "https://campus.xuesong-soft.example"],
    ["极光传感", "智能硬件", "硬件/传感", "https://jobs.jiguang-sensor.example"],
    ["深蓝微电子", "半导体", "硬件/芯片", "https://campus.shenlan-micro.example"],
    ["银杏电子", "消费电子", "硬件/终端", "https://careers.yinxing-elec.example"],
    ["青禾智能", "互联网", "云计算/AI", "https://jobs.qinghe-ai.example"],
    ["长庚医疗", "医药医疗", "医疗健康", "https://campus.changgeng-med.example"],
    ["远山集团", "装备制造", "智能制造", "https://hr.yuanshan-group.example"],
    ["澄江电子", "半导体", "硬件/芯片", "https://campus.chengjiang-elec.example"],
  ];
  const companyMap = new Map();
  for (const [name, industry, sector, careerUrl] of companySpecs) {
    const c = await db.company.create({
      data: { name, industry, sector, careerUrl, addedByUserId: USER_ID, verified: true },
    });
    companyMap.set(name, c);
  }

  // 4. Candidate Pool Positions (for tracks, deadlines, and agent/browser references)
  const poolSpecs = [
    {
      id: "pos-qinglan",
      company: "清澜新材料",
      title: "仿真测试工程师",
      track: "硬件研发",
      recruitmentType: "秋招",
      location: "苏州",
      salaryMin: 20,
      salaryMax: 26,
      status: "EVALUATING",
      interestScore: 86,
      deadlineOffset: 4,
      jdUrl: "https://campus.qinglan-mat.example/jobs/sim-test",
    },
    {
      id: "pos-chengjiang",
      company: "澄江电子",
      title: "芯片验证工程师",
      track: "数字 IC",
      recruitmentType: "秋招",
      location: "上海",
      salaryMin: 26,
      salaryMax: 34,
      status: "PLANNED",
      interestScore: 91,
      deadlineOffset: 6,
      jdUrl: "https://campus.chengjiang-elec.example/jobs/dv-2027",
    },
    {
      id: "pos-xinghe-pool",
      company: "星河半导体",
      title: "数字 IC 验证工程师",
      track: "数字 IC",
      recruitmentType: "秋招",
      location: "上海",
      salaryMin: 28,
      salaryMax: 36,
      status: "APPLIED",
      interestScore: 95,
      deadlineOffset: -20,
      jdUrl: "https://campus.xinghe-semi.example/2027/apply",
    },
    {
      id: "pos-qiyun-pool",
      company: "栖云云计算",
      title: "云底座系统研发工程师",
      track: "系统研发",
      recruitmentType: "秋招",
      location: "杭州",
      salaryMin: 27,
      salaryMax: 35,
      status: "APPLIED",
      interestScore: 89,
      deadlineOffset: -18,
      jdUrl: "https://jobs.qiyun-cloud.example/2027/sys",
    },
  ];
  for (const p of poolSpecs) {
    await db.position.create({
      data: {
        id: p.id,
        userId: USER_ID,
        companyId: companyMap.get(p.company).id,
        title: p.title,
        track: p.track,
        recruitmentType: p.recruitmentType,
        location: p.location,
        salaryMin: p.salaryMin,
        salaryMax: p.salaryMax,
        status: p.status,
        interestScore: p.interestScore,
        deadline: utcDay(now, p.deadlineOffset),
        jdUrl: p.jdUrl,
        source: "官网直投",
        jdText: `${p.company} 2027 届校园招聘 · ${p.title}，工作地点：${p.location}。熟悉数字电路/嵌入式/Linux 系统与自动化验证流程。`,
      },
    });
  }

  // Helper to create a position + application + stage histories cleanly.
  // Each application gets its own position (with track & location) so `按岗位方向` is filled too!
  const appSpecs = [
    // --- Offer column (2 offers + 1 accepted in 秋招, 1 offer in 实习) ---
    {
      id: "app-qinghe",
      company: "青禾智能",
      title: "算法工程研发工程师",
      track: "系统研发",
      recruitmentType: "秋招",
      city: "杭州",
      source: "内推",
      resumeId: "res-emb",
      appliedOffset: -54,
      stages: ["APPLIED", "OA", "INTERVIEW_1", "INTERVIEW_2", "HR_INTERVIEW", "OFFER"],
      currentStage: "OFFER",
      offerAnnualTotal: 42,
      salaryMin: 28,
      salaryMax: 32,
      commuteMinutes: 25,
    },
    {
      id: "app-changgeng",
      company: "长庚医疗",
      title: "嵌入式软件工程师",
      track: "嵌入式",
      recruitmentType: "秋招",
      city: "上海",
      source: "官网直投",
      resumeId: "res-emb",
      appliedOffset: -49,
      stages: ["APPLIED", "ASSESSMENT", "INTERVIEW_1", "INTERVIEW_2", "HR_INTERVIEW", "OFFER"],
      currentStage: "OFFER",
      offerAnnualTotal: 38,
      salaryMin: 25,
      salaryMax: 29,
      commuteMinutes: 35,
    },
    // --- Interview column (5 active) ---
    {
      id: "app-xinghe",
      company: "星河半导体",
      title: "数字 IC 验证工程师",
      track: "数字 IC",
      recruitmentType: "秋招",
      city: "上海",
      source: "官网直投",
      resumeId: "res-ic",
      appliedOffset: -36,
      stages: ["APPLIED", "OA", "INTERVIEW_1", "INTERVIEW_2"],
      currentStage: "INTERVIEW_2",
      positionId: "pos-xinghe-pool",
      nextStep: { dayOffset: 1, hour: 14, minute: 0, endHour: 15, endMinute: 0, hasTime: true, meeting: "腾讯会议 · 618-204-773", format: "视频面试" },
    },
    {
      id: "app-qiyun",
      company: "栖云云计算",
      title: "云底座系统研发工程师",
      track: "系统研发",
      recruitmentType: "秋招",
      city: "杭州",
      source: "内推",
      resumeId: "res-emb",
      appliedOffset: -32,
      stages: ["APPLIED", "OA", "INTERVIEW_1", "INTERVIEW_2", "INTERVIEW_3"],
      currentStage: "INTERVIEW_3",
      positionId: "pos-qiyun-pool",
      nextStep: { dayOffset: 4, hour: 15, minute: 30, endHour: 16, endMinute: 30, hasTime: true, meeting: "飞书会议 · 402-881-095", format: "视频终面" },
    },
    {
      id: "app-beichen",
      company: "北辰汽车电子",
      title: "车规硬件工程师",
      track: "硬件研发",
      recruitmentType: "秋招",
      city: "苏州",
      source: "牛客",
      resumeId: "res-ic",
      appliedOffset: -28,
      stages: ["APPLIED", "ASSESSMENT", "INTERVIEW_1"],
      currentStage: "INTERVIEW_1",
      nextStep: { dayOffset: 2, hour: 10, minute: 30, endHour: 11, endMinute: 30, hasTime: true, meeting: "飞书会议 · 912-330-418", format: "技术一面" },
    },
    {
      id: "app-chenguang",
      company: "辰光医药",
      title: "医疗设备软件工程师",
      track: "嵌入式",
      recruitmentType: "秋招",
      city: "上海",
      source: "校园宣讲",
      resumeId: "res-emb",
      appliedOffset: -26,
      stages: ["APPLIED", "OA", "INTERVIEW_1", "INTERVIEW_2", "HR_INTERVIEW"],
      currentStage: "HR_INTERVIEW",
      nextStep: { dayOffset: 5, hour: 16, minute: 0, endHour: 16, endMinute: 45, hasTime: true, meeting: "线下 · 上海张江园区 A 座", format: "HR 终面" },
    },
    {
      id: "app-xuesong",
      company: "雪松科技",
      title: "测试开发实习生",
      track: "系统研发",
      recruitmentType: "实习",
      city: "杭州",
      source: "实习僧",
      resumeId: "res-int",
      appliedOffset: -22,
      stages: ["APPLIED", "OA", "INTERVIEW_1"],
      currentStage: "INTERVIEW_1",
      pastDoneStep: { dayOffset: -5, hour: 15, minute: 0, endHour: 16, endMinute: 0, meeting: "牛客面试房间" },
    },
    // --- Exam / Assessment column (5 active) ---
    {
      id: "app-yunshan",
      company: "云杉科技",
      title: "嵌入式软件工程师",
      track: "嵌入式",
      recruitmentType: "秋招",
      city: "深圳",
      source: "官网直投",
      resumeId: "res-emb",
      appliedOffset: -20,
      stages: ["APPLIED", "OA"],
      currentStage: "OA",
      nextStep: { dayOffset: 1, hour: 19, minute: 0, endHour: 20, endMinute: 30, hasTime: true, meeting: "牛客 · 在线编程笔试", format: "在线笔试" },
    },
    {
      id: "app-yuanhang",
      company: "远航新能源",
      title: "BMS 电源控制工程师",
      track: "硬件研发",
      recruitmentType: "秋招",
      city: "苏州",
      source: "牛客",
      resumeId: "res-ic",
      appliedOffset: -18,
      stages: ["APPLIED", "ASSESSMENT"],
      currentStage: "ASSESSMENT",
      nextStep: { dayOffset: 3, hour: 23, minute: 59, hasTime: false, meeting: "北森测评链接（请在截止前完成）", format: "性格与逻辑测评" },
    },
    {
      id: "app-qingshi",
      company: "青石机器人",
      title: "运动控制算法工程师",
      track: "嵌入式",
      recruitmentType: "秋招",
      city: "深圳",
      source: "内推",
      resumeId: "res-emb",
      appliedOffset: -16,
      stages: ["APPLIED", "AI_INTERVIEW"],
      currentStage: "AI_INTERVIEW",
      nextStep: { dayOffset: 3, hour: 20, minute: 0, endHour: 20, endMinute: 30, hasTime: true, meeting: "AI 视频面试链接", format: "AI 面试" },
    },
    {
      id: "app-hanhai",
      company: "瀚海通信",
      title: "射频基带研发工程师",
      track: "数字 IC",
      recruitmentType: "秋招",
      city: "深圳",
      source: "校园宣讲",
      resumeId: "res-ic",
      appliedOffset: -14,
      stages: ["APPLIED", "OA"],
      currentStage: "OA",
      pastDoneStep: { dayOffset: -8, hour: 19, minute: 0, endHour: 21, endMinute: 0, meeting: "在线笔试" },
    },
    {
      id: "app-mingchuan",
      company: "明川机器人",
      title: "机器人控制实习生",
      track: "嵌入式",
      recruitmentType: "实习",
      city: "苏州",
      source: "实习僧",
      resumeId: "res-int",
      appliedOffset: -12,
      stages: ["APPLIED", "OA"],
      currentStage: "OA",
      nextStep: { dayOffset: 6, hour: 23, minute: 59, hasTime: false, meeting: "在线笔试链接", format: "在线笔试" },
    },
    // --- Screening / Applied column (4 active) ---
    {
      id: "app-shenlan",
      company: "深蓝微电子",
      title: "模拟 IC 设计工程师",
      track: "数字 IC",
      recruitmentType: "秋招",
      city: "上海",
      source: "官网直投",
      resumeId: "res-ic",
      appliedOffset: -9,
      stages: ["APPLIED", "SCREENING"],
      currentStage: "SCREENING",
    },
    {
      id: "app-lanwan",
      company: "蓝湾半导体",
      title: "FAE 应用工程师",
      track: "硬件研发",
      recruitmentType: "秋招",
      city: "无锡",
      source: "牛客",
      resumeId: "res-ic",
      appliedOffset: -7,
      stages: ["APPLIED"],
      currentStage: "APPLIED",
    },
    {
      id: "app-yinxing",
      company: "银杏电子",
      title: "硬件研发工程师",
      track: "硬件研发",
      recruitmentType: "秋招",
      city: "深圳",
      source: "官网直投",
      resumeId: "res-ic",
      appliedOffset: -5,
      stages: ["APPLIED"],
      currentStage: "APPLIED",
    },
    {
      id: "app-jiguang",
      company: "极光传感",
      title: "传感器驱动实习生",
      track: "嵌入式",
      recruitmentType: "实习",
      city: "上海",
      source: "实习僧",
      resumeId: "res-int",
      appliedOffset: -3,
      stages: ["APPLIED", "SCREENING"],
      currentStage: "SCREENING",
    },
    // --- Closed / Rejected (so funnel, sankey & industry/city ratios look realistic!) ---
    {
      id: "app-songxi",
      company: "松溪新能源",
      title: "电力电子研发工程师",
      track: "硬件研发",
      recruitmentType: "秋招",
      city: "南京",
      source: "牛客",
      resumeId: "res-ic",
      appliedOffset: -45,
      stages: ["APPLIED", "ASSESSMENT", "INTERVIEW_1", "REJECTED"],
      currentStage: "REJECTED",
      terminatedAt: "INTERVIEW_1",
    },
    {
      id: "app-yuanshan",
      company: "远山集团",
      title: "智能制造管培生",
      track: "系统研发",
      recruitmentType: "秋招",
      city: "北京",
      source: "校园宣讲",
      resumeId: "res-emb",
      appliedOffset: -41,
      stages: ["APPLIED", "OA", "INTERVIEW_1", "INTERVIEW_2", "REJECTED"],
      currentStage: "REJECTED",
      terminatedAt: "INTERVIEW_2",
    },
    {
      id: "app-chengjiang-int",
      company: "澄江电子",
      title: "FPGA 验证实习生",
      track: "数字 IC",
      recruitmentType: "实习",
      city: "上海",
      source: "内推",
      resumeId: "res-int",
      appliedOffset: -68,
      stages: ["APPLIED", "INTERVIEW_1", "INTERVIEW_2", "OFFER", "ACCEPTED"],
      currentStage: "ACCEPTED",
    },
    {
      id: "app-qinglan-int",
      company: "清澜新材料",
      title: "数据分析实习生",
      track: "系统研发",
      recruitmentType: "实习",
      city: "苏州",
      source: "实习僧",
      resumeId: "res-int",
      appliedOffset: -39,
      stages: ["APPLIED", "ASSESSMENT", "REJECTED"],
      currentStage: "REJECTED",
      terminatedAt: "ASSESSMENT",
    },
  ];

  let stepCounter = 1;
  for (const spec of appSpecs) {
    const company = companyMap.get(spec.company);
    let posId = spec.positionId || null;
    if (!posId) {
      const p = await db.position.create({
        data: {
          userId: USER_ID,
          companyId: company.id,
          title: spec.title,
          track: spec.track,
          recruitmentType: spec.recruitmentType,
          location: spec.city,
          status: "APPLIED",
          source: spec.source,
        },
      });
      posId = p.id;
    }

    const appliedDate = utcDay(now, spec.appliedOffset);
    const totalSteps = spec.stages.length;
    const spanDays = Math.max(1, Math.abs(spec.appliedOffset) - 2);
    const currentStageDate = dayAt(now, Math.min(0, spec.appliedOffset + Math.round(spanDays * 0.92)), 11, 0);

    await db.application.create({
      data: {
        id: spec.id,
        userId: USER_ID,
        companyId: company.id,
        positionId: posId,
        resumeVersionId: spec.resumeId,
        title: spec.title,
        recruitmentType: spec.recruitmentType,
        appliedDate,
        currentStage: spec.currentStage,
        currentStageDate,
        city: spec.city,
        source: spec.source,
        applyUrl: `${company.careerUrl}/apply`,
        offerAnnualTotal: spec.offerAnnualTotal ?? null,
        salaryMin: spec.salaryMin ?? null,
        salaryMax: spec.salaryMax ?? null,
        commuteMinutes: spec.commuteMinutes ?? null,
      },
    });

    for (let i = 0; i < totalSteps; i++) {
      const st = spec.stages[i];
      const frac = totalSteps === 1 ? 0 : i / (totalSteps - 1);
      const enteredOffset = Math.round(spec.appliedOffset + frac * spanDays);
      const isLast = i === totalSteps - 1;
      const historyId = `sh-${stepCounter++}`;

      let nextDeadline = null;
      let nextDeadlineEnd = null;
      let nextHasTime = false;
      let meetingInfo = null;
      let interviewFormat = null;
      let completedAt = null;
      let remindMinutes = null;

      if (isLast && spec.nextStep) {
        const ns = spec.nextStep;
        if (ns.hasTime) {
          nextDeadline = dayAt(now, ns.dayOffset, ns.hour, ns.minute);
          nextDeadlineEnd = ns.endHour != null ? dayAt(now, ns.dayOffset, ns.endHour, ns.endMinute ?? 0) : null;
          nextHasTime = true;
          remindMinutes = 30;
        } else {
          nextDeadline = utcDay(now, ns.dayOffset);
          nextHasTime = false;
        }
        meetingInfo = ns.meeting;
        interviewFormat = ns.format;
      } else if (isLast && spec.pastDoneStep) {
        const ps = spec.pastDoneStep;
        nextDeadline = dayAt(now, ps.dayOffset, ps.hour, ps.minute);
        nextDeadlineEnd = dayAt(now, ps.dayOffset, ps.endHour, ps.endMinute ?? 0);
        nextHasTime = true;
        meetingInfo = ps.meeting;
        completedAt = dayAt(now, ps.dayOffset, ps.endHour, ps.endMinute ?? 0);
      }

      await db.stageHistory.create({
        data: {
          id: historyId,
          applicationId: spec.id,
          stage: st,
          enteredAt: i === 0 ? appliedDate : dayAt(now, enteredOffset, 10 + (i % 6), 15),
          nextDeadline,
          nextDeadlineEnd,
          nextHasTime,
          meetingInfo,
          interviewFormat,
          remindMinutes,
          completedAt,
          terminatedAtStage: isLast && spec.terminatedAt ? spec.terminatedAt : null,
        },
      });

      // Mirror timed next steps to CalendarEvent so December calendar grid is richly populated!
      if (isLast && spec.nextStep) {
        const ns = spec.nextStep;
        const stageText =
          st === "INTERVIEW_1" ? "一面" :
          st === "INTERVIEW_2" ? "二面" :
          st === "INTERVIEW_3" ? "终面" :
          st === "HR_INTERVIEW" ? "HR 面" :
          st === "AI_INTERVIEW" ? "AI 面试" :
          st === "OA" ? "笔试" :
          st === "ASSESSMENT" ? "测评" : "节点";
        const startsAt = ns.hasTime ? dayAt(now, ns.dayOffset, ns.hour, ns.minute) : dayAt(now, ns.dayOffset, 0, 0);
        const endsAt = ns.hasTime && ns.endHour != null ? dayAt(now, ns.dayOffset, ns.endHour, ns.endMinute ?? 0) : null;
        await db.calendarEvent.create({
          data: {
            userId: USER_ID,
            title: `${spec.company} · ${stageText}`,
            description: `${spec.title}${ns.meeting ? ` · ${ns.meeting}` : ""}`,
            startsAt,
            endsAt,
            allDay: !ns.hasTime,
            dateKey: localDateKey(startsAt),
            timeZone: tz,
            stageHistoryId: historyId,
            meetingInfo: ns.meeting ?? null,
          },
        });
      }
    }
  }

  // Extra completed earlier-in-December calendar events so the current month looks lived-in!
  const decEvents = [
    { dayOffset: -12, h: 14, m: 0, eh: 15, em: 0, title: "星河半导体 · 一面", desc: "数字 IC 验证工程师 · 腾讯会议", done: true },
    { dayOffset: -10, h: 19, m: 0, eh: 20, em: 30, title: "栖云云计算 · 笔试", desc: "云底座系统研发工程师 · 牛客", done: true },
    { dayOffset: -7, h: 10, m: 30, eh: 11, em: 30, title: "辰光医药 · 二面", desc: "医疗设备软件工程师 · 飞书会议", done: true },
    { dayOffset: -4, h: 16, m: 0, eh: 17, em: 0, title: "青禾智能 · HR 面", desc: "算法工程研发工程师 · 电话沟通", done: true },
    { dayOffset: -2, h: 14, m: 0, eh: 15, em: 0, title: "栖云云计算 · 二面", desc: "云底座系统研发工程师 · 飞书会议", done: true },
    { dayOffset: 7, h: 15, m: 0, eh: 15, em: 45, title: "清澜新材料 · 网申截止提醒", desc: "仿真测试工程师 · 记得提前提交", done: false },
  ];
  for (const ev of decEvents) {
    // Only keep events inside the current month so calendar view stays focused on 2026年12月.
    const startsAt = dayAt(now, ev.dayOffset, ev.h, ev.m);
    if (startsAt.getMonth() !== now.getMonth()) continue;
    await db.calendarEvent.create({
      data: {
        userId: USER_ID,
        title: ev.title,
        description: ev.desc,
        startsAt,
        endsAt: dayAt(now, ev.dayOffset, ev.eh, ev.em),
        allDay: false,
        dateKey: localDateKey(startsAt),
        timeZone: tz,
        meetingInfo: ev.desc,
        completedAt: ev.done ? dayAt(now, ev.dayOffset, ev.eh, ev.em) : null,
      },
    });
  }

  // 5. Personal tasks (scheduled later in the month so the countdown banner highlights the real next interview
  // and the compact empty PendingMailPanel keeps the full populated 2026年12月 calendar row in view!)
  await db.personalTask.create({
    data: {
      userId: USER_ID,
      applicationId: "app-xinghe",
      title: "整理星河半导体项目演示材料与覆盖率案例",
      dueDate: utcDay(now, 7),
    },
  });
  await db.personalTask.create({
    data: {
      userId: USER_ID,
      applicationId: "app-changgeng",
      title: "确认长庚医疗 Offer 签约截止时间与三方流程",
      dueDate: utcDay(now, 8),
    },
  });

  // 6. 小欧 AgentBrief (daily + weekly) for today so Dashboard right rail shines!
  await db.agentBrief.create({
    data: {
      userId: USER_ID,
      kind: "daily",
      period: localDateKey(now),
      content:
        "1. **明天 14:00** [星河半导体 · 二面](/applications/app-xinghe)：最要紧，今晚复盘 UVM 平台架构与断言覆盖率。\n2. **明天 19:00** [云杉科技 · 笔试](/applications/app-yunshan)：牛客在线编程，提前 15 分钟进场并复习 C 指针与链表。\n3. **跟进** [长庚医疗 · Offer](/applications/app-changgeng)：对比青禾智能的总包与通勤后再答复。",
      actions: [],
    },
  });
  await db.agentBrief.create({
    data: {
      userId: USER_ID,
      kind: "weekly",
      period: weeklyPeriod(now),
      content:
        "本周新推进 **4 场面试**、新增 **2 条投递**，目前秋招拿到 **2 个 Offer**，实习已接受 **1 个 Offer**。半导体与汽车电子方向进面率最高，下周建议优先补投清澜新材料与澄江电子。",
      actions: [],
    },
  });

  // 7. 小欧 AgentConversation (for agent.webp)
  await db.agentConversation.create({
    data: {
      userId: USER_ID,
      title: "帮我规划这周：先做什么、投哪些",
      messages: [
        {
          role: "user",
          content: "帮我规划这周：先做什么、投哪些、准备哪场面试",
        },
        {
          role: "assistant",
          content:
            "这周有 5 件关键安排，按紧迫程度排：\n\n1. **明天 14:00 星河半导体二面**：最优先。一面重点问了 UVM 与断言，二面多半深挖验证平台项目细节，今晚建议复盘覆盖率收敛与异常注入案例。\n2. **明天 19:00 云杉科技笔试**：牛客在线 90 分钟，提前 15 分钟进场，重点热身 C/C++ 指针、位运算和链表题。\n3. **后天 10:30 北辰汽车电子一面**：车规硬件岗，复习电源纹波、信号完整性与 CAN 总线。\n4. **3 天内完成远航新能源测评与青石机器人 AI 面**：建议周三晚上集中处理，避免打断白天复习。\n\n投递建议：候选池里 **澄江电子 · 芯片验证工程师**（匹配度 91）和 **清澜新材料 · 仿真测试工程师**（4 天内截止）都值得这周优先投出。",
          steps: [
            { id: "s1", tool: "list_upcoming", label: "读取接下来 7 天日程", status: "success", summary: "共找到 6 场面试/笔试/测评" },
            { id: "s2", tool: "list_applications", label: "汇总活跃投递进展", status: "success", summary: "进行中 16 条，待定 Offer 2 个" },
            { id: "s3", tool: "list_pool", label: "筛选高匹配候选岗位", status: "success", summary: "推荐澄江电子、清澜新材料" },
          ],
        },
      ],
      updatedAt: now,
    },
  });

  // 8. PostingSource + 24 fictional CampusPostings (for leads.webp)
  const source = await db.postingSource.create({
    data: {
      userId: USER_ID,
      url: "https://demo-sheet.example.invalid/2027-campus",
      name: "2027 届校招信息表（演示）",
      total: 24,
      lastSyncedAt: now,
      lastCheckedAt: now,
      firstSyncedAt: dayAt(now, -10),
    },
  });

  const postings = [
    ["澄江电子", "数字 IC 设计 / 验证 / 版图", "上海 / 杭州", "半导体", "2027届", "秋招", "硕士及以上", "无笔试", 0, 5],
    ["白塔云", "云原生研发 / Go / 后端", "苏州 / 南京", "云计算", "2027届", "秋招提前批", "本科及以上", "有笔试", 0, 6],
    ["若水汽车", "智驾感知 / 嵌入式 / 控制", "上海 / 成都", "汽车", "2027届", "秋招", "硕士及以上", "无笔试", 0, 9],
    ["晴川科技", "前端 / 全栈 / 测试开发", "深圳 / 广州", "软件服务", "2027届", "秋招", "本科及以上", "有笔试", -1, 4],
    ["望舒卫星", "射频 / 载荷系统 / FPGA", "北京 / 西安", "装备制造", "2027届", "人才计划", "硕士及以上", "无笔试", -1, 7],
    ["朝露医疗", "影像算法 / 嵌入式软件", "上海 / 深圳", "医药医疗", "2027届", "秋招", "硕士及以上", "有笔试", -1, 12],
    ["清澜新材料", "仿真测试 / 工艺数据研发", "苏州 / 无锡", "新材料", "2027届", "秋招补录", "本科及以上", "无笔试", -2, 4],
    ["星河半导体", "模拟 IC / DFT / 封装测试", "上海 / 深圳", "半导体", "2027届", "秋招", "硕士及以上", "有笔试", -2, 6],
    ["云杉科技", "RTOS / BSP / 系统架构", "杭州 / 深圳", "软件服务", "2027届", "暑期实习", "本科及以上", "有笔试", -2, 14],
    ["北辰汽车电子", "BMS / 电源硬件 / 测试", "苏州 / 合肥", "汽车", "2027届", "秋招", "本科及以上", "无笔试", -3, 10],
    ["栖云云计算", "分布式存储 / 网络研发", "杭州 / 北京", "云计算", "2027届", "实习", "本科及以上", "有笔试", -3, 16],
    ["远航新能源", "电控软件 / 电池建模", "宁德 / 上海", "新能源", "2027届", "秋招", "硕士及以上", "有笔试", -4, 7],
    ["青石机器人", "SLAM / 运动控制 / 嵌入式", "深圳 / 苏州", "机器人", "2027届", "秋招提前批", "硕士及以上", "无笔试", -4, 15],
    ["辰光医药", "生信分析 / 数据平台", "上海 / 南京", "医药医疗", "2027届", "秋招", "硕士及以上", "无笔试", -5, 19],
    ["瀚海通信", "5G 基带 / 协议栈 / 天线", "深圳 / 西安", "通信", "2027届", "秋招", "硕士及以上", "有笔试", -5, 5],
    ["蓝湾半导体", "MCU 应用 / FAE / 验证", "无锡 / 苏州", "半导体", "2027届", "实习", "本科及以上", "无笔试", -6, 18],
    ["明川机器人", "机械电子 / 驱动固件", "杭州 / 武汉", "机器人", "2027届", "秋招", "本科及以上", "有笔试", -6, 22],
    ["松溪新能源", "光伏逆变 / 电力电子", "南京 / 苏州", "新能源", "2027届", "秋招", "本科及以上", "有笔试", -7, 25],
    ["雪松科技", "音视频 / 客户端 / C++", "上海 / 广州", "软件服务", "2027届", "暑期实习", "本科及以上", "有笔试", -7, 13],
    ["极光传感", "MEMS / 信号处理 / 硬件", "上海 / 苏州", "智能硬件", "2027届", "秋招", "硕士及以上", "无笔试", -8, 11],
    ["深蓝微电子", "高速接口 / 验证 / 脚本", "上海 / 北京", "半导体", "2027届", "秋招", "硕士及以上", "有笔试", -8, 20],
    ["银杏电子", "射频硬件 / 结构 / 热设计", "深圳 / 东莞", "消费电子", "2027届", "秋招", "本科及以上", "无笔试", -9, 28],
    ["青禾智能", "推理加速 / CUDA / 编译", "杭州 / 上海", "互联网", "2027届", "人才计划", "硕士及以上", "无笔试", -9, 6],
    ["长庚医疗", "医疗仪器固件 / 上位机", "北京 / 上海", "医药医疗", "2027届", "秋招", "本科及以上", "有笔试", -10, 17],
  ];
  for (let i = 0; i < postings.length; i++) {
    const [company, roles, cities, industry, cohort, kind, degree, writtenTest, startOff, deadOff] = postings[i];
    await db.campusPosting.create({
      data: {
        userId: USER_ID,
        sourceId: source.id,
        externalId: `demo-row-${i + 1}`,
        company,
        roles,
        cities,
        industry,
        cohort,
        kind,
        degree,
        writtenTest,
        applyUrl: `https://campus.demo-${i + 1}.example.invalid/apply`,
        startDate: utcDay(now, startOff),
        deadline: utcDay(now, deadOff),
        firstSeenAt: i < 3 ? dayAt(now, 0, 8, 30) : dayAt(now, startOff, 9, 0),
        positionId: i === 6 ? "pos-qinglan" : i === 0 ? "pos-chengjiang" : null,
      },
    });
  }

  // 9. SkillGapAnalysis for default resume (exact SkillGapAnalysis schema!)
  await db.skillGapAnalysis.create({
    data: {
      userId: USER_ID,
      resumeVersionId: "res-ic",
      result: {
        summary: "默认简历在 SystemVerilog / UVM / Verilog 验证主线匹配度高，可补充低功耗 UPF 与 AXI 协议调试指标。",
        skills: [
          { skill: "SystemVerilog / UVM", mentionCount: 11, resumeEvidence: "strong", interviewSignal: "星河半导体一面重点考察断言与覆盖率", note: "核心匹配项" },
          { skill: "AXI / AHB 总线协议", mentionCount: 7, resumeEvidence: "some", interviewSignal: "", note: "建议写明具体吞吐与调试案例" },
          { skill: "UPF 低功耗验证", mentionCount: 4, resumeEvidence: "none", interviewSignal: "", note: "多家半导体 JD 提及，可提前了解" },
        ],
      },
    },
  });

  // 10. ResumeComparisonSummary (clean narrative on /insights)
  await db.resumeComparisonSummary.create({
    data: {
      userId: USER_ID,
      narrative: "「数字IC与验证」版进面率更高，适合继续投递半导体与车规电子；「嵌入式软件」版在工业与医疗设备方向拿到 2 个 Offer。",
    },
  });
}

async function waitForServer(origin, maxAttempts = 120) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`${origin}/dashboard`, { redirect: "manual" });
      if (res.status >= 200 && res.status < 400) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Next.js server did not become ready in time");
}

async function saveWebp(pngBuffer, outPath, quality = 86) {
  const buf = await sharp(pngBuffer)
    .resize(VIEWPORT.width * DEVICE_SCALE, VIEWPORT.height * DEVICE_SCALE, { fit: "cover" })
    .webp({ quality, effort: 6, smartSubsample: true })
    .toBuffer();
  fs.writeFileSync(outPath, buf);
  return buf.length;
}

/**
 * Sets up a clean mock window.desktopBridge so the REAL v4.10.1 /browser React
 * shell renders its TabStrip, Omnibox, 一键填写 button, toolbar & Infobar, while
 * an isolated same-origin iframe displays a fictional filled job-application form
 * positioned precisely inside the bounds reported via bridge.setBounds(bounds).
 */
function installMockBrowserBridgeScript() {
  const FORM_CSS = `
  * { box-sizing: border-box; }
  :host {
    display: block;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    background: linear-gradient(180deg, #f3f6fb 0%, #edf1f8 100%);
    color: #161822;
    overflow: hidden;
    border-radius: 0 0 12px 12px;
  }
  .page {
    padding: 28px 42px 32px;
    max-width: 1120px;
    margin: 0 auto;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 18px;
    padding: 0 4px;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo {
    width: 38px; height: 38px; border-radius: 11px;
    background: linear-gradient(135deg, #2563eb 0%, #38bdf8 100%);
    box-shadow: 0 8px 18px -6px rgba(37, 99, 235, 0.5);
    display: grid; place-items: center;
    color: #fff; font-weight: 700; font-size: 17px;
  }
  .brand-name { font-size: 19px; font-weight: 700; letter-spacing: -0.01em; color: #0f172a; }
  .brand-sub { font-size: 12.5px; color: #5c6375; margin-top: 2px; }
  .step-pill {
    font-size: 12px; font-weight: 600; color: #4338ca;
    background: rgba(79, 70, 229, 0.09);
    border: 1px solid rgba(79, 70, 229, 0.18);
    padding: 5px 13px; border-radius: 999px;
  }
  .card {
    background: rgba(255, 255, 255, 0.96);
    border: 1px solid rgba(20, 24, 40, 0.08);
    border-radius: 18px;
    box-shadow: 0 18px 40px -24px rgba(15, 23, 42, 0.25);
    padding: 26px 34px 28px;
  }
  .section { margin-bottom: 22px; }
  .section:last-of-type { margin-bottom: 0; }
  .sec-title {
    display: flex; align-items: center; gap: 9px;
    font-size: 15px; font-weight: 700; color: #181c2c;
    margin: 0 0 14px;
  }
  .sec-title::before {
    content: ""; width: 4px; height: 15px; border-radius: 99px;
    background: linear-gradient(180deg, #2563eb, #7c3aed);
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px 34px;
  }
  .field {
    display: grid;
    grid-template-columns: 92px 1fr;
    align-items: center;
    gap: 12px;
  }
  .label { text-align: right; font-size: 13px; color: #4b5266; font-weight: 500; }
  .req { color: #e11d48; margin-left: 2px; }
  .input-box {
    height: 41px;
    border-radius: 9px;
    border: 2px solid #7c3aed;
    box-shadow: 0 0 0 3px rgba(124, 58, 237, 0.11);
    background: #ffffff;
    padding: 0 13px;
    display: flex; align-items: center; justify-content: space-between;
    font-size: 13.5px; color: #111827; font-weight: 500;
  }
  .tag {
    font-size: 10.5px; font-weight: 600; color: #6d28d9;
    background: #f5f3ff; padding: 2px 7px; border-radius: 5px;
  }
  .file-row {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: 92px 1fr;
    align-items: center;
    gap: 12px;
  }
  .file-pill {
    height: 42px;
    border-radius: 9px;
    border: 2px solid #7c3aed;
    box-shadow: 0 0 0 3px rgba(124, 58, 237, 0.11);
    background: #faf5ff;
    padding: 0 14px;
    display: flex; align-items: center; justify-content: space-between;
    font-size: 13.5px; color: #3b0764; font-weight: 500;
  }
  .file-ok {
    font-size: 11.5px; color: #047857; background: #d1fae5;
    padding: 2px 9px; border-radius: 999px; font-weight: 600;
  }
  .footer-bar {
    display: flex; justify-content: space-between; align-items: center;
    margin-top: 22px; padding-top: 16px;
    border-top: 1px solid rgba(20, 24, 40, 0.07);
    font-size: 12.5px; color: #64748b;
  }
  .btns { display: flex; gap: 10px; }
  .btn-sec {
    padding: 8px 18px; border-radius: 9px; border: 1px solid #d1d5db;
    background: #fff; color: #374151; font-size: 13px; font-weight: 500;
  }
  .btn-pri {
    padding: 8px 22px; border-radius: 9px;
    background: linear-gradient(135deg, #2563eb, #4f46e5);
    color: #fff; font-size: 13px; font-weight: 600;
    box-shadow: 0 8px 18px -8px rgba(37, 99, 235, 0.65);
  }`;

  const FORM_BODY = `
  <div class="page">
    <div class="header">
      <div class="brand">
        <div class="logo">若</div>
        <div>
          <div class="brand-name">若水汽车电子</div>
          <div class="brand-sub">嵌入式软件与智驾控制工程师 · 上海 / 杭州</div>
        </div>
      </div>
      <span class="step-pill">2027 届校园招聘 · 简历填写</span>
    </div>

    <div class="card">
      <div class="section">
        <h2 class="sec-title">基本信息</h2>
        <div class="grid">
          <div class="field"><div class="label">姓名<span class="req">*</span></div><div class="input-box"><span>陈小舟</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">手机号<span class="req">*</span></div><div class="input-box"><span>13800001234</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">邮箱<span class="req">*</span></div><div class="input-box"><span>xiaozhou@example.invalid</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">期望工作地<span class="req">*</span></div><div class="input-box"><span>上海</span><span class="tag">资料库</span></div></div>
        </div>
      </div>

      <div class="section">
        <h2 class="sec-title">教育经历</h2>
        <div class="grid">
          <div class="field"><div class="label">学校名称<span class="req">*</span></div><div class="input-box"><span>江海大学</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">专业名称<span class="req">*</span></div><div class="input-box"><span>电子信息工程</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">学历<span class="req">*</span></div><div class="input-box"><span>硕士</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">入学时间<span class="req">*</span></div><div class="input-box"><span>2024-09</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">毕业时间<span class="req">*</span></div><div class="input-box"><span>2027-06</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">GPA / 成绩</div><div class="input-box"><span>3.82 / 4.0</span><span class="tag">资料库</span></div></div>
        </div>
      </div>

      <div class="section">
        <h2 class="sec-title">实习经历</h2>
        <div class="grid">
          <div class="field"><div class="label">单位名称<span class="req">*</span></div><div class="input-box"><span>云岫科技</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">职位名称<span class="req">*</span></div><div class="input-box"><span>嵌入式开发实习生</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">开始时间<span class="req">*</span></div><div class="input-box"><span>2025-07</span><span class="tag">资料库</span></div></div>
          <div class="field"><div class="label">结束时间<span class="req">*</span></div><div class="input-box"><span>2025-10</span><span class="tag">资料库</span></div></div>
          <div class="file-row">
            <div class="label">简历附件<span class="req">*</span></div>
            <div class="file-pill"><span>陈小舟_数字IC与验证_2027.pdf</span><span class="file-ok">已自动上传</span></div>
          </div>
        </div>
      </div>

      <div class="footer-bar">
        <span>本地演示表单 · 停在提交前，核对无误后再手动提交</span>
        <div class="btns">
          <span class="btn-sec">暂存草稿</span>
          <span class="btn-pri">提交申请</span>
        </div>
      </div>
    </div>
  </div>`;

  const tabUrl = "https://campus.ruoshui-auto.example/2027/apply";
  const tabsState = {
    activeId: 1,
    tabs: [
      {
        id: 1,
        url: tabUrl,
        title: "若水汽车电子 · 2027 届校园招聘",
        loading: false,
        canGoBack: true,
        canGoForward: false,
        zoomFactor: 1,
        fillState: {
          status: "ready",
          filled: 17,
          manual: 0,
          uploaded: 1,
          uploadedNames: ["陈小舟_数字IC与验证_2027.pdf"],
          message: "已填 17 项，简历已自动上传",
          updatedAt: Date.now(),
        },
        lastStatus: {
          tabId: 1,
          phase: "done",
          message: "已填 17 项 · 保留原有 0 项 · 待手填 0 项。提交前请核对网页上的紫色框。",
          summary: {
            filled: 17,
            totalFillable: 17,
            manual: 0,
            deliberate: 0,
            preserved: 0,
            excluded: 0,
            uploaded: 1,
            uploadedAttachments: ["陈小舟_数字IC与验证_2027.pdf"],
          },
        },
      },
      {
        id: 2,
        url: "https://careers.baita-cloud.example/campus",
        title: "白塔云 · 研发校招",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        zoomFactor: 1,
      },
    ],
  };

  const noopUnsub = () => () => {};
  let overlay = null;
  let lastBounds = null;

  function placeOverlay(bounds) {
    lastBounds = bounds;
    if (!bounds || !bounds.width || !bounds.height) {
      if (overlay) overlay.style.display = "none";
      return;
    }
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "demo-embedded-page";
      const shadow = overlay.attachShadow({ mode: "open" });
      shadow.innerHTML = `<style>${FORM_CSS}</style>${FORM_BODY}`;
      overlay.style.position = "fixed";
      overlay.style.zIndex = "30";
      overlay.style.pointerEvents = "none";
      document.body.appendChild(overlay);
    }
    overlay.style.display = "block";
    overlay.style.left = `${Math.round(bounds.x)}px`;
    overlay.style.top = `${Math.round(bounds.y)}px`;
    overlay.style.width = `${Math.round(bounds.width)}px`;
    overlay.style.height = `${Math.round(bounds.height)}px`;
  }

  window.__demoGetBounds = () => lastBounds;
  window.desktopBridge = {
    getTabs: async () => tabsState,
    onTabs: (cb) => {
      queueMicrotask(() => cb(tabsState));
      return () => {};
    },
    onAutofillStatus: (cb) => {
      queueMicrotask(() => cb(tabsState.tabs[0].lastStatus));
      return () => {};
    },
    onAutopilotState: noopUnsub,
    onDownload: noopUnsub,
    onFindResult: noopUnsub,
    onFormDetected: noopUnsub,
    onInspectorAction: noopUnsub,
    onOtpState: noopUnsub,
    onPageProblem: noopUnsub,
    onShortcut: noopUnsub,
    onApplicationSubmitted: noopUnsub,
    setBounds: async (bounds) => {
      placeOverlay(bounds);
    },
    getSavedBatchQueue: async () => [],
    getLastSession: async () => [],
    autopilotState: async () => null,
    otpState: async () => null,
    history: async () => [],
    switchTab: async () => {},
    newTab: async () => ({ tabId: 3 }),
    closeTab: async () => {},
    navigate: async () => {},
    openUrl: async () => ({ tabId: 1 }),
    back: async () => {},
    forward: async () => {},
    reload: async () => {},
    stop: async () => {},
    zoomIn: async () => {},
    zoomOut: async () => {},
    zoomReset: async () => {},
    bindPosition: async () => {},
    autofill: async () => {},
    cancelAutofill: async () => {},
    undoAutofill: async () => {},
    clearMarks: async () => {},
    dismissForm: async () => {},
    dismissLastSession: async () => {},
    copyText: async () => {},
    copyUrl: async () => {},
    openExternal: async () => {},
    previewFrame: async () => null,
    capturePage: async () => null,
    screenshot: async () => null,
    applicationSnapshot: async () => null,
    applicationRecorded: async () => {},
    batchNextReady: async () => {},
    clearHistory: async () => {},
    clearSiteData: async () => {},
    showDownload: async () => {},
    showTabMenu: async () => {},
    tabPin: async () => {},
    tabReopenClosed: async () => {},
    restoreSession: async () => {},
    saveCorrections: async () => {},
    find: async () => {},
    findStop: async () => {},
    fillField: async () => {},
    fillFields: async () => {},
    fillOtp: async () => {},
    focusField: async () => {},
    locateUnfilled: async () => {},
    pickRegion: async () => null,
    exportFormStructure: async () => null,
    captureSample: async () => null,
    autopilotStart: async () => {},
    autopilotStop: async () => {},
    autopilotResume: async () => {},
    autopilotConfirm: async () => {},
    autopilotValidate: async () => null,
    autopilotRepair: async () => null,
    autopilotLocate: async () => null,
  };
}

async function preparePage(page, theme = "light") {
  await page.setViewportSize(VIEWPORT);
  // Block non-local requests so demo capture is strictly offline & deterministic.
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:") || url.startsWith("data:") || url.startsWith("blob:") || url === "about:blank") {
      return route.continue();
    }
    return route.abort();
  });
  await page.addInitScript((mode) => {
    try {
      localStorage.setItem("careerplatform:theme-v3", "1");
      localStorage.setItem("careerplatform:theme-style", "compass");
      localStorage.setItem("careerplatform:theme-palette", "compass");
      localStorage.setItem("careerplatform:theme-pack", "compass-v4");
      localStorage.setItem("careerplatform:theme-glass", "soft");
      localStorage.setItem("careerplatform:theme-module-ambience", "on");
      localStorage.setItem("careerplatform:theme-mode", mode);
      localStorage.setItem("careerplatform.applications.view", "board");
      localStorage.setItem("careerplatform.recruitmentTrack", "all");
    } catch {}
  }, theme);
}

async function settlePage(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts?.ready);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 450)))
      )
  );
}

async function main() {
  if (!fs.existsSync(RUNTIME_SERVER)) {
    throw new Error(`Missing runtime server at ${RUNTIME_SERVER}. Run packaging-prepare.cjs first.`);
  }
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const root = fs.mkdtempSync(path.join(TEMP_BASE, "run-"));
  const databaseFile = path.join(root, "demo.db");
  const uploadsDir = path.join(root, "uploads");
  const now = new Date();

  let server;
  let browser;
  let db;
  let serverLog = "";

  try {
    applyMigrations(databaseFile);
    db = new PrismaClient({
      datasources: { db: { url: `file:${databaseFile.replaceAll("\\", "/")}` } },
    });
    await seedFictionalData(db, uploadsDir, now);
    console.log("Seeded fictional demo database:", databaseFile);

    const port = await getFreePort();
    const origin = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, [RUNTIME_SERVER], {
      cwd: path.dirname(RUNTIME_SERVER),
      windowsHide: true,
      env: buildSafeEnv(databaseFile, uploadsDir, origin, port),
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout.on("data", (buf) => (serverLog += buf));
    server.stderr.on("data", (buf) => (serverLog += buf));

    await waitForServer(origin);
    console.log("Isolated demo server ready on", origin);

    browser = await chromium.launch({ headless: true });

    const results = [];
    async function capture(name, urlPath, opts = {}) {
      const ctx = await browser.newContext({
        viewport: VIEWPORT,
        deviceScaleFactor: DEVICE_SCALE,
        colorScheme: opts.theme === "dark" ? "dark" : "light",
        locale: "zh-CN",
        timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(20000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await preparePage(page, opts.theme || "light");
      if (opts.beforeNavigate) await opts.beforeNavigate(page);
      await page.goto(`${origin}${urlPath}`, { waitUntil: "domcontentloaded" });
      await settlePage(page);
      if (opts.afterLoad) await opts.afterLoad(page);
      await settlePage(page);

      const pngPath = path.join(root, `${name}.png`);
      const pngBuffer = await page.screenshot({ path: pngPath, fullPage: false, animations: "disabled" });
      const outPath = path.join(OUT_DIR, `${name}.webp`);
      const bytes = await saveWebp(pngBuffer, outPath, opts.quality ?? 86);
      results.push({ name: `${name}.webp`, bytes, errors });
      console.log(`Captured ${name}.webp (${Math.round(bytes / 1024)} KB)${errors.length ? ` [pageerrors: ${errors.length}]` : ""}`);
      if (errors.length) console.error(`  errors for ${name}:`, errors);
      await ctx.close();
    }

    // 1. hero.webp — Dashboard light mode
    await capture("hero", "/dashboard", { theme: "light", quality: 84 });

    // 2. calendar.webp — Calendar populated in current month (2026年12月)
    await capture("calendar", "/calendar", { theme: "light", quality: 84 });

    // 3. board.webp — Applications Kanban board populated across stages
    await capture("board", "/applications", {
      theme: "light",
      quality: 84,
      afterLoad: async (page) => {
        const boardBtn = page.getByRole("button", { name: "看板" });
        if (await boardBtn.isVisible().catch(() => false)) {
          const pressed = await boardBtn.getAttribute("aria-pressed");
          if (pressed !== "true") await boardBtn.click();
        }
      },
    });

    // 4. funnel.webp — Insights scrolled cleanly so FunnelCard & `按行业` + `按城市` are populated & prominent
    await capture("funnel", "/insights", {
      theme: "light",
      quality: 84,
      afterLoad: async (page) => {
        const metrics = await page.evaluate(() => {
          const findHeading = (text) => {
            const els = Array.from(document.querySelectorAll("h1,h2,h3,div,span"));
            return els.find((el) => el.childElementCount === 0 && el.textContent?.trim() === text);
          };
          const funnel = findHeading("阶段覆盖")?.getBoundingClientRect();
          const industry = findHeading("按行业")?.getBoundingClientRect();
          const bodyScrollH = document.documentElement.scrollHeight;
          const main = document.querySelector("main");
          return {
            bodyScrollH,
            mainScrollH: main?.scrollHeight ?? 0,
            funnelTop: funnel ? funnel.top + window.scrollY : null,
            industryTop: industry ? industry.top + window.scrollY : null,
          };
        });
        console.log("Insights layout metrics:", metrics);
        // Scroll so `阶段覆盖` sits near the top and `按行业` / `按城市` are visible below!
        if (metrics.industryTop != null) {
          const scrollTarget =
            metrics.funnelTop != null && metrics.industryTop - metrics.funnelTop < 760
              ? Math.max(0, metrics.funnelTop - 24)
              : Math.max(0, metrics.industryTop - 280);
          await page.evaluate((y) => window.scrollTo(0, y), scrollTarget);
        }
        // Check if scrolling puts funnel+industry nicely or if we should scroll directly to 按行业.
        console.log("Insights scrollY after scroll:", await page.evaluate(() => window.scrollY));
      },
    });

    // 5. app.webp — Built-in browser chrome (v4.10.1 real shell) + fictional autofilled form
    await capture("app", "/browser", {
      theme: "light",
      quality: 86,
      beforeNavigate: async (page) => {
        await page.addInitScript(installMockBrowserBridgeScript);
      },
      afterLoad: async (page) => {
        await page.waitForSelector("#demo-embedded-page", { timeout: 10000 });
        const b = await page.evaluate(() => ({
          bounds: window.__demoGetBounds?.(),
          el: document.getElementById("demo-embedded-page")?.getBoundingClientRect()?.toJSON(),
        }));
        console.log("App overlay geometry:", b);
      },
    });

    // 6. dark.webp — Dark mode dashboard soft-glass showcase
    await capture("dark", "/dashboard", {
      theme: "dark",
      quality: 84,
      afterLoad: async (page) => {
        await page.evaluate(() => {
          document.documentElement.classList.add("dark");
        });
      },
    });

    // 7. agent.webp — 小欧 assistant drawer open with fictional Q&A conversation
    await capture("agent", "/dashboard", {
      theme: "light",
      quality: 84,
      afterLoad: async (page) => {
        const trigger = page.getByRole("button", { name: "打开小欧" });
        await trigger.waitFor({ state: "visible" });
        await trigger.click();
        await page.getByText("这周有 5 件关键安排").waitFor({ state: "visible", timeout: 10000 });
      },
    });

    // 8. leads.webp — Leads / subscribed campus postings feed populated with 24 fictional rows
    await capture("leads", "/leads?view=postings", { theme: "light", quality: 84 });

    console.log("\nSummary:");
    for (const r of results) {
      const meta = await sharp(path.join(OUT_DIR, r.name)).metadata();
      console.log(`  ${r.name}: ${meta.width}x${meta.height} ${meta.format}, ${Math.round(r.bytes / 1024)} KB`);
    }
  } catch (err) {
    if (serverLog) console.error("Server log tail:\n", serverLog.slice(-2500));
    throw err;
  } finally {
    await browser?.close().catch(() => {});
    if (server && !server.killed) {
      server.kill("SIGTERM");
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try { server.kill("SIGKILL"); } catch {}
          resolve();
        }, 3000);
        server.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    await db?.$disconnect().catch(() => {});
    if (!KEEP_TEMP) {
      fs.rmSync(root, { recursive: true, force: true });
      // Remove parent dir if now empty
      try {
        if (fs.existsSync(TEMP_BASE) && fs.readdirSync(TEMP_BASE).length === 0) {
          fs.rmdirSync(TEMP_BASE);
        }
      } catch {}
    } else {
      console.log("Kept temp dir:", root);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
