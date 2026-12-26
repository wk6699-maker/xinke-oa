import { invoiceTypes } from './invoice-ledger.mjs';

export const invoiceModelVersion = 2;

export function invoiceRequirement(value) {
  const status = typeof value === 'string' ? value : value?.status;
  const type = typeof value === 'object' ? value?.invoiceType : value;
  const required = ['required', 'included', ...Object.keys(invoiceTypes)];
  return {
    status: required.includes(status) ? 'required' : ['notRequired', 'excluded'].includes(status) ? 'notRequired' : 'unknown',
    invoiceType: Object.hasOwn(invoiceTypes, type || '') ? type : null,
  };
}

export function invoiceMinorUnits(value) {
  return invoiceQuantityUnits(value, 2);
}

export function invoiceQuantityUnits(value, precision) {
  if (![0, 1, 2, 3].includes(precision)) throw new Error('Invalid invoice quantity precision.');
  const pattern = precision === 0 ? /^(0|[1-9]\d*)$/ : new RegExp(`^(0|[1-9]\\d*)(?:\\.(\\d{1,${precision}}))?$`);
  const match = String(value).match(pattern);
  if (!match) throw new Error('Invalid invoice value or precision.');
  const result = BigInt(match[1]) * 10n ** BigInt(precision) + BigInt((match[2] || '').padEnd(precision, '0') || '0');
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invoice value exceeds the safe integer range.');
  return Number(result);
}

// 票 41：历史登记数量按各自保存的精度记录；汇总展示时统一换算为千分位单位（返回 null 表示无法换算）。
export function invoiceQuantityThousandths(quantityUnits, quantityPrecision) {
  if (!Number.isSafeInteger(quantityUnits) || quantityUnits < 0 || ![0, 1, 2, 3].includes(quantityPrecision)) return null;
  const result = quantityUnits * 10 ** (3 - quantityPrecision);
  return Number.isSafeInteger(result) ? result : null;
}

// 千分位单位的数量格式化为去掉多余尾零的小数文本（如 100 → '0.1'，2000 → '2'）。
export function formatInvoiceQuantity(quantityUnits) {
  if (!Number.isSafeInteger(quantityUnits) || quantityUnits < 0) return '-';
  return String(quantityUnits / 1000);
}

// A read-only projection: never assign IDs to legacy business lines or mutate state.
export function legacyInvoiceModel(inventory) {
  const invoices = [];
  const allocations = [];
  const issues = [];
  const ids = new Set();
  const numbers = new Map();
  for (const entry of inventory.invoiceEntries || []) {
    if (entry.voidedAt) continue;
    const number = String(entry.number || '').trim();
    if (number) numbers.set(number, (numbers.get(number) || 0) + 1);
  }
  for (const entry of inventory.invoiceEntries || []) {
    if (!entry.id || ids.has(entry.id)) {
      issues.push({ entryId: entry.id || null, code: 'invalidIdentity' });
      continue;
    }
    ids.add(entry.id);
    if (!entry.voidedAt) {
      const number = String(entry.number || '').trim();
      if (!number) issues.push({ entryId: entry.id, code: 'missingNumber' });
      else if (numbers.get(number) > 1) issues.push({ entryId: entry.id, code: 'duplicateNumber' });
    }
    let amountMinor;
    try { amountMinor = invoiceMinorUnits(entry.amount); }
    catch { issues.push({ entryId: entry.id, code: 'invalidAmount' }); continue; }
    if (!['purchase', 'dispatch'].includes(entry.kind)) {
      issues.push({ entryId: entry.id, code: 'invalidDirection' });
      continue;
    }
    invoices.push({
      ...structuredClone(entry), schemaVersion: invoiceModelVersion,
      direction: entry.kind === 'purchase' ? 'purchase' : 'customer',
      amountMinor, status: entry.voidedAt ? 'voided' : 'active',
    });
    if (entry.standalone) continue;
    const documents = (inventory.documents || []).filter(item => item.id === entry.documentId);
    const document = documents.length === 1 ? documents[0] : null;
    const candidates = document?.lines?.filter(line => line.productId === entry.productId) || [];
    const matching = entry.lineId ? candidates.filter(item => item.id === entry.lineId) : candidates;
    const line = matching.length === 1 ? matching[0] : null;
    if (!document || document.kind !== entry.kind || document.status !== 'confirmed' || !line?.id) {
      issues.push({ entryId: entry.id, code: !document || document.status !== 'confirmed' || document.kind !== entry.kind ? 'sourceUnavailable' : candidates.length > 1 && !entry.lineId ? 'ambiguousLine' : 'missingLineIdentity' });
      continue;
    }
    allocations.push({
      id: `legacy:${entry.id}`, invoiceId: entry.id,
      sourceType: entry.kind === 'purchase' ? 'purchaseLine' : 'dispatchLine',
      sourceId: line.id, documentId: document.id, lineId: line.id, amountMinor,
    });
  }
  return { schemaVersion: invoiceModelVersion, invoices, allocations, issues };
}

