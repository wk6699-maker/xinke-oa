import type { StoredData } from "../types/domain";
import type { ApiFetch } from "./moduleSyncQueue";
import { mergeStoredData, storedDataEqual } from "./stateMerge";

type VersionedState = { version: number; payload: StoredData | null };

export function canApplyRemotePoll(local: StoredData, baseline: StoredData | null) {
  return baseline !== null && storedDataEqual(local, baseline);
}

export function mergeLoadedState(
  atRequest: StoredData,
  current: StoredData,
  remote: StoredData,
) {
  return storedDataEqual(atRequest, current) ? remote : mergeStoredData(atRequest, current, remote);
}

export async function persistStateSnapshot({
  apiFetch,
  version,
  baseline,
  initial,
  getLocal,
  apply,
  notify,
  preparePayload = (candidate: StoredData) => candidate,
  onSaved,
  attempts = 4,
  wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
}: {
  apiFetch: ApiFetch;
  version: { current: number | null };
  baseline: { current: StoredData | null };
  initial: StoredData;
  getLocal: () => StoredData;
  apply: (data: StoredData) => void;
  notify?: (message: string) => void;
  preparePayload?: (candidate: StoredData) => StoredData;
  onSaved?: (sent: StoredData) => void;
  attempts?: number;
  wait?: (milliseconds: number) => Promise<unknown>;
}): Promise<boolean> {
  if (version.current === null) return false;
  let candidate = initial;
  let observedLocal = initial;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // A prior attempt may have been in flight while the user made more edits.
    if (attempt > 0) {
      const latestLocal = getLocal();
      candidate = mergeStoredData(observedLocal, latestLocal, candidate);
      observedLocal = latestLocal;
    }
    const sent = preparePayload(candidate);
    let response: Response;
    try {
      response = await apiFetch("/api/state", {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": String(version.current) },
        body: JSON.stringify({ payload: sent }),
      });
    } catch {
      if (attempt + 1 >= attempts) return false;
      await wait(Math.min(500 * 2 ** attempt, 4000));
      continue;
    }

    const result = await response.json() as VersionedState & { error?: string };
    if (response.status === 409 && result.payload) {
      observedLocal = getLocal();
      candidate = mergeStoredData(baseline.current, observedLocal, result.payload);
      baseline.current = result.payload;
      version.current = result.version;
      apply(candidate);
      notify?.("检测到其他用户已更新数据，已合并本地与远端修改");
      continue;
    }
    if (response.ok) {
      version.current = result.version;
      baseline.current = candidate;
      onSaved?.(sent);
      return true;
    }
    if (response.status >= 500 && attempt + 1 < attempts) {
      await wait(Math.min(500 * 2 ** attempt, 4000));
      continue;
    }
    return false;
  }
  return false;
}

export function mergePolledState(
  baseline: StoredData,
  local: StoredData,
  remote: StoredData,
) {
  return mergeStoredData(baseline, local, remote);
}
