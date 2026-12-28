/**
 * 服务端状态同步：加载与轮询远端快照、提交回款/成本付款/客户删除命令、落盘本地快照，并处理未确认回款的恢复。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { randomUUID } from '../services/uuid';
import type { PaymentItem, StoredData } from "../types/domain";
import type { CostPaymentCommand } from '../types/costPayment';
import type { CustomerReceiptCommand, CustomerReceiptDeleteCommand } from '../types/customerReceipt';
import { matchesPayment, syncCompletedPaymentInfo, upsertPaymentItems } from '../services/paymentChanges';
import { clearPaymentRecovery, readPaymentRecovery, writePaymentRecovery } from '../services/paymentRecovery';
import { readConfirmedPayment, readSavedPayment } from '../services/confirmedPayment';
import type { ApiFetch } from "../services/moduleSyncQueue";
import { mergeStoredData, storedDataEqual, storedDataMatchesBaseline } from "../services/stateMerge";
import { canApplyRemotePoll, flushStateSnapshot, mergeLoadedState, mergePolledState, persistStateSnapshot } from "../services/serverStateSync";
import { startVisibilityPoll } from "../services/visibilityPoll";

type VersionedState = { version: number; payload: StoredData | null };

/** 保存命令等服务端确认的上限，同时也是下面五处自旋的 deadline。 */
export const SYNC_SPIN_LIMIT_MS = 20000;

/**
 * 保存被挡下时给用户的说法（票 02）。
 *
 * 原文案只说「请稍后重试」，没有告诉用户到底在等什么、等多久、能做什么。
 * 三条各自对应一种真实阻塞，且都给出可执行的下一步：等它完成、刷新页面、等满上限。
 */
export const SYNC_MESSAGES = {
  busy: '另一项操作还在处理，请等它完成后再点保存',
  notLoaded: '数据还没加载完，请刷新页面后重试',
  spinTimeout: `上一次同步还没结束，请等 ${SYNC_SPIN_LIMIT_MS / 1000} 秒后再点保存`,
} as const;

