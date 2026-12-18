const documentPrefixes = { purchase: 'CG', dispatch: 'CK', customerReturn: 'KT', supplierReturn: 'GT', opening: 'QC', count: 'PD', repair: 'WX', scrap: 'BF' };

const shanghaiDayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });

// 存量行补号要落在它自己的业务日期上，不能全挤在补号那一天。
function shanghaiDay(value) {
  if (typeof value !== 'string' || !value) return '';
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  return shanghaiDayFormat.format(at).replaceAll('-', '');
}

function payrollDay(row) {
  const created = shanghaiDay(row?.createdAt);
  if (created) return created;
  // 老数据可能没记创建时间，退回工资月份本身，单号至少和所属月份对得上。
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(row?.month || ''));
  return month ? `${month[1]}${month[2]}01` : '';
}

function entries(payload) {
  const result = [];
  const add = (scope, prefix, rows) => {
    for (const row of rows || []) if (row?.id) result.push({ key: JSON.stringify([scope, row.id]), prefix, row });
  };
  for (const [collection, prefix] of Object.entries({ records: 'FY', payments: 'HK', dailyExpenses: 'RC', customerInfos: 'KHZL', companyInfoEntries: 'GSZL' })) {
    add(collection, prefix, payload?.[collection]);
  }
  // 手工成本（无来源单据）是独立的「供应商费用单据」，有自己的编号序列；
  // 进销存自动生成的成本行（有 sourceId）保持原来的 CB 编号不变。
  for (const cost of payload?.costs || []) {
    if (!cost?.id) continue;
    if (cost.sourceId) result.push({ key: JSON.stringify(['costs', cost.id]), prefix: 'CB', row: cost });
    else result.push({ key: JSON.stringify(['supplierExpense', cost.id]), prefix: 'SF', row: cost });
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
    // 手工成本此前拿的是成本费用编号（CB），换成供应商费用单据后旧号不再沿用，
    // 只在服务端登记过的新序列里取号。
    let number = registry.assigned[key] || (scope === 'supplierExpense' ? undefined : before?.recordNumber);
    // A row that arrived without a number (imported, restored, hand-edited state,
    // or a collection that predates numbering) gets one on the next write. Other
    // collections keep the legacy behaviour: only brand-new rows are numbered.
    const backfills = scope === 'borrowing' || scope === 'payroll' || scope.startsWith('payrollPayment:') || scope === 'supplierExpense';
    if (!number && (!before || backfills)) {
      const costPayment = scope === 'costPayment';
      let entryDate = date;
      if (scope === 'borrowing' && typeof row?.occurredOn === 'string') entryDate = row.occurredOn.replaceAll('-', '');
      // 存量工资与工资付款按它们自己的日期补号：72 条历史工资若都记成补号当天，单号就失去了对账意义。
      else if (scope === 'payroll') entryDate = payrollDay(row) || date;
      else if (scope.startsWith('payrollPayment:')) entryDate = shanghaiDay(row?.createdAt) || date;
      else if (scope === 'supplierExpense') entryDate = shanghaiDay(row?.createdAt) || date;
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

// 读路径归一化：存量手工成本还没拿到「供应商费用单据」编号时，读出来的副本就先补上；
// 不单独起写事务，补出的编号随下一次版本校验通过的写入一起落库（同一份存量数据每次读出的号一致）。
export function normalizeRecordNumbers(payload) {
  if (!payload) return payload;
  const assigned = payload.recordNumbering?.assigned || {};
  const missing = (payload.costs || []).some(cost => cost?.id && !cost.sourceId && (!assigned[JSON.stringify(['supplierExpense', cost.id])] || !cost.recordNumber));
  if (!missing) return payload;
  return assignRecordNumbers(payload, payload);
}
