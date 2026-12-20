"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Copy, Plus, Sparkles, Trash2, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AiProgress } from "@/components/ui/ai-progress";
import { extractApplicationProfile, updateApplicationProfile } from "@/lib/actions/account";
import {
  EXTRA_FIELDS,
  PERSONAL_FIELDS,
  SOCIAL_FIELDS,
  type ApplicationProfile,
  type EducationRow,
  type ExperienceRow,
  type ProjectRow,
  type AwardRow,
  type CampusRow,
  type SkillRow,
  type LanguageRow,
  type PaperRow,
  type CertificationRow,
  type ProfileVariant,
} from "@/lib/application-profile";
import { mergeFactRows } from "@/lib/application-memory";

type ResumeOption = { id: string; name: string };

/** JSON with object keys sorted, so the same 资料 compares equal whatever the key order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, val: unknown) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(
          Object.keys(val as Record<string, unknown>)
            .sort()
            .map((k) => [k, (val as Record<string, unknown>)[k]])
        )
      : val
  );
}

let unsavedApplicationProfileEdits = false;

/**
 * True while the 网申资料 card on screen holds edits that are not saved yet.
 * The 填表资料体检 quick-fill writes the same 资料, so it waits until they are
 * saved or discarded instead of one silently overwriting the other.
 */
export function hasUnsavedApplicationProfileEdits(): boolean {
  return unsavedApplicationProfileEdits;
}

const emptyEducation: EducationRow = {
  school: "",
  major: "",
  department: "",
  degree: "",
  gpa: "",
  gpaScale: "",
  rank: "",
  majorCategory: "",
  studyMode: "",
  duration: "",
  degreeType: "",
  degreeStatus: "",
  isDirectPhd: "",
  isExchange: "",
  overseasDuration: "",
  campusZone: "",
  advisor: "",
  schoolCity: "",
  schoolRole: "",
  courses: "",
  start: "",
  end: "",
};
const emptyExperience: ExperienceRow = {
  company: "",
  role: "",
  department: "",
  location: "",
  industry: "",
  supervisor: "",
  salary: "",
  leaveReason: "",
  referenceName: "",
  referenceContact: "",
  assessment: "",
  start: "",
  end: "",
  description: "",
};
const emptyProject: ProjectRow = {
  name: "",
  role: "",
  start: "",
  end: "",
  description: "",
  responsibilities: "",
  outcome: "",
  link: "",
  teamSize: "",
};
const emptyAward: AwardRow = { name: "", issuer: "", level: "", date: "", description: "" };
const emptyCampus: CampusRow = { name: "", department: "", role: "", level: "", start: "", end: "", description: "" };
const emptySkill: SkillRow = { name: "", level: "", category: "", description: "" };
const emptyLanguage: LanguageRow = {
  name: "",
  language: "",
  score: "",
  date: "",
  proficiency: "",
  listeningSpeaking: "",
  readingWriting: "",
  certificateName: "",
};
const emptyPaper: PaperRow = {
  title: "",
  type: "",
  journal: "",
  academicLevel: "",
  patentNo: "",
  isFirstOrCorresponding: "",
  publishDate: "",
  authorOrder: "",
  summary: "",
};
const emptyCertification: CertificationRow = {
  name: "",
  category: "",
  issuer: "",
  date: "",
  expiryDate: "",
  score: "",
  number: "",
  description: "",
};

const PERSONAL_MORE_KEYS = new Set<string>([
  "nationality",
  "idIssueCountry",
  "postalCode",
  "landline",
  "homeAddress",
  "householdAddress",
  "homeCity",
  "gaokaoScore",
  "gaokaoTotal",
  "gaokaoRank",
  "certificateNo",
  "disciplineRecord",
  "legalRecord",
  "medicalHistory",
  "appliedBefore",
  "relativeInIndustry",
]);

const EXTRA_MORE_KEYS = new Set<string>([
  "acceptConvert",
  "roleTransfer",
  "needHukou",
  "expatriationWilling",
  "expatriationDuration",
  "expatriationRegions",
  "secondTargetRole",
  "secondTargetCity",
  "expectedIndustry",
  "expectedOccupation",
  "expectedSalaryMonthly",
  "expectedSalaryAnnual",
  "linkedin",
  "workAuthorization",
  "requiresSponsorship",
]);

const CORE_PERSONAL_FIELDS = PERSONAL_FIELDS.filter((f) => !PERSONAL_MORE_KEYS.has(f.key));
const MORE_PERSONAL_FIELDS = PERSONAL_FIELDS.filter((f) => PERSONAL_MORE_KEYS.has(f.key));
const CORE_EXTRA_FIELDS = EXTRA_FIELDS.filter((f) => !EXTRA_MORE_KEYS.has(f.key));
const MORE_EXTRA_FIELDS = EXTRA_FIELDS.filter((f) => EXTRA_MORE_KEYS.has(f.key));

/**
 * The 网申 facts the account profile above doesn't hold and the resume
 * doesn't carry reliably: education rows (专业/学历/GPA/起止 are asked on
 * every form and were previously guessed by AI from the resume each time),
 * experience and project rows, plus facts such as 政治面貌/籍贯/民族.
 * Read by /api/desktop-browser/profile for the keyword matcher.
 */
