"use client";

import { AutofillMemoryHub, type MemoryHubPayload } from "@/components/settings/autofill-memory-hub";

export type MemoryAnswer = {
  id: string;
  questionLabel: string;
  answer: string;
  kind: string;
  contextKey: string | null;
  updatedAt: string;
};

/**
 * Upgraded Memory Brain entry for `/settings?tab=memory#answer-memory`.
 * Preserves `MemoryAnswer` type export and `#answer-memory` anchor for zero regressions
 * while unifying the full memory & mapping experience with `AutofillMemoryHub`.
 */
export function AutofillMemoryCard({
  initial,
  initialHubData,
}: {
  initial?: MemoryAnswer[];
  initialHubData?: MemoryHubPayload;
}) {
  void initial;
  return <AutofillMemoryHub initialData={initialHubData} mode="memory-only" id="answer-memory" />;
}
