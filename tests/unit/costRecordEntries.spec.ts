import { describe, expect, it } from "vitest";
import { buildCostRecordEntries, costRecordEntryIndex, costRecordIdForCost, costsForRecord } from "../../src/services/costRecordEntries";
import type { CostItem, RecordItem } from "../../src/types/domain";

const record = (id: string) => ({ id, docId: id, fee: 100 } as unknown as RecordItem);
const cost = (id: string, docId: string, amount: number, createdAt = "2026-10-24T00:00:00.000Z") =>
  ({ id, docId, amount, createdAt } as unknown as CostItem);

describe("cost record entries", () => {
  it("only lists summaries for collapsed records", () => {
    const entries = buildCostRecordEntries([record("a"), record("b")], [cost("a-1", "a", 10), cost("a-2", "a", 20)], []);
    expect(entries.map((entry) => entry.kind)).toEqual(["summary", "summary"]);
    expect(entries[0]).toMatchObject({ key: "summary-a", record: { id: "a" } });
    expect(entries[0].kind === "summary" && entries[0].costs.map((item) => item.id)).toEqual(["a-1", "a-2"]);
  });

  it("puts expanded record costs right after the summary as separate entries with cumulative cost", () => {
    const entries = buildCostRecordEntries([record("a"), record("b")], [cost("a-1", "a", 10), cost("b-1", "b", 5), cost("a-2", "a", 20)], ["a"]);
    expect(entries.map((entry) => entry.key)).toEqual(["summary-a", "a-1", "a-2", "summary-b"]);
    const second = entries[2];
    expect(second.kind).toBe("cost");
    if (second.kind === "cost") {
      expect(second.index).toBe(1);
      expect(second.previousCost).toBe(10);
    }
  });

  it("sorts costs by creation time then by co number", () => {
    const costs = [cost("co10", "a", 1, "2026-10-24T00:00:00.000Z"), cost("co2", "a", 2, "2026-10-24T00:00:00.000Z"), cost("early", "a", 3, "2026-10-23T00:00:00.000Z")];
    expect(costsForRecord(costs, "a").map((item) => item.id)).toEqual(["early", "co2", "co10"]);
  });

  it("finds the entry index and the owning record of a cost", () => {
    const records = [record("a"), record("b")];
    const costs = [cost("a-1", "a", 10), cost("b-1", "b", 5)];
    const entries = buildCostRecordEntries(records, costs, ["b"]);
    expect(costRecordEntryIndex(entries, "b-1")).toBe(2);
    expect(costRecordEntryIndex(entries, "a-1")).toBe(-1);
    expect(costRecordEntryIndex(entries, null)).toBe(-1);
    expect(costRecordIdForCost(records, costs, "b-1")).toBe("b");
    expect(costRecordIdForCost(records, costs, "missing")).toBeNull();
  });
});
