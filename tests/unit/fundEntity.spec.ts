/**
 * 单据实体投影的统一规则：编号回退、状态文案、金额格式必须有唯一来源，
 * 否则同一张单据在借款页、资金核实页、导出 CSV 里会显示不同内容。
 */
import { describe, expect, it } from "vitest";
import {
  borrowingRecordToEntity,
  evidenceStatusText,
  evidenceToEntity,
  fundEntityAmountLabel,
  fundEntityStatusLabel,
} from "../../src/services/fundEntity";

describe("fundEntity", () => {
  it("projects a borrowing record with number, status label and counterparty", () => {
    const entity = borrowingRecordToEntity({
      id: "rec-1",
      recordNumber: "JK-20261120-00001",
      type: "借出",
      borrowerName: "王科",
      amountMinor: 120000,
      occurredOn: "2026-11-20",
      note: "市场活动物料",
      status: "pending",
    });
    expect(entity.number).toBe("JK-20261120-00001");
    expect(entity.sourceLabel).toBe("借出");
    expect(entity.counterparty).toBe("王科");
    expect(entity.status).toBe("pending");
    expect(entity.statusLabel).toBe("待核实");
    expect(fundEntityAmountLabel(entity.amountMinor)).toBe("1200.00");
  });

  it("falls back to a dash when a borrowing record has no number yet", () => {
    const entity = borrowingRecordToEntity({
      id: "rec-2",
      recordNumber: "",
      type: "收回",
      amountMinor: 5000,
      occurredOn: "2026-11-20",
      note: "",
      status: "verified",
    });
    expect(entity.number).toBe("-");
    // 票 04：借款已入账，列表状态与筛选/CSV 同口径叫「已入账」。
    expect(entity.statusLabel).toBe("已入账");
  });

  it("projects an evidence row using the shared source-number fallbacks", () => {
    expect(
      evidenceToEntity({
        key: "e1",
        sourceType: "customerReceipt",
        sourceId: "receipt:1",
        recordNumber: "SK-20261101-00001",
        documentNumber: "SK-DOC-1",
        amountMinor: 60000,
        occurredOn: "2026-11-01",
        counterpartyName: "李伟",
        status: "verified",
        issues: [],
      }).number,
    ).toBe("SK-20261101-00001");

    expect(
      evidenceToEntity({
        key: "e2",
        sourceType: "purchase",
        sourceId: "purchase:1795597585145",
        amountMinor: null,
        occurredOn: null,
        issues: ["amountEvidenceMissing"],
      }).number,
    ).toBe("1795597585145");
  });

  it("treats a null amount as pending verification instead of an empty cell", () => {
    expect(fundEntityAmountLabel(null)).toBe("待核实");
    expect(fundEntityAmountLabel(0)).toBe("0.00");
  });

  it("ranks status text as verified > rejected > pending > problem list", () => {
    expect(evidenceStatusText({ status: "verified", issues: ["amountEvidenceMissing"] })).toBe("已核实");
    expect(evidenceStatusText({ receiptReview: { status: "rejected" }, issues: [] })).toBe("已驳回");
    expect(evidenceStatusText({ receiptReview: { status: "pending" }, issues: [] })).toBe("待核实");
    expect(evidenceStatusText({ issues: ["duplicateSourceIdentity"] })).toBe("来源编号重复");
    expect(evidenceStatusText({ issues: [] })).toBe("待核实");
  });

  it("labels unknown states without inventing a status", () => {
    expect(fundEntityStatusLabel(null)).toBe("—");
  });
});
