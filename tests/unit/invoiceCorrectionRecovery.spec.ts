import { describe, expect, it } from 'vitest';
import { clearInvoiceCorrection, readInvoiceCorrection, writeInvoiceCorrection, type InvoiceCorrectionCommand } from '../../src/services/invoiceCorrectionRecovery';

function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}
const base = { number: 'INVOICE-1', date: '2026-11-23', note: 'Evidence', reason: 'Correction', attachments: [] };
const commands: InvoiceCorrectionCommand[] = [
  { type: 'invoice.correctLegacy', operationId: 'legacy', data: { ...base, entryId: 'entry', entryVersion: 1, quantity: '1', amount: '100' } },
  { type: 'invoice.updateAllocated', operationId: 'allocated', data: { ...base, invoiceId: 'invoice', invoiceVersion: 2, registryVersion: 3, amountMinor: 10000, allocations: [{ sourceType: 'fee', sourceId: 'fee', documentId: 'doc', version: 1, amountMinor: 10000 }] } },
];
describe('invoice correction recovery', () => {
  for (const command of commands) it(`preserves exact versions and identity for ${command.type}`, () => {
    const store = storage();
    writeInvoiceCorrection(store, 'account-1', command);
    expect(readInvoiceCorrection(store, 'account-1')).toEqual(command);
    expect(readInvoiceCorrection(store, 'account-2')).toBeUndefined();
    expect(() => writeInvoiceCorrection(store, 'account-1', command)).toThrow('尚有未确认');
    clearInvoiceCorrection(store, 'account-1', 'other');
    expect(readInvoiceCorrection(store, 'account-1')).toEqual(command);
    clearInvoiceCorrection(store, 'account-1', command.operationId);
    expect(readInvoiceCorrection(store, 'account-1')).toBeUndefined();
  });
  it('rejects corrupt, cross-user and unsupported recovery without clearing evidence', () => {
    const store = storage(), key = 'yunqiao-invoice-correction:account-1';
    for (const raw of ['{', JSON.stringify({ version: 1, userId: 'other', command: commands[0] }), JSON.stringify({ version: 1, userId: 'account-1', command: { ...commands[0], type: 'invoice.void' } }), JSON.stringify({ version: 1, userId: 'account-1', command: { ...commands[0], data: { ...base, entryId: 'entry', entryVersion: 0 } } })]) {
      store.setItem(key, raw);
      expect(() => readInvoiceCorrection(store, 'account-1')).toThrow('恢复信息异常');
      expect(store.getItem(key)).toBe(raw);
    }
  });
  it('does not ignore session storage failure', () => {
    expect(() => writeInvoiceCorrection({ ...storage(), setItem: () => { throw new Error('Quota'); } }, 'account-1', commands[0])).toThrow('Quota');
  });
});
