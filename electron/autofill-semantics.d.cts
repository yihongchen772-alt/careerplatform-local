export type ConfidenceLevel = "high" | "medium" | "low";

export interface LabelMeta {
  raw: string;
  baseLabel: string;
  parenMeta: string[];
  salaryPeriod: string | null;
  currencyScale: string | null;
  taxBasis: string | null;
  unit: string | null;
  unitGroup: string | null;
}

export interface SemanticConflictResult {
  conflict: boolean;
  reason: string | null;
}

export interface OptionMatchScore {
  option: string;
  score: number;
  reason: string;
}

export interface OptionPickResult {
  option: string | null;
  score: number;
  reason: string;
  ambiguous: boolean;
  candidates?: OptionMatchScore[];
}

export interface MemoryMatchResult {
  score: number;
  reason: string;
  rejected: boolean;
}

export interface ProfileChoiceItem {
  ref: string;
  label: string;
}

export interface QuestionLike {
  label: string;
  section?: string;
  kind?: string;
  placeholder?: string;
  siblingLabels?: string[];
}

export interface MemoryCandidateLike {
  questionLabel: string;
  confirmed?: boolean;
  kind?: string;
}

export interface CalibrateConfidenceParams {
  kind?: string;
  reused?: boolean;
  remembered?: boolean;
  memoryReason?: string;
  llmConfidence?: string;
  llmReason?: string;
  optionMatch?: OptionPickResult | null;
  suggestedProfileRef?: string;
  validationError?: string;
  wasTrimmed?: boolean;
  isFallback?: boolean;
}

export interface CalibratedConfidence {
  confidence: ConfidenceLevel;
  reason: string;
}

export const CHOICE_SYNONYM_GROUPS: string[][];
export const SEMANTIC_MEMORY_RULES: Array<[RegExp, string]>;
export function isPlaceholderValue(value: unknown): boolean;
export function extractLabelMeta(rawLabel: string): LabelMeta;
export function normalizeLabel(rawLabel: string, opts?: { stripUnitParens?: boolean }): string;
export function compactLabel(rawLabel: string): string;
export function hasUnitConflict(labelOrMetaA: string | LabelMeta, labelOrMetaB: string | LabelMeta): boolean;
export function hasNegationMismatch(rawA: string, rawB: string): boolean;
export function hasQuestionSemanticConflict(labelA: string, labelB: string): SemanticConflictResult;
export function tokenize(text: string): string[];
export function charBigramDice(a: string, b: string): number;
export function charBigramJaccard(a: string, b: string): number;
export function tokenOverlapScore(a: string, b: string): number;
export function textSimilarity(a: string, b: string): number;
export function canonicalSemanticLabel(rawLabel: string): string;
export function matchedCanonicalKey(rawLabel: string): string | null;
export function scoreOptionMatch(raw: string, option: string): OptionMatchScore;
export function pickBestOption(
  raw: string,
  options: string[] | undefined,
  opts?: { minScore?: number; ambiguityMargin?: number }
): OptionPickResult;
export function scoreMemoryMatch(question: QuestionLike, candidate: MemoryCandidateLike): MemoryMatchResult;
export function rankProfileChoices<T extends ProfileChoiceItem>(
  choices: T[] | undefined,
  questions: QuestionLike[],
  limit?: number
): T[];
export function calibrateAnswerConfidence(params: CalibrateConfidenceParams): CalibratedConfidence;
