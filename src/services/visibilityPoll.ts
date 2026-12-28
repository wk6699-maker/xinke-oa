/**
 * 页面可见性驱动的轮询定时器（票 56）。
 *
 * 轮询不应在标签页隐藏时继续发请求：每个后台标签页都是一个持续负载源。
 * 这里把「隐藏时暂停、恢复可见时立即补一次并重启节奏」抽成不依赖 React
 * 与全局 document 的小模块，便于在 node 里用假 document 与假定时器单测。
 */

/** 轮询间隔：每 15 秒一次。 */
export const POLL_INTERVAL_MS = 15000;

/** 只用到 document 的这三个成员，便于在单测里传假对象。 */
export type VisibilityDocument = {
  visibilityState: string;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

export type VisibilityPollOptions = {
  poll: () => void;
  intervalMs?: number;
  doc?: VisibilityDocument | null;
  setIntervalImpl?: (handler: () => void, ms: number) => unknown;
  clearIntervalImpl?: (handle: unknown) => void;
};

/**
 * 启动可见性轮询，返回停止函数（清定时器并解绑 visibilitychange）。
 *
 * - 页面隐藏（`visibilityState === 'hidden'`）时不设定时器、不轮询；
 * - 切回可见时立即 poll 一次，再恢复固定节奏；
 * - 没有 document（SSR / 单测环境）时按可见处理，直接开始轮询；
 * - 停止后不再响应可见性变化，也不再轮询。
 */
export function startVisibilityPoll({
  poll,
  intervalMs = POLL_INTERVAL_MS,
  doc = null,
  setIntervalImpl = (handler, ms) => setInterval(handler, ms),
  clearIntervalImpl = (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}: VisibilityPollOptions): () => void {
  let timer: unknown = null;
  let disposed = false;

  const isHidden = () => doc?.visibilityState === 'hidden';

  const stopTimer = () => {
    if (timer !== null) {
      clearIntervalImpl(timer);
      timer = null;
    }
  };

  const startTimer = () => {
    if (disposed || timer !== null || isHidden()) return;
    timer = setIntervalImpl(() => {
      if (!disposed && !isHidden()) poll();
    }, intervalMs);
  };

  const onVisibilityChange = () => {
    if (disposed) return;
    if (isHidden()) {
      stopTimer();
      return;
    }
    // 只有从隐藏切回可见（定时器此前已停）时才立即补一次并重启节奏。
    if (timer === null) {
      poll();
      startTimer();
    }
  };

  doc?.addEventListener('visibilitychange', onVisibilityChange);
  startTimer();

  return () => {
    disposed = true;
    stopTimer();
    doc?.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
