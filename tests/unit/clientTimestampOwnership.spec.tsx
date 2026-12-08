import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dispatch, SetStateAction } from "react";
import { useFeeOperations } from "../../src/hooks/useFeeOperations";
import {
  CustomerInfoRow,
  FeeRecordRow,
  PaymentRecordRow,
} from "../../src/components/ModulePages";
import type { CostItem, PaymentItem, RecordItem } from "../../src/types/domain";

/**
 * 票 #19：客户端不伪造服务端时间戳。
 *
 * `operatorUpdatedAt` 的权威在服务端（`server/record-operators.mjs` 落盘时盖）。
 * 客户端原先在本地写入时也盖一次 `new Date().toISOString()`，两端必然差几毫秒、
 * 永远不相等——这个字段客户端本来就没有决定权，它只是乐观显示的占位。
 *
 * 本票把客户端那一次盖戳去掉，只保留 `operatorId` / `operatorName`
 * （这两个由当前登录会话决定，客户端知道正确答案）。
 *
 * 验收拆两层：
 * - 行为层：直接驱动 `useFeeOperations`，断言本地新建/编辑的记录不带时间戳；
 * - 展示层：静态渲染三个真实列表行组件，断言缺字段时既不崩也不出 `Invalid Date`。
 * `useClientDomain.saveCustomerInfo` 是真 hook（内部 useState），仓里没有 jsdom 起不了，
 * 改用源码静态断言钉住同一约束。
 */

function stateSetter<T>(initial: T) {
  let value = initial;
  const set: Dispatch<SetStateAction<T>> = (next) => {
    value = typeof next === "function" ? (next as (current: T) => T)(value) : next;
  };
  return { set, get: () => value };
}

const record: RecordItem = {
  id: "r1",
  docId: "doc1",
  clientId: "c1",
  start: "",
  end: "",
  recordDate: "",
  fee: 10,
  paid: 0,
  paymentDate: "",
  method: "",
  feeType: "",
  note: "",
};

const actor = { id: "u1", name: "财务", username: "finance" };

/**
 * 返回 `useFeeOperations` 的依赖，由各用例在自己的回调里调用 hook。
 * 不在这里调 hook：`react-hooks/rules-of-hooks` 会把具名普通函数里的调用判成违规
 * （既有 `businessOperations.spec.ts` 也是同样的写法——在 `it` 回调里直接调）。
 */
function feeDeps(records: ReturnType<typeof stateSetter<RecordItem[]>>) {
  return {
    setRecords: records.set,
    setPayments: stateSetter<PaymentItem[]>([]).set,
    setCosts: stateSetter<CostItem[]>([]).set,
    actor,
  };
}

