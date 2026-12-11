import { evidenceFingerprint, payrollPaymentEvidence } from './funds-history.mjs';
import { payrollRecordStatus } from './payroll.mjs';

// 历史归一化补出来的明细 id 是固定的：同一条记录永远补成同一笔，重复执行不产生第二条。
export const legacyPaymentId = 'legacy';

// 旧模型有两种「钱已经有着落、但记录上没有笔级明细」的记录，新模型只有笔级明细，
// 两种都必须补出来，否则它们会以错误的面貌出现：
//
// 1. status 'paid'——当年确实发放并已核实，但发放事实只落在记录自己身上
//    （paymentDate / method / accountId / paidBy）。不补就会显示成草稿或未付清。
//    这类补成 verified：钱当年发出去了，这是唯一与历史事实一致的状态。
//
// 2. status 'pending' + fundsSubmitted + accountId——已经选好账户、填好日期提交到
//    「资金核实」等待核实。旧界面把它显示为「待核实」，钱还没被确认入账。
//    不补就会从待核实清单里整体消失（新版按笔展开），用户会以为付款凭证丢了。
//    这类补成 pending：它本来就还没核实，补成 verified 等于凭空替财务确认了一笔。
//
// 两种情况靠「有明细就不动」保持幂等：补一次之后记录就有明细了，下一次条件不成立。
// 归一化只在命令与读路径上跑，改的是内存副本，调用方手里的状态不受影响。
export function backfillLegacyPayrollPayments(payload) {
  const records = payload.payroll?.records;
  if (!Array.isArray(records)) return payload;
  let next = null;
  for (const record of records) {
    if ((record?.paymentRecords || []).length) continue;
    // 只补「已经有着落的付款」：要么当年已发放，要么已提交资金核实。草稿不动。
    const verified = record?.status === 'paid';
    const submitted = record?.status === 'pending' && record?.fundsSubmitted && Boolean(record?.accountId);
    if (!verified && !submitted) continue;
    const payment = legacyPayment(record, verified ? 'verified' : 'pending');
    next ||= structuredClone(payload);
    const target = next.payroll.records.find(item => item.id === record.id);
    target.paymentRecords = [payment];
    // 记录级状态一律由笔级重算，不在这里另写一套判定。
    target.status = payrollRecordStatus(target);
  }
  return next || payload;
}

function legacyPayment(record, status) {
  const at = record.updatedAt || record.createdAt || (record.paymentDate ? `${record.paymentDate}T00:00:00.000Z` : new Date().toISOString());
  const operatorId = record.paidBy || record.operatorId || '';
  const payment = {
    id: legacyPaymentId, version: 1,
    amount: record.net, date: record.paymentDate, method: record.method, accountId: record.accountId,
    note: '', attachments: [],
    operatorId, operatorName: record.operatorName || '',
    createdAt: at,
    status,
  };
  // 已发放的历史记录当年就是按已核实处理的；待核实的没有核实人，留空由财务走正常核实。
  if (status === 'verified') {
    payment.verifiedBy = operatorId;
    payment.verifiedAt = at;
  }
  // 指纹必须由与预览同一套算法算出，否则这些笔在保护逻辑里就是「无指纹」的未核实状态。
  payment.evidenceFingerprint = evidenceFingerprint(payrollPaymentEvidence(record, payment));
  return payment;
}