export function invoiceModelTotals(model) {
  const result = { purchaseMinor: 0, customerMinor: 0, standalonePurchaseMinor: 0, standaloneCustomerMinor: 0 };
  const seen = new Set();
  for (const invoice of model.invoices) {
    if (seen.has(invoice.id)) throw new Error('Duplicate invoice identity.');
    seen.add(invoice.id);
    if (invoice.status !== 'active') continue;
    if (!['purchase', 'customer'].includes(invoice.direction) || !Number.isSafeInteger(invoice.amountMinor) || invoice.amountMinor < 0) throw new Error('Invalid invoice total.');
    const key = invoice.direction === 'purchase' ? 'purchaseMinor' : 'customerMinor';
    result[key] += invoice.amountMinor;
    if (invoice.standalone) result[invoice.direction === 'purchase' ? 'standalonePurchaseMinor' : 'standaloneCustomerMinor'] += invoice.amountMinor;
  }
  if (Object.values(result).some(value => !Number.isSafeInteger(value))) throw new Error('Invoice total exceeds the safe integer range.');
  return result;
}

// Audit without changing historical records or deciding source-level overbilling policy.
export function auditInvoiceAllocations(model) {
  const issues = [];
  const invoices = new Map();
  const allocations = new Map();
  const uncertain = new Set();
  const validId = value => typeof value === 'string' && value.trim().length > 0;
  const validAmount = value => Number.isSafeInteger(value) && value >= 0;
  for (const invoice of model.invoices) {
    if (!validId(invoice.id)) { issues.push({ code: 'invalidInvoiceId', id: null }); continue; }
    if (invoices.has(invoice.id)) { issues.push({ code: 'duplicateInvoiceId', id: invoice.id }); invoices.set(invoice.id, null); continue; }
    invoices.set(invoice.id, invoice);
    if (!validAmount(invoice.amountMinor)) issues.push({ code: 'invalidInvoiceAmount', id: invoice.id });
  }
  const totals = new Map();
  for (const allocation of model.allocations) {
    if (!validId(allocation.id)) issues.push({ code: 'invalidAllocationId', id: null });
    else if (allocations.has(allocation.id)) {
      issues.push({ code: 'duplicateAllocationId', id: allocation.id });
      uncertain.add(allocations.get(allocation.id));
      uncertain.add(allocation.invoiceId);
    } else allocations.set(allocation.id, allocation.invoiceId);
    if (!validAmount(allocation.amountMinor)) issues.push({ code: 'invalidAllocationAmount', id: validId(allocation.id) ? allocation.id : null });
    if (!validId(allocation.invoiceId) || !invoices.has(allocation.invoiceId)) {
      issues.push({ code: 'orphanAllocation', id: validId(allocation.id) ? allocation.id : null });
      continue;
    }
    if (!validId(allocation.id) || !validAmount(allocation.amountMinor)) uncertain.add(allocation.invoiceId);
    if (invoices.get(allocation.invoiceId) && validAmount(allocation.amountMinor)) {
      totals.set(allocation.invoiceId, (totals.get(allocation.invoiceId) || 0n) + BigInt(allocation.amountMinor));
    }
  }
  const balances = [];
  for (const [id, invoice] of invoices) {
    if (!invoice || !validAmount(invoice.amountMinor) || uncertain.has(id)) continue;
    const allocated = totals.get(id) || 0n;
    if (allocated > BigInt(invoice.amountMinor)) issues.push({ code: 'invoiceOverallocated', id });
    // Decimal strings remain exact even when the sum exceeds Number.MAX_SAFE_INTEGER.
    balances.push({ invoiceId: id, status: invoice.status, allocatedMinor: allocated.toString(), remainingMinor: invoice.status === 'active' ? (BigInt(invoice.amountMinor) - allocated).toString() : null });
  }
  return { issues, balances };
}

