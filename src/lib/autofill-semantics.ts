// Thin typed re-export of the zero-dependency CJS helper shared with
// electron/autofill-core.js (Wave 2) and scripts/build-extension.cjs.
export {
  CHOICE_SYNONYM_GROUPS,
  SEMANTIC_MEMORY_RULES,
  isPlaceholderValue,
  extractLabelMeta,
  normalizeLabel,
  compactLabel,
  hasUnitConflict,
  hasNegationMismatch,
  hasQuestionSemanticConflict,
  tokenize,
  charBigramDice,
  charBigramJaccard,
  tokenOverlapScore,
  textSimilarity,
  canonicalSemanticLabel,
  matchedCanonicalKey,
  scoreOptionMatch,
  pickBestOption,
  scoreMemoryMatch,
  rankProfileChoices,
  calibrateAnswerConfidence,
} from "../../electron/autofill-semantics.cjs";

export type {
  ConfidenceLevel,
  LabelMeta,
  SemanticConflictResult,
  OptionMatchScore,
  OptionPickResult,
  MemoryMatchResult,
  ProfileChoiceItem,
  QuestionLike,
  MemoryCandidateLike,
  CalibrateConfidenceParams,
  CalibratedConfidence,
} from "../../electron/autofill-semantics.cjs";
