import { createHash, randomUUID } from 'node:crypto';
import { invoiceQuantityUnits, legacyInvoiceModel } from '../shared/invoice-model.mjs';
import { invoiceTypes } from '../shared/invoice-ledger.mjs';
import { resolveInventoryInvoiceSources, currentInvoiceSourceVersion } from './invoice-source-resolution.mjs';
import { validateInvoiceAllocationProposal } from './invoice-allocation-validation.mjs';
import { invoiceRegistryModel } from '../shared/invoice-registry-view.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const legacyFingerprint = inventory => digest(inventory.invoiceEntries || []);

// Call only inside the transaction that has validated and changed a legacy entry.
export function refreshInvoiceRegistryLegacy(inventory) {
  if (!inventory.invoiceRegistry) return;
  const registry = inventory.invoiceRegistry;
  if (!Number.isSafeInteger(registry.version) || registry.version < 1 || registry.version === Number.MAX_SAFE_INTEGER) throw new Error('发票主票版本不正确或已达到上限');
  const model = invoiceRegistryModel(inventory);
  const fresh = bootstrapInvoiceRegistry({ ...inventory, invoiceRegistry: undefined });
  const legacyIds = new Set(fresh.model.invoices.map(invoice => invoice.id));
  model.allocations = [...fresh.model.allocations, ...model.allocations.filter(allocation => !legacyIds.has(allocation.invoiceId))];
  registry.model = model;
  registry.legacyEntries = fresh.legacyEntries;
  registry.legacyFingerprint = fresh.legacyFingerprint;
  registry.version++;
}

// `recordNumber` 由写库时的 assignRecordNumbers 补发（见 server.mjs 的 writeState），
// 而 legacyEntries 是 bootstrap 时的快照，快照里没有这个派生字段。只在两边都存在的
// 同一条目上同步它，不覆盖业务内容，否则 legacyEntries 就失去「原始快照」的防篡改意义。
export function syncLegacyRecordNumbers(payload) {
  const inventory = payload?.inventory;
  const registry = inventory?.invoiceRegistry;
  if (!registry || !Array.isArray(registry.legacyEntries) || !Array.isArray(inventory.invoiceEntries)) return payload;
  const current = new Map(inventory.invoiceEntries.map(entry => [entry.id, entry]));
  for (const legacy of registry.legacyEntries) {
    const source = current.get(legacy.id);
    if (!source) continue;
    if (source.recordNumber) legacy.recordNumber = source.recordNumber;
    else delete legacy.recordNumber;
  }
  registry.legacyFingerprint = legacyFingerprint(inventory);
  return payload;
}

// Explicit bootstrap only. Keep raw legacy records for reconciliation and recovery.
export function bootstrapInvoiceRegistry(inventory) {
  if (inventory.invoiceRegistry != null) throw new Error('发票主票存储已经建立');
  const model = legacyInvoiceModel(inventory);
  for (const allocation of model.allocations) {
    const entry = (inventory.invoiceEntries || []).find(item => item.id === allocation.invoiceId);
    const document = (inventory.documents || []).find(item => item.id === allocation.documentId);
    const lines = (document?.lines || []).filter(item => item.id === allocation.sourceId);
    const line = lines.length === 1 ? lines[0] : null;
    const products = (inventory.products || []).filter(item => item.id === line?.productId);
    if (products.length !== 1) continue;
    try {
      // 票 41：采购历史数量按千分位精度重建；客户开票（出库）沿用商品精度。
      const precision = allocation.sourceType === 'purchaseLine' ? 3 : products[0].precision;
      invoiceQuantityUnits(entry.quantity, products[0].precision);
      allocation.quantityUnits = invoiceQuantityUnits(entry.quantity, precision);
      allocation.quantityPrecision = precision;
    } catch { /* Missing or malformed historical quantities remain unknown. */ }
  }
  return {
    schemaVersion: 1, version: 1, legacyFingerprint: legacyFingerprint(inventory),
    legacyEntries: structuredClone(inventory.invoiceEntries || []),
    model, operations: {}, audit: [],
  };
}

function validateMetadata(data) {
  const note = String(data.note || '').trim();
  if (!note || note.length > 500) throw new Error('请输入发票信息或开具公司名称（不超过500字）');
  if (!Object.hasOwn(invoiceTypes, data.invoiceType || '')) throw new Error('请选择有效发票票种');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date || '') || Number.isNaN(Date.parse(data.date)) || new Date(data.date).toISOString().slice(0, 10) !== data.date) throw new Error('发票日期不正确');
  if (String(data.issuingCompany || '').trim().length > 200) throw new Error('开票公司不能超过200字');
  if (data.attachments != null && !Array.isArray(data.attachments)) throw new Error('发票附件格式不正确');
  return note;
}

