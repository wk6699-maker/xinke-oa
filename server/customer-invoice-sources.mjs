import { invoiceMinorUnits, invoiceRequirement } from '../shared/invoice-model.mjs';

const configurations = [
  { collection: 'records', type: 'fee', amount: 'fee' },
  { collection: 'costs', type: 'cost', amount: 'amount' },
];
const identity = (record, amount) => JSON.stringify([record.clientId, record.docId, record[amount], record.supplier, record.invoiceSupplierId, record.invoiceRequirement, record.sourceId, record.sourceLineId, record.reversed]);

// Resolve from persisted application state, never from caller-supplied party or amount.
export function resolveCustomerInvoiceSource(payload, allocation, requirePermission) {
  if (typeof requirePermission !== 'function') throw new Error('缺少发票来源权限校验');
  requirePermission('clients');
  const configuration = configurations.find(item => item.type === allocation?.sourceType);
  if (!configuration) throw new Error('费用或成本来源类型不正确');
  requirePermission(configuration.type);
  if (typeof allocation.sourceId !== 'string' || !allocation.sourceId.trim()
    || typeof allocation.documentId !== 'string' || !allocation.documentId.trim()) throw new Error('业务来源身份不正确');
  const matches = (payload[configuration.collection] || []).filter(item => item.id === allocation.sourceId);
  if (matches.length !== 1) throw new Error('费用或成本记录缺失或身份不唯一');
  const record = matches[0];
  if (record.docId !== allocation.documentId || record.reversed) throw new Error('业务来源已变化或撤销');
  if (record.sourceId || record.sourceLineId) throw new Error('库存关联记录不能重复作为独立发票来源');
  if (!Number.isSafeInteger(record.invoiceSourceVersion) || record.invoiceSourceVersion < 1
    || record.invoiceSourceVersion !== allocation.version) throw new Error('业务来源版本待核实或已变化，请刷新');
  if (invoiceRequirement(record.invoiceRequirement).status !== 'required') throw new Error('请先设置业务发票要求');
  if (typeof record.clientId !== 'string' || !record.clientId.trim()
    || (payload.clients || []).filter(item => item.id === record.clientId).length !== 1) throw new Error('业务客户缺失或身份不唯一');
  const partyId = configuration.type === 'fee' ? record.clientId : record.invoiceSupplierId;
  if (typeof partyId !== 'string' || !partyId.trim()) throw new Error('业务往来单位待核实');
  if (configuration.type === 'cost'
    && (payload.supplierEntities || []).filter(item => item.id === partyId).length !== 1) throw new Error('业务供应商缺失或身份不唯一');
  let expectedMinor;
  try { expectedMinor = invoiceMinorUnits(record[configuration.amount]); }
  catch { throw new Error('来源业务金额待核实'); }
  return {
    sourceType: configuration.type, sourceId: record.id, documentId: record.docId,
    direction: configuration.type === 'fee' ? 'customer' : 'purchase',
    partyId, expectedMinor, version: record.invoiceSourceVersion,
  };
}

// Version only invoice-relevant fields; payment and note edits do not invalidate a source.
export function prepareCustomerInvoiceSources(current, next) {
  const model = current.inventory?.invoiceRegistry?.model;
  const active = new Set((model?.invoices || []).filter(item => item.status === 'active').map(item => item.id));
  for (const { collection, type, amount } of configurations) {
    if (!Array.isArray(next[collection])) continue;
    const ids = new Set();
    for (const record of next[collection]) {
      if (!record.id || ids.has(record.id)) throw new Error('费用或成本记录身份不唯一');
      ids.add(record.id);
    }
    const old = new Map((current[collection] || []).map(item => [item.id, item]));
    const allocations = (model?.allocations || []).filter(item => item.sourceType === type && active.has(item.invoiceId));
    for (const allocation of allocations) {
      const before = old.get(allocation.sourceId);
      const after = next[collection].find(item => item.id === allocation.sourceId);
      if (!before || !after) throw new Error('请先作废关联发票，再删除费用或成本');
      if (before.clientId !== after.clientId || before.docId !== after.docId || before.invoiceSupplierId !== after.invoiceSupplierId || before.supplier !== after.supplier
        || after.reversed || after.sourceId !== before.sourceId || after.sourceLineId !== before.sourceLineId) throw new Error('有关联发票的业务不能修改归属或撤销');
      if (invoiceRequirement(after.invoiceRequirement).status !== 'required') throw new Error('已有有效发票，不能取消发票要求');
      const registered = allocations.filter(item => item.sourceId === after.id).reduce((sum, item) => sum + BigInt(item.amountMinor), 0n);
      if (registered > BigInt(invoiceMinorUnits(after[amount]))) throw new Error('业务金额不能小于已登记发票金额');
    }
    next[collection] = next[collection].map(record => {
      const before = old.get(record.id);
      const changed = !before || identity(before, amount) !== identity(record, amount);
      const { invoiceSourceVersion: ignored, ...details } = record;
      if (!changed) return { ...details, ...(before.invoiceSourceVersion === undefined ? {} : { invoiceSourceVersion: before.invoiceSourceVersion }) };
      if (record.invoiceRequirement !== undefined) {
        const requirement = record.invoiceRequirement;
        if (!requirement || !['unknown', 'required', 'notRequired'].includes(requirement.status)
          || requirement.invoiceType != null && invoiceRequirement({ status: 'required', invoiceType: requirement.invoiceType }).invoiceType === null) throw new Error('发票要求或票种不正确');
        if (type === 'cost' && requirement.status === 'required' && !record.sourceId && !record.sourceLineId
          && (next.supplierEntities || current.supplierEntities || []).filter(item => item.id === record.invoiceSupplierId).length !== 1) {
          throw new Error('请选择有效的收票供应商');
        }
      }
      const version = before?.invoiceSourceVersion ?? 0;
      if (!Number.isSafeInteger(version) || version < 0 || version === Number.MAX_SAFE_INTEGER) throw new Error('发票来源版本不正确');
      return { ...details, invoiceSourceVersion: version + 1 };
    });
  }
}
