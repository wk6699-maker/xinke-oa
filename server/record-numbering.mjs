const documentPrefixes = { purchase: 'CG', dispatch: 'CK', customerReturn: 'KT', supplierReturn: 'GT', opening: 'QC', count: 'PD', repair: 'WX', scrap: 'BF' };

function entries(payload) {
  const result = [];
  const add = (scope, prefix, rows) => {
    for (const row of rows || []) if (row?.id) result.push({ key: JSON.stringify([scope, row.id]), prefix, row });
  };
  for (const [collection, prefix] of Object.entries({ records: 'FY', payments: 'HK', costs: 'CB', dailyExpenses: 'RC', customerInfos: 'KHZL', companyInfoEntries: 'GSZL' })) {
    add(collection, prefix, payload?.[collection]);
  }
  for (const cost of payload?.costs || []) add('costPayment', 'FK', cost.paymentRecords);
  for (const expense of payload?.dailyExpenses || []) add(`expensePayment:${expense.id}`, 'FK', expense.paymentRecords);
  add('payroll', 'GZ', payload?.payroll?.records);
  for (const record of payload?.payroll?.records || []) add(`payrollPayment:${record.id}`, 'FK', record.paymentRecords);
  const inventory = payload?.inventory;
  for (const doc of inventory?.documents || []) {
    add('inventoryDocument', documentPrefixes[doc.kind] || 'DJ', [doc]);
    add(`inventoryLine:${doc.id}`, 'MX', doc.lines);
    add(`supplierPayment:${doc.id}`, 'FK', doc.supplierPayments);
    add(`supplierOffset:${doc.id}`, 'CD', doc.supplierOffsets);
  }
  add('refund', 'TK', inventory?.refunds);
  add('movement', 'KC', inventory?.movements);
  add('profitLoss', 'SY', inventory?.profitLoss);
  add('invoice', 'FP', inventory?.invoiceEntries);
  add('invoice', 'FP', inventory?.invoiceRegistry?.model?.invoices);
  const borrowingPrefix = row => (row?.type === '收回' || row?.type === '归还') ? 'HS' : 'JK';
  for (const row of payload?.funds?.borrowingRecords || []) if (row?.id) result.push({ key: JSON.stringify(['borrowing', row.id]), prefix: borrowingPrefix(row), row, date: row.occurredOn });
  return result;
}

// Called inside the state's version-checked write, never trust incoming counters or numbers.
export function assignRecordNumbers(current, next, now = new Date()) {
  const previous = new Map(entries(current).map(item => [item.key, item.row]));
  const registry = structuredClone(current?.recordNumbering || { counters: {}, assigned: {} });
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).replaceAll('-', '');
  for (const { key, prefix, row } of entries(next)) {
    const before = previous.get(key);
    if (JSON.parse(key)[0] === 'inventoryDocument' && /^\d{13}$/.test(String(row.id))) {
      row.recordNumber = row.id;
      registry.assigned[key] = row.id;
      continue;
    }
    const scope = JSON.parse(key)[0];
    let number = registry.assigned[key] || before?.recordNumber;
    // A borrowing record that arrived without a number (imported, restored or
    // hand-edited state) gets one on the next write. Other collections keep the
    // legacy behaviour: only brand-new rows are numbered.
    if (!number && (!before || scope === 'borrowing')) {
      const costPayment = scope === 'costPayment';
      const entryDate = scope === 'borrowing' && typeof row?.occurredOn === 'string' ? row.occurredOn.replaceAll('-', '') : date;
      const bucket = costPayment ? `costPayment-FK-${date}` : `${prefix}-${entryDate}`;
      const sequence = (registry.counters[bucket] || 0) + 1;
      if (!Number.isSafeInteger(sequence)) throw new Error('Record number sequence exhausted');
      if (costPayment && sequence > 9999) throw new Error('当日付款单据四位编号已用完');
      registry.counters[bucket] = sequence;
      number = costPayment ? `FK${date}${String(sequence).padStart(4, '0')}` : `${bucket}-${String(sequence).padStart(5, '0')}`;
      registry.assigned[key] = number;
    }
    if (number) row.recordNumber = number;
    else delete row.recordNumber;
  }
  next.recordNumbering = registry;
  return next;
}
