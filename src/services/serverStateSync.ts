/**
 * 服务端状态同步：判断远程轮询可否应用、合并加载数据，以及带版本冲突合并与重试的持久化。
 */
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
  onRejected,
  onFailure,
  isCurrent = () => true,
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
  onRejected?: (candidate: StoredData) => void;
  onFailure?: (message: string) => void;
  isCurrent?: () => boolean;
  attempts?: number;
  wait?: (milliseconds: number) => Promise<unknown>;
}): Promise<boolean> {
  if (version.current === null) return false;
  let candidate = initial;
  let observedLocal = initial;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!isCurrent()) return false;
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
      if (attempt + 1 >= attempts) {
        onFailure?.('网络连接异常，保存结果尚未确认，请检查连接后重试，勿重复新建回款');
        return false;
      }
      await wait(Math.min(500 * 2 ** attempt, 4000));
      continue;
    }

    let result: VersionedState & { error?: string };
    try {
      result = await response.json() as VersionedState & { error?: string };
    } catch {
      if (attempt + 1 < attempts) {
        await wait(Math.min(500 * 2 ** attempt, 4000));
        continue;
      }
      const message = `保存接口返回了无效响应（HTTP ${response.status}），请检查本地服务后重试`;
      notify?.(message);
      onFailure?.(message);
      return false;
    }
    if (!isCurrent()) return false;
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
    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) onRejected?.(candidate);
    const message = result.error || `保存失败（HTTP ${response.status}），请检查权限或刷新后重试`;
    notify?.(message);
    onFailure?.(message);
    return false;
  }
  onFailure?.('数据并发更新，保存结果尚未确认，请稍后重试，勿重复新建回款');
  return false;
}

export function mergePolledState(
  baseline: StoredData,
  local: StoredData,
  remote: StoredData,
) {
  return mergeStoredData(baseline, local, remote);
}
