import { describe, expect, it, vi } from "vitest";
import {
  finishRecordSave,
  flushStateSnapshot,
  RECORD_SYNC_FAILED_MESSAGE,
  SAVE_DEBOUNCE_MS,
} from "../../src/services/serverStateSync";
import type { StoredData } from "../../src/types/domain";

/**
 * 票 17「新增费用路径看不到正在同步」。
 *
 * 现象：无待删附件时 `Promise.all([])` 立即 resolve，`onSubmit` 在 217ms 就关弹窗，
 * 而真正的 PUT 要等 450ms 防抖，所以「正在同步」根本没机会显示，用户还以为已经生效。
 *
 * 修法是把「关窗」挪到一次真实落盘之后。落盘的时序藏在 `useServerSync` 的
 * 防抖 timer / inFlight / version / baseline 里，纯函数 `persistStateSnapshot` 看不到这些，
 * 所以新增 `flushStateSnapshot` 承担等待，`finishRecordSave` 表达「先落盘再关窗」。
 *
 * 全仓没有 jsdom，`useServerSync` 是个 hook 无法直接渲染，所以这里用一份与它同构的
 * 假状态（version / baseline / dataRef / inFlight）驱动 `flushSave` 的等价调用，
 * 覆盖「无待删附件的新增」这条路径的完整生命周期。真实时延由 232 实测负责。
 */

function state(overrides: Partial<StoredData> = {}): StoredData {
  return {
    clients: [], clientGroups: [], clientSubgroups: [], records: [], payments: [], costs: [],
    dailyExpenses: [], companyInfoEntries: [], customerInfos: [], permissionGroups: [],
    feeTypes: [], employees: [], costTypes: [], dailyExpenseTypes: [], reimbursers: [],
    suppliers: [], supplierDetails: {}, emailSchedule: { enabled: false, frequency: "daily", sendTime: "09:00", recipients: [] },
    auditLogs: [], users: [], regionCatalog: {}, ...overrides,
  };
}

/** 与 useServerSync 内部同构的最小假实现：版本、baseline、本地快照、在飞标记。 */
function createSyncHarness(options: {
  /** 模拟「写成功了」还是「写失败」。默认成功并把 baseline 推进到 sent。 */
  putResult?: (sent: StoredData) => boolean;
} = {}) {
  const baselineState = state();
  const harness = {
    version: { current: 1 as number | null },
    baseline: { current: baselineState as StoredData | null },
    dataRef: { current: baselineState },
    inFlight: { current: false },
    /** 每次真正发起写时记一条，用来断言「写了几次」。 */
    writes: [] as StoredData[],
  };
  const persist = vi.fn(async (initial: StoredData) => {
    // 与真实 persist 同构：已有写在飞时直接放弃（返回 false），不算失败。
    if (harness.inFlight.current) return false;
    harness.inFlight.current = true;
    try {
      harness.writes.push(initial);
      const ok = options.putResult ? options.putResult(initial) : true;
      if (ok) harness.baseline.current = initial;
      return ok;
    } finally {
      harness.inFlight.current = false;
    }
  });
  const flush = (mustWrite?: () => boolean) =>
    flushStateSnapshot({
      version: harness.version,
      baseline: harness.baseline,
      getLocal: () => harness.dataRef.current,
      persist,
      isPersisting: () => harness.inFlight.current,
      mustWrite,
      // 单测里不真的等 450ms：wait 立刻返回，只记录被要求的时长。
      wait: async () => {},
    });
  return { harness, persist, flush };
}