describe("#19 客户端不伪造 operatorUpdatedAt", () => {
  it("本地新建的费用记录只带操作者身份，不带服务端时间戳", () => {
    const records = stateSetter<RecordItem[]>([]);
    const operations = useFeeOperations(feeDeps(records));
    operations.addRecord(record);
    const created = records.get()[0];
    // 身份保留：UI 要乐观显示「谁操作的」，这个客户端知道正确答案。
    expect(created.operatorId).toBe("u1");
    expect(created.operatorName).toBe("财务");
    // 时间戳留空：等 PUT 响应回来由服务端权威赋值。
    expect(created.operatorUpdatedAt).toBeUndefined();
  });

  it("本地编辑费用记录不新盖时间戳，也不抹掉服务端已给的值", () => {
    const records = stateSetter<RecordItem[]>([]);
    const operations = useFeeOperations(feeDeps(records));
    // 服务端已经确认过的记录：时间戳是服务端的，编辑时应原样保留。
    records.set([{ ...record, operatorUpdatedAt: "2026-12-08T19:15:50.266Z" }]);
    operations.updateRecord("r1", { fee: 20 });
    const edited = records.get()[0];
    expect(edited.fee).toBe(20);
    expect(edited.operatorId).toBe("u1");
    expect(edited.operatorName).toBe("财务");
    expect(edited.operatorUpdatedAt).toBe("2026-12-08T19:15:50.266Z");

    // 本地新建、服务端还没确认过的记录：编辑后仍然没有时间戳。
    const localRecords = stateSetter<RecordItem[]>([]);
    const local = useFeeOperations(feeDeps(localRecords));
    local.addRecord(record);
    local.updateRecord("r1", { fee: 30 });
    expect(localRecords.get()[0].operatorUpdatedAt).toBeUndefined();
  });

  it("没有登录会话时不带任何操作者字段", () => {
    const records = stateSetter<RecordItem[]>([]);
    const operations = useFeeOperations({
      setRecords: records.set,
      setPayments: stateSetter<PaymentItem[]>([]).set,
      setCosts: stateSetter<CostItem[]>([]).set,
      actor: null,
    });
    operations.addRecord(record);
    const created = records.get()[0];
    expect(created.operatorId).toBeUndefined();
    expect(created.operatorName).toBeUndefined();
    expect(created.operatorUpdatedAt).toBeUndefined();
  });

  it("运维资料保存同样不盖服务端时间戳", () => {
    // `saveCustomerInfo` 是 useClientDomain 内部函数，仓里没有 jsdom 起不了 hook。
    // 用源码静态断言钉住同一约束：不许出现 `operatorUpdatedAt: new Date(...)`，
    // 但必须保留 operatorId / operatorName 两行身份快照。
    const source = readFileSync(
      resolve(__dirname, "../../src/hooks/useClientDomain.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/operatorUpdatedAt\s*:\s*new\s+Date\(/);
    expect(source).toMatch(/operatorId:\s*session\.id/);
    expect(source).toMatch(/operatorName:\s*session\.name\s*\|\|\s*session\.username/);
  });
});

describe("#19 缺时间戳时展示层不报错", () => {
  const formatMoney = (value: number) => value.toFixed(2);

  it("费用明细行：没有 operatorUpdatedAt 也能正常渲染操作员", () => {
    const html = renderToStaticMarkup(
      <FeeRecordRow
        record={{ id: "r1", docId: "doc1", fee: 10, operatorId: "u1", operatorName: "财务" }}
        paid={0}
        formatMoney={formatMoney}
        canEdit
        canAddPayment
        canDelete
        onEdit={() => {}}
        onAddPayment={() => {}}
        onDelete={() => {}}
        onNotify={() => {}}
      />,
    );
    expect(html).toContain("财务");
    expect(html).not.toContain("Invalid Date");
    expect(html).not.toContain("NaN");
  });

  it("回款行：没有 operatorUpdatedAt 也能正常渲染操作员", () => {
    const html = renderToStaticMarkup(
      <PaymentRecordRow
        record={{
          id: "p1",
          docId: "doc1",
          paymentDate: "2026-12-08",
          method: "转账",
          amount: 5,
          operatorId: "u1",
          operatorName: "财务",
        }}
        formatMoney={formatMoney}
        canEdit
        canDelete
        onEdit={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(html).toContain("财务");
    expect(html).not.toContain("Invalid Date");
  });

  it("运维资料行：没有 operatorUpdatedAt 也能正常渲染操作员", () => {
    const html = renderToStaticMarkup(
      <CustomerInfoRow
        id="ci1"
        name="资料"
        note=""
        operatorId="u1"
        operatorName="财务"
        canEdit
        canDelete
        onEdit={() => {}}
        onDelete={() => {}}
      />,
    );
    expect(html).toContain("财务");
    expect(html).not.toContain("Invalid Date");
  });

  it("操作者字段整体缺失时回落到「未记录」，不抛异常", () => {
    const html = renderToStaticMarkup(
      <FeeRecordRow
        record={{ id: "r1", docId: "doc1", fee: 10 }}
        paid={0}
        formatMoney={formatMoney}
        canEdit
        canAddPayment
        canDelete
        onEdit={() => {}}
        onAddPayment={() => {}}
        onDelete={() => {}}
        onNotify={() => {}}
      />,
    );
    expect(html).toContain("未记录");
    expect(html).not.toContain("Invalid Date");
  });
});
