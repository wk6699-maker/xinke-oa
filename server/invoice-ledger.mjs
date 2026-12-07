import { randomUUID } from 'node:crypto';
import { invoiceLineTotals, invoiceTypes, invoiceRequired } from '../shared/invoice-ledger.mjs';
import { invoiceMinorUnits, legacyInvoiceModel } from '../shared/invoice-model.mjs';
import { invoiceRegistryEntries } from '../shared/invoice-registry-view.mjs';
import { refreshInvoiceRegistryLegacy } from './invoice-registry.mjs';

// Saved in the same app_state transaction as the legacy entry and operation ID.
export function recordInvoiceChange(inventory, userId, type, result, operationId) {
  refreshInvoiceRegistryLegacy(inventory);
  inventory.invoiceModel = legacyInvoiceModel(inventory);
  inventory.invoiceAudit ||= [];
  inventory.invoiceAudit.push({
    id: randomUUID(), operationId, type, actorId: userId,
    createdAt: new Date().toISOString(),
    entryId: type === 'invoice.status' ? null : result.id,
    snapshot: structuredClone(result),
  });
}

// Invoice quantities are independent of stock movements, including returns.
export function invoiceCommand(inventory, userId, type, data, helpers) {
  const { requirePermission, scaled, validDate, paymentAttachments } = helpers;
  requirePermission('invoiceLedgerView');
  requirePermission(type === 'invoice.void' ? 'invoiceLedgerVoid' : 'invoiceLedgerCreate');
  inventory.invoiceEntries ||= [];
  if (type === 'invoice.status') {
    const document = inventory.documents.find(item => item.id === data.documentId && item.status === 'confirmed' && ['purchase', 'dispatch'].includes(item.kind));
    if (!document || document.version !== Number(data.version)) throw new Error('单据版本已变化，请刷新');
    const line = selectedLine(document, data);
    const allowed = document.kind === 'purchase' ? ['unknown', 'included', 'excluded'] : ['unknown', 'required', 'notRequired'];
    if (!line || ![...allowed, ...Object.keys(invoiceTypes)].includes(data.invoiceStatus)) throw new Error('发票状态不正确');
    if (entriesForLine(inventory, document, line).length) throw new Error('请先作废该商品发票登记再修改状态');
    line.invoiceStatus = data.invoiceStatus;
    document.version++;
    document.updatedBy = userId;
    document.updatedAt = new Date().toISOString();
    return document;
  }
  if (type === 'invoice.void') {
    const entry = inventory.invoiceEntries.find(item => item.id === data.entryId);
    if (!entry || entry.voidedAt) throw new Error('发票登记不存在或已作废');
    if (!String(data.reason || '').trim() || String(data.reason).length > 500) throw new Error('请填写作废原因（不超过500字）');
    const document = inventory.documents.find(item => item.id === entry.documentId);
    if (!entry.standalone && (!document || document.version !== Number(data.version))) throw new Error('单据版本已变化，请刷新');
    Object.assign(entry, { voidedAt: new Date().toISOString(), voidedBy: userId, voidReason: data.reason.trim() });
    if (document) document.version++;
    return entry;
  }
  const note = String(data.note || '').trim();
  if (!note || note.length > 500) throw new Error('请输入发票信息或开具公司名称（不超过500字）');
  const issuingCompany = String(data.issuingCompany || '').trim();
  if (issuingCompany.length > 200) throw new Error('开票公司不能超过200字');
  if (data.standalone === true) {
    if (!['purchase', 'dispatch'].includes(data.kind) || !invoiceTypes[data.invoiceType]) throw new Error('请选择发票方向和票种');
    const partyId = data.kind === 'dispatch' ? data.clientId : data.supplierId;
    const party = partyId ? (data.kind === 'dispatch' ? helpers.clients || [] : helpers.suppliers || []).find(item => item.id === partyId && !item.archived) : null;
    if (partyId && !party) throw new Error('客户或供应商不存在，请重新选择');
    const partyName = String(party ? data.kind === 'dispatch' ? party.company : party.name : data.partyName || '').trim();
    const productName = String(data.productName || '').trim();
    if (!partyName || partyName.length > 200 || productName.length > 200) throw new Error('请填写往来单位，名称不能超过200字');
    if (!validDate(data.date)) throw new Error('发票日期不正确');
    const quantity = data.quantity == null || String(data.quantity).trim() === '' ? null : scaled(data.quantity, 3, '登记商品数量') / 1000;
    const amount = scaled(data.amount, 2, '发票金额') / 100;
    const number = String(data.number || '').trim();
    if ((quantity !== null && quantity <= 0) || amount <= 0 || !number || number.length > 100 || String(data.note || '').length > 500) throw new Error('请填写有效的发票号码和金额，填写数量时必须大于零，备注不超过500字');
    requireUniqueNumber(inventory, number);
    const entry = { id: randomUUID(), standalone: true, documentId: '', productId: '', kind: data.kind, invoiceType: data.invoiceType, partyName, productName, quantity, amount, date: data.date, number, note: String(data.note || '').trim(), attachments: data.attachments?.length ? paymentAttachments(data.attachments, '发票') : [], createdBy: userId, createdAt: new Date().toISOString() };
    if (partyId) entry[data.kind === 'dispatch' ? 'clientId' : 'supplierId'] = partyId;
    if (entry.kind === 'dispatch') entry.issuingCompany = issuingCompany;
    inventory.invoiceEntries.push(entry);
    return entry;
  }
  const document = inventory.documents.find(item => item.id === data.documentId);
  if (!document || document.status !== 'confirmed' || !['purchase', 'dispatch'].includes(document.kind)) throw new Error('请选择已确认的采购或出库单据');
  if (document.version !== Number(data.version)) throw new Error('单据版本已变化，请刷新');
  const line = selectedLine(document, data);
  if (!line) throw new Error('商品不属于该单据');
  if (!invoiceRequired(line.invoiceStatus)) throw new Error('请先设置该商品为含票或需要开票');
  if (!validDate(data.date)) throw new Error('发票日期不正确');
  const quantity = scaled(data.quantity, inventory.products.find(item => item.id === line.productId)?.precision ?? 3, '发票数量') / 10 ** (inventory.products.find(item => item.id === line.productId)?.precision ?? 3);
  const amount = scaled(data.amount, 2, '发票金额') / 100;
  if (quantity <= 0 || amount <= 0) throw new Error('发票数量和金额必须大于零');
  const entries = entriesForLine(inventory, document, line);
  const total = invoiceLineTotals(entries, document.id, line.productId);
  if (total.quantity + Math.round(quantity * 1000) > Math.round(Number(line.quantity) * 1000)) throw new Error('累计发票数量不能超过单据商品数量');
  if (!Number.isSafeInteger(line.amount) || line.amount < 0) throw new Error('单据商品金额缺失或不正确，请先核实');
  let registeredMinor = 0n;
  for (const entry of entries) {
    if (!entry.voidedAt && entry.documentId === document.id && entry.productId === line.productId) {
      try { registeredMinor += BigInt(invoiceMinorUnits(entry.amount)); }
      catch { throw new Error('历史发票金额不正确，请先核实'); }
    }
  }
  if (registeredMinor + BigInt(invoiceMinorUnits(amount)) > BigInt(line.amount)) throw new Error('累计发票金额不能超过单据商品金额');
  const number = String(data.number || '').trim();
  if (!number || number.length > 100) throw new Error('请填写发票号码（不超过100字）');
  requireUniqueNumber(inventory, number);
  if (String(data.note || '').length > 500) throw new Error('备注不能超过500字');
  const entry = { id: randomUUID(), documentId: document.id, productId: line.productId, kind: document.kind, clientId: document.clientId, feeDocId: document.feeDocId, quantity, amount, date: data.date, number, note: String(data.note || '').trim(), attachments: data.attachments?.length ? paymentAttachments(data.attachments, '发票') : [], createdBy: userId, createdAt: new Date().toISOString() };
  entry.invoiceType = line.invoiceStatus;
  if (line.id) entry.lineId = line.id;
  if (entry.kind === 'dispatch') entry.issuingCompany = issuingCompany;
  inventory.invoiceEntries.push(entry);
  document.version++;
  return entry;
}

function selectedLine(document, data) {
  const lines = document.lines.filter(item => item.productId === data.productId && (!data.lineId || item.id === data.lineId));
  if (lines.length > 1) throw new Error('单据商品行不唯一，请先核实');
  return lines[0];
}

function entriesForLine(inventory, document, line) {
  const entries = invoiceRegistryEntries(inventory).filter(entry => !entry.voidedAt && entry.documentId === document.id && entry.productId === line.productId);
  const repeated = document.lines.filter(item => item.productId === line.productId).length > 1;
  if (repeated && entries.some(entry => !entry.lineId)) throw new Error('历史发票来源行不明确，请先核实');
  return entries.filter(entry => entry.lineId ? entry.lineId === line.id : !repeated);
}

function requireUniqueNumber(inventory, number) {
  if (invoiceRegistryEntries(inventory).some(entry => !entry.voidedAt && String(entry.number || '').trim() === number)) {
    throw new Error('该发票号码已登记，请先核实或作废原记录');
  }
}
