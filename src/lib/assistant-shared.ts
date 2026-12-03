/**
 * Plain module, deliberately not "use server": a "use server" file may only
 * export async functions, so this schema/type can't live in assistant.ts
 * next to the actions that use it. The widget imports the type from here.
 */
import { z } from "zod";

/**
 * A change the assistant proposes making to the user's records. Deliberately
 * a *proposal*, never applied automatically: the whole point of this app is
 * that the tracking data is trustworthy, and a model that silently logged an
 * application the user only mentioned hypothetically ("要不要投字节") would
 * quietly corrupt exactly the thing being tracked. The UI renders these as
 * buttons; nothing is written until the user clicks one.
 *
 * The shape is flat rather than a per-type union because non-Gemini
 * providers get the schema only as a prompt hint (see withSchemaReminder) —
 * a discriminated union with different fields per branch is what they get
 * wrong most often, whereas one flat object with nullable fields survives.
 */
const optionalRoundedInt = (max: number) =>
  z.union([z.number(), z.string()])
    .transform((v) => {
      const n = typeof v === "number" ? v : Number(String(v).trim());
      return Number.isFinite(n) ? Math.round(n) : NaN;
    })
    .pipe(z.number().int().min(0).max(max))
    .nullish();

export const assistantActionSchema = z.object({
  type: z.enum([
    "add_task",
    "log_application",
    "add_position",
    "update_stage",
    "promote_lead",
    "add_contact",
    "mark_position_applied",
    "update_application",
    "delete_position",
    "withdraw_application",
    "complete_task",
    "mark_contacted",
    "set_schedule",
    "reschedule",
    "complete_step",
    "save_note",
    "mark_followed_up",
    "set_city",
    "update_offer",
    "update_position",
    "add_calendar_event",
    "complete_calendar_event",
    "update_profile",
    "update_company_industry",
    "add_journey",
    "update_contact",
    "delete_contact",
    "update_task",
    "delete_task",
    "export_applications",
    "generate_interview_brief",
    "save_cover_letter",
    "tailor_resume_pdf",
    "launch_batch_apply",
  ]),
  label: z.string(),
  companyName: z.string().nullish(),
  title: z.string().nullish(),
  /// A person's name, only for add_contact — kept separate from `title`
  /// (used for job/position titles by every other action type; reusing it
  /// for a person's name would collide in meaning).
  contactName: z.string().nullish(),
  date: z.string().nullish(),
  /// Window end, for a 笔试/测评 that gives a range ("8/26-8/30 期间") rather
  /// than a single deadline — mirrors StageHistory.nextDeadlineEnd /
  /// PersonalTask.dueDateEnd.
  dateEnd: z.string().nullish(),
  stage: z.string().nullish(),
  targetId: z.string().nullish(),
  note: z.string().nullish(),
  /// A job's link, for add_position (from 「找岗位」).
  url: z.string().nullish(),
  /// The work city for set_city / update_position / update_profile / log_application.
  city: z.string().nullish(),
  /// Offer / position salary fields (monthly in K, annual total in 万元).
  salaryMin: optionalRoundedInt(500),
  salaryMax: optionalRoundedInt(500),
  offerAnnualTotal: optionalRoundedInt(5000),
  commuteMinutes: optionalRoundedInt(600),
  overtimeNote: z.string().nullish(),
  growthNote: z.string().nullish(),
  /// For update_position: EVALUATING | PLANNED | DROPPED (or Chinese equivalents).
  positionStatus: z.string().nullish(),
  /// Recruitment track: 秋招 / 实习 / 春招 / 社招.
  recruitmentType: z.string().nullish(),
  /// For add_journey: happy | ok | down | angry | cry (or Chinese equivalents).
  mood: z.string().nullish(),
});

export type AssistantAction = z.infer<typeof assistantActionSchema>;

/** `refs`: the records a reply looked up (「[投递ID:…] 公司 · 岗位」), so the next turn can use them without searching again. */
export type AssistantChatMessage = { role: "user" | "assistant"; content: string; refs?: string };
