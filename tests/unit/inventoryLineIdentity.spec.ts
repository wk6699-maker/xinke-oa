import { describe, expect, it } from 'vitest';
import { inventoryCommand } from '../../server/inventory.mjs';

function scenario() {
  let state = { users: [{ id: 'admin', role: '管理员' }], suppliers: [], clients: [], records: [], costs: [], payments: [] };
  const command = (type, data) => {
    const response = inventoryCommand(state, 'admin', { type, data, operationId: crypto.randomUUID() });
    state = response.payload;
    return response.result;
  };
  const products = ['A', 'B'].map(name => command('product.save', { name, unit: '台' }));
  const lines = products.map(product => ({ productId: product.id, quantity: '1', unitPrice: '10' }));
  const save = data => command('document.save', { kind: 'opening', date: '2026-11-20', ...data });
  return { command, lines, save, state: () => state };
}

describe('inventory line identity', () => {
  it('assigns server identities across documents and ignores submitted identities', () => {
    const s = scenario();
    const first = s.save({ lines: [{ ...s.lines[0], id: 'client-forged' }] });
    const second = s.save({ lines: s.lines });
    expect(first.lines[0].id).not.toBe('client-forged');
    expect(new Set([...first.lines, ...second.lines].map(line => line.id)).size).toBe(3);
  });

  it('preserves identity through reorder, editing, removal and confirmation', () => {
    const s = scenario();
    const draft = s.save({ lines: s.lines });
    const ids = new Map(draft.lines.map(line => [line.productId, line.id]));
    const reordered = s.save({ id: draft.id, version: draft.version, lines: [...s.lines].reverse() });
    for (const line of reordered.lines) expect(line.id).toBe(ids.get(line.productId));
    const trimmed = s.save({ id: reordered.id, version: reordered.version, lines: [{ ...s.lines[1], quantity: '2' }] });
    expect(trimmed.lines[0].id).toBe(ids.get(s.lines[1].productId));
    const confirmed = s.command('document.confirm', { id: trimmed.id, version: trimmed.version });
    expect(confirmed.lines[0].id).toBe(trimmed.lines[0].id);
  });

  it('does not reuse a deleted line identity when the product is added again', () => {
    const s = scenario();
    const draft = s.save({ lines: s.lines });
    const removedId = draft.lines[0].id;
    const trimmed = s.save({ id: draft.id, version: draft.version, lines: [s.lines[1]] });
    const restored = s.save({ id: trimmed.id, version: trimmed.version, lines: s.lines });
    expect(restored.lines[0].id).not.toBe(removedId);
    expect(restored.lines[1].id).toBe(trimmed.lines[0].id);
  });

  it('keeps historical IDs and assigns missing IDs only when explicitly saving the draft', () => {
    const s = scenario();
    const draft = s.save({ lines: s.lines });
    const stored = s.state().inventory.documents.find(document => document.id === draft.id);
    stored.lines[0].id = 'line-0';
    delete stored.lines[1].id;
    const updated = s.save({ id: draft.id, version: draft.version, lines: [...s.lines].reverse() });
    expect(updated.lines[1].id).toBe('line-0');
    expect(updated.lines[0].id).toBeTruthy();
    expect(updated.lines[0].id).not.toBe('line-0');
    const savedAgain = s.save({ id: updated.id, version: updated.version, lines: s.lines });
    expect(savedAgain.lines[1].id).toBe(updated.lines[0].id);
  });
});