export function useServerSync({
  apiFetch,
  sessionId,
  data,
  apply,
  notify,
  preparePayload,
  onSaved,
  pendingRevision = 0,
  hasPending = false,
}: {
  apiFetch: ApiFetch;
  sessionId: string | undefined;
  data: StoredData;
  apply: (data: Partial<StoredData>) => void;
  notify?: (message: string) => void;
  preparePayload?: (data: StoredData) => StoredData;
  onSaved?: (sent: StoredData) => void;
  pendingRevision?: number;
  hasPending?: boolean;
}) {
  const [hydrated, setHydrated] = useState(false);
  const [pulse, setPulse] = useState(0);
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const commandRunning = useRef(false);
  const deletionRequests = useRef(new Map<string, { operationId: string; expectedVersion: number; session: string }>());
  const version = useRef<number | null>(null);
  const baseline = useRef<StoredData | null>(null);
  const inFlight = useRef(false);
  const polling = useRef(false);
  const loadEpoch = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rejectedSnapshot = useRef<StoredData | null>(null);
  const applyRef = useRef(apply);
  const dataRef = useRef(data);
  const notifyRef = useRef(notify);
  const preparePayloadRef = useRef(preparePayload);
  const onSavedRef = useRef(onSaved);
  const hasPendingRef = useRef(hasPending);
  const sessionRef = useRef(sessionId);
  applyRef.current = apply;
  dataRef.current = data;
  notifyRef.current = notify;
  preparePayloadRef.current = preparePayload;
  onSavedRef.current = onSaved;
  hasPendingRef.current = hasPending;
  sessionRef.current = sessionId;

  const load = useCallback(async (epoch: number) => {
    setHydrated(false);
    version.current = null;
    baseline.current = null;
    if (!sessionId) return;
    const atRequest = dataRef.current;
    try {
      const response = await apiFetch("/api/state", { headers: { accept: "application/json" } });
      if (!response.ok) throw new Error("Unable to load server state");
      const remote = await response.json() as VersionedState;
      if (sessionRef.current !== sessionId || loadEpoch.current !== epoch) return;
      try {
        const pending = readPaymentRecovery(window.localStorage, sessionId);
        if (pending && matchesPayment(remote.payload?.payments.find(item => item.id === pending.payment.id), pending.payment)) {
          clearPaymentRecovery(window.localStorage, sessionId, pending.payment.id);
        }
      } catch {
        notifyRef.current?.('未确认回款恢复信息无法读取，请核实原回款，勿重复新建');
      }
      version.current = remote.version;
      baseline.current = remote.payload;
      if (remote.payload) applyRef.current(mergeLoadedState(atRequest, dataRef.current, remote.payload));
    } catch {
      // Keep local data usable when the state service is unavailable.
      if (sessionRef.current === sessionId && loadEpoch.current === epoch) version.current = 0;
    } finally {
      if (sessionRef.current === sessionId && loadEpoch.current === epoch) setHydrated(true);
    }
  }, [apiFetch, sessionId]);

  useEffect(() => {
    const epoch = ++loadEpoch.current;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    rejectedSnapshot.current = null;
    void load(epoch);
    return () => { loadEpoch.current += 1; };
  }, [load]);

  const persist = useCallback(async (initial: StoredData, onFailure?: (message: string) => void) => {
    if (!sessionRef.current || version.current === null || inFlight.current) return false;
    inFlight.current = true;
    const requestSession = sessionRef.current;
    const requestEpoch = loadEpoch.current;
    let saved = false;
    let rejected = false;
    let unchanged = false;
    try {
      saved = await persistStateSnapshot({
        apiFetch,
        version,
        baseline,
        initial,
        getLocal: () => dataRef.current,
        apply: (next) => applyRef.current(next),
        notify: (message) => notifyRef.current?.(message),
        onFailure,
        preparePayload: (candidate) => preparePayloadRef.current?.(candidate) ?? candidate,
        onSaved: (sent) => onSavedRef.current?.(sent),
        onUnchanged: () => { unchanged = true; },
        onRejected: (candidate) => {
          rejected = true;
          rejectedSnapshot.current = candidate;
          if (retryTimer.current) clearTimeout(retryTimer.current);
          retryTimer.current = null;
        },
        isCurrent: () => sessionRef.current === requestSession && loadEpoch.current === requestEpoch,
      });
    } finally {
      inFlight.current = false;
      if (saved) rejectedSnapshot.current = null;
      // 短路保存（服务端已有相同内容）不产生新版本，也就不需要再触发一轮落盘。
      if (saved && !unchanged && !storedDataMatchesBaseline(dataRef.current, baseline.current)) {
        setPulse((current) => current + 1);
      } else if (!saved && !rejected && sessionRef.current === requestSession && loadEpoch.current === requestEpoch && !retryTimer.current) {
        retryTimer.current = setTimeout(() => {
          retryTimer.current = null;
          if (sessionRef.current && !inFlight.current && !commandRunning.current && (!rejectedSnapshot.current || !storedDataEqual(dataRef.current, rejectedSnapshot.current))) void persist(dataRef.current);
        }, 15000);
      }
    }
    return saved;
  }, [apiFetch]);

  useEffect(() => {
    if (!hydrated || !sessionId || version.current === null) return;
    if (rejectedSnapshot.current && storedDataEqual(data, rejectedSnapshot.current)) return;
    if (storedDataMatchesBaseline(data, baseline.current) && !hasPending) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!inFlight.current && !commandRunning.current) void persist(dataRef.current);
    }, 450);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [data, hydrated, persist, pulse, sessionId, pendingRevision, hasPending]);

  const pollNow = useCallback(async () => {
    if (!hydrated || !sessionRef.current || version.current === null || inFlight.current || polling.current || timer.current || commandRunning.current) return;
    if (hasPendingRef.current || !canApplyRemotePoll(dataRef.current, baseline.current)) return;
    const requestSession = sessionRef.current;
    const requestEpoch = loadEpoch.current;
    polling.current = true;
    try {
      // 票 52：轮询先取轻量版本号，版本没变就不必拉整包状态（生产整包约 2MB）。
      // 版本端点只回 { version, updatedAt }，服务端同样校验会话与用户有效性。
      const metaResponse = await apiFetch("/api/state/version", { headers: { accept: "application/json" } });
      if (!metaResponse.ok) return;
      const meta = await metaResponse.json() as { version?: number };
      if (sessionRef.current !== requestSession || loadEpoch.current !== requestEpoch || inFlight.current) return;
      if (typeof meta.version !== "number" || meta.version === version.current) return;
      const response = await apiFetch("/api/state", { headers: { accept: "application/json" } });
      if (!response.ok) return;
      const remote = await response.json() as VersionedState;
      if (sessionRef.current !== requestSession || loadEpoch.current !== requestEpoch || inFlight.current) return;
      // Local edits can happen while the poll request is in flight. Merge
      // against the request's baseline instead of replacing those edits.
      const currentBaseline = baseline.current;
      if (!currentBaseline) return;
      const local = dataRef.current;
      if (remote.payload && remote.version !== version.current) {
        const merged = canApplyRemotePoll(local, currentBaseline)
          ? remote.payload
          : mergePolledState(currentBaseline, local, remote.payload);
        baseline.current = remote.payload;
        version.current = remote.version;
        applyRef.current(merged);
        if (!storedDataEqual(merged, remote.payload)) {
          notifyRef.current?.("发现远端更新，已与本地未同步修改合并");
        } else {
          notifyRef.current?.("数据已同步到其他用户的最新修改");
        }
        if (!storedDataEqual(merged, remote.payload)) setPulse((current) => current + 1);
      }
    } catch {
      // The next scheduled poll retries transient failures.
    } finally {
      polling.current = false;
    }
  }, [apiFetch, hydrated]);

  useEffect(() => {
    if (!hydrated || !sessionId) return;
    // 票 56：页面隐藏时暂停轮询，恢复可见时立即补一次并恢复 15 秒节奏。
    // pollNow 自身的守卫（inFlight/polling/timer/commandRunning/hasPending）不变。
    return startVisibilityPoll({
      poll: () => void pollNow(),
      doc: typeof document === "undefined" ? null : document,
    });
  }, [hydrated, pollNow, sessionId]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (retryTimer.current) clearTimeout(retryTimer.current);
  }, []);

  const deleteCustomer = async (clientId: string) => {
    if (commandRunning.current) throw new Error("客户删除正在处理中，请稍候");
    if (!hydrated || !sessionRef.current || version.current === null) throw new Error(SYNC_MESSAGES.notLoaded);
    commandRunning.current = true;
    setDeletingCustomer(true);
    const requestSession = sessionRef.current;
    try {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const deadline = Date.now() + SYNC_SPIN_LIMIT_MS;
      while (inFlight.current || polling.current) {
        if (Date.now() > deadline) throw new Error(SYNC_MESSAGES.spinTimeout);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if ((hasPendingRef.current || !storedDataMatchesBaseline(dataRef.current, baseline.current)) && !await persist(dataRef.current)) {
        throw new Error("未保存的修改同步失败，客户未删除，请重试");
      }
      if (sessionRef.current !== requestSession) throw new Error("登录状态已变更，请重试");
      const before = baseline.current;
      let command = deletionRequests.current.get(clientId);
      if (!command || command.session !== requestSession) {
        command = { operationId: randomUUID(), expectedVersion: version.current!, session: requestSession! };
        deletionRequests.current.set(clientId, command);
      }
      let response: Response | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await apiFetch(`/api/clients/${encodeURIComponent(clientId)}/delete`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ operationId: command.operationId, expectedVersion: command.expectedVersion }),
          });
          if (response.status < 500 || attempt === 1) break;
        } catch {
          if (attempt === 1) throw new Error("删除结果暂未确认，请重试或刷新查看");
        }
      }
      if (!response) throw new Error("删除结果暂未确认，请重试或刷新查看");
      const result = await response.json() as VersionedState & { error?: string; result: { cleanupPending: boolean } };
      if (!response.ok) {
        if (response.status < 500) deletionRequests.current.delete(clientId);
        if (response.status === 409) {
          const refresh = await apiFetch("/api/state");
          if (refresh.ok) {
            const latest = await refresh.json() as VersionedState;
            if (latest.payload && sessionRef.current === requestSession) {
              const merged = mergeStoredData(baseline.current, dataRef.current, latest.payload);
              baseline.current = latest.payload;
              version.current = latest.version;
              dataRef.current = merged;
              applyRef.current(merged);
            }
          }
        }
        throw new Error(result.error || "客户删除失败，请重试");
      }
      if (sessionRef.current !== requestSession || !result.payload) throw new Error("登录状态已变更，请刷新查看删除结果");
      const merged = mergeStoredData(before, dataRef.current, result.payload);
      version.current = result.version;
      baseline.current = result.payload;
      dataRef.current = merged;
      applyRef.current(merged);
      deletionRequests.current.delete(clientId);
      return result.result;
    } finally {
      commandRunning.current = false;
      setDeletingCustomer(false);
      setPulse(current => current + 1);
    }
  };

  const payCosts = async (command: CostPaymentCommand) => {
    if (commandRunning.current) throw new Error(SYNC_MESSAGES.busy);
    if (!hydrated || !sessionRef.current || version.current === null) throw new Error(SYNC_MESSAGES.notLoaded);
    commandRunning.current = true;
    const requestSession = sessionRef.current;
    try {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const deadline = Date.now() + SYNC_SPIN_LIMIT_MS;
      while (inFlight.current || polling.current) {
        if (Date.now() > deadline) throw new Error(SYNC_MESSAGES.spinTimeout);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if ((hasPendingRef.current || !storedDataMatchesBaseline(dataRef.current, baseline.current)) && !await persist(dataRef.current)) {
        throw new Error("成本修改同步失败，请重试后付款");
      }
      if (sessionRef.current !== requestSession) throw new Error("登录状态已变更，请重试");
      const before = baseline.current;
      const response = await apiFetch("/api/cost-payments", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command),
      });
      const result = await response.json() as VersionedState & { error?: string };
      if (!response.ok) throw Object.assign(new Error(result.error || "付款保存失败，请重试"), { status: response.status });
      if (sessionRef.current !== requestSession || !result.payload) throw new Error("登录状态已变更，请刷新查看付款结果");
      const merged = mergeStoredData(before, dataRef.current, result.payload);
      baseline.current = result.payload;
      version.current = result.version;
      dataRef.current = merged;
      applyRef.current(merged);
      notifyRef.current?.("成本付款已保存并已入账");
    } finally {
      commandRunning.current = false;
      setPulse(current => current + 1);
    }
  };

  const receivePayment = async (command: CustomerReceiptCommand) => {
    if (commandRunning.current) throw new Error(SYNC_MESSAGES.busy);
    if (!hydrated || !sessionRef.current || version.current === null) throw new Error(SYNC_MESSAGES.notLoaded);
    commandRunning.current = true;
    const requestSession = sessionRef.current;
    try {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const deadline = Date.now() + SYNC_SPIN_LIMIT_MS;
      while (inFlight.current || polling.current) {
        if (Date.now() > deadline) throw new Error(SYNC_MESSAGES.spinTimeout);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if ((hasPendingRef.current || !storedDataMatchesBaseline(dataRef.current, baseline.current)) && !await persist(dataRef.current)) {
        throw new Error('数据同步失败，请重试后登记收款');
      }
      if (sessionRef.current !== requestSession) throw new Error('登录状态已变更，请重试');
      const before = baseline.current;
      const response = await apiFetch('/api/customer-receipts', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command),
      });
      const result = await response.json() as VersionedState & { error?: string };
      if (!response.ok) throw Object.assign(new Error(result.error || '回款保存失败，请重试'), { status: response.status });
      if (sessionRef.current !== requestSession || !result.payload) throw new Error('登录状态已变更，请刷新查看回款结果');
      const merged = mergeStoredData(before, dataRef.current, result.payload);
      baseline.current = result.payload;
      version.current = result.version;
      dataRef.current = merged;
      applyRef.current(merged);
    } finally {
      commandRunning.current = false;
      setPulse(current => current + 1);
    }
  };

  const deletePayment = async (command: CustomerReceiptDeleteCommand) => {
    if (commandRunning.current) throw new Error(SYNC_MESSAGES.busy);
    if (!hydrated || !sessionRef.current || version.current === null) throw new Error(SYNC_MESSAGES.notLoaded);
    commandRunning.current = true;
    const requestSession = sessionRef.current;
    try {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const deadline = Date.now() + SYNC_SPIN_LIMIT_MS;
      while (inFlight.current || polling.current) {
        if (Date.now() > deadline) throw new Error(SYNC_MESSAGES.spinTimeout);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if (sessionRef.current !== requestSession) throw new Error('登录状态已变更，请重试');
      const before = baseline.current;
      const response = await apiFetch('/api/customer-receipts', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command),
      });
      const result = await response.json() as VersionedState & { error?: string };
      if (!response.ok) throw Object.assign(new Error(result.error || '删除回款失败，请重试'), { status: response.status });
      if (sessionRef.current !== requestSession || !result.payload) throw new Error('登录状态已变更，请刷新查看删除结果');
      const merged = mergeStoredData(before, dataRef.current, result.payload);
      baseline.current = result.payload;
      version.current = result.version;
      dataRef.current = merged;
      applyRef.current(merged);
    } finally {
      commandRunning.current = false;
      setPulse(current => current + 1);
    }
  };

  const savePayment = async (payment: PaymentItem, editing: boolean) => {
    if (commandRunning.current) throw new Error(SYNC_MESSAGES.busy);
    if (!hydrated || !sessionRef.current || version.current === null) throw new Error(SYNC_MESSAGES.notLoaded);
    commandRunning.current = true;
    const requestSession = sessionRef.current;
    try {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const deadline = Date.now() + SYNC_SPIN_LIMIT_MS;
      while (inFlight.current || polling.current) {
        if (Date.now() > deadline) throw new Error(SYNC_MESSAGES.spinTimeout);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if (sessionRef.current !== requestSession) throw new Error('登录状态已变更，请重试');
      writePaymentRecovery(window.localStorage, requestSession, payment, editing);
      let paymentDifference = '';
      const confirmed = await readConfirmedPayment(apiFetch, payment, message => { paymentDifference = message; });
      if (sessionRef.current !== requestSession) throw new Error('登录状态已变更，请重试');
      if (confirmed?.payload) {
        const merged = mergeStoredData(baseline.current, dataRef.current, confirmed.payload);
        baseline.current = confirmed.payload;
        version.current = confirmed.version;
        dataRef.current = merged;
        applyRef.current(merged);
        clearPaymentRecovery(window.localStorage, requestSession, payment.id);
        return;
      }
      const payments = upsertPaymentItems(dataRef.current.payments, payment);
      const candidate = { ...dataRef.current, payments, records: syncCompletedPaymentInfo(payments, dataRef.current.records) };
      dataRef.current = candidate;
      applyRef.current(candidate);
      let failureMessage = '';
      if (!await persist(candidate, message => { failureMessage = message; })) {
        if (failureMessage.includes('不可直接修改') && paymentDifference) {
          throw new Error(`${failureMessage}。${paymentDifference}。如需保留原回款，请点击“使用已入账数据”。`);
        }
        throw new Error(failureMessage || '回款保存结果尚未确认，请重试，勿重复新建回款');
      }
      if (sessionRef.current !== requestSession) throw new Error('登录状态已变更，请刷新查看回款结果');
      if (!matchesPayment(baseline.current?.payments.find(item => item.id === payment.id), payment)) {
        throw new Error('回款数据已变化，请核实后重试');
      }
      clearPaymentRecovery(window.localStorage, requestSession, payment.id);
    } finally {
      commandRunning.current = false;
      setPulse(current => current + 1);
    }
  };

  const restoreSavedPayment = async (id: string, clientId: string) => {
    if (commandRunning.current) throw new Error(SYNC_MESSAGES.busy);
    if (!hydrated || !sessionRef.current) throw new Error(SYNC_MESSAGES.notLoaded);
    commandRunning.current = true;
    const requestSession = sessionRef.current;
    try {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const deadline = Date.now() + SYNC_SPIN_LIMIT_MS;
      while (inFlight.current || polling.current) {
        if (Date.now() > deadline) throw new Error(SYNC_MESSAGES.spinTimeout);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const remote = await readSavedPayment(apiFetch, id, clientId);
      if (sessionRef.current !== requestSession) throw new Error('登录状态已变更，请重试');
      const merged = mergeStoredData(baseline.current, dataRef.current, remote.payload!);
      // Discard only this receipt's local draft after explicit user confirmation.
      merged.payments = merged.payments.some(item => item.id === id)
        ? merged.payments.map(item => item.id === id ? remote.payment : item)
        : [remote.payment, ...merged.payments];
      baseline.current = remote.payload;
      version.current = remote.version;
      dataRef.current = merged;
      applyRef.current(merged);
      clearPaymentRecovery(window.localStorage, requestSession, id);
      return remote.payment;
    } finally {
      commandRunning.current = false;
      setPulse(current => current + 1);
    }
  };

  /**
   * 等本次本地修改真正落盘（票 17）。
   *
   * 平时的落盘是上面那个 450ms 防抖 useEffect 的副作用，发生在保存动作返回之后，
   * 所以「点保存 → 立刻关窗」的路径上数据其实还没发出去。显式保存（新增费用）
   * 用这个入口在关窗之前等一次真实写，让「正在同步」持续到它成功或失败。
   *
   * 返回 `true` = 已与服务端一致（本次可能因写回短路而没发 PUT，或期间别的写已追平）；
   * 返回 `false` = 需要写但没写成。**失败不抛异常**，由调用方决定怎么提示 ——
   * 抛出去会被 saveRecord 的 finally 提前复位「正在同步」，用户反而看不到失败。
   */
  const flushSave = useCallback(() => flushStateSnapshot({
    version,
    baseline,
    getLocal: () => dataRef.current,
    persist: (initial) => persist(initial),
    isPersisting: () => inFlight.current,
    mustWrite: () => hasPendingRef.current,
  }), [persist]);

  return { hydrated, version, pulse, pollNow, flushSave, deleteCustomer, deletingCustomer, payCosts, receivePayment, deletePayment, savePayment, restoreSavedPayment };
}
