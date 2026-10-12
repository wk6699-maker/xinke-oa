import { useCallback, useEffect, useRef, useState } from "react";
import type { StoredData } from "../types/domain";
import type { ApiFetch } from "../services/moduleSyncQueue";
import { mergeStoredData, storedDataEqual } from "../services/stateMerge";
import { canApplyRemotePoll, mergeLoadedState, mergePolledState, persistStateSnapshot } from "../services/serverStateSync";

type VersionedState = { version: number; payload: StoredData | null };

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
  const version = useRef<number | null>(null);
  const baseline = useRef<StoredData | null>(null);
  const inFlight = useRef(false);
  const polling = useRef(false);
  const loadEpoch = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    void load(epoch);
    return () => { loadEpoch.current += 1; };
  }, [load]);

  const persist = useCallback(async (initial: StoredData) => {
    if (!sessionRef.current || version.current === null || inFlight.current) return;
    inFlight.current = true;
    let saved = false;
    try {
      saved = await persistStateSnapshot({
        apiFetch,
        version,
        baseline,
        initial,
        getLocal: () => dataRef.current,
        apply: (next) => applyRef.current(next),
        notify: (message) => notifyRef.current?.(message),
        preparePayload: (candidate) => preparePayloadRef.current?.(candidate) ?? candidate,
        onSaved: (sent) => onSavedRef.current?.(sent),
      });
    } finally {
      inFlight.current = false;
      if (saved && baseline.current && !storedDataEqual(dataRef.current, baseline.current)) {
        setPulse((current) => current + 1);
      } else if (!saved && sessionRef.current && !retryTimer.current) {
        retryTimer.current = setTimeout(() => {
          retryTimer.current = null;
          if (sessionRef.current && !inFlight.current) void persist(dataRef.current);
        }, 15000);
      }
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!hydrated || !sessionId || version.current === null) return;
    if (baseline.current && storedDataEqual(data, baseline.current) && !hasPending) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!inFlight.current) void persist(dataRef.current);
    }, 450);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [data, hydrated, persist, pulse, sessionId, pendingRevision, hasPending]);

  const pollNow = useCallback(async () => {
    if (!hydrated || !sessionRef.current || version.current === null || inFlight.current || polling.current || timer.current) return;
    if (hasPendingRef.current || !canApplyRemotePoll(dataRef.current, baseline.current)) return;
    const requestSession = sessionRef.current;
    const requestEpoch = loadEpoch.current;
    polling.current = true;
    try {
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
    const poll = setInterval(() => void pollNow(), 15000);
    return () => clearInterval(poll);
  }, [hydrated, pollNow, sessionId]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (retryTimer.current) clearTimeout(retryTimer.current);
  }, []);

  return { hydrated, version, pulse, pollNow };
}