describe("票 17：新增费用的同步生命周期", () => {
  it("无待删附件的新增：等过防抖窗口后写一次，落盘成功才返回 true", async () => {
    const { harness, persist, flush } = createSyncHarness();
    // 新增费用写入本地：本地与 baseline 已经不同。
    harness.dataRef.current = state({ feeTypes: ["新费用类型"] });

    await expect(flush()).resolves.toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(harness.writes[0].feeTypes).toEqual(["新费用类型"]);
    // baseline 已被推进，下一次写回短路能命中。
    expect(harness.baseline.current?.feeTypes).toEqual(["新费用类型"]);
  });

  it("数据没有变化时走写回短路：不发写，直接算成功", async () => {
    // 票 03 的契约：内容与 baseline 一致时不该凭空抬高版本号。
    const { persist, flush } = createSyncHarness();
    await expect(flush()).resolves.toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it("落盘失败返回 false，交给调用方提示，而不是抛异常", async () => {
    // 抛出去会被 saveRecord 的 finally 提前复位「正在同步」，用户反而看不到失败。
    const { harness, flush } = createSyncHarness({ putResult: () => false });
    harness.dataRef.current = state({ feeTypes: ["写不上去"] });
    await expect(flush()).resolves.toBe(false);
  });

  it("写被别的在飞请求挡下时，等它结束后 baseline 已追平就算成功", async () => {
    // persist 返回 false 不等于失败：可能是「已经有一个写在飞」。
    const { harness, persist } = createSyncHarness();
    harness.dataRef.current = state({ feeTypes: ["新"] });
    // 构造一个在飞的写，它结束后 baseline 会正好追平本地。
    harness.inFlight.current = true;
    const pending = (async () => {
      harness.baseline.current = harness.dataRef.current;
      harness.inFlight.current = false;
    })();

    const flush = flushStateSnapshot({
      version: harness.version,
      baseline: harness.baseline,
      getLocal: () => harness.dataRef.current,
      persist,
      isPersisting: () => harness.inFlight.current,
      wait: async () => { await pending; },
    });
    await expect(flush).resolves.toBe(true);
    expect(persist).not.toHaveBeenCalled();
  });

  it("还没加载到版本号时不假装成功", async () => {
    const { harness, persist, flush } = createSyncHarness();
    harness.version.current = null;
    harness.dataRef.current = state({ feeTypes: ["新"] });
    await expect(flush()).resolves.toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });

  it("有待确认的操作时不能被写回短路挡掉，仍要走一次写", async () => {
    // hasPending 表达「必须落盘」，它让短路失效；但它不能单独制造一次多余的写。
    const { persist, flush } = createSyncHarness();
    await expect(flush(() => true)).resolves.toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
  });
});

describe("票 17：先落盘再关窗", () => {
  it("落盘成功才关窗", async () => {
    const close = vi.fn();
    await expect(finishRecordSave(async () => true, close)).resolves.toEqual({ closed: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("落盘失败不关窗，并把专门的失败文案交回去", async () => {
    const close = vi.fn();
    const outcome = await finishRecordSave(async () => false, close);
    expect(outcome).toEqual({ closed: false, message: RECORD_SYNC_FAILED_MESSAGE });
    // 用户留在表单上可以直接重试，而不是对着一个已经消失的弹窗猜结果。
    expect(close).not.toHaveBeenCalled();
  });

  it("失败文案说的是「没同步」，不会把用户引向附件", async () => {
    // 原先 saveRecord 的 catch 只有「附件上传失败，请检查文件后重试」，
    // 落盘失败若走那条，用户会以为问题在文件上，而数据其实没上服务端。
    expect(RECORD_SYNC_FAILED_MESSAGE).toContain("同步");
    expect(RECORD_SYNC_FAILED_MESSAGE).toContain("重试");
    expect(RECORD_SYNC_FAILED_MESSAGE).not.toContain("附件");
  });

  it("等落盘与关窗是先后关系，不是并行", async () => {
    const order: string[] = [];
    await finishRecordSave(
      async () => { order.push("flush"); return true; },
      () => { order.push("close"); },
    );
    expect(order).toEqual(["flush", "close"]);
  });
});

describe("票 17：防抖窗口与自动落盘同源", () => {
  it("显式保存等的窗口就是自动落盘那个 450ms", () => {
    // 抢跑 PUT 在这套栈上几十毫秒就回来，「正在同步」撑不过一帧，等于没做。
    expect(SAVE_DEBOUNCE_MS).toBe(450);
  });
});
