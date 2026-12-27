import { describe, expect, it } from "vitest";
import {
  changedStateModules,
  deepEqual,
  mergeStoredData,
  projectServerShape,
  storedDataEqual,
  storedDataMatchesBaseline,
} from "../../src/services/stateMerge";
import type { StoredData } from "../../src/types/domain";

function state(overrides: Partial<StoredData> = {}): StoredData {
  return {
    clients: [], clientGroups: [], clientSubgroups: [], records: [], payments: [], costs: [],
    dailyExpenses: [], companyInfoEntries: [], customerInfos: [], permissionGroups: [],
    feeTypes: [], employees: [], costTypes: [], dailyExpenseTypes: [], reimbursers: [],
    suppliers: [], supplierDetails: {}, emailSchedule: { enabled: false, frequency: "daily", sendTime: "09:00", recipients: [] },
    auditLogs: [], users: [], regionCatalog: {}, ...overrides,
  };
}

describe("mergeStoredData", () => {
  it("preserves confirmed cost payments while merging a concurrent note edit", () => {
    const base = state({ costs: [{ id: "cost", clientId: "client", docId: "fee", amount: 20, supplier: "上下游", paymentStatus: "unpaid", note: "原备注", createdAt: "2026-10-24" }] });
    const local = state({ costs: [{ ...base.costs[0], amount: 40, supplier: "其他上下游", note: "本地备注" }] });
    const remote = state({ costs: [{ ...base.costs[0], paymentStatus: "paid", paymentRecords: [{ id: "payment", costIds: ["cost"], amount: 20, totalAmount: 20, supplier: "上下游", paymentDate: "2026-10-24", createdAt: "2026-10-24", operatorId: "admin", operatorName: "管理员", attachments: [] }] }] });
    expect(mergeStoredData(base, local, remote).costs).toEqual([{ ...remote.costs[0], note: "本地备注" }]);
  });
  it("combines independent edits to the same record and preserves remote additions", () => {
    const base = state({ clients: [{ id: "c1", name: "Old", phone: "100", company: "A", email: "", startDate: "", endDate: "", createdAt: "", groupId: "g" }] });
    const local = state({ clients: [{ ...base.clients[0], phone: "200" }] });
    const remote = state({ clients: [{ ...base.clients[0], company: "B" }, { id: "c2", name: "Remote", phone: "", company: "", email: "", startDate: "", endDate: "", createdAt: "", groupId: "g" }] });

    expect(mergeStoredData(base, local, remote).clients).toEqual([
      { ...base.clients[0], phone: "200", company: "B" }, remote.clients[1],
    ]);
  });

  it("does not replace locally changed permissions with a remote snapshot", () => {
    const base = state({ permissionGroups: [{ id: "role", name: "Finance", permissions: ["dashboard"] }] });
    const local = state({ permissionGroups: [{ id: "role", name: "Finance", permissions: ["dashboard", "payment"] }] });
    const remote = state({ permissionGroups: [{ id: "role", name: "Finance team", permissions: ["dashboard", "clients"] }] });

    expect(mergeStoredData(base, local, remote).permissionGroups).toEqual([
      { id: "role", name: "Finance team", permissions: ["dashboard", "payment", "clients"] },
    ]);
  });

  it("keeps local updates and deletions while accepting unrelated remote changes", () => {
    const base = state({ payments: [{ id: "p1", note: "old", amount: 10, docId: "", clientId: "", paymentDate: "", method: "" }, { id: "p2", note: "remove", amount: 5, docId: "", clientId: "", paymentDate: "", method: "" }] });
    const local = state({ payments: [{ ...base.payments[0], note: "local" }] });
    const remote = state({ payments: [{ ...base.payments[0], note: "old", amount: 15 }, base.payments[1], { ...base.payments[0], id: "p3", note: "remote" }] });

    expect(mergeStoredData(base, local, remote).payments).toEqual([
      { ...base.payments[0], note: "local", amount: 15 }, { ...base.payments[0], id: "p3", note: "remote" },
    ]);
  });
});

