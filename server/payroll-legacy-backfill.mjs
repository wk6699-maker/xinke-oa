import { evidenceFingerprint, payrollPaymentEvidence } from './funds-history.mjs';
import { payrollRecordStatus } from './payroll.mjs';

// 历史归一化补出来的明细 id 是固定的：同一条记录永远补成同一笔，重复执行不产生第二条。
export const legacyPaymentId = 'legacy';

// 旧模型里「已发放」的工资记录没有付款明细，发放事实落在记录自己身上
// （paymentDate / method / accountId / paidBy）。新模型只有笔级明细，所以这类记录
// 会显示成草稿或未付清——与历史事实不符，钱当年确实发出去了。
//
// 归一化只在命令入口跑，改的是内存副本，调用方手里的状态不受影响。
// 幂等靠「有明细就不动」，不靠任何额外的迁移标记：补一次之后记录就有明细了，
// 下一次进来条件不成立，天然不会重复。
export function backfillLegacyPayrollPayments(payload) {
  const records = payload.payroll?.records;
  if (!Array.isArray(records)) return payload;
  let next = null;
  for (const record of records) {
    // 记录级不是「已发放」的不动；已经有明细的也不动（那是新模型的数据，哪怕它不完整）。
    if (record?.status !== 'paid' || (record.paymentRecords || []).length) continue;
    const payment = legacyPayment(record);
    next ||= structuredClone(payload);
    const target = next.payroll.records.find(item => item.id === record.id);
    target.paymentRecords = [payment];
    // 记录级状态一律由笔级重算，不在这里另写一套判定。
    target.status = payrollRecordStatus(target);
  }
  return next || payload;
}

function legacyPayment(record) {
  const at = record.updatedAt || record.createdAt || (record.paymentDate ? `${record.paymentDate}T00:00:00.000Z` : new Date().toISOString());
  const payment = {
    id: legacyPaymentId, version: 1,
    amount: record.net, date: record.paymentDate, method: record.method, accountId: record.accountId,
    note: '', attachments: [],
    operatorId: record.paidBy || record.operatorId || '', operatorName: record.operatorName || '',
    createdAt: at,
    // 历史记录当年就是按已发放处理的，这是唯一与历史事实一致的状态。
    status: 'verified',
    verifiedBy: record.paidBy || record.operatorId || '', verifiedAt: at,
  };
  // 指纹必须由与预览同一套算法算出，否则这些笔在保护逻辑里就是「无指纹」的未核实状态。
  payment.evidenceFingerprint = evidenceFingerprint(payrollPaymentEvidence(record, payment));
  return payment;
}