// Returns a new state; the caller must commit it atomically with app_state.
// The inventory command handler commits the returned candidate with app_state.
export function registerAllocatedInvoice(inventory, actorId, command, helpers) {
  if (typeof actorId !== 'string' || !actorId.trim()) throw new Error('操作员不正确');
  if (typeof helpers?.requirePermission !== 'function') throw new Error('缺少发票来源权限校验');
  helpers.requirePermission('invoiceLedgerView');
  helpers.requirePermission('invoiceLedgerCreate');
  const operationId = command?.operationId;
  if (typeof operationId !== 'string' || !operationId.trim() || operationId.length > 200) throw new Error('操作ID不正确');
  const data = command.data;
  if (!data || typeof data !== 'object') throw new Error('发票登记数据不正确');
  const registry = inventory.invoiceRegistry || bootstrapInvoiceRegistry(inventory);
  if (registry.schemaVersion !== 1 || !Number.isSafeInteger(registry.version) || registry.version < 1) throw new Error('发票主票存储版本不支持');
  if (!registry.model || !Array.isArray(registry.model.invoices) || !Array.isArray(registry.model.allocations) || !Array.isArray(registry.model.issues) || !Array.isArray(registry.legacyEntries) || !registry.operations || typeof registry.operations !== 'object' || Array.isArray(registry.operations) || !Array.isArray(registry.audit)) throw new Error('发票主票存储结构异常');
  if (registry.legacyFingerprint !== legacyFingerprint(inventory)) throw new Error('旧发票登记已变化，请先核对主票存储');
  const fingerprint = digest({ actorId, data, version: command.version });
  const previous = Object.hasOwn(registry.operations, operationId) ? registry.operations[operationId] : null;
  if (previous && previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
  // Replays must reauthorize sources, but must not repeat creation-time business validation.
  if (previous) {
    const sources = data.allocations.map(allocation => {
      return { ...allocation, version: currentInvoiceSourceVersion(inventory, allocation, helpers.sourcePayload) };
    });
    resolveInventoryInvoiceSources(inventory, sources, helpers.requirePermission, 'invoiceLedgerCreate', helpers.sourcePayload);
    return { inventory, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== registry.version) throw new Error('发票主票版本已变化，请刷新');
  if (registry.version === Number.MAX_SAFE_INTEGER) throw new Error('发票主票版本已达到上限');
  if (registry.model.issues.length) throw new Error('历史发票存在待核实问题，请先核实');
  const note = validateMetadata(data);
  const sources = resolveInventoryInvoiceSources(inventory, data.allocations, helpers.requirePermission, 'invoiceLedgerCreate', helpers.sourcePayload);
  const checked = validateInvoiceAllocationProposal(registry.model, data, sources, () => {});
  let attachments = [];
  if (data.attachments?.length) {
    if (typeof helpers.paymentAttachments !== 'function') throw new Error('缺少发票附件校验');
    attachments = helpers.paymentAttachments(data.attachments, '发票');
  }
  const next = structuredClone(inventory);
  const store = structuredClone(registry);
  const createdAt = new Date().toISOString();
  const invoice = {
    id: randomUUID(), schemaVersion: 2, version: 1, direction: data.direction,
    status: 'active', standalone: false, amountMinor: checked.amountMinor,
    number: checked.number, partyId: checked.partyId, invoiceType: data.invoiceType,
    date: data.date, note, attachments: structuredClone(attachments),
    issuingCompany: data.direction === 'customer' ? String(data.issuingCompany || '').trim() : '',
    createdBy: actorId, createdAt,
  };
  const allocations = data.allocations.map(item => ({
    id: randomUUID(), invoiceId: invoice.id, sourceType: item.sourceType,
    sourceId: item.sourceId, documentId: item.documentId, lineId: item.sourceId,
    amountMinor: item.amountMinor, quantityUnits: item.quantityUnits,
    quantityPrecision: item.quantityPrecision,
  }));
  store.model.invoices.push(invoice);
  store.model.allocations.push(...allocations);
  store.version++;
  const result = { invoice: structuredClone(invoice), allocations: structuredClone(allocations), version: store.version };
  store.audit.push({ id: randomUUID(), operationId, type: 'invoice.registerAllocated', actorId, createdAt, snapshot: structuredClone(result) });
  Object.defineProperty(store.operations, operationId, { value: { fingerprint, result: structuredClone(result) }, enumerable: true, writable: true, configurable: true });
  next.invoiceRegistry = store;
  return { inventory: next, result, replay: false };
}

export function updateAllocatedInvoice(inventory, actorId, command, helpers) {
  if (typeof actorId !== 'string' || !actorId.trim()) throw new Error('操作员不正确');
  if (typeof helpers?.requirePermission !== 'function') throw new Error('缺少发票来源权限校验');
  helpers.requirePermission('invoiceLedgerView');
  helpers.requirePermission('invoiceLedgerEdit');
  const { operationId, data } = command || {};
  if (typeof operationId !== 'string' || !operationId.trim() || operationId.length > 200) throw new Error('操作ID不正确');
  if (!data || typeof data.invoiceId !== 'string') throw new Error('请选择发票主票');
  const registry = inventory.invoiceRegistry;
  if (!registry || registry.schemaVersion !== 1 || !Number.isSafeInteger(registry.version) || registry.version < 1
    || !Array.isArray(registry.model?.invoices) || !Array.isArray(registry.model?.allocations) || !Array.isArray(registry.model?.issues)
    || !Array.isArray(registry.legacyEntries) || !Array.isArray(registry.audit)
    || !registry.operations || typeof registry.operations !== 'object' || Array.isArray(registry.operations)) throw new Error('发票主票存储结构异常');
  if (registry.legacyFingerprint !== legacyFingerprint(inventory)) throw new Error('旧发票登记已变化，请先核对主票存储');
  const matches = registry.model.invoices.filter(invoice => invoice.id === data.invoiceId);
  const invoice = matches.length === 1 ? matches[0] : null;
  if (!invoice || registry.legacyEntries.some(entry => entry.id === invoice.id)) throw new Error('发票主票不存在');
  const oldAllocations = registry.model.allocations.filter(item => item.invoiceId === invoice.id);
  const authorizeCurrent = items => resolveInventoryInvoiceSources(inventory, items.map(item => ({ ...item,
    version: currentInvoiceSourceVersion(inventory, item, helpers.sourcePayload),
  })), helpers.requirePermission, 'invoiceLedgerEdit', helpers.sourcePayload);
  authorizeCurrent(oldAllocations);
  const fingerprint = digest({ actorId, type: 'update', data, version: command.version });
  const previous = Object.hasOwn(registry.operations, operationId) ? registry.operations[operationId] : null;
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    authorizeCurrent(data.allocations);
    return { inventory, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== registry.version) throw new Error('发票主票版本已变化，请刷新');
  if (registry.version === Number.MAX_SAFE_INTEGER) throw new Error('发票主票版本已达到上限');
  if (invoice.status !== 'active') throw new Error('已作废发票不能更正');
  if (!Number.isSafeInteger(invoice.version) || invoice.version < 1 || invoice.version === Number.MAX_SAFE_INTEGER || data.invoiceVersion !== invoice.version) throw new Error('发票版本已变化或不正确');
  const reason = String(data.reason || '').trim();
  if (reason.length > 500) throw new Error('更正原因（不超过500字）');
  const note = validateMetadata(data);
  if (registry.model.issues.length) throw new Error('历史发票存在待核实问题，请先核实');
  const sources = resolveInventoryInvoiceSources(inventory, data.allocations, helpers.requirePermission, 'invoiceLedgerEdit', helpers.sourcePayload);
  const remaining = { ...registry.model, invoices: registry.model.invoices.filter(item => item.id !== invoice.id), allocations: registry.model.allocations.filter(item => item.invoiceId !== invoice.id) };
  const checked = validateInvoiceAllocationProposal(remaining, data, sources, () => {});
  let attachments = [];
  if (data.attachments?.length) {
    if (typeof helpers.paymentAttachments !== 'function') throw new Error('缺少发票附件校验');
    attachments = helpers.paymentAttachments(data.attachments, '发票');
  }
  const next = structuredClone(inventory);
  const store = next.invoiceRegistry;
  const target = store.model.invoices.find(item => item.id === invoice.id);
  const createdAt = new Date().toISOString();
  Object.assign(target, { version: invoice.version + 1, direction: data.direction, amountMinor: checked.amountMinor,
    number: checked.number, partyId: checked.partyId, invoiceType: data.invoiceType, date: data.date, note,
    attachments: structuredClone(attachments), issuingCompany: data.direction === 'customer' ? String(data.issuingCompany ?? invoice.issuingCompany ?? '').trim() : '', updatedBy: actorId, updatedAt: createdAt });
  const allocations = data.allocations.map(item => {
    const old = oldAllocations.find(existing => existing.sourceType === item.sourceType && existing.documentId === item.documentId && existing.sourceId === item.sourceId);
    return { id: old?.id || randomUUID(), invoiceId: invoice.id, sourceType: item.sourceType, sourceId: item.sourceId,
      documentId: item.documentId, lineId: item.sourceId, amountMinor: item.amountMinor, quantityUnits: item.quantityUnits, quantityPrecision: item.quantityPrecision };
  });
  store.model.allocations = [...store.model.allocations.filter(item => item.invoiceId !== invoice.id), ...allocations];
  store.version++;
  const result = { invoice: structuredClone(target), allocations: structuredClone(allocations), version: store.version };
  store.audit.push({ id: randomUUID(), operationId, type: 'invoice.updateAllocated', actorId, createdAt, reason,
    before: { invoice: structuredClone(invoice), allocations: structuredClone(oldAllocations) }, snapshot: structuredClone(result) });
  Object.defineProperty(store.operations, operationId, { value: { fingerprint, result: structuredClone(result) }, enumerable: true, writable: true, configurable: true });
  return { inventory: next, result, replay: false };
}

export function voidAllocatedInvoice(inventory, actorId, command, helpers) {
  if (typeof actorId !== 'string' || !actorId.trim()) throw new Error('操作员不正确');
  if (typeof helpers?.requirePermission !== 'function') throw new Error('缺少发票来源权限校验');
  helpers.requirePermission('invoiceLedgerView');
  helpers.requirePermission('invoiceLedgerVoid');
  const { operationId, data } = command || {};
  if (typeof operationId !== 'string' || !operationId.trim() || operationId.length > 200) throw new Error('操作ID不正确');
  if (!data || typeof data.invoiceId !== 'string') throw new Error('请选择发票主票');
  const registry = inventory.invoiceRegistry;
  if (!registry || registry.schemaVersion !== 1 || !Number.isSafeInteger(registry.version) || registry.version < 1
    || !Array.isArray(registry.model?.invoices) || !Array.isArray(registry.model?.allocations)
    || !Array.isArray(registry.legacyEntries) || !Array.isArray(registry.audit)
    || !registry.operations || typeof registry.operations !== 'object' || Array.isArray(registry.operations)) throw new Error('发票主票存储结构异常');
  if (registry.legacyFingerprint !== legacyFingerprint(inventory)) throw new Error('旧发票登记已变化，请先核对主票存储');
  const matches = registry.model.invoices.filter(invoice => invoice.id === data.invoiceId);
  const invoice = matches.length === 1 ? matches[0] : null;
  if (!invoice || registry.legacyEntries.some(entry => entry.id === invoice.id)) throw new Error('发票主票不存在');
  const allocations = registry.model.allocations.filter(item => item.invoiceId === invoice.id);
  resolveInventoryInvoiceSources(inventory, allocations.map(allocation => ({ ...allocation,
    version: currentInvoiceSourceVersion(inventory, allocation, helpers.sourcePayload),
  })), helpers.requirePermission, 'invoiceLedgerVoid', helpers.sourcePayload);
  const fingerprint = digest({ actorId, type: 'void', data, version: command.version });
  const previous = Object.hasOwn(registry.operations, operationId) ? registry.operations[operationId] : null;
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    return { inventory, result: structuredClone(previous.result), replay: true };
  }
  if (command.version !== registry.version) throw new Error('发票主票版本已变化，请刷新');
  if (registry.version === Number.MAX_SAFE_INTEGER) throw new Error('发票主票版本已达到上限');
  if (invoice.status !== 'active') throw new Error('发票已作废');
  if (!Number.isSafeInteger(invoice.version) || invoice.version < 1 || invoice.version === Number.MAX_SAFE_INTEGER) throw new Error('发票版本不正确或已达到上限');
  const reason = String(data.reason || '').trim();
  if (!reason || reason.length > 500) throw new Error('请填写作废原因（不超过500字）');
  const next = structuredClone(inventory);
  const store = next.invoiceRegistry;
  const target = store.model.invoices.find(item => item.id === invoice.id);
  const createdAt = new Date().toISOString();
  Object.assign(target, { status: 'voided', version: target.version + 1, voidedAt: createdAt, voidedBy: actorId, voidReason: reason });
  store.version++;
  const result = { invoice: structuredClone(target), version: store.version };
  store.audit.push({ id: randomUUID(), operationId, type: 'invoice.voidAllocated', actorId, createdAt, reason, snapshot: structuredClone(result) });
  Object.defineProperty(store.operations, operationId, { value: { fingerprint, result: structuredClone(result) }, enumerable: true, writable: true, configurable: true });
  return { inventory: next, result, replay: false };
}

// 票 27：记录卡片上的「删除」对 active 发票只弹一次确认，确认后一步完成作废并删除，
// 保留作废审计记录（before 记原有效主票与全部分配，snapshot 记作废后的主票）。
export function deleteAllocatedInvoice(inventory, actorId, command, helpers) {
  if (typeof actorId !== 'string' || !actorId.trim()) throw new Error('操作员不正确');
  if (typeof helpers?.requirePermission !== 'function') throw new Error('缺少发票来源权限校验');
  helpers.requirePermission('invoiceLedgerView');
  helpers.requirePermission('invoiceLedgerVoid');
  helpers.requirePermission('invoiceLedgerDelete');
  const { operationId, data } = command || {};
  if (typeof operationId !== 'string' || !operationId.trim() || operationId.length > 200) throw new Error('操作ID不正确');
  if (!data || typeof data.invoiceId !== 'string') throw new Error('请选择发票主票');
  const registry = inventory.invoiceRegistry;
  if (!registry || registry.schemaVersion !== 1 || !Number.isSafeInteger(registry.version) || registry.version < 1
    || !Array.isArray(registry.model?.invoices) || !Array.isArray(registry.model?.allocations)
    || !Array.isArray(registry.legacyEntries) || !Array.isArray(registry.audit)
    || !registry.operations || typeof registry.operations !== 'object' || Array.isArray(registry.operations)) throw new Error('发票主票存储结构异常');
  if (registry.legacyFingerprint !== legacyFingerprint(inventory)) throw new Error('旧发票登记已变化，请先核对主票存储');
  const fingerprint = digest({ actorId, type: 'deleteAllocated', data, version: command.version });
  const previous = Object.hasOwn(registry.operations, operationId) ? registry.operations[operationId] : null;
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    // 重放时主票与分配已从主票存储移除，只能按结果里记录的来源重新授权。
    const replayAllocations = previous.result?.allocations || [];
    if (replayAllocations.length) resolveInventoryInvoiceSources(inventory, replayAllocations.map(allocation => ({ ...allocation,
      version: currentInvoiceSourceVersion(inventory, allocation, helpers.sourcePayload),
    })), helpers.requirePermission, 'invoiceLedgerVoid', helpers.sourcePayload);
    return { inventory, result: structuredClone(previous.result), replay: true };
  }
  const matches = registry.model.invoices.filter(invoice => invoice.id === data.invoiceId);
  const invoice = matches.length === 1 ? matches[0] : null;
  if (!invoice || registry.legacyEntries.some(entry => entry.id === invoice.id)) throw new Error('发票主票不存在');
  const allocations = registry.model.allocations.filter(item => item.invoiceId === invoice.id);
  resolveInventoryInvoiceSources(inventory, allocations.map(allocation => ({ ...allocation,
    version: currentInvoiceSourceVersion(inventory, allocation, helpers.sourcePayload),
  })), helpers.requirePermission, 'invoiceLedgerVoid', helpers.sourcePayload);
  if (command.version !== registry.version) throw new Error('发票主票版本已变化，请刷新');
  if (registry.version === Number.MAX_SAFE_INTEGER) throw new Error('发票主票版本已达到上限');
  if (invoice.status !== 'active') throw new Error('发票已作废');
  const rawReason = String(data.reason || '').trim();
  if (rawReason.length > 500) throw new Error('作废原因（不超过500字）');
  // 一步删除不要求填原因，审计里记下默认说明（与主票上的作废原因一致）。
  const reason = rawReason || '删除发票';
  const next = structuredClone(inventory);
  const store = next.invoiceRegistry;
  const createdAt = new Date().toISOString();
  const voided = { ...structuredClone(invoice), status: 'voided', version: invoice.version + 1, voidedAt: createdAt, voidedBy: actorId, voidReason: reason };
  store.model.invoices = store.model.invoices.filter(item => item.id !== invoice.id);
  store.model.allocations = store.model.allocations.filter(item => item.invoiceId !== invoice.id);
  store.version++;
  const result = { invoice: voided, allocations: structuredClone(allocations), version: store.version };
  store.audit.push({ id: randomUUID(), operationId, type: 'invoice.deleteAllocated', actorId, createdAt, reason,
    before: { invoice: structuredClone(invoice), allocations: structuredClone(allocations) }, snapshot: structuredClone(result) });
  Object.defineProperty(store.operations, operationId, { value: { fingerprint, result: structuredClone(result) }, enumerable: true, writable: true, configurable: true });
  return { inventory: next, result, replay: false };
}
