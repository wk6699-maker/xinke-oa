import { describe, expect, it, vi } from "vitest";
import type { Dispatch, SetStateAction } from "react";
import { useClientOperations } from "../../src/hooks/useClientOperations";
import { useFeeOperations } from "../../src/hooks/useFeeOperations";
import { usePaymentOperations } from "../../src/hooks/usePaymentOperations";
import type { Client, CostItem, CustomerInfo, PaymentItem, RecordItem } from "../../src/types/domain";

function stateSetter<T>(initial: T) {
  let value = initial;
  const set: Dispatch<SetStateAction<T>> = (next) => {
    value = typeof next === "function" ? (next as (current: T) => T)(value) : next;
  };
  return { set, get: () => value };
}

const client: Client = { id: "c1", name: "A", company: "Alpha", phone: "", email: "", startDate: "", endDate: "", createdAt: "", groupId: "g" };
const record: RecordItem = { id: "r1", docId: "doc1", clientId: "c1", start: "", end: "", recordDate: "", fee: 10, paid: 0, paymentDate: "", method: "", feeType: "", note: "" };
const payment: PaymentItem = { id: "p1", docId: "doc1", clientId: "c1", paymentDate: "", method: "", amount: 5, note: "" };
const cost: CostItem = { id: "co1", docId: "doc1", clientId: "c1", amount: 3, note: "", createdAt: "" };

describe("business operations", () => {
  it("immediately attributes new and edited fees to the logged-in operator", () => {
    const records = stateSetter<RecordItem[]>([]);
    const operations = useFeeOperations({
      setRecords: records.set, setPayments: stateSetter<PaymentItem[]>([]).set,
      setCosts: stateSetter<CostItem[]>([]).set,
      actor: { id: "u1", name: "财务", username: "finance" },
    });
    operations.addRecord(record);
    expect(records.get()[0]).toMatchObject({ operatorId: "u1", operatorName: "财务" });
    records.set([{ ...record, operatorId: "old", operatorName: "旧人员" }]);
    operations.updateRecord(record.id, { fee: 20 });
    expect(records.get()[0]).toMatchObject({ fee: 20, operatorId: "u1", operatorName: "财务" });
  });
  it("keeps fee deletion scoped to its linked payment and cost records", () => {
    const records = stateSetter([record, { ...record, id: "r2", docId: "doc2" }]);
    const payments = stateSetter([payment, { ...payment, id: "p2", docId: "doc2" }]);
    const costs = stateSetter([cost, { ...cost, id: "co2", docId: "doc2" }]);
    const operations = useFeeOperations({ setRecords: records.set, setPayments: payments.set, setCosts: costs.set });

    operations.removeRecordAndRelated("r1", "doc1");
    expect(records.get().map((item) => item.id)).toEqual(["r2"]);
    expect(payments.get().map((item) => item.id)).toEqual(["p2"]);
    expect(costs.get().map((item) => item.id)).toEqual(["co2"]);
  });

  it("updates a payment and its record due date without replacing unrelated entries", () => {
    const records = stateSetter([record, { ...record, id: "r2", docId: "doc2" }]);
    const payments = stateSetter([payment, { ...payment, id: "p2", docId: "doc2" }]);
    const operations = usePaymentOperations({ setRecords: records.set, setPayments: payments.set });

    operations.upsertPayment({ ...payment, amount: 7, expectedPaymentDate: "2026-09-23" }, "p1", [payment, { ...payment, id: "p2", docId: "doc2" }]);
    expect(payments.get().map((item) => item.amount)).toEqual([7, 5]);
    expect(records.get().map((item) => item.paymentDate)).toEqual(["", ""]);
  });

  it("updates fee payment information after cumulative receipts fully settle it", () => {
    const records = stateSetter([{ ...record, fee: 10, method: "未付款" }]);
    const payments = stateSetter([{ ...payment, amount: 4 }]);
    const operations = usePaymentOperations({ setRecords: records.set, setPayments: payments.set });

    operations.upsertPayment({ ...payment, id: "p2", amount: 6, method: "微信支付" }, null, [payments.get()[0]]);

    expect(records.get()[0].method).toBe("微信支付");
  });

  it("retains customer details when the server refuses deletion", async () => {
    const clients = stateSetter([client, { ...client, id: "c2", company: "Beta" }]);
    const records = stateSetter([record, { ...record, id: "r2", clientId: "c2" }]);
    const payments = stateSetter([payment, { ...payment, id: "p2", clientId: "c2" }]);
    const costs = stateSetter([cost, { ...cost, id: "co2", clientId: "c2" }]);
    const infos = stateSetter<CustomerInfo[]>([{ id: "i1", clientId: "c1", name: "", note: "" }]);
    const selection = stateSetter("c1");
    const modal = stateSetter<Client | "new" | null>(null);
    const operations = useClientOperations({
      clients: clients.get(),
      clientModal: null, formClient: client, canCreateClient: true, canEditClient: true, canDeleteClient: true,
      setClients: clients.set, setSelectedId: selection.set, setClientModal: modal.set,
      confirmAction: () => true,
      deleteOnServer: async () => { throw new Error("客户存在库存关联业务，不能直接删除"); },
      recordAudit: vi.fn(), notify: vi.fn(),
    });

    await operations.removeClient("c1");
    expect(clients.get().map((item) => item.id)).toEqual(["c1", "c2"]);
    expect(records.get().map((item) => item.id)).toEqual(["r1", "r2"]);
    expect(payments.get().map((item) => item.id)).toEqual(["p1", "p2"]);
    expect(costs.get().map((item) => item.id)).toEqual(["co1", "co2"]);
    expect(infos.get()).toHaveLength(1);
    expect(selection.get()).toBe("c1");
  });
});
