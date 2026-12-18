export interface AdmissionCandidate {
  episodeId: string;
  requestedAt: Date | null;
}

/**
 * The pure admission rule (REQ-video-002 M1, N1): admit at most `cap - producingCount` waiting
 * episodes in ascending `requestedAt` order, ties broken by id. The worker applies it under the
 * advisory lock so concurrent admissions never exceed the cap.
 */
export function selectAdmissions(input: {
  waiting: AdmissionCandidate[];
  producingCount: number;
  cap: number;
}): string[] {
  const remaining = input.cap - input.producingCount;
  if (remaining <= 0) return [];
  const ordered = [...input.waiting].sort((a, b) => {
    const ta = a.requestedAt?.getTime() ?? 0;
    const tb = b.requestedAt?.getTime() ?? 0;
    return ta !== tb ? ta - tb : a.episodeId.localeCompare(b.episodeId);
  });
  return ordered.slice(0, remaining).map((c) => c.episodeId);
}
