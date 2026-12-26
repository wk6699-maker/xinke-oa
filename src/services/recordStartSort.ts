/**
 * 客户费用单据的开始时间排序：默认由近到远，同一时间保持原有先后，没有开始时间的排在最后。
 */
import type { RecordItem } from "../types/domain";

type StartFields = Pick<RecordItem, "recordDate" | "start">;

/** 费用单据的开始时间：表单写入 recordDate，旧数据只有 start。 */
export function recordStartKey(record: Partial<StartFields>) {
  return record.recordDate || record.start || "";
}

/** 按开始时间排序费用单据；descending 为 true 时由近到远。 */
export function sortRecordsByStart<T extends Partial<StartFields>>(records: readonly T[], descending = true): T[] {
  return records
    .map((record, index) => ({ record, index, key: recordStartKey(record) }))
    .sort((a, b) => {
      if (!a.key || !b.key) return a.key ? -1 : b.key ? 1 : a.index - b.index;
      const order = a.key === b.key ? 0 : (descending ? -1 : 1) * a.key.localeCompare(b.key);
      return order || a.index - b.index;
    })
    .map(({ record }) => record);
}
