import { cookies } from "next/headers";
import { parseTrackFilter, TRACK_COOKIE_NAME, type TrackFilter } from "@/lib/recruitment-track";

/**
 * Reads the active recruitment track on the server.
 * Priority: explicit URL `?track=` param > persisted `careerplatform_track` cookie > `"all"`.
 */
export async function readActiveTrack(
  urlParam?: string | string[] | null
): Promise<TrackFilter> {
  const raw = Array.isArray(urlParam) ? urlParam[0] : urlParam;
  if (raw && raw.trim()) return parseTrackFilter(raw);
  try {
    const store = await cookies();
    return parseTrackFilter(store.get(TRACK_COOKIE_NAME)?.value);
  } catch {
    return "all";
  }
}
