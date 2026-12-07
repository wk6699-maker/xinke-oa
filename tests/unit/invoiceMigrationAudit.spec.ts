import { describe, expect, it } from 'vitest';
import { auditInvoiceMigration } from '../../shared/invoice-migration-audit.mjs';

const state = () => ({ inventory: { documents: [{ id: 'd1', status: 'confirmed', confirmation: 1, lines: [{ id: 'line-0' }] }] }, costs: [{ id: 'c1', sourceId: 'd1', sourceLineId: 'line-0', sourceVersion: 1 }], payments: [{ id: 'p1', sourceId: 'd1', sourceLineId: 'line-0' }] });

describe('invoice migration audit', () => {
  it('reports candidates without changing source data', () => {
    const input = state();
    const original = structuredClone(input);
    expect(auditInvoiceMigration(input).counts).toEqual({ candidate: 2, review: 0 });
    expect(input).toEqual(original);
    expect(auditInvoiceMigration(input)).toEqual(auditInvoiceMigration(input));
  });

  it('requires matching confirmation cycle and does not guess missing later cycles', () => {
    const input = state();
    input.inventory.documents[0].confirmation = 2;
    expect(auditInvoiceMigration(input).results.map(item => item.reason)).toEqual(['confirmationMismatch', 'missingConfirmation']);
  });

  it('flags missing, reversed or ambiguous sources and IDs', () => {
    const input = state();
    input.inventory.documents[0].lines.push({ id: 'line-0' });
    expect(auditInvoiceMigration(input).results.every(item => item.reason === 'lineUnavailableOrAmbiguous')).toBe(true);
    input.inventory.documents[0].status = 'reversed';
    expect(auditInvoiceMigration(input).results.every(item => item.reason === 'sourceNotConfirmed')).toBe(true);
    input.inventory.documents.push(structuredClone(input.inventory.documents[0]));
    expect(auditInvoiceMigration(input).results.every(item => item.reason === 'sourceUnavailable')).toBe(true);
    input.costs.push({ ...input.costs[0] });
    expect(auditInvoiceMigration(input).results[0].reason).toBe('duplicateIdentity');
  });

  it('ignores manual records without source references but flags partial references', () => {
    const result = auditInvoiceMigration({ costs: [{ id: 'manual' }, { id: 'partial', sourceId: 'd' }] });
    expect(result.results).toEqual([{ type: 'cost', id: 'partial', status: 'review', reason: 'missingIdentity' }]);
  });
});
