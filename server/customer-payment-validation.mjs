import { jsonEqual } from './json-compare.mjs';

// 键序无关：回款对象由前端重建后键序可能与库里的不同，值没变就不能算改动。
const same = (a, b) => jsonEqual(a, b);
const key = item => JSON.stringify([item.clientId, item.docId]);
function cents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('收款关联金额待核实');
  const amount = Math.round(value * 100);
  if (!Number.isSafeInteger(amount) || Math.abs(value * 100 - amount) > 0.000001) throw new Error('收款金额须为有效的两位小数');
  return BigInt(amount);
}

// Validate only newly collected money. Historical overpayments remain readable
// and metadata corrections must not silently rewrite their financial history.
export function validateCustomerPayments(current, next) {
  if (same(current.payments, next.payments)) return;
  const old = new Map((current.payments || []).map(item => [item.id, item]));
  const affected = new Set();
  const ids = new Set();
  for (const payment of next.payments || []) {
    if (!payment.id || ids.has(payment.id)) throw new Error('回款记录身份不唯一');
    ids.add(payment.id);
    const before = old.get(payment.id);
    if (same(before, payment)) continue;
    const amount = cents(payment.amount);
    if (amount > 0n && (!before || key(before) !== key(payment) || amount > cents(before.amount))) {
      if (!payment.clientId || !payment.docId) throw new Error('请选择明确的客户和费用单据');
      affected.add(key(payment));
    }
  }
  for (const identity of affected) {
    const [clientId, docId] = JSON.parse(identity);
    const records = (next.records || []).filter(item => item.clientId === clientId && item.docId === docId);
    if (!records.length || records.every(item => item.reversed)) throw new Error('回款关联费用单据不存在或已撤销');
    const docClients = new Set((next.records || []).filter(item => item.docId === docId).map(item => item.clientId));
    const payments = (next.payments || []).filter(item => key(item) === identity || !item.clientId && item.docId === docId);
    if (docClients.size !== 1 && payments.some(item => !item.clientId)) throw new Error('历史回款客户归属待核实');
    const revenue = records.reduce((sum, item) => sum + cents(item.fee), 0n);
    const collected = records.reduce((sum, item) => sum + cents(item.paid), 0n) + payments.reduce((sum, item) => sum + cents(item.amount), 0n);
    if (collected > revenue) throw new Error('回款金额不能超过费用单据剩余欠款，请刷新后重试');
  }
}