export function invoiceSourceProgress(model, source, requirement, expectedMinor) {
  if (!source.sourceId || !source.sourceType || !Number.isSafeInteger(expectedMinor) || expectedMinor < 0) throw new Error('Invalid invoice source or expected amount.');
  if (['purchaseLine', 'dispatchLine'].includes(source.sourceType) && !source.documentId) throw new Error('Inventory invoice source requires a document identity.');
  const invoices = new Map();
  for (const invoice of model.invoices) {
    if (invoices.has(invoice.id)) throw new Error('Duplicate invoice identity.');
    invoices.set(invoice.id, invoice);
  }
  let registeredMinor = 0;
  const seen = new Set();
  for (const allocation of model.allocations) {
    if (seen.has(allocation.id)) throw new Error('Duplicate allocation identity.');
    seen.add(allocation.id);
    if (!invoices.has(allocation.invoiceId)) throw new Error('Invoice allocation has no invoice.');
    if (!Number.isSafeInteger(allocation.amountMinor) || allocation.amountMinor < 0) throw new Error('Invalid allocation amount.');
    if (matchesSource(allocation, source) && invoices.get(allocation.invoiceId).status === 'active') registeredMinor += allocation.amountMinor;
  }
  if (!Number.isSafeInteger(registeredMinor)) throw new Error('Allocation total exceeds the safe integer range.');
  const status = registeredMinor === 0 ? 'pending' : registeredMinor < expectedMinor ? 'partial' : 'registered';
  return { requirement: invoiceRequirement(requirement), expectedMinor, registeredMinor, remainingMinor: Math.max(0, expectedMinor - registeredMinor), excessMinor: Math.max(0, registeredMinor - expectedMinor), status };
}

function matchesSource(allocation, source) {
  return allocation.sourceType === source.sourceType && allocation.sourceId === source.sourceId
    && (!['purchaseLine', 'dispatchLine'].includes(source.sourceType) || allocation.documentId === source.documentId);
}

// Quantity progress is optional: amount-only services must not acquire invented quantities.
export function invoiceSourceQuantityProgress(model, source, expectedUnits, precision) {
  invoiceQuantityUnits(0, precision);
  invoiceSourceProgress(model, source, undefined, 0);
  if (!Number.isSafeInteger(expectedUnits) || expectedUnits < 0) throw new Error('Invalid expected quantity.');
  const invoices = new Map(model.invoices.map(invoice => [invoice.id, invoice]));
  let registeredUnits = 0;
  let unknownAllocations = 0;
  for (const allocation of model.allocations) {
    if (!matchesSource(allocation, source) || invoices.get(allocation.invoiceId).status !== 'active') continue;
    if (allocation.quantityUnits == null) { unknownAllocations++; continue; }
    if (allocation.quantityPrecision !== precision || !Number.isSafeInteger(allocation.quantityUnits) || allocation.quantityUnits < 0) throw new Error('Invalid allocation quantity or precision.');
    registeredUnits += allocation.quantityUnits;
    if (!Number.isSafeInteger(registeredUnits)) throw new Error('Quantity total exceeds the safe integer range.');
  }
  return {
    expectedUnits, precision, registeredUnits, unknownAllocations,
    remainingUnits: unknownAllocations ? null : Math.max(0, expectedUnits - registeredUnits),
    excessUnits: Math.max(0, registeredUnits - expectedUnits),
    status: unknownAllocations ? 'unknown' : registeredUnits === 0 ? 'pending' : registeredUnits < expectedUnits ? 'partial' : 'registered',
  };
}
