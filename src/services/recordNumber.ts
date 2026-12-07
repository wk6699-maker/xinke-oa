/**
 * 单据编号显示：优先返回内部 13 位编号，否则回退 recordNumber 或 id。
 */
export function recordNumber(record: { id?: string; recordNumber?: string } | null | undefined): string {
  if (record?.id && /^\d{13}$/.test(record.id) && /^(CG|CK|KT|GT|QC|PD|WX|BF)-\d{8}-\d{5}$/.test(record.recordNumber || '')) return record.id;
  return record?.recordNumber || record?.id || '-';
}
