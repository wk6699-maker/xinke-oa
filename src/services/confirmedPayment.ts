/**
 * 已确认回款核实：读取服务器状态，比对本地待保存回款并给出逐字段差异说明，避免重复登记。
 */
import type { PaymentItem, StoredData } from '../types/domain';
import type { ApiFetch } from './moduleSyncQueue';
import { matchesPayment } from './paymentChanges';

async function readPaymentState(apiFetch: ApiFetch) {
  const response = await apiFetch('/api/state', {
    headers: { accept: 'application/json' }, cache: 'no-store',
  });
  if (!response.ok) throw new Error('无法核实服务器回款，请稍后重试，勿重复登记');
  const remote = await response.json() as { version: number; payload: StoredData | null };
  if (!Number.isSafeInteger(remote.version) || !remote.payload || !Array.isArray(remote.payload.payments)) {
    throw new Error('服务器回款数据不完整，请稍后重试');
  }
  return remote;
}

export function describePaymentDifference(actual: PaymentItem, expected: PaymentItem) {
  const labels = { docId: '单据', paymentDate: '收款日期', expectedPaymentDate: '剩余尾款支付时间', method: '收款方式', amount: '金额', note: '备注' };
  const differences = Object.entries(labels).filter(([key]) => JSON.stringify(actual[key as keyof PaymentItem]) !== JSON.stringify(expected[key as keyof PaymentItem]))
    .map(([key, label]) => `${label}：已保存“${String(actual[key as keyof PaymentItem] ?? '-')}”，窗口“${String(expected[key as keyof PaymentItem] ?? '-')}”`);
  if (JSON.stringify(actual.attachments) !== JSON.stringify(expected.attachments)) differences.push('附件内容不同');
  return differences.join('；');
}

export async function readConfirmedPayment(apiFetch: ApiFetch, payment: PaymentItem, onDifference?: (message: string) => void) {
  const remote = await readPaymentState(apiFetch);
  const actual = remote.payload!.payments.find(item => item.id === payment.id);
  if (matchesPayment(actual, payment)) return remote;
  if (actual) onDifference?.(describePaymentDifference(actual, payment));
  return null;
}

export async function readSavedPayment(apiFetch: ApiFetch, id: string, clientId: string) {
  const remote = await readPaymentState(apiFetch);
  const matches = remote.payload!.payments.filter(item => item.id === id);
  if (matches.length !== 1 || matches[0].clientId !== clientId) {
    throw new Error('服务器没有找到该客户的原回款，已保留待确认内容');
  }
  return { ...remote, payment: matches[0] };
}
