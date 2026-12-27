/**
 * 服务端状态同步：判断远程轮询可否应用、合并加载数据，以及带版本冲突合并与重试的持久化。
 */
import type { StoredData } from "../types/domain";
import type { ApiFetch } from "./moduleSyncQueue";
import { changedStateModules, mergeStoredData, storedDataEqual, storedDataMatchesBaseline } from "./stateMerge";

type VersionedState = { version: number; payload: StoredData | null };

export function canApplyRemotePoll(local: StoredData, baseline: StoredData | null) {
  return storedDataMatchesBaseline(local, baseline);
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
  onUnchanged,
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
  onUnchanged?: () => void;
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
    // 写回短路：本次要写的内容与上次从服务端收到的 baseline 相同（含本地编辑后恰好回到原值），
    // 写上去服务端也不会有任何变化，跳过这次 PUT，避免凭空抬高版本号引发其他客户端刷新。
    if (storedDataMatchesBaseline(sent, baseline.current)) {
      onUnchanged?.();
      return true;
    }
    const changed = changedStateModules(sent, baseline.current);
    if (!changed.needsWholeWrite && changed.modules.length > 0) {
      // 模块级写（票 52）：只把发生变化的集合逐个 PUT /api/state/<moduleKey>，
      // body { items }、If-Match 版本。服务端每次成功都会把版本 +1，所以下一个
      // 模块必须用上一个响应的 version，不能沿用循环开始时的旧版本。
      let restart = false;
      for (const moduleKey of changed.modules) {
        if (!isCurrent()) return false;
        const items = (sent as unknown as Record<string, unknown>)[moduleKey];
        let response: Response;
        try {
          response = await apiFetch(`/api/state/${moduleKey}`, {
            method: "PUT",
            headers: { "content-type": "application/json", "if-match": String(version.current) },
            body: JSON.stringify({ items }),
          });
        } catch {
          if (attempt + 1 >= attempts) {
            onFailure?.('网络连接异常，保存结果尚未确认，请检查连接后重试，勿重复新建回款');
            return false;
          }
          await wait(Math.min(500 * 2 ** attempt, 4000));
          restart = true;
          break;
        }

        let result: VersionedState & { error?: string; items?: unknown };
        try {
          result = await response.json() as VersionedState & { error?: string; items?: unknown };
        } catch {
          if (attempt + 1 < attempts) {
            await wait(Math.min(500 * 2 ** attempt, 4000));
            restart = true;
            break;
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
          restart = true;
          break;
        }
        if (response.ok) {
          version.current = result.version;
          // 模块级响应只回该模块的 items（publicPayload 投影后的形状）；
          // 其余模块的 baseline 不动（本次没有写它们，服务端也没有改它们）。
          baseline.current = {
            ...(baseline.current as StoredData),
            [moduleKey]: result.items ?? items,
          };
          continue;
        }
        if (response.status >= 500 && attempt + 1 < attempts) {
          await wait(Math.min(500 * 2 ** attempt, 4000));
          restart = true;
          break;
        }
        if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) onRejected?.(candidate);
        const message = result.error || `保存失败（HTTP ${response.status}），请检查权限或刷新后重试`;
        notify?.(message);
        onFailure?.(message);
        return false;
      }
      if (restart) continue;
      onSaved?.(sent);
      return true;
    }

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
      // baseline 取服务端规范化后的 payload（publicPayload 会补/剥字段），
      // 这样下一次写回比对与轮询比对都在同一形状上，不会因形状差异反复写。
      baseline.current = result.payload ?? sent;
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

/**
 * 等一次本地修改真正落盘时最多自旋多久（与 `useServerSync` 的 `SYNC_SPIN_LIMIT_MS` 同量级）。
 *
 * 这段时间只用来等「已经有一个写在飞」的情况，不含下面的防抖窗口。
 */
export const FLUSH_SPIN_LIMIT_MS = 20000;

/**
 * 本地修改的落盘窗口：与 `useServerSync` 里那个 450ms 防抖保持一致。
 *
 * 显式保存时也走同一个窗口，是为了让用户看到的「正在同步」时长对应真实落盘，
 * 而不是一次几十毫秒、连一帧都撑不住就结束的请求。
 */
export const SAVE_DEBOUNCE_MS = 450;

/**
 * 把「这次本地修改真的写到服务端了吗」变成一次可 await 的等待（票 17）。
 *
 * 平时的落盘是 `useServerSync` 里 450ms 防抖的副作用，发生在保存动作返回之后；
 * 弹窗按保存 → 立刻关窗时，数据其实还没发出去。这里把那次写变成调用方能等的，
 * 让「正在同步」一直持续到它成功或失败。
 *
 * 返回值语义（调用方只根据它决定关不关弹窗，不要指望它抛异常）：
 * - `true`  = 此刻本地内容已与服务端 baseline 一致。无论本次是否真的发了 PUT
 *              （写回短路命中、或者期间别的写已经追平，都算成功）；
 * - `false` = 需要写但没写成（网络、权限、并发冲突耗尽重试等）。
 *
 * 注意 `mustWrite` 与「数据有没有变」是两件事：`mustWrite` 表达的是「有待确认的
 * 本地操作必须落盘」，它只能让短路失效，不能单独触发一次多余的写。
 */
export async function flushStateSnapshot({
  version,
  baseline,
  getLocal,
  persist,
  isPersisting,
  mustWrite = () => false,
  debounceMs = SAVE_DEBOUNCE_MS,
  spinLimitMs = FLUSH_SPIN_LIMIT_MS,
  wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  now = () => Date.now(),
}: {
  version: { current: number | null };
  baseline: { current: StoredData | null };
  getLocal: () => StoredData;
  persist: (initial: StoredData) => Promise<boolean>;
  isPersisting: () => boolean;
  mustWrite?: () => boolean;
  debounceMs?: number;
  spinLimitMs?: number;
  wait?: (milliseconds: number) => Promise<unknown>;
  now?: () => number;
}): Promise<boolean> {
  const upToDate = () => !mustWrite() && storedDataMatchesBaseline(getLocal(), baseline.current);
  /** 等所有在飞的写完；超时返回 false（调用方据此报失败，而不是无限挂住）。 */
  const settle = async () => {
    const deadline = now() + spinLimitMs;
    while (isPersisting()) {
      if (now() > deadline) return false;
      await wait(25);
    }
    return true;
  };

  // 调用方通常在同一轮事件处理里刚改完 state，dataRef 还停在上一版。
  // 让出一个宏任务，等这次提交落到 ref 上再判断，否则会把「有变化」误判成「无需写」。
  await wait(0);
  if (version.current === null) return false;
  if (upToDate()) return true;
  // 等一个防抖窗口：平时的自动落盘就在这个窗口之后触发，
  // 让它先跑既能让「正在同步」的时长与真实落盘对齐，也避免和它抢同一个写。
  await wait(debounceMs);
  if (!await settle()) return false;
  if (upToDate()) return true;
  // 窗口过后还没有任何写在飞，说明这次修改没人接手（例如防抖被跳过），这里补一次。
  const saved = await persist(getLocal());
  if (saved) return true;
  // `persist` 在别的写已经开始时直接返回 false，那不算失败：等它结束再看 baseline。
  if (!await settle()) return false;
  return upToDate();
}

/**
 * 落盘失败时给用户的说法（票 17）。
 *
 * 与附件失败的文案必须分开：用户需要知道「数据没同步上去」，
 * 而不是被指去看文件，否则会以为改动已在服务端生效。
 */
export const RECORD_SYNC_FAILED_MESSAGE = '保存失败，费用明细尚未同步到服务端，请重试';

/**
 * 保存动作的收尾顺序（票 17）：先等真实落盘，再决定关不关弹窗。
 *
 * 新增费用这条最高频的路径原先在 `onSubmit` 里立即 `closeRecordModal()`，
 * 而真正的 PUT 要等 450ms 防抖，弹窗关闭时数据根本没发出去，
 * 用户既看不到「正在同步」，也会误以为已经生效。
 *
 * 这里只表达顺序与结果，不做任何 IO，方便在没有 DOM 的单测里直接驱动：
 * - 落盘成功 → 关窗，返回 `{ closed: true }`；
 * - 落盘失败 → **不关窗**，把失败文案交回去由调用方 notify，
 *   让用户留在表单上可以直接重试，而不是对着一个已经消失的弹窗猜结果。
 */
export type RecordSaveOutcome =
  | { closed: true }
  | { closed: false; message: string };

export async function finishRecordSave(
  flush: () => Promise<boolean>,
  close: () => void,
  failedMessage: string = RECORD_SYNC_FAILED_MESSAGE,
): Promise<RecordSaveOutcome> {
  const synced = await flush();
  if (!synced) return { closed: false, message: failedMessage };
  close();
  return { closed: true };
}