describe("storedDataEqual", () => {
  it("treats the same content in a different key order as equal", () => {
    const ordered = state({ feeTypes: ["a"], emailSchedule: { enabled: true, frequency: "daily", sendTime: "09:00", recipients: ["x"] } });
    const reordered = { feeTypes: ["a"], ...ordered } as StoredData;

    expect(storedDataEqual(ordered, reordered)).toBe(true);
    expect(deepEqual({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(deepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });

  it("still detects content differences, including nested arrays and null versus missing", () => {
    expect(storedDataEqual(state(), state({ feeTypes: ["b"] }))).toBe(false);
    expect(deepEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(deepEqual({ a: null }, { a: undefined })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: "1" })).toBe(false);
  });
});

describe("storedDataMatchesBaseline", () => {
  it("treats an untouched snapshot as unchanged even when the server omits empty collections", () => {
    const local = state({ costs: [{ id: "c1", docId: "d1", clientId: "k1", amount: 10, note: "", createdAt: "2026-01-01", attachments: [] } as never] });
    // 服务端存档里自动账目没有 attachments 键，也没有空数组成员；客户端快照补了 []。
    const remote = state({ costs: [{ id: "c1", docId: "d1", clientId: "k1", amount: 10, note: "", createdAt: "2026-01-01" } as never] });

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
    expect(projectServerShape({ a: [], b: [1], c: { d: [] } })).toEqual({ b: [1], c: {} });
  });

  it("still treats a locally edited snapshot as unchanged when the edit lands on the baseline value", () => {
    const baseline = state({ feeTypes: ["a", "b"] });
    const local = state({ feeTypes: ["a", "b"] });

    // 本地编辑过又改回同一个值：写上去服务端也不会有变化，应当短路。
    expect(storedDataMatchesBaseline(local, baseline)).toBe(true);
  });

  it("never short-circuits while the local snapshot carries an unsynced change", () => {
    const baseline = state({ feeTypes: ["a"] });

    expect(storedDataMatchesBaseline(state({ feeTypes: ["a", "b"] }), baseline)).toBe(false);
    expect(storedDataMatchesBaseline(state({ clients: [{ id: "k1" } as never] }), baseline)).toBe(false);
    expect(storedDataMatchesBaseline(state(), null)).toBe(false);
  });

  it("never short-circuits when the local snapshot empties a collection the baseline still holds", () => {
    // 清空是真实的编辑动作：删掉最后一个费用类型 / 最后一位客户。
    // 若投影把「空数组键」整个丢掉，本地 [] 与 baseline 的非空集合会双双变成「键不存在」，
    // 于是被误判为相等、跳过 PUT，删除就丢了。
    expect(storedDataMatchesBaseline(state({ feeTypes: [] }), state({ feeTypes: ["a"] }))).toBe(false);
    expect(
      storedDataMatchesBaseline(state({ clients: [] }), state({ clients: [{ id: "k1" } as never] })),
    ).toBe(false);
    // 反向同样要拦住：本地还留着集合、baseline 已被清空。
    expect(storedDataMatchesBaseline(state({ feeTypes: ["a"] }), state({ feeTypes: [] }))).toBe(false);
  });

  it("ignores server-only top-level fields the client never holds", () => {
    const local = state();
    const remote = { ...state(), borrowingBorrowers: [{ id: "b1" }] } as StoredData;

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
  });

  it("ignores server-assigned fields nested inside collection entries", () => {
    // 服务端在 PUT 时才补 recordNumber / invoiceSourceVersion（server/record-numbering.mjs、
    // server/customer-invoice-sources.mjs），客户端本地条目永远没有这两个键。
    // 只对齐顶层键的话 records 整个数组被原样搬过去，deepEqual 必为假 —— 短路永久失效，
    // 客户端进入每 ~650ms 一次的全量 PUT 循环（#18）。
    const local = state({ records: [{ id: "r1", amount: 100 } as never] });
    const remote = state({
      records: [{ id: "r1", amount: 100, recordNumber: "FY-20261209-00022", invoiceSourceVersion: 1 } as never],
    });

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
  });

  it("ignores server-assigned fields inside nested arrays of collection entries", () => {
    // 递归要一直往下：entries 里的 attachments 也是数组，元素同样是对象。
    const local = state({
      costs: [{ id: "c1", amount: 20, attachments: [{ id: "a1", name: "凭证.pdf" }] } as never],
    });
    const remote = state({
      costs: [{
        id: "c1",
        amount: 20,
        attachments: [{ id: "a1", name: "凭证.pdf", uploadedBy: "admin", uploadedAt: "2026-12-09T00:00:00.000Z" }],
      } as never],
    });

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
  });

  it("still reports a real local edit inside a collection entry as a difference", () => {
    // 嵌套键集对齐只裁剪「本地没有的键」，本地改过的值必须照旧判为不同，否则编辑会丢。
    const remote = state({ records: [{ id: "r1", amount: 100, recordNumber: "FY-1" } as never] });

    expect(storedDataMatchesBaseline(state({ records: [{ id: "r1", amount: 200 } as never] }), remote)).toBe(false);
    expect(
      storedDataMatchesBaseline(state({ records: [{ id: "r1", amount: 100, note: "新备注" } as never] }), remote),
    ).toBe(false);
  });

  it("still reports added or removed entries as a difference", () => {
    // 条目数变化是真实编辑：本地新增 / 删除一条都不能被裁剪成「相等」。
    const remote = state({ records: [{ id: "r1", amount: 100, recordNumber: "FY-1" } as never] });

    expect(storedDataMatchesBaseline(state({ records: [] }), remote)).toBe(false);
    expect(
      storedDataMatchesBaseline(
        state({ records: [{ id: "r1", amount: 100 } as never, { id: "r2", amount: 5 } as never] }),
        remote,
      ),
    ).toBe(false);
  });

  it("ignores an operator timestamp the client stamped differently from the server", () => {
    // 真实形状（232 抓包，2026-12-08）：客户端本地写入时盖 19:35:46.989Z，
    // 服务端落盘时盖 19:35:47.724Z，两个值必然差几毫秒。两边都有这个键、值都不同于
    // base，mergeValue 的四级回落全不成立，标量落到最后的 `return local`——
    // 本地永远不收敛，每一轮轮询都判成「有未同步改动」。按值比较治不了，只能不参与比较。
    const local = state({
      records: [{ id: "r1", fee: 100, operatorUpdatedAt: "2026-12-08T19:35:46.989Z" } as never],
    });
    const remote = state({
      records: [{
        id: "r1",
        fee: 100,
        operatorUpdatedAt: "2026-12-08T19:35:47.724Z",
        recordNumber: "FY-20261209-00007",
        invoiceSourceVersion: 1,
      } as never],
    });

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
  });

  it("ignores server-owned fields on inventory documents and lines, not just records", () => {
    // recordNumber 也出现在库存单据上（server/record-numbering.mjs 一并编号），
    // 只在 records 上剥不够，必须递归。
    const local = state({
      inventory: {
        documents: [{ id: "d1", amount: 10 }],
        lines: [{ id: "l1", qty: 2 }],
      } as never,
    });
    const remote = state({
      inventory: {
        documents: [{ id: "d1", amount: 10, recordNumber: "FY-INV-00001", operatorId: "u1" }],
        lines: [{ id: "l1", qty: 2, recordNumber: "FY-INV-00001-1", operatorName: "王科" }],
      } as never,
    });

    expect(storedDataMatchesBaseline(local, remote)).toBe(true);
  });

  it("still reports a business field change on an entry that also carries operator fields", () => {
    // 剥离只丢服务端所有权字段，业务字段改过必须照旧判不等——防止剥过头把真改动也吞了。
    const remote = state({
      records: [{ id: "r1", fee: 100, operatorUpdatedAt: "2026-12-08T19:35:47.724Z", recordNumber: "FY-1" } as never],
    });
    const local = state({
      records: [{ id: "r1", fee: 250, operatorUpdatedAt: "2026-12-08T19:35:46.989Z" } as never],
    });

    expect(storedDataMatchesBaseline(local, remote)).toBe(false);
  });

  it("keeps operator fields meaningful for local-to-local comparison", () => {
    // 边界：剥离只发生在「本地 vs 服务端」这条路径上。
    // deepEqual / storedDataEqual 是本地前后比较，必须保留这些字段——
    // 否则只差一个操作人时间戳的两份本地快照会被误判相等，编辑会丢。
    const before = state({ records: [{ id: "r1", fee: 100, operatorUpdatedAt: "2026-12-08T19:35:46.989Z" } as never] });
    const after = state({ records: [{ id: "r1", fee: 100, operatorUpdatedAt: "2026-12-08T19:35:47.724Z" } as never] });

    expect(deepEqual(before, after)).toBe(false);
    expect(storedDataEqual(before, after)).toBe(false);
  });
});

/**
 * #20（复核 BLOCKER R-01）：写回短路曾吞掉「清空嵌套数组」。
 *
 * `projectServerShape` 递归时硬编码了 `projectServerShape(entry, true)`，把嵌套层的
 * 空数组一律当成「服务端会省略的缺键」丢掉。于是「本地把某个嵌套数组清空」被判成
 * 「与 baseline 一致」——`useRecordDomain.ts:512-520` 移除最后一个附件后
 * `flushStateSnapshot` 的 `upToDate()` 返回 true，PUT 根本不发，服务端 state 里
 * 留下指向已删文件的断链附件，刷新后附件「复活」但打不开。
 *
 * 四个探针场景取自票面（队长在 232 上复现，前三条当时断言为 true 是 bug）。
 */
describe("storedDataMatchesBaseline 与嵌套空数组（#20）", () => {
  it("reports emptying attachments inside a record as a difference", () => {
    // 移除最后一个附件：本地 [{id:'a1'}] → []，服务端 baseline 仍留着 [{id:'a1'}]。
    // 这是真实编辑，必须发 PUT 把服务端的附件清掉，否则文件删了、state 还指着它。
    const local = state({ records: [{ id: "r1", fee: 100, attachments: [] } as never] });
    const baseline = state({ records: [{ id: "r1", fee: 100, attachments: [{ id: "a1", name: "凭证.pdf" }] } as never] });

    expect(storedDataMatchesBaseline(local, baseline)).toBe(false);
  });

  it("reports dropping the attachments key inside a record as a difference", () => {
    // 整个删掉 attachments 键同样是编辑（条目整体被替换），不能因为「键不存在」
    // 与「服务端省略该键」形状相同就被归一掉。
    const local = state({ records: [{ id: "r1", fee: 100 } as never] });
    const baseline = state({ records: [{ id: "r1", fee: 100, attachments: [{ id: "a1", name: "凭证.pdf" }] } as never] });

    expect(storedDataMatchesBaseline(local, baseline)).toBe(false);
  });

  it("reports emptying paymentRecords inside a cost as a difference", () => {
    // 同一条后果链也适用于成本付款记录：清空是真实编辑，不能短路。
    const local = state({ costs: [{ id: "c1", amount: 20, paymentRecords: [] } as never] });
    const baseline = state({
      costs: [{
        id: "c1",
        amount: 20,
        paymentRecords: [{ id: "p1", amount: 20, paymentDate: "2026-12-01" }],
      } as never],
    });

    expect(storedDataMatchesBaseline(local, baseline)).toBe(false);
  });

  it("still treats a client-side empty array as unchanged when the baseline omits the key", () => {
    // 对照组（设计意图，必须保持 true）：服务端存档本来就没有 attachments 键
    // （自动账目由服务端生成，写库时省略空数组），客户端快照补出 [] 不是编辑。
    // 修 #20 不能把这条也判成差异，否则短路永久失效，回到 #18 的 PUT 循环。
    const local = state({ costs: [{ id: "c1", amount: 20, note: "", attachments: [] } as never] });
    const baseline = state({ costs: [{ id: "c1", amount: 20, note: "" } as never] });

    expect(storedDataMatchesBaseline(local, baseline)).toBe(true);
  });
});

describe("changedStateModules", () => {
  it("lists only the array collections that differ from the baseline", () => {
    const baseline = state({ feeTypes: ["a"] });
    const local = state({ feeTypes: ["a", "b"], records: [{ id: "r1", amount: 1 } as never] });

    expect(changedStateModules(local, baseline)).toEqual({ modules: ["records", "feeTypes"], needsWholeWrite: false });
  });

  it("asks for a whole write when a non-array key changed", () => {
    const baseline = state();
    const local = state({ emailSchedule: { ...baseline.emailSchedule, enabled: true } });

    expect(changedStateModules(local, baseline)).toEqual({ modules: [], needsWholeWrite: true });
  });

  it("asks for a whole write when there is no baseline yet", () => {
    expect(changedStateModules(state(), null)).toEqual({ modules: [], needsWholeWrite: true });
  });

  it("treats a local empty array omitted by the baseline as unchanged", () => {
    const baseline = state({ records: [{ id: "r1", fee: 1 } as never] });
    const local = state({ records: [{ id: "r1", fee: 1, attachments: [] } as never] });

    expect(changedStateModules(local, baseline)).toEqual({ modules: [], needsWholeWrite: false });
  });

  it("treats server-owned fields as unchanged so a stamped entry does not trigger a module PUT", () => {
    const baseline = state({ records: [{ id: "r1", fee: 1, recordNumber: "FY-1" } as never] });
    const local = state({ records: [{ id: "r1", fee: 1 } as never] });

    expect(changedStateModules(local, baseline)).toEqual({ modules: [], needsWholeWrite: false });
  });
});
