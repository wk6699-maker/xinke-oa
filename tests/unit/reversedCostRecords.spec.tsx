import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { useCostModule } from '../../src/hooks/useCostModule';
import type { RecordItem } from '../../src/types/domain';

it.each(['', 'cancelled'])('成本明细排除撤销单据及其成本，筛选为 %s', (selectedDocId) => {
  const base: RecordItem = { id: 'active', docId: 'active', clientId: 'client', start: '', end: '', recordDate: '', fee: 100, paid: 0, paymentDate: '', method: '', feeType: '', note: '' };
  function Preview() {
    const result = useCostModule([
      { id: 'cost-active', docId: 'active', clientId: 'client', amount: 20, note: '', createdAt: '' },
      { id: 'cost-cancelled', docId: 'cancelled', clientId: 'client', amount: 30, note: '', createdAt: '' },
    ], [base, { ...base, id: 'cancelled', docId: 'cancelled', reversed: true, fee: 0 }], 'client', selectedDocId);
    return <span>{result.selectedRecords.map(record => record.docId).join(',')}|{result.selectedCosts.reduce((sum, cost) => sum + cost.amount, 0)}</span>;
  }
  expect(renderToStaticMarkup(<Preview />)).toBe(selectedDocId ? '<span>|0</span>' : '<span>active|20</span>');
});
