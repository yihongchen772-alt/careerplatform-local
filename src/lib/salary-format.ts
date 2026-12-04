/**
 * Salary text shared by tables, AI context and negotiation scripts. It never prints a "?":
 * a missing bound is described in words instead ("24K 起", "最高 30K").
 */

function positive(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Monthly salary in K.
 * - `offer`: a recorded offer, where one filled box is the offer itself ("24K").
 * - `posting`: a job ad or a range from one, where one bound is open ("24K 起" / "最高 30K").
 */
export function formatSalaryRangeK(
  min: number | null | undefined,
  max: number | null | undefined,
  kind: "offer" | "posting" = "offer"
): string | null {
  const lo = positive(min);
  const hi = positive(max);
  if (lo && hi) return lo === hi ? `${lo}K` : `${Math.min(lo, hi)}-${Math.max(lo, hi)}K`;
  if (kind === "posting") {
    if (lo) return `${lo}K 起`;
    if (hi) return `最高 ${hi}K`;
    return null;
  }
  const single = lo ?? hi;
  return single ? `${single}K` : null;
}

/** An application at the offer stage quotes its own offer; an earlier one still carries the posting's range. */
export function salaryKindForStage(stage: string | null | undefined): "offer" | "posting" {
  return stage === "OFFER" || stage === "ACCEPTED" ? "offer" : "posting";
}