export function ApplicationProfileCard({
  initial,
  resumeVersions,
}: {
  initial: ApplicationProfile;
  resumeVersions: ResumeOption[];
}) {
  const [profile, setProfile] = useState<ApplicationProfile>(initial);
  const initialJson = stableJson(initial);
  const [seenInitialJson, setSeenInitialJson] = useState(initialJson);
  // The saved version this card last loaded or saved; edits are whatever differs from it.
  const [baseJson, setBaseJson] = useState(initialJson);
  const [remoteChanged, setRemoteChanged] = useState(false);
  const profileJson = useMemo(() => stableJson(profile), [profile]);
  const dirty = profileJson !== baseJson;
  if (initialJson !== seenInitialJson) {
    setSeenInitialJson(initialJson);
    if (!dirty || profileJson === initialJson) {
      // Nothing unsaved here: show the newest saved 资料 (e.g. after a 体检 quick-fill).
      if (profileJson !== initialJson) setProfile(initial);
      setBaseJson(initialJson);
      setRemoteChanged(false);
    } else if (initialJson !== baseJson) {
      // Saved elsewhere while this card has unsaved edits: keep them, but say so.
      setRemoteChanged(true);
    }
  }

  useEffect(() => {
    unsavedApplicationProfileEdits = dirty;
    return () => {
      unsavedApplicationProfileEdits = false;
    };
  }, [dirty]);

  function discardEdits() {
    setProfile(initial);
    setBaseJson(initialJson);
    setSeenInitialJson(initialJson);
    setRemoteChanged(false);
    toast.info("已放弃未保存的修改，显示的是最新保存的网申资料");
  }
  const [resumeId, setResumeId] = useState(resumeVersions[0]?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [extracting, setExtracting] = useState(false);

  // "default" = the base profile; otherwise the id of the 资料方案 being edited.
  // Education is shared; experiences/projects/extras belong to the active one.
  const [active, setActive] = useState("default");
  const activeVariant = profile.variants.find((v) => v.id === active) ?? null;
  type Directional = Pick<ApplicationProfile, "experiences" | "projects" | "extras">;
  const view: Directional = activeVariant ?? profile;
  const setView = (update: (current: Directional) => Directional) =>
    setProfile((p) => {
      const variant = p.variants.find((v) => v.id === active);
      if (!variant) return { ...p, ...update(p) };
      return { ...p, variants: p.variants.map((v) => (v.id === active ? { ...v, ...update(v) } : v)) };
    });

  const setEdu = (i: number, patch: Partial<EducationRow>) =>
    setProfile((p) => ({ ...p, education: p.education.map((e, j) => (j === i ? { ...e, ...patch } : e)) }));
  const setExp = (i: number, patch: Partial<ExperienceRow>) =>
    setView((v) => ({ ...v, experiences: v.experiences.map((e, j) => (j === i ? { ...e, ...patch } : e)) }));
  const setProject = (i: number, patch: Partial<ProjectRow>) =>
    setView((v) => ({ ...v, projects: v.projects.map((project, j) => (j === i ? { ...project, ...patch } : project)) }));

  function addVariant() {
    if (profile.variants.length >= 100) return void toast.error("最多 100 套方案");
    const source = activeVariant ?? profile;
    const variant: ProfileVariant = {
      id: `v${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`,
      name: `方案 ${profile.variants.length + 1}`,
      resumeVersionId: null,
      experiences: source.experiences.map((x) => ({ ...x })),
      projects: source.projects.map((x) => ({ ...x })),
      awards: activeVariant?.awards?.map((x) => ({ ...x })),
      campus: activeVariant?.campus?.map((x) => ({ ...x })),
      skills: activeVariant?.skills?.map((x) => ({ ...x })),
      languages: activeVariant?.languages?.map((x) => ({ ...x })),
      papers: activeVariant?.papers?.map((x) => ({ ...x })),
      certifications: activeVariant?.certifications?.map((x) => ({ ...x })),
      extras: { ...source.extras },
    };
    setProfile((p) => ({ ...p, variants: [...p.variants, variant] }));
    setActive(variant.id);
    toast.info("已复制当前资料为新方案，改名并调整后记得保存");
  }

  const setVariant = (patch: Partial<ProfileVariant>) =>
    setProfile((p) => ({ ...p, variants: p.variants.map((v) => (v.id === active ? { ...v, ...patch } : v)) }));

  function updateSection<K extends "awards" | "campus" | "skills" | "languages" | "papers" | "certifications">(
    key: K,
    updater: (current: NonNullable<ApplicationProfile[K]>) => NonNullable<ApplicationProfile[K]>
  ) {
    setProfile((p) => {
      if (activeVariant && activeVariant[key] !== undefined) {
        return {
          ...p,
          variants: p.variants.map((v) =>
            v.id === active ? { ...v, [key]: updater((v[key] ?? []) as NonNullable<ApplicationProfile[K]>) } : v
          ),
        };
      }
      return { ...p, [key]: updater((p[key] ?? []) as NonNullable<ApplicationProfile[K]>) };
    });
  }

  function listOf<K extends "awards" | "campus" | "skills" | "languages" | "papers" | "certifications">(key: K): { rows: NonNullable<ApplicationProfile[K]>; custom: boolean } {
    if (activeVariant && activeVariant[key] !== undefined) {
      return { rows: activeVariant[key] as NonNullable<ApplicationProfile[K]>, custom: true };
    }
    return { rows: (profile[key] ?? []) as NonNullable<ApplicationProfile[K]>, custom: false };
  }

  const awardsView = listOf("awards");
  const campusView = listOf("campus");
  const skillsView = listOf("skills");
  const languagesView = listOf("languages");
  const papersView = listOf("papers");
  const certificationsView = listOf("certifications");

  async function handleSave() {
    setSaving(true);
    try {
      const res = await updateApplicationProfile(profile);
      if (!res.ok) return void toast.error(res.message);
      setProfile(res.data);
      setBaseJson(stableJson(res.data));
      setRemoteChanged(false);
      toast.success("网申资料已保存");
    } finally {
      setSaving(false);
    }
  }

  async function handleExtract() {
    if (!resumeId || extracting) return;
    setExtracting(true);
    try {
      const res = await extractApplicationProfile(resumeId);
      if (!res.ok) return void toast.error(res.message);
      // Keep hand-typed rows when the resume does not contain that section.
      setProfile((p) => {
        const nextBase = {
          ...p,
          education: mergeFactRows("education", p.education, res.data.education, 10),
          awards: activeVariant?.awards !== undefined ? p.awards : mergeFactRows("award", p.awards, res.data.awards, 30),
          campus: activeVariant?.campus !== undefined ? (p.campus ?? []) : mergeFactRows("campus", p.campus ?? [], res.data.campus ?? [], 20),
          skills: activeVariant?.skills !== undefined ? (p.skills ?? []) : mergeFactRows("skill", p.skills ?? [], res.data.skills ?? [], 30),
          languages: activeVariant?.languages !== undefined ? (p.languages ?? []) : mergeFactRows("language", p.languages ?? [], res.data.languages ?? [], 10),
          papers: activeVariant?.papers !== undefined ? (p.papers ?? []) : mergeFactRows("paper", p.papers ?? [], res.data.papers ?? [], 30),
          certifications: activeVariant?.certifications !== undefined ? (p.certifications ?? []) : mergeFactRows("certification", p.certifications ?? [], res.data.certifications ?? [], 30),
        };
        if (!activeVariant) return nextBase;
        return {
          ...nextBase,
          variants: nextBase.variants.map((v) =>
            v.id !== active
              ? v
              : {
                  ...v,
                  awards: v.awards !== undefined ? mergeFactRows("award", v.awards, res.data.awards, 30) : undefined,
                  campus: v.campus !== undefined ? mergeFactRows("campus", v.campus, res.data.campus ?? [], 20) : undefined,
                  skills: v.skills !== undefined ? mergeFactRows("skill", v.skills, res.data.skills ?? [], 30) : undefined,
                  languages: v.languages !== undefined ? mergeFactRows("language", v.languages, res.data.languages ?? [], 10) : undefined,
                  papers: v.papers !== undefined ? mergeFactRows("paper", v.papers, res.data.papers ?? [], 30) : undefined,
                  certifications: v.certifications !== undefined ? mergeFactRows("certification", v.certifications, res.data.certifications ?? [], 30) : undefined,
                }
          ),
        };
      });
      setView((v) => ({
        experiences: mergeFactRows("experience", v.experiences, res.data.experiences, 20),
        projects: mergeFactRows("project", v.projects, res.data.projects, 20),
        extras: { ...res.data.extras, ...Object.fromEntries(Object.entries(v.extras).filter(([, value]) => value)) },
      }));
      toast.success("已从简历里提取，检查一下再保存");
    } finally {
      setExtracting(false);
    }
  }

  return (
    <Card id="application-profile" className="scroll-mt-6 md:col-span-2">
      <CardHeader>
        <CardTitle>网申资料</CardTitle>
        <p className="text-sm text-muted-foreground">
          学校、实习、项目、获奖和其他常问信息都可以在这里维护。一键填充优先使用这些事实，再补充经历记忆库。把最常使用的经历放在前面。
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-sm">资料方案：</span>
            {[{ id: "default", name: "默认资料" }, ...profile.variants].map((v) => (
              <Button key={v.id} type="button" size="sm" variant={active === v.id ? "secondary" : "ghost"} className="h-7" onClick={() => setActive(v.id)}>
                {v.name}
              </Button>
            ))}
            <Button type="button" size="sm" variant="ghost" className="h-7" onClick={addVariant} title="按不同求职方向保存不同的实习/项目顺序和常问字段">
              <Copy className="size-3.5" />
              复制为新方案
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            投不同方向（比如研发 / 产品 / 社招 / 校招）时，可建多套档案，各存一套实习/工作、项目顺序、期望岗位、自我评价与常问字段；获奖、校园、技能、语言成绩也可按需单独定制（不单独设置则默认共用）。教育经历所有方案共用。
          </p>
          {activeVariant && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="方案名称"><Input className="h-8 w-40" value={activeVariant.name} onChange={(ev) => setVariant({ name: ev.target.value })} /></Field>
              <Field label="绑定简历（可选）">
                <Select value={activeVariant.resumeVersionId || "none"} onValueChange={(v) => setVariant({ resumeVersionId: v && v !== "none" ? v : null })}>
                  <SelectTrigger className="h-8 w-48">
                    <SelectValue>{(value: string) => resumeVersions.find((r) => r.id === value)?.name ?? "不绑定"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">不绑定</SelectItem>
                    {resumeVersions.map((r) => (
                      <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 text-destructive"
                onClick={() => {
                  setProfile((p) => ({ ...p, variants: p.variants.filter((v) => v.id !== active) }));
                  setActive("default");
                }}
              >
                <Trash2 className="size-4" />
                删除此方案
              </Button>
            </div>
          )}
        </div>
        {resumeVersions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-3">
            <span className="text-sm">从简历自动提取：</span>
            <Select value={resumeId} onValueChange={(v) => v && setResumeId(v)}>
              <SelectTrigger className="h-9 w-48">
                <SelectValue>{(value: string) => resumeVersions.find((r) => r.id === value)?.name ?? "选简历"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {resumeVersions.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" size="sm" variant="secondary" disabled={extracting} onClick={handleExtract}>
              <Sparkles className="size-4" />
              {extracting ? "提取中…" : "提取"}
            </Button>
            <AiProgress active={extracting} expectedSeconds={20} stages={["正在读简历…", "正在整理教育/实习/项目经历…"]} className="w-full space-y-1.5" />
          </div>
        )}

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">教育经历{activeVariant ? "（所有方案共用）" : ""}</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => setProfile((p) => ({ ...p, education: [...p.education, { ...emptyEducation }] }))}>
              <Plus className="size-4" />
              加一段
            </Button>
          </div>
          {profile.education.length === 0 && <p className="text-xs text-muted-foreground">还没有——点「加一段」或从简历提取。</p>}
          {profile.education.map((e, i) => (
            <RecordShell key={i} className="sm:grid-cols-6" startOpen={!e.school && !e.major} summary={[e.school, e.major, e.degree, [e.start, e.end].filter(Boolean).join(" – ")].filter(Boolean).join(" · ")} onDelete={() => setProfile((p) => ({ ...p, education: p.education.filter((_, j) => j !== i) }))}>
              <Field label="学校" className="sm:col-span-2"><Input value={e.school} onChange={(ev) => setEdu(i, { school: ev.target.value })} /></Field>
              <Field label="专业" className="sm:col-span-2"><Input value={e.major} onChange={(ev) => setEdu(i, { major: ev.target.value })} /></Field>
              <Field label="院系 / 学院" className="sm:col-span-2"><Input value={e.department ?? ""} onChange={(ev) => setEdu(i, { department: ev.target.value })} placeholder="机械工程学院" /></Field>
              <Field label="学历"><Input value={e.degree} onChange={(ev) => setEdu(i, { degree: ev.target.value })} placeholder="硕士" /></Field>
              <Field label="GPA"><Input value={e.gpa} onChange={(ev) => setEdu(i, { gpa: ev.target.value })} placeholder="3.8/4.0" /></Field>
              <Field label="入学"><Input value={e.start} onChange={(ev) => setEdu(i, { start: ev.target.value })} placeholder="2025-08" /></Field>
              <Field label="毕业"><Input value={e.end} onChange={(ev) => setEdu(i, { end: ev.target.value })} placeholder="2027-06" /></Field>
              <MoreFields
                label="更多学历细节（排名 / 学制 / 学位 / 交换 / 课程）"
                className="sm:col-span-6 sm:grid-cols-3"
                filledCount={[e.gpaScale, e.rank, e.majorCategory, e.studyMode, e.duration, e.degreeType, e.degreeStatus, e.isDirectPhd, e.isExchange, e.overseasDuration, e.campusZone, e.advisor, e.schoolCity, e.schoolRole, e.courses].filter(Boolean).length}
              >
                <Field label="绩点满分制"><Input value={e.gpaScale ?? ""} onChange={(ev) => setEdu(i, { gpaScale: ev.target.value })} placeholder="4.0 / 5.0 / 100" /></Field>
                <Field label="成绩排名"><Input value={e.rank ?? ""} onChange={(ev) => setEdu(i, { rank: ev.target.value })} placeholder="前 10% / 5/120" /></Field>
                <Field label="专业类别 / 学科门类"><Input value={e.majorCategory ?? ""} onChange={(ev) => setEdu(i, { majorCategory: ev.target.value })} placeholder="工学 / 理学" /></Field>
                <Field label="学习方式"><Input value={e.studyMode ?? ""} onChange={(ev) => setEdu(i, { studyMode: ev.target.value })} placeholder="全日制 / 非全日制" /></Field>
                <Field label="学制"><Input value={e.duration ?? ""} onChange={(ev) => setEdu(i, { duration: ev.target.value })} placeholder="4年 / 3年" /></Field>
                <Field label="学位类型"><Input value={e.degreeType ?? ""} onChange={(ev) => setEdu(i, { degreeType: ev.target.value })} placeholder="学术型硕士 / 专业型硕士" /></Field>
                <Field label="学位状态"><Input value={e.degreeStatus ?? ""} onChange={(ev) => setEdu(i, { degreeStatus: ev.target.value })} placeholder="在读 / 已毕业" /></Field>
                <Field label="是否直博"><Input value={e.isDirectPhd ?? ""} onChange={(ev) => setEdu(i, { isDirectPhd: ev.target.value })} placeholder="否 / 是" /></Field>
                <Field label="是否交换生"><Input value={e.isExchange ?? ""} onChange={(ev) => setEdu(i, { isExchange: ev.target.value })} placeholder="否 / 是" /></Field>
                <Field label="海外经历时长"><Input value={e.overseasDuration ?? ""} onChange={(ev) => setEdu(i, { overseasDuration: ev.target.value })} placeholder="如 1学期" /></Field>
                <Field label="所在校区"><Input value={e.campusZone ?? ""} onChange={(ev) => setEdu(i, { campusZone: ev.target.value })} placeholder="九龙湖校区" /></Field>
                <Field label="学校所在城市"><Input value={e.schoolCity ?? ""} onChange={(ev) => setEdu(i, { schoolCity: ev.target.value })} placeholder="南京" /></Field>
                <Field label="导师姓名（仅本机）"><Input value={e.advisor ?? ""} onChange={(ev) => setEdu(i, { advisor: ev.target.value })} placeholder="不发给 AI" /></Field>
                <Field label="校内职务"><Input value={e.schoolRole ?? ""} onChange={(ev) => setEdu(i, { schoolRole: ev.target.value })} placeholder="班长 / 助教" /></Field>
                <Field label="主修课程" className="sm:col-span-3"><Textarea rows={2} value={e.courses ?? ""} onChange={(ev) => setEdu(i, { courses: ev.target.value })} placeholder="自动控制原理、机器人学……" /></Field>
              </MoreFields>
            </RecordShell>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">项目经历{activeVariant ? `（${activeVariant.name}）` : ""}</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => setView((v) => ({ ...v, projects: [...v.projects, { ...emptyProject }] }))}>
              <Plus className="size-4" />
              加一个项目
            </Button>
          </div>
          {view.projects.length === 0 && <p className="text-xs text-muted-foreground">还没有——可以手动添加，也可以从简历提取。</p>}
          {view.projects.map((project, i) => (
            <RecordShell key={i} className="sm:grid-cols-4" startOpen={!project.name} summary={[project.name, project.role, [project.start, project.end].filter(Boolean).join(" – ")].filter(Boolean).join(" · ")} onDelete={() => setView((v) => ({ ...v, projects: v.projects.filter((_, j) => j !== i) }))}>
              <Field label="项目名称" className="sm:col-span-2"><Input value={project.name} onChange={(ev) => setProject(i, { name: ev.target.value })} /></Field>
              <Field label="我的角色" className="sm:col-span-2"><Input value={project.role} onChange={(ev) => setProject(i, { role: ev.target.value })} placeholder="项目负责人 / 核心成员" /></Field>
              <Field label="开始"><Input value={project.start} onChange={(ev) => setProject(i, { start: ev.target.value })} placeholder="2025-06" /></Field>
              <Field label="结束"><Input value={project.end} onChange={(ev) => setProject(i, { end: ev.target.value })} placeholder="2025-09" /></Field>
              <Field label="项目链接（网申要填时用，没有就留空）" className="sm:col-span-3"><Input value={project.link ?? ""} onChange={(ev) => setProject(i, { link: ev.target.value })} placeholder="https://github.com/…" /></Field>
              <Field label="参加人数（有的网申要填）" className="sm:col-span-1"><Input value={project.teamSize ?? ""} onChange={(ev) => setProject(i, { teamSize: ev.target.value })} placeholder="4" /></Field>
              <Field label="项目描述" className="sm:col-span-4"><Textarea rows={2} value={project.description} onChange={(ev) => setProject(i, { description: ev.target.value })} placeholder="项目背景、目标、做了什么" /></Field>
              <Field label="个人职责与成果" className="sm:col-span-4"><Textarea rows={3} value={project.responsibilities} onChange={(ev) => setProject(i, { responsibilities: ev.target.value })} placeholder="你具体负责什么，取得了什么结果" /></Field>
              <Field label="项目成果（可选，单独成栏时用）" className="sm:col-span-4"><Textarea rows={2} value={project.outcome ?? ""} onChange={(ev) => setProject(i, { outcome: ev.target.value })} placeholder="可量化指标、获奖、论文或落地效果" /></Field>
            </RecordShell>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">实习 / 工作经历{activeVariant ? `（${activeVariant.name}）` : ""}</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => setView((v) => ({ ...v, experiences: [...v.experiences, { ...emptyExperience }] }))}>
              <Plus className="size-4" />
              加一段
            </Button>
          </div>
          {view.experiences.length === 0 && <p className="text-xs text-muted-foreground">还没有。</p>}
          {view.experiences.map((x, i) => (
            <RecordShell key={i} className="sm:grid-cols-4" startOpen={!x.company} summary={[x.company, x.role, [x.start, x.end].filter(Boolean).join(" – ")].filter(Boolean).join(" · ")} onDelete={() => setView((v) => ({ ...v, experiences: v.experiences.filter((_, j) => j !== i) }))}>
              <Field label="单位" className="sm:col-span-2"><Input value={x.company} onChange={(ev) => setExp(i, { company: ev.target.value })} /></Field>
              <Field label="部门"><Input value={x.department ?? ""} onChange={(ev) => setExp(i, { department: ev.target.value })} placeholder="研发中心" /></Field>
              <Field label="职位"><Input value={x.role} onChange={(ev) => setExp(i, { role: ev.target.value })} /></Field>
              <Field label="开始"><Input value={x.start} onChange={(ev) => setExp(i, { start: ev.target.value })} placeholder="2025-06" /></Field>
              <Field label="结束"><Input value={x.end} onChange={(ev) => setExp(i, { end: ev.target.value })} placeholder="2025-09" /></Field>
              <Field label="做了什么" className="sm:col-span-4"><Textarea rows={2} value={x.description} onChange={(ev) => setExp(i, { description: ev.target.value })} /></Field>
              <MoreFields
                label="更多经历细节（地点 / 行业 / 汇报 / 薪资 / 证明人 / 评价）"
                className="sm:col-span-4 sm:grid-cols-3"
                filledCount={[x.location, x.industry, x.supervisor, x.salary, x.leaveReason, x.referenceName, x.referenceContact, x.assessment].filter(Boolean).length}
              >
                <Field label="工作地点"><Input value={x.location ?? ""} onChange={(ev) => setExp(i, { location: ev.target.value })} placeholder="上海" /></Field>
                <Field label="所属行业"><Input value={x.industry ?? ""} onChange={(ev) => setExp(i, { industry: ev.target.value })} placeholder="互联网 / 智能制造" /></Field>
                <Field label="离职原因"><Input value={x.leaveReason ?? ""} onChange={(ev) => setExp(i, { leaveReason: ev.target.value })} placeholder="实习结束 / 寻求更好发展" /></Field>
                <Field label="汇报对象（仅本机）"><Input value={x.supervisor ?? ""} onChange={(ev) => setExp(i, { supervisor: ev.target.value })} placeholder="不发给 AI" /></Field>
                <Field label="薪资（仅本机）"><Input value={x.salary ?? ""} onChange={(ev) => setExp(i, { salary: ev.target.value })} placeholder="不发给 AI" /></Field>
                <Field label="证明人姓名（仅本机）"><Input value={x.referenceName ?? ""} onChange={(ev) => setExp(i, { referenceName: ev.target.value })} placeholder="不发给 AI" /></Field>
                <Field label="证明人联系方式（仅本机）" className="sm:col-span-3"><Input value={x.referenceContact ?? ""} onChange={(ev) => setExp(i, { referenceContact: ev.target.value })} placeholder="电话 / 邮箱（不发给 AI）" /></Field>
                <Field label="工作业绩 / 自我评价" className="sm:col-span-3"><Textarea rows={2} value={x.assessment ?? ""} onChange={(ev) => setExp(i, { assessment: ev.target.value })} placeholder="绩效评价或阶段性考核成果" /></Field>
              </MoreFields>
            </RecordShell>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">获奖情况{activeVariant ? (awardsView.custom ? `（${activeVariant.name} · 独立）` : "（跟随默认资料）") : ""}</p>
            <div className="flex items-center gap-1.5">
              {activeVariant && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setVariant({
                      awards: awardsView.custom ? undefined : profile.awards.map((item) => ({ ...item })),
                    })
                  }
                >
                  {awardsView.custom ? "恢复跟随默认" : "本方案单独设置"}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={awardsView.rows.length >= 30 || (!!activeVariant && !awardsView.custom)} onClick={() => updateSection("awards", (rows) => [...rows, { ...emptyAward }])}><Plus className="size-4" />添加奖项</Button>
            </div>
          </div>
          {awardsView.rows.map((award, i) => <RecordShell key={i} className="sm:grid-cols-2" startOpen={!award.name} summary={[award.name, award.level, award.date].filter(Boolean).join(" · ")} onDelete={activeVariant && !awardsView.custom ? undefined : () => updateSection("awards", (rows) => rows.filter((_, j) => j !== i))}>
            {([["name", "奖项名称"], ["issuer", "颁发单位"], ["level", "等级"], ["date", "获奖时间"]] as const).map(([key, label]) => <Field key={key} label={label}><Input value={award[key]} disabled={!!activeVariant && !awardsView.custom} onChange={(event) => updateSection("awards", (rows) => rows.map((item, j) => j === i ? { ...item, [key]: event.target.value } : item))} /></Field>)}
            <Field label="补充说明" className="sm:col-span-2"><Textarea value={award.description} disabled={!!activeVariant && !awardsView.custom} onChange={(event) => updateSection("awards", (rows) => rows.map((item, j) => j === i ? { ...item, description: event.target.value } : item))} /></Field>
          </RecordShell>)}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">校园经历 / 学生工作{activeVariant ? (campusView.custom ? `（${activeVariant.name} · 独立）` : "（跟随默认资料）") : ""}</p>
            <div className="flex items-center gap-1.5">
              {activeVariant && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setVariant({
                      campus: campusView.custom ? undefined : (profile.campus ?? []).map((item) => ({ ...item })),
                    })
                  }
                >
                  {campusView.custom ? "恢复跟随默认" : "本方案单独设置"}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={campusView.rows.length >= 20 || (!!activeVariant && !campusView.custom)} onClick={() => updateSection("campus", (rows) => [...rows, { ...emptyCampus }])}><Plus className="size-4" />添加一段</Button>
            </div>
          </div>
          {!campusView.rows.length && <p className="text-xs text-muted-foreground">学生会、社团、班级职务等。很多网申有「校内任职 / 学生干部」一栏，填了就能自动填。</p>}
          {campusView.rows.map((row, i) => <RecordShell key={i} className="sm:grid-cols-2" startOpen={!row.name} summary={[row.name, row.role, row.level, [row.start, row.end].filter(Boolean).join(" – ")].filter(Boolean).join(" · ")} onDelete={activeVariant && !campusView.custom ? undefined : () => updateSection("campus", (rows) => rows.filter((_, j) => j !== i))}>
            {([["name", "组织 / 社团", "东南大学学生会"], ["department", "所属部门", "外联部"], ["role", "担任职务", "外联部部长"], ["level", "级别", "校级 / 院级 / 班级"], ["start", "开始", "2021-09"], ["end", "结束", "2022-06"]] as const).map(([key, label, hint]) => <Field key={key} label={label}><Input value={row[key] ?? ""} disabled={!!activeVariant && !campusView.custom} placeholder={hint} onChange={(event) => updateSection("campus", (rows) => rows.map((item, j) => j === i ? { ...item, [key]: event.target.value } : item))} /></Field>)}
            <Field label="做了什么" className="sm:col-span-2"><Textarea rows={2} value={row.description} disabled={!!activeVariant && !campusView.custom} onChange={(event) => updateSection("campus", (rows) => rows.map((item, j) => j === i ? { ...item, description: event.target.value } : item))} /></Field>
          </RecordShell>)}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">专业技能{activeVariant ? (skillsView.custom ? `（${activeVariant.name} · 独立）` : "（跟随默认资料）") : ""}</p>
            <div className="flex items-center gap-1.5">
              {activeVariant && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setVariant({
                      skills: skillsView.custom ? undefined : (profile.skills ?? []).map((item) => ({ ...item })),
                    })
                  }
                >
                  {skillsView.custom ? "恢复跟随默认" : "本方案单独设置"}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={skillsView.rows.length >= 30 || (!!activeVariant && !skillsView.custom)} onClick={() => updateSection("skills", (rows) => [...rows, { ...emptySkill }])}><Plus className="size-4" />添加技能</Button>
            </div>
          </div>
          {!skillsView.rows.length && <p className="text-xs text-muted-foreground">Python、MATLAB、SolidWorks 等，一项一条。Moka、网易、中国移动等网申的「技能名称 / 掌握程度」一栏会按这里填。</p>}
          {skillsView.rows.map((row, i) => <RecordShell key={i} className="sm:grid-cols-3" startOpen={!row.name} summary={[row.name, row.level, row.category].filter(Boolean).join(" · ")} onDelete={activeVariant && !skillsView.custom ? undefined : () => updateSection("skills", (rows) => rows.filter((_, j) => j !== i))}>
            {([["name", "技能名称", "Python"], ["level", "掌握程度", "了解 / 熟悉 / 熟练 / 精通"], ["category", "类别", "编程语言 / 软件工具"]] as const).map(([key, label, hint]) => <Field key={key} label={label}><Input value={row[key]} disabled={!!activeVariant && !skillsView.custom} placeholder={hint} onChange={(event) => updateSection("skills", (rows) => rows.map((item, j) => j === i ? { ...item, [key]: event.target.value } : item))} /></Field>)}
            <Field label="补充说明（可选）" className="sm:col-span-3"><Input value={row.description} disabled={!!activeVariant && !skillsView.custom} placeholder="用它做过什么" onChange={(event) => updateSection("skills", (rows) => rows.map((item, j) => j === i ? { ...item, description: event.target.value } : item))} /></Field>
          </RecordShell>)}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">语言成绩{activeVariant ? (languagesView.custom ? `（${activeVariant.name} · 独立）` : "（跟随默认资料）") : ""}</p>
            <div className="flex items-center gap-1.5">
              {activeVariant && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setVariant({
                      languages: languagesView.custom ? undefined : (profile.languages ?? []).map((item) => ({ ...item })),
                    })
                  }
                >
                  {languagesView.custom ? "恢复跟随默认" : "本方案单独设置"}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={languagesView.rows.length >= 10 || (!!activeVariant && !languagesView.custom)} onClick={() => updateSection("languages", (rows) => [...rows, { ...emptyLanguage }])}><Plus className="size-4" />添加考试</Button>
            </div>
          </div>
          {!languagesView.rows.length && <p className="text-xs text-muted-foreground">四六级、雅思、托福等，一门考试一条。网申里的「语言分数 / 雅思成绩 / 考试类型」会按这里填；下面「英语水平」空着时也用它。</p>}
          {languagesView.rows.map((row, i) => <RecordShell key={i} className="sm:grid-cols-4" startOpen={!row.name} summary={[row.language, row.name, row.score, row.date].filter(Boolean).join(" · ")} onDelete={activeVariant && !languagesView.custom ? undefined : () => updateSection("languages", (rows) => rows.filter((_, j) => j !== i))}>
            {([["name", "考试 / 证书", "CET-6 / 雅思"], ["score", "分数", "580 / 7.0"], ["language", "语种", "英语（可不填）"], ["date", "考试时间", "2023-06"]] as const).map(([key, label, hint]) => <Field key={key} label={label}><Input value={row[key]} disabled={!!activeVariant && !languagesView.custom} placeholder={hint} onChange={(event) => updateSection("languages", (rows) => rows.map((item, j) => j === i ? { ...item, [key]: event.target.value } : item))} /></Field>)}
            <MoreFields
              label="更多语言能力细节（熟练度 / 听说 / 读写 / 证书名）"
              className="sm:col-span-4 sm:grid-cols-2"
              filledCount={[row.proficiency, row.listeningSpeaking, row.readingWriting, row.certificateName].filter(Boolean).length}
            >
              {([["proficiency", "熟练程度", "熟练 / 精通 / 母语"], ["listeningSpeaking", "听说能力 / 分数", "良好 / 7.5"], ["readingWriting", "读写能力 / 分数", "熟练 / 8.0"], ["certificateName", "证书名称", "大学英语六级证书"]] as const).map(([key, label, hint]) => <Field key={key} label={label}><Input value={row[key] ?? ""} disabled={!!activeVariant && !languagesView.custom} placeholder={hint} onChange={(event) => updateSection("languages", (rows) => rows.map((item, j) => j === i ? { ...item, [key]: event.target.value } : item))} /></Field>)}
            </MoreFields>
          </RecordShell>)}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">学术论文 / 专利{activeVariant ? (papersView.custom ? `（${activeVariant.name} · 独立）` : "（跟随默认资料）") : ""}</p>
            <div className="flex items-center gap-1.5">
              {activeVariant && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setVariant({
                      papers: papersView.custom ? undefined : (profile.papers ?? []).map((item) => ({ ...item })),
                    })
                  }
                >
                  {papersView.custom ? "恢复跟随默认" : "本方案单独设置"}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={papersView.rows.length >= 30 || (!!activeVariant && !papersView.custom)} onClick={() => updateSection("papers", (rows) => [...rows, { ...emptyPaper }])}><Plus className="size-4" />添加成果</Button>
            </div>
          </div>
          {!papersView.rows.length && (
            <p className="text-xs text-muted-foreground">
              论文、专著、发明专利、软件著作权等，一项一条。北森、央国企和高校研究所网申的「论文/专著」「学术成果」重复块会按这里自动添加并逐项填写；留空时仍会兼容回退下方「毕业论文」。
            </p>
          )}
          {papersView.rows.map((row, i) => (
            <RecordShell
              key={i}
              className="sm:grid-cols-3"
              startOpen={!row.title}
              summary={[row.type, row.title, row.journal, row.publishDate].filter(Boolean).join(" · ")}
              onDelete={activeVariant && !papersView.custom ? undefined : () => updateSection("papers", (rows) => rows.filter((_, j) => j !== i))}
            >
              <Field label="题目 / 名称" className="sm:col-span-2">
                <Input value={row.title} disabled={!!activeVariant && !papersView.custom} placeholder="如 基于多传感器融合的机器人控制研究" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, title: event.target.value } : item)))} />
              </Field>
              <Field label="类型">
                <Input value={row.type} disabled={!!activeVariant && !papersView.custom} placeholder="论文 / 专利 / 专著" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, type: event.target.value } : item)))} />
              </Field>
              <Field label="期刊 / 会议 / 公开号">
                <Input value={row.journal} disabled={!!activeVariant && !papersView.custom} placeholder="如 IEEE ICRA / CN118000000A" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, journal: event.target.value } : item)))} />
              </Field>
              <Field label="发表 / 公开时间">
                <Input value={row.publishDate} disabled={!!activeVariant && !papersView.custom} placeholder="2025-06" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, publishDate: event.target.value } : item)))} />
              </Field>
              <Field label="作者顺序">
                <Input value={row.authorOrder} disabled={!!activeVariant && !papersView.custom} placeholder="第一作者 / 第二作者 / 发明人" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, authorOrder: event.target.value } : item)))} />
              </Field>
              <Field label="简介 / 个人贡献" className="sm:col-span-3">
                <Textarea rows={2} value={row.summary} disabled={!!activeVariant && !papersView.custom} placeholder="核心研究内容、创新点或个人主要贡献" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, summary: event.target.value } : item)))} />
              </Field>
              <MoreFields
                label="更多成果细节（学术级别 / 专利号 / 一作或通讯）"
                className="sm:col-span-3 sm:grid-cols-3"
                filledCount={[row.academicLevel, row.patentNo, row.isFirstOrCorresponding].filter(Boolean).length}
              >
                <Field label="学术级别"><Input value={row.academicLevel ?? ""} disabled={!!activeVariant && !papersView.custom} placeholder="SCI Q1 / CCF-A / 核心" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, academicLevel: event.target.value } : item)))} /></Field>
                <Field label="专利号 / 公开号"><Input value={row.patentNo ?? ""} disabled={!!activeVariant && !papersView.custom} placeholder="CN118000000A" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, patentNo: event.target.value } : item)))} /></Field>
                <Field label="是否一作 / 通讯"><Input value={row.isFirstOrCorresponding ?? ""} disabled={!!activeVariant && !papersView.custom} placeholder="是 / 否" onChange={(event) => updateSection("papers", (rows) => rows.map((item, j) => (j === i ? { ...item, isFirstOrCorresponding: event.target.value } : item)))} /></Field>
              </MoreFields>
            </RecordShell>
          ))}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">资格 / 技能证书{activeVariant ? (certificationsView.custom ? `（${activeVariant.name} · 独立）` : "（跟随默认资料）") : ""}</p>
            <div className="flex items-center gap-1.5">
              {activeVariant && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setVariant({
                      certifications: certificationsView.custom ? undefined : (profile.certifications ?? []).map((item) => ({ ...item })),
                    })
                  }
                >
                  {certificationsView.custom ? "恢复跟随默认" : "本方案单独设置"}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={certificationsView.rows.length >= 30 || (!!activeVariant && !certificationsView.custom)} onClick={() => updateSection("certifications", (rows) => [...rows, { ...emptyCertification }])}><Plus className="size-4" />添加证书</Button>
            </div>
          </div>
          {!certificationsView.rows.length && (
            <p className="text-xs text-muted-foreground">
              计算机等级、软考、教资、注会、驾照等职业资格或技能证书，一本一条。网申里的「技能证书」「资格证书」重复块会自动逐条填表；留空时仍会兼容回退下方「职业资格 / 技能证书」文本。
            </p>
          )}
          {certificationsView.rows.map((row, i) => (
            <RecordShell
              key={i}
              className="sm:grid-cols-3"
              startOpen={!row.name}
              summary={[row.name, row.score, row.issuer, row.date].filter(Boolean).join(" · ")}
              onDelete={activeVariant && !certificationsView.custom ? undefined : () => updateSection("certifications", (rows) => rows.filter((_, j) => j !== i))}
            >
              <Field label="证书名称" className="sm:col-span-2">
                <Input value={row.name} disabled={!!activeVariant && !certificationsView.custom} placeholder="如 全国计算机二级证书 / 软件设计师" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, name: event.target.value } : item)))} />
              </Field>
              <Field label="等级 / 成绩">
                <Input value={row.score} disabled={!!activeVariant && !certificationsView.custom} placeholder="如 优秀 / 中级 / 85" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, score: event.target.value } : item)))} />
              </Field>
              <Field label="颁发 / 发证机构">
                <Input value={row.issuer} disabled={!!activeVariant && !certificationsView.custom} placeholder="如 教育部教育考试院" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, issuer: event.target.value } : item)))} />
              </Field>
              <Field label="获得 / 发证时间">
                <Input value={row.date} disabled={!!activeVariant && !certificationsView.custom} placeholder="2024-05" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, date: event.target.value } : item)))} />
              </Field>
              <Field label="证书编号（可选）">
                <Input value={row.number} disabled={!!activeVariant && !certificationsView.custom} placeholder="仅存本机用于填表" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, number: event.target.value } : item)))} />
              </Field>
              <MoreFields
                label="更多证书细节（类别 / 有效期 / 说明）"
                className="sm:col-span-3 sm:grid-cols-3"
                filledCount={[row.category, row.expiryDate, row.description].filter(Boolean).length}
              >
                <Field label="证书类别"><Input value={row.category ?? ""} disabled={!!activeVariant && !certificationsView.custom} placeholder="职业资格 / 技能证书" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, category: event.target.value } : item)))} /></Field>
                <Field label="有效期至"><Input value={row.expiryDate ?? ""} disabled={!!activeVariant && !certificationsView.custom} placeholder="2028-05 / 长期" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, expiryDate: event.target.value } : item)))} /></Field>
                <Field label="补充说明"><Input value={row.description ?? ""} disabled={!!activeVariant && !certificationsView.custom} placeholder="备注信息" onChange={(event) => updateSection("certifications", (rows) => rows.map((item, j) => (j === i ? { ...item, description: event.target.value } : item)))} /></Field>
              </MoreFields>
            </RecordShell>
          ))}
        </section>

        <section className="space-y-3">
          <p className="text-sm font-medium">社招 / 在职信息（社招网申选填{activeVariant ? ` · ${activeVariant.name}` : ""}）</p>
          <p className="text-xs text-muted-foreground">投社招岗位时填写；目前薪资和竞业情况仅存在本机用于填表，不会发送给 AI。</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {SOCIAL_FIELDS.map((f) => (
              <Field key={f.key} label={f.label}>
                <Input
                  value={view.extras[f.key] ?? ""}
                  onChange={(ev) => setView((v) => ({ ...v, extras: { ...v.extras, [f.key]: ev.target.value } }))}
                  placeholder={activeVariant && profile.extras[f.key] ? `默认：${profile.extras[f.key]}` : f.hint}
                />
              </Field>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <p className="text-sm font-medium">个人信息（央国企 / 银行常问）</p>
          <p className="text-xs text-muted-foreground">只存在本机。手填过的会自动记到这里；身高、婚姻、联系人和家庭成员只用来填表，不会发给 AI。</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {CORE_PERSONAL_FIELDS.map((f) => (
              <Field key={f.key} label={f.label}>
                <Input value={view.extras[f.key] ?? ""} onChange={(ev) => setView((v) => ({ ...v, extras: { ...v.extras, [f.key]: ev.target.value } }))} placeholder={activeVariant && profile.extras[f.key] ? `默认：${profile.extras[f.key]}` : f.hint} />
              </Field>
            ))}
          </div>
          <MoreFields
            label="展开更多央国企 / 高考 / 合规补充项"
            className="sm:grid-cols-3"
            filledCount={MORE_PERSONAL_FIELDS.filter((f) => Boolean(view.extras[f.key])).length}
          >
            {MORE_PERSONAL_FIELDS.map((f) => (
              <Field key={f.key} label={f.label}>
                <Input value={view.extras[f.key] ?? ""} onChange={(ev) => setView((v) => ({ ...v, extras: { ...v.extras, [f.key]: ev.target.value } }))} placeholder={activeVariant && profile.extras[f.key] ? `默认：${profile.extras[f.key]}` : f.hint} />
              </Field>
            ))}
          </MoreFields>
          <div className="space-y-2 border-t pt-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-muted-foreground">自定义补充栏位（所有方案共用，仅本机填表，不发给 AI）</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={(profile.customFields ?? []).length >= 40}
                onClick={() =>
                  setProfile((p) => ({
                    ...p,
                    customFields: [
                      ...(p.customFields ?? []),
                      { id: `cf-${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`, label: "", value: "" },
                    ],
                  }))
                }
              >
                <Plus className="size-3.5" />新增空栏
              </Button>
            </div>
            {(profile.customFields ?? []).map((row, i) => (
              <div key={row.id} className="grid grid-cols-[minmax(0,0.4fr)_minmax(0,0.6fr)_auto] items-center gap-2">
                <Input
                  placeholder="栏位名（如：银行卡开户行、学号）"
                  value={row.label}
                  onChange={(e) => setProfile((p) => ({ ...p, customFields: (p.customFields ?? []).map((item, j) => (j === i ? { ...item, label: e.target.value } : item)) }))}
                />
                <Input
                  placeholder="填写内容"
                  value={row.value}
                  onChange={(e) => setProfile((p) => ({ ...p, customFields: (p.customFields ?? []).map((item, j) => (j === i ? { ...item, value: e.target.value } : item)) }))}
                />
                <Button type="button" size="sm" variant="ghost" onClick={() => setProfile((p) => ({ ...p, customFields: (p.customFields ?? []).filter((_, j) => j !== i) }))}>
                  删
                </Button>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between"><p className="text-sm font-medium">家庭成员（所有方案共用）</p><Button size="sm" variant="outline" disabled={(profile.family ?? []).length >= 10} onClick={() => setProfile((p) => ({ ...p, family: [...(p.family ?? []), { relation: "", name: "", birthDate: "", politics: "", employer: "", department: "", position: "", phone: "" }] }))}><Plus className="size-4" />添加一位</Button></div>
          {!(profile.family ?? []).length && <p className="text-xs text-muted-foreground">央国企的「家庭主要成员」表按这里一行行填，「父亲姓名」「母亲工作单位」这类单独的框也能对上。</p>}
          {(profile.family ?? []).map((row, i) => <RecordShell key={i} className="sm:grid-cols-3" startOpen={!row.name} summary={[row.relation, row.name, row.employer].filter(Boolean).join(" · ")} onDelete={() => setProfile((p) => ({ ...p, family: (p.family ?? []).filter((_, j) => j !== i) }))}>
            {([["relation", "关系", "父亲 / 母亲"], ["name", "姓名", ""], ["birthDate", "出生年月", "1970-05"], ["politics", "政治面貌", "群众"], ["employer", "工作单位", ""], ["department", "所在部门", ""], ["position", "职务", ""], ["phone", "联系电话", ""]] as const).map(([key, label, hint]) => <Field key={key} label={label}><Input value={row[key] ?? ""} placeholder={hint} onChange={(event) => setProfile((p) => ({ ...p, family: (p.family ?? []).map((item, j) => j === i ? { ...item, [key]: event.target.value } : item) }))} /></Field>)}
          </RecordShell>)}
        </section>

        <section className="space-y-3">
          <p className="text-sm font-medium">其他常问字段{activeVariant ? `（${activeVariant.name}）` : ""}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {CORE_EXTRA_FIELDS.map((f) => (
              <Field key={f.key} label={f.label} className={"multiline" in f ? "sm:col-span-3" : undefined}>
                {"multiline" in f ? (
                  <Textarea
                    rows={3}
                    value={view.extras[f.key] ?? ""}
                    onChange={(ev) => setView((v) => ({ ...v, extras: { ...v.extras, [f.key]: ev.target.value } }))}
                    placeholder={f.hint}
                  />
                ) : (
                  <Input
                    value={view.extras[f.key] ?? ""}
                    onChange={(ev) => setView((v) => ({ ...v, extras: { ...v.extras, [f.key]: ev.target.value } }))}
                    placeholder={f.hint}
                  />
                )}
              </Field>
            ))}
          </div>
          <MoreFields
            label="展开更多意向 / 外派 / 海外与薪资字段"
            className="sm:grid-cols-3"
            filledCount={MORE_EXTRA_FIELDS.filter((f) => Boolean(view.extras[f.key])).length}
          >
            {MORE_EXTRA_FIELDS.map((f) => (
              <Field key={f.key} label={f.label}>
                <Input
                  value={view.extras[f.key] ?? ""}
                  onChange={(ev) => setView((v) => ({ ...v, extras: { ...v.extras, [f.key]: ev.target.value } }))}
                  placeholder={f.hint}
                />
              </Field>
            ))}
          </MoreFields>
        </section>

        {remoteChanged && dirty && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
            网申资料在别处已更新（如「填表资料体检」快补或网申浏览器自动学习），这里还有未保存的修改。直接保存会以这里的内容为准；
            想先看最新资料可点「放弃修改」。
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={saving} onClick={handleSave}>
            {saving ? "保存中…" : "保存网申资料"}
          </Button>
          {dirty && (
            <>
              <Button type="button" variant="ghost" disabled={saving} onClick={discardEdits}>
                放弃修改
              </Button>
              <span className="text-xs text-muted-foreground">有未保存的修改</span>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

function MoreFields({
  label,
  filledCount,
  className,
  children,
}: {
  label: string;
  filledCount: number;
  className?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`space-y-2 rounded-lg border border-dashed bg-muted/20 px-3 py-2 ${className?.includes("sm:col-span-") ? className.split(" ").filter((c) => c.startsWith("sm:col-span-")).join(" ") : ""}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="truncate">{label}</span>
        {filledCount > 0 && <span className="ml-auto shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] tabular-nums text-foreground/80">已填 {filledCount}</span>}
      </button>
      {open && (
        <div className={`grid gap-2 border-t pt-2 ${className?.split(" ").filter((c) => !c.startsWith("sm:col-span-")).join(" ") ?? ""}`}>
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * One saved 经历 / 奖项 as a single summary line that opens to edit; a new,
 * still-empty one starts open. Keeps a dozen awards from filling the page.
 */
function RecordShell({ summary, startOpen, onDelete, className, children }: { summary: string; startOpen: boolean; onDelete?: () => void; className: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="rounded-xl border bg-background/40">
      <div className="flex items-center gap-2 px-3 py-2">
        <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm">
          <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`} />
          <span className={`truncate ${summary ? "" : "text-muted-foreground"}`}>{summary || "（新的一条，展开填写）"}</span>
        </button>
        {onDelete && <Button type="button" size="icon-sm" variant="ghost" aria-label="删除" title="删除" onClick={onDelete}><Trash2 className="size-3.5" /></Button>}
      </div>
      {open && <div className={`grid gap-2 border-t px-3 pb-3 pt-3 ${className}`}>{children}</div>}
    </div>
  );
}
