import { hasInventoryPermission, scopedInventoryPermissions, inventoryDocumentPermission } from '../shared/inventory-permissions.mjs';
import { hasFundsPermission } from '../shared/funds-permissions.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { productImportPlan } from '../shared/product-import.mjs';
import { stampRecordOperators } from './record-operators.mjs';
import { syncInventoryCustomerRecords } from './inventory-customer-records.mjs';
import { customerSettlement, customerReturnBalances } from './customer-refunds.mjs';
import { activeFundsEvent } from './funds-active-event.mjs';
import { fundsEventAccountNames } from './funds-account-names.mjs';
import { invoicePermissions, invoiceTypes } from '../shared/invoice-ledger.mjs';
import { invoiceCommand, recordInvoiceChange } from './invoice-ledger.mjs';
import { correctLegacyInvoice, legacyInvoiceHistory } from './legacy-invoice-correction.mjs';
import { invoiceRegistryEntries, invoiceRegistryModel } from '../shared/invoice-registry-view.mjs';
import { registerAllocatedInvoice, updateAllocatedInvoice, voidAllocatedInvoice, deleteAllocatedInvoice } from './invoice-registry.mjs';
import { canReadAllocatedInvoice, canReadInvoiceHistory } from './invoice-access.mjs';
import { resolveCustomerInvoiceSource } from './customer-invoice-sources.mjs';
import { saleFeeInvoiceLinks, costPurchaseInvoiceLinks } from './invoice-business-links.mjs';
import { payDailyExpense } from './daily-expense-payments.mjs';
import { deleteSupplierPayment, editSupplierPayment } from './supplier-payment-correction.mjs';
import { initializeInventorySources, dispatchSourceAllocations, returnSourceAllocations, updateInventorySources } from './inventory-sources.mjs';

const supplierFinancialPermissions = ['financialSupplierAccounting', 'supplierPurchaseView', 'supplierPaymentCreate', 'supplierPaymentDelete', 'supplierReturnView', 'supplierRefundCreate', 'supplierRefundDelete'];

export const inventoryPermissions = [
  ...invoicePermissions.map(item => [item.key, item.label]),
  ...scopedInventoryPermissions.map(item => [item.key, item.label]),
  ['inventory', '进销存查看'], ['inventoryCost', '成本价格查看'],
  ['inventorySalePrice', '销售价格查看'], ['inventorySaleEdit', '销售价格修改'],
  ['inventoryProducts', '商品维护'], ['inventoryDrafts', '草稿维护'],
  ['inventoryProductDelete', '删除商品'], ['inventorySupplierDelete', '删除上下游'],
  ['inventoryReceive', '入库确认'], ['inventoryDispatch', '出库确认'],
  ['inventoryReturns', '退货确认'], ['inventoryOpening', '期初库存'],
  ['inventoryCount', '盘点'], ['inventoryRefund', '退款登记'],
  ['inventoryReverse', '撤销单据'], ['inventoryDocumentDelete', '删除单据'], ['inventoryExport', '导出'], ['inventoryDisposition', '维修报废'],
];

export function permits(payload, userId, permission) {
  const user = payload.users?.find(user => String(user.id) === String(userId) && user.status !== '停用');
  if (user?.role === '查看者' && !permission.endsWith('View') && !['inventory', 'inventoryCost', 'inventorySalePrice', 'inventoryExport', 'clients', 'costPaymentStatistics', 'customerRefunds', 'financialSupplierAccounting', 'supplierPurchaseView', 'supplierReturnView'].includes(permission)) return false;
  const group = payload.permissionGroups?.find(group => String(group.id) === String(user?.permissionGroupId))
    || payload.permissionGroups?.find(group => group.name === user?.role);
  const permissions = group?.permissions || [];
  return Boolean(user && (user.role === '管理员' || (permission.startsWith('funds') ? hasFundsPermission(permissions, permission) : hasInventoryPermission(permissions, permission)) || (permission === 'inventory' && inventoryPermissions.some(([key]) => permissions.includes(key)))));
}

const customerRefundPermissions = ['customerRefunds', 'customerRefundCreate', 'customerRefundEdit', 'customerRefundDelete'];

export function customerRefundView(payload, userId) {
  requirePermission(payload, userId, 'customerRefunds');
  const { inventory } = inventoryState(payload);
  const documents = inventory.documents.filter(item => item.kind === 'customerReturn' && item.status === 'confirmed');
  const groups = [...new Map(documents.map(item => [JSON.stringify([item.clientId, item.feeDocId]), item])).values()];
  const balances = groups.flatMap(item => customerReturnBalances(payload, inventory, item.clientId, item.feeDocId));
  const clients = new Set(documents.map(item => item.clientId));
  const refunds = inventory.refunds.filter(item => !item.supplierId && documents.some(doc => item.sourceId ? item.sourceId === doc.id : item.clientId === doc.clientId && item.docId === doc.feeDocId));
  return {
    documents: documents.map(item => ({ id: item.id, date: item.date, clientId: item.clientId, feeDocId: item.feeDocId, note: item.note, ...balances.find(balance => balance.id === item.id) })),
    clients: (payload.clients || []).filter(item => clients.has(item.id)).map(item => ({ id: item.id, company: item.company })),
    refunds: refunds.map(item => {
      const posted = activeFundsEvent(payload, 'customerRefund', `refund:${item.id}`);
      return { ...item, fundsPosted: Boolean(posted), fundsAccountId: posted?.splits?.[0]?.accountId || posted?.allocations?.find(allocation => allocation.sourceId === `refund:${item.id}`)?.accountId || '' };
    }),
    operators: (payload.users || []).map(item => ({ id: item.id, name: item.name || item.username })),
    permissions: customerRefundPermissions.filter(key => permits(payload, userId, key)),
  };
}

function requireCustomerRefundCommand(payload, userId, type) {
  const permission = { 'refund.save': 'customerRefundCreate', 'refund.edit': 'customerRefundEdit', 'refund.delete': 'customerRefundDelete' }[type];
  if (permits(payload, userId, 'customerRefunds')) {
    requirePermission(payload, userId, permission);
    return;
  }
  if (type !== 'refund.save') throw new Error('FORBIDDEN');
  for (const key of ['inventory', 'inventoryRefund', 'clients', 'inventorySalePrice']) requirePermission(payload, userId, key);
}

function requirePermission(payload, userId, permission) {
  if (!permits(payload, userId, permission)) throw new Error('FORBIDDEN');
}

function text(value, label = '内容') {
  const result = String(value ?? '').trim();
  if (!result || result.length > 500) throw new Error(`${label}不能为空且不能超过500字`);
  return result;
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function paymentAttachments(files, label = '付款') {
  if (!Array.isArray(files) || !files.length) throw new Error(`请上传${label}附件`);
  return files.map(file => {
    if (!file || typeof file.id !== 'string' || !/^upload-[a-f0-9-]+\.[a-z0-9]+$/.test(file.id) || file.url !== `/uploads/${encodeURIComponent(file.id)}`) throw new Error(`${label}附件不正确`);
    return { id: file.id, name: text(file.name, '附件名称'), url: file.url };
  });
}

function scaled(value, digits, label = '金额或数量') {
  const input = String(value ?? '0');
  if (!new RegExp(`^\\d+(?:\\.\\d{1,${digits || 1}})?$`).test(input)) throw new Error(`${label}格式或精度不正确`);
  const [whole, fraction = ''] = input.split('.');
  if (digits === 0 && fraction) throw new Error(`${label}必须是整数`);
  const result = BigInt(whole) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, '0') || '0');
  if (result > 100000000000000n) throw new Error(`${label}超过允许范围`);
  return Number(result);
}

function rounded(numerator, denominator) {
  if (denominator <= 0) throw new Error('分母必须为正');
  const result = Number((BigInt(numerator) + BigInt(denominator) / 2n) / BigInt(denominator));
  if (!Number.isSafeInteger(result)) throw new Error('计算超出精度范围');
  return result;
}

export function inventoryState(payload) {
  const inventory = { products: [], documents: [], balances: [], devices: [], movements: [], refunds: [], locks: [], operations: {}, ...structuredClone(payload.inventory || {}) };
  inventory.profitLoss ||= [];
  initializeInventorySources(inventory);
  if (!Array.isArray(inventory.categories)) {
    const names = new Set(['未分类', ...inventory.products.map(item => String(item.category || '').trim()).filter(Boolean)]);
    inventory.categories = [...names].map(name => ({ id: `category-${createHash('sha256').update(name).digest('hex').slice(0, 24)}`, name, version: 1 }));
    inventory.products.forEach(item => { item.category = String(item.category || '').trim() || '未分类'; });
  }
  const suppliers = structuredClone(payload.supplierEntities || (payload.suppliers || []).map(name => ({
    id: `supplier-${createHash('sha256').update(name).digest('hex').slice(0, 24)}`, name,
    contact: payload.supplierDetails?.[name]?.contact || '', phone: payload.supplierDetails?.[name]?.phone || '',
  })));
  return { inventory, suppliers };
}

export function inventoryView(payload, userId) {
  requirePermission(payload, userId, 'inventory');
  const { inventory, suppliers } = inventoryState(payload);
  delete inventory.operations;
  delete inventory.invoiceBusinessLinks;
  if (!permits(payload, userId, 'invoiceLedgerView')) {
    delete inventory.invoiceEntries;
    delete inventory.invoiceModel;
    delete inventory.invoiceAudit;
    delete inventory.invoiceHistory;
  } else {
    inventory.invoiceModel = invoiceRegistryModel(inventory);
    inventory.invoiceEntries = invoiceRegistryEntries(inventory, payload);
    inventory.invoiceRegistryVersion = inventory.invoiceRegistry?.version || 1;
    const nativeIds = new Set(inventory.invoiceRegistry?.model.invoices.filter(item => !inventory.invoiceRegistry.legacyEntries.some(entry => entry.id === item.id)).map(item => item.id) || []);
    const allowed = id => !nativeIds.has(id) || canReadAllocatedInvoice(payload.inventory, id, key => permits(payload, userId, key), payload);
    inventory.invoiceEntries = inventory.invoiceEntries.filter(item => !item.registryInvoiceId || allowed(item.registryInvoiceId));
    inventory.invoiceModel.invoices = inventory.invoiceModel.invoices.filter(item => allowed(item.id));
    inventory.invoiceModel.allocations = inventory.invoiceModel.allocations.filter(item => allowed(item.invoiceId));
    inventory.invoiceHistory = (inventory.invoiceRegistry?.audit || []).filter(event => canReadInvoiceHistory(payload.inventory, event, key => permits(payload, userId, key), payload));
    inventory.invoiceHistory.push(...legacyInvoiceHistory(payload.inventory, key => permits(payload, userId, key)));
    inventory.invoiceManualSources = ['fee', 'cost'].flatMap(sourceType => (payload[sourceType === 'fee' ? 'records' : 'costs'] || []).flatMap(record => {
      try {
        const source = resolveCustomerInvoiceSource(payload, { sourceType, sourceId: record.id, documentId: record.docId, version: record.invoiceSourceVersion }, key => requirePermission(payload, userId, key));
        return [{ ...source, clientId: record.clientId, recordNumber: record.recordNumber, label: sourceType === 'fee' ? record.feeType || '客户费用' : record.costType || '客户成本', date: record.recordDate || record.start || '', invoiceType: record.invoiceRequirement?.invoiceType || undefined }];
      } catch { return []; }
    }));
    inventory.invoiceBusinessLinks = [...saleFeeInvoiceLinks(payload, inventory, key => requirePermission(payload, userId, key)), ...costPurchaseInvoiceLinks(payload, inventory, key => requirePermission(payload, userId, key))];
  }
  delete inventory.invoiceRegistry;
  for (const document of inventory.documents) {
    if (document.kind === 'purchase') {
      for (const line of document.lines) {
        line.paymentAccountName = payload.funds?.accounts?.find(account => account.id === line.paymentAccountId)?.name || '';
      }
    }
    if (document.kind !== 'dispatch' || document.mode !== 'sale' || document.status !== 'confirmed') continue;
    for (const line of document.lines) {
      const payment = (payload.payments || []).find(item => item.sourceId === document.id && item.sourceLineId === line.id);
      const review = payload.funds?.receiptReviews?.[payment?.id];
      line.receiptReviewVersion = review?.version || 0;
      line.paymentAccountId = review?.accountId || '';
      line.paymentAccountName = payload.funds?.accounts?.find(account => account.id === line.paymentAccountId)?.name || '';
      if (payment) line.paymentMethod = payment.method;
    }
  }
  delete inventory.invoiceAudit;
  const operatorIds = new Set([
    ...inventory.products.flatMap(item => [item.createdBy, item.updatedBy]),
    ...inventory.documents.flatMap(item => [item.createdBy, item.confirmedBy, item.updatedBy, ...(item.supplierPayments || []).map(payment => payment.createdBy), ...(item.supplierOffsets || []).map(offset => offset.createdBy)]),
    ...inventory.movements.map(item => item.userId),
    ...inventory.refunds.map(item => item.createdBy),
    ...(inventory.invoiceEntries || []).flatMap(item => [item.createdBy, item.voidedBy]),
    ...(inventory.invoiceHistory || []).map(item => item.actorId),
  ].filter(Boolean));
  inventory.operators = [...operatorIds].map(id => {
    const user = payload.users?.find(item => item.id === id);
    return { id, name: user?.name || user?.username || id };
  });
  inventory.balances = inventory.balances.map(balance => ({ ...balance, quantity: balance.qty / 1000, sellable: balance.sellable / 1000, pending: balance.pending / 1000, value: balance.value / 100, averageCost: balance.qty ? rounded(BigInt(balance.value) * 10000000n, balance.qty) / 1000000 : 0 }));
  inventory.sourceLots = inventory.sourceLots.map(lot => ({ ...lot, quantity: lot.qty / 1000, sellable: lot.sellable / 1000, pending: lot.pending / 1000, value: lot.value / 100 }));
  const clients = permits(payload, userId, 'clients') ? payload.clients || [] : [];
  const fees = clients.length ? (payload.records || []).map(item => ({ id: item.id, recordNumber: item.recordNumber, docId: item.docId, clientId: item.clientId, fee: item.fee, feeType: item.feeType, employee: item.employee })) : [];
  const settlementFees = [...new Map(fees.map(fee => [JSON.stringify([fee.clientId, fee.docId]), fee])).values()];
  const settlements = settlementFees.map(fee => {
    const balances = customerReturnBalances(payload, inventory, fee.clientId, fee.docId);
    for (const balance of balances) Object.assign(inventory.documents.find(item => item.id === balance.id), balance);
    return customerSettlement(payload, fee.clientId, fee.docId);
  });
  // 手工成本（客户零星付款管理中单独添加的成本，没有来源单据）以「上下游费用单据」并入上下游付款管理。
  // 进销存自动生成的成本行（带 sourceId）不进这里。
  const canSeeCost = permits(payload, userId, 'inventoryCost');
  const supplierExpenses = permits(payload, userId, 'supplierPurchaseView')
    ? (payload.costs || []).filter(cost => cost?.id && !cost.sourceId).map(cost => ({
      kind: 'supplierExpense', id: cost.id, docId: cost.docId, clientId: cost.clientId, supplier: cost.supplier || '', costType: cost.costType || '',
      amount: cost.amount, paymentStatus: cost.paymentStatus,
      // 票 36：付款记录界面的「付款方式」列直接显示真实资金账户名。成本付款的账户只保存在资金事件里，
      // 这里按活动事件取账户并翻译成名称随记录一起下发（多账户分摊按「；」连接），不再依赖前端另取账户列表。
      paymentRecords: canSeeCost ? cost.paymentRecords?.map(payment => {
        const accountName = fundsEventAccountNames(payload, activeFundsEvent(payload, 'costPayment', `cost:${payment.id}`));
        return accountName ? { ...payment, accountName } : payment;
      }) : undefined,
      recordNumber: cost.recordNumber, reimburser: cost.reimburser, note: cost.note, createdAt: cost.createdAt, attachments: cost.attachments,
    }))
    : [];
  // 上下游付款的账户只保存在资金事件里；编辑付款时要能回填账户，这里按活动事件取一次。
  inventory.documents = inventory.documents.map(document => document.supplierPayments?.length ? { ...document, supplierPayments: document.supplierPayments.map(payment => {
    const event = activeFundsEvent(payload, 'supplierPayment', `purchase:${document.id}:${payment.id}`);
    return event ? { ...payment, fundsAccountId: event.splits?.[0]?.accountId || '' } : payment;
  }) } : document);
  return redactInventory({ ...inventory, suppliers: suppliers.filter(item => !item.archived), clients, fees, settlements, supplierExpenses, permissions: [...inventoryPermissions, ...supplierFinancialPermissions.map(key => [key]), ...customerRefundPermissions.map(key => [key]), ['costSuppliers'], ['clients'], ['paymentEdit']].filter(([key]) => permits(payload, userId, key)).map(([key]) => key) }, payload, userId);
}

export function redactInventory(value, payload, userId) {
  const canCost = permits(payload, userId, 'inventoryCost');
  const canSale = permits(payload, userId, 'inventorySalePrice');
  function redact(item, kind = '') {
    if (Array.isArray(item)) return item.map(row => redact(row, kind));
    if (!item || typeof item !== 'object') return item;
    if (item.documentId && item.number && ['purchase', 'dispatch'].includes(item.kind) && item.createdBy) return permits(payload, userId, 'invoiceLedgerView') ? structuredClone(item) : {};
    const context = item.kind || (item.docId && item.amount !== undefined ? 'customerRefund' : item.supplierId && item.method ? 'supplierReturn' : kind);
    const hidden = new Set(['invoiceRegistry', ...(canCost ? [] : ['purchasePrice', 'cost', 'value', 'averageCost', 'snapshotValue', 'freight', 'profitLoss', 'receivable', 'supplierPaidAmount', 'supplierPaymentHistory', 'supplierPayments', 'supplierOffsets'])]);
    if ((context === 'supplierReturn' && !canCost) || (!context && !canSale)) hidden.add('received');
    if (!canSale) ['salePrice', 'wholesalePrice', 'requestedRefundAmount'].forEach(key => hidden.add(key));
    if (!canSale) ['fee', 'originalFee', 'revenue', 'debt', 'refundable', 'collected', 'refunded', 'refundAmount', 'refundStatus'].forEach(key => hidden.add(key));
    if (['dispatch', 'customerReturn', 'customerRefund'].includes(context) ? !canSale : !canCost) ['unitPrice', 'amount'].forEach(key => hidden.add(key));
    if (!permits(payload, userId, 'invoiceLedgerView')) ['invoiceEntries', 'invoiceModel', 'invoiceAudit', 'invoiceHistory', 'invoiceManualSources', 'invoiceBusinessLinks'].forEach(key => hidden.add(key));
    return Object.fromEntries(Object.entries(item).filter(([key]) => !hidden.has(key)).map(([key, child]) => [key, redact(child, context)]));
  }
  return redact(value);
}

function productById(inventory, id) {
  const product = inventory.products.find(item => item.id === id);
  if (!product) throw new Error('商品不存在');
  return product;
}

function findDocument(inventory, data, status) {
  const document = inventory.documents.find(item => item.id === data.id);
  if (!document) throw new Error('单据不存在');
  if (document.version !== Number(data.version)) throw new Error('单据版本已变化，请刷新');
  if (!(status === 'draft' && document.status === 'reversed') && document.status !== status) throw new Error('单据状态不允许此操作');
  return document;
}

function balanceFor(inventory, productId) {
  let balance = inventory.balances.find(item => item.productId === productId);
  if (!balance) {
    balance = { productId, qty: 0, sellable: 0, pending: 0, value: 0 };
    inventory.balances.push(balance);
  }
  return balance;
}

function movement(inventory, document, line, quantity, value, bucket = 'sellable') {
  if (inventory.locks.some(lock => lock.productId === line.productId && lock.documentId !== document.id)) throw new Error('商品正在盘点，暂不能变更库存');
  const balance = balanceFor(inventory, line.productId);
  balance.qty += quantity;
  balance[bucket] += quantity;
  balance.value += value;
  if (balance.qty < 0 || balance[bucket] < 0 || balance.value < 0) throw new Error('库存不足');
  if (!balance.qty && balance.value && document.kind !== 'repair') throw new Error('库存清零成本尾差未结清');
  updateInventorySources(inventory, document, line, quantity, value, bucket);
  inventory.movements.push({ id: randomUUID(), documentId: document.id, productId: line.productId, kind: document.kind, quantity: quantity / 1000, value: value / 100, bucket, balance: balance.qty / 1000, createdAt: document.confirmedAt, userId: document.confirmedBy });
}

function documentId(inventory, kind, date) {
  const day = String(date || '').replaceAll('-', '').slice(0, 8);
  const inbound = new Set(['opening', 'purchase', 'customerReturn']);
  const base = inbound.has(kind) ? 0 : 10000;
  const used = inventory.documents
    .map(item => String(item.id))
    .filter(id => id.startsWith(day) && /^\d{13}$/.test(id))
    .map(id => Number(id.slice(8)))
    .filter(value => value >= base + 1 && value < base + 10000);
  return `${day}${String(Math.max(base, ...used) + 1).padStart(5, '0')}`;
}

function validateReturnSupplier(inventory, supplierId, lines) {
  for (const line of lines) {
    if (!inventory.documents.some(doc => doc.kind === 'purchase' && doc.status === 'confirmed' && doc.supplierId === supplierId && doc.lines.some(item => item.productId === line.productId))) {
      throw new Error(`${line.productName || '所选商品'}没有该上下游的已确认供货记录，请重新选择上下游`);
    }
  }
}

function saveDocument(payload, inventory, suppliers, userId, data) {
  const permissions = Object.fromEntries(['opening', 'purchase', 'dispatch', 'customerReturn', 'supplierReturn', 'repair', 'scrap', 'count'].map(kind => [kind, inventoryDocumentPermission(kind, 'save')]));
  if (!permissions[data.kind]) throw new Error('不支持的单据类型');
  requirePermission(payload, userId, permissions[data.kind]);
  const existing = data.id ? findDocument(inventory, data, 'draft') : null;
  if (existing && existing.kind !== data.kind) throw new Error('不能改变单据类型');
  if (!validDate(data.date)) throw new Error('业务日期不正确');
  if (!Array.isArray(data.lines) || !data.lines.length || data.lines.length > 100) throw new Error('请填写1至100条商品明细');
  const productIds = new Set();
  const lines = data.lines.map(line => {
    const product = productById(inventory, line.productId);
    if (productIds.has(product.id)) throw new Error('同商品请合并为一条明细');
    productIds.add(product.id);
    const quantity = data.kind === 'count' ? 0 : scaled(line.quantity, product.precision, '数量') / 10 ** product.precision;
    if (data.kind !== 'count' && quantity <= 0) throw new Error('数量必须大于零');
    const oldLine = existing?.lines.find(item => item.productId === product.id);
    const costPriced = ['opening', 'purchase', 'supplierReturn'].includes(data.kind);
    const price = costPriced && !permits(payload, userId, 'inventoryCost') ? oldLine?.unitPrice ?? product.purchasePrice : line.unitPrice;
    if (costPriced && !permits(payload, userId, 'inventoryCost') && line.unitPrice !== undefined && Number(line.unitPrice) !== 0 && Number(line.unitPrice) !== price) throw new Error('FORBIDDEN');
    const unitPrice = scaled(price, 2, '单价');
    const result = { id: oldLine?.id || randomUUID(), productId: product.id, productName: product.name, quantity, qty: scaled(quantity, 3), unitPrice: unitPrice / 100, amount: rounded(BigInt(unitPrice) * BigInt(scaled(quantity, 3)), 1000), serials: Array.isArray(line.serials) ? line.serials.map(item => ({ serial: text(item.serial, '序列号'), mac: String(item.mac || '') })) : [], deviceIds: Array.isArray(line.deviceIds) ? line.deviceIds : [] };
    if (data.kind === 'dispatch') {
      if (line.purchaseSources !== undefined && (!Array.isArray(line.purchaseSources) || line.purchaseSources.length > 100)) throw new Error('采购来源分配格式不正确');
      const sources = line.purchaseSources || [];
      if (new Set(sources.map(item => item.sourceId)).size !== sources.length) throw new Error('同一采购来源请合并数量');
      result.purchaseSources = sources.map(item => ({ sourceId: text(item.sourceId, '采购来源'), quantity: scaled(item.quantity, product.precision, '来源数量') / 10 ** product.precision, qty: scaled(item.quantity, product.precision, '来源数量') * 10 ** (3 - product.precision) }));
      if (result.purchaseSources.some(item => item.qty <= 0)) throw new Error('来源数量必须大于零');
    }
    if (['purchase', 'dispatch'].includes(data.kind)) {
      result.invoiceStatus = line.invoiceStatus ?? oldLine?.invoiceStatus ?? 'unknown';
      if (![...Object.keys(invoiceTypes), ...(data.kind === 'purchase' ? ['unknown', 'included', 'excluded'] : ['unknown', 'required', 'notRequired'])].includes(result.invoiceStatus)) throw new Error('发票状态不正确');
    }
    if (data.kind === 'customerReturn') {
      const requested = line.requestedRefundAmount;
      if (requested !== undefined && requested !== '') {
        if (Number(requested) !== oldLine?.requestedRefundAmount) requirePermission(payload, userId, 'inventorySaleEdit');
        result.requestedRefundAmount = scaled(requested, 2, '应退金额') / 100;
      } else if (!permits(payload, userId, 'inventorySaleEdit') && oldLine?.requestedRefundAmount !== undefined) {
        result.requestedRefundAmount = oldLine.requestedRefundAmount;
      }
    }
    if (data.kind === 'purchase') {
      const paymentStatus = line.supplierPaymentStatus ?? oldLine?.supplierPaymentStatus ?? data.supplierPaymentStatus ?? existing?.supplierPaymentStatus ?? (existing ? undefined : 'onAccount');
      if (paymentStatus !== undefined && !['paid', 'onAccount'].includes(paymentStatus)) throw new Error('上下游付款状态不正确');
      if (paymentStatus !== undefined) result.supplierPaymentStatus = paymentStatus;
      if (paymentStatus === 'paid' && (line.paymentAccountId !== undefined || oldLine?.paymentAccountId !== undefined)) {
        result.paymentAccountId = String(line.paymentAccountId ?? oldLine?.paymentAccountId ?? '');
        result.paymentMethod = String(line.paymentMethod ?? oldLine?.paymentMethod ?? '');
      }
    }
    if (data.kind === 'dispatch' && data.mode === 'sale') {
      result.paymentStatus = line.paymentStatus ?? oldLine?.paymentStatus ?? 'unpaid';
      if (!['paid', 'unpaid'].includes(result.paymentStatus)) throw new Error('付款状态不正确');
      result.paymentMethod = String(line.paymentMethod ?? oldLine?.paymentMethod ?? '');
      result.paymentAccountId = String(line.paymentAccountId ?? oldLine?.paymentAccountId ?? '');
      if (result.paymentMethod && !['银行转账', '微信支付', '支付宝', '现金'].includes(result.paymentMethod)) throw new Error('请选择有效的支付方式');
      if (result.paymentStatus === 'paid' && !result.paymentMethod) throw new Error('已支付商品请选择支付方式');
      result.expectedPaymentDate = String(line.expectedPaymentDate ?? oldLine?.expectedPaymentDate ?? data.expectedPaymentDate ?? existing?.expectedPaymentDate ?? '');
      if (result.expectedPaymentDate && !validDate(result.expectedPaymentDate)) throw new Error('预计支付时间不正确');
    }
    if (data.kind === 'count') Object.assign(result, { countedSellable: scaled(line.sellable, product.precision) * 10 ** (3 - product.precision), countedPending: scaled(line.pending, product.precision) * 10 ** (3 - product.precision) });
    return result;
  });
  const supplier = suppliers.find(item => item.id === data.supplierId && !item.archived);
  const source = data.kind === 'customerReturn' ? inventory.documents.find(item => item.id === data.sourceId && item.kind === 'dispatch' && item.status === 'confirmed') : null;
  if (data.kind === 'customerReturn' && (!source || !['sellable', 'pending'].includes(data.bucket))) throw new Error('请选择已确认出库单和退货库存状态');
  if (source && inventory.documents.some(item => item.kind === 'customerReturn' && item.sourceId === source.id && item.status === 'draft' && item.id !== existing?.id)) {
    throw new Error('该原出库单已有客户退货草稿，请先编辑或取消现有草稿');
  }
  if (source) {
    for (const line of lines) {
      const original = source.lines.find(item => item.productId === line.productId);
      const prior = inventory.documents
        .filter(item => item.kind === 'customerReturn' && item.sourceId === source.id && item.status === 'confirmed')
        .flatMap(item => item.lines)
        .filter(item => item.productId === line.productId)
        .reduce((sum, item) => sum + item.qty, 0);
      if (!original || prior + line.qty > original.qty) {
        throw new Error(`${line.productName}已无可退销售数量，不能保存退货草稿`);
      }
      if (line.requestedRefundAmount !== undefined && scaled(line.requestedRefundAmount, 2) > rounded(BigInt(original.amount) * BigInt(line.qty), original.qty)) throw new Error('应退金额不能超过退货商品金额');
    }
  }
  if (['purchase', 'supplierReturn'].includes(data.kind) && !supplier) throw new Error('请选择上下游');
  if (data.kind === 'supplierReturn') validateReturnSupplier(inventory, supplier.id, lines);
  if (data.kind === 'dispatch') {
    requirePermission(payload, userId, 'clients');
    if (!payload.clients?.some(item => item.id === data.clientId)) throw new Error('客户不存在');
    if (!['linked', 'sale'].includes(data.mode)) throw new Error('请选择出库模式');
    if (data.mode === 'sale') {
      text(data.employee, '业务员');
      requirePermission(payload, userId, 'inventorySalePrice');
      requirePermission(payload, userId, 'inventorySaleEdit');
    }
    if (data.mode === 'linked' && !payload.records?.some(item => item.docId === data.feeDocId && item.clientId === data.clientId)) throw new Error('请选择该客户的费用单据');
  }
  const document = { id: existing?.id || documentId(inventory, data.kind, data.date), kind: data.kind, date: data.date, note: String(data.note || ''), attachments: Array.isArray(data.attachments) ? data.attachments : [], supplierId: supplier?.id, supplierName: supplier?.name, clientId: data.clientId, feeDocId: data.feeDocId, mode: data.mode, employee: String(data.employee || ''), lines, freight: scaled(data.freight, 2), status: 'draft', version: (existing?.version || 0) + 1, createdBy: existing?.createdBy || userId };
  if (data.kind === 'dispatch') document.sourceCosting = data.sourceCosting === true || existing?.sourceCosting === true || lines.some(line => line.purchaseSources.length);
  if (data.kind === 'dispatch' && data.mode === 'sale') {
    document.expectedPaymentDate = String(data.expectedPaymentDate ?? existing?.expectedPaymentDate ?? '');
    if (document.expectedPaymentDate && !validDate(document.expectedPaymentDate)) throw new Error('预计支付时间不正确');
  }
  if (data.kind === 'purchase') {
    const paymentStatus = data.supplierPaymentStatus ?? existing?.supplierPaymentStatus ?? (existing ? undefined : 'onAccount');
    if (paymentStatus !== undefined && !['paid', 'onAccount'].includes(paymentStatus)) throw new Error('上下游付款状态不正确');
    if (paymentStatus !== undefined) document.supplierPaymentStatus = paymentStatus;
    document.supplierPaymentNote = String(data.supplierPaymentNote ?? existing?.supplierPaymentNote ?? '');
  }
  if (!permits(payload, userId, 'inventoryCost')) document.freight = existing?.freight || 0;
  document.confirmation = existing?.confirmation || 0;
  if (source) Object.assign(document, { sourceId: source.id, sourceVersion: source.version, clientId: source.clientId, feeDocId: source.feeDocId, bucket: data.bucket });
  if (['scrap', 'count', 'repair'].includes(data.kind)) text(data.note, '处置或差异原因');
  if (data.kind === 'scrap') {
    if (!['sellable', 'pending'].includes(data.bucket)) throw new Error('请选择报废库存状态');
    document.bucket = data.bucket;
  }
  if (data.kind === 'count') {
    if (lines.some(line => inventory.locks.some(lock => lock.productId === line.productId && lock.documentId !== document.id))) throw new Error('商品已被其他盘点锁定');
    inventory.locks = inventory.locks.filter(lock => lock.documentId !== document.id);
    for (const line of lines) {
      const balance = balanceFor(inventory, line.productId);
      line.snapshotValue = balance.value;
      line.snapshotQty = balance.qty;
      if (productById(inventory, line.productId).serialized) {
        if (new Set(line.deviceIds).size !== line.deviceIds.length) throw new Error('盘点设备重复');
        const devices = line.deviceIds.map(id => inventory.devices.find(item => item.id === id && item.productId === line.productId && ['sellable', 'pending'].includes(item.state)));
        if (devices.some(item => !item)) throw new Error('盘点设备状态已变化');
        if (devices.filter(item => item.state === 'sellable').length * 1000 + line.serials.length * 1000 !== line.countedSellable || devices.filter(item => item.state === 'pending').length * 1000 !== line.countedPending) throw new Error('盘点实数与选中设备及盘盈序列号不一致');
        const serials = new Set();
        for (const item of line.serials) {
          if (serials.has(item.serial) || inventory.devices.some(device => device.serial === item.serial)) throw new Error('序列号已存在');
          serials.add(item.serial);
        }
      }
      inventory.locks.push({ productId: line.productId, documentId: document.id });
    }
  }
  if (existing) Object.assign(existing, document); else inventory.documents.push(document);
  return existing || document;
}

function supplierOffsetCents(document) {
  return (document.supplierOffsets || []).reduce((sum, item) => sum + scaled(item.amount, 2), 0);
}

function supplierPaidCents(document) {
  if (document.supplierPaidAmount !== undefined) return scaled(document.supplierPaidAmount, 2);
  if (document.lines.some(line => !['paid', 'onAccount'].includes(line.supplierPaymentStatus ?? document.supplierPaymentStatus))) return undefined;
  return document.lines.reduce((sum, line) => sum + ((line.supplierPaymentStatus ?? document.supplierPaymentStatus) === 'paid' ? line.amount : 0), 0);
}

function confirmDocument(payload, inventory, userId, data) {
  const document = findDocument(inventory, data, 'draft');
  if (document.status !== 'draft') throw new Error('撤销后请先修订草稿');
  requirePermission(payload, userId, inventoryDocumentPermission(document.kind, 'confirm'));
  document.confirmedAt = new Date().toISOString();
  document.confirmedBy = userId;
  document.confirmation = (document.confirmation || 0) + 1;
  if (['repair', 'scrap', 'count'].includes(document.kind)) {
    for (const line of document.lines) {
      const balance = balanceFor(inventory, line.productId);
      if (document.kind === 'count') {
        if (!inventory.locks.some(lock => lock.documentId === document.id && lock.productId === line.productId)) throw new Error('盘点锁已失效');
        if (productById(inventory, line.productId).serialized) {
          for (const device of inventory.devices.filter(item => item.productId === line.productId && ['sellable', 'pending'].includes(item.state))) {
            if (!line.deviceIds.includes(device.id)) device.state = 'missing';
          }
          for (const item of line.serials) {
            if (inventory.devices.some(device => device.serial === item.serial)) throw new Error('序列号已存在');
            inventory.devices.push({ id: randomUUID(), productId: line.productId, serial: item.serial, mac: item.mac, state: 'sellable', sourceId: document.id });
          }
        }
        for (const bucket of ['sellable', 'pending']) {
          const target = bucket === 'sellable' ? line.countedSellable : line.countedPending;
          const difference = target - balance[bucket];
          if (!difference) continue;
          if (difference > 0 && !line.snapshotQty) throw new Error('无历史成本的盘盈请使用期初或采购入库');
          const cost = difference < 0 && -difference === balance.qty ? balance.value : rounded(BigInt(line.snapshotValue) * BigInt(Math.abs(difference)), line.snapshotQty);
          movement(inventory, document, line, difference, difference < 0 ? -cost : cost, bucket);
          inventory.profitLoss.push({ id: randomUUID(), event: 'count', createdBy: userId, createdAt: new Date().toISOString(), documentId: document.id, productId: line.productId, kind: 'count', amount: (difference < 0 ? -cost : cost) / 100, date: document.date });
        }
      } else {
        const bucket = document.kind === 'repair' ? 'pending' : document.bucket;
        if (balance[bucket] < line.qty) throw new Error('库存不足');
        if (productById(inventory, line.productId).serialized) {
          if (line.deviceIds.length !== line.quantity || new Set(line.deviceIds).size !== line.deviceIds.length) throw new Error('请选择对应数量的设备');
          for (const id of line.deviceIds) {
            const device = inventory.devices.find(item => item.id === id && item.productId === line.productId && item.state === bucket);
            if (!device) throw new Error('设备状态已变化');
            device.state = document.kind === 'repair' ? 'sellable' : 'scrapped';
          }
        }
        line.cost = document.kind === 'repair' ? 0 : line.qty === balance.qty ? balance.value : rounded(BigInt(balance.value) * BigInt(line.qty), balance.qty);
        movement(inventory, document, line, -line.qty, -line.cost, bucket);
        if (document.kind === 'repair') movement(inventory, document, line, line.qty, 0);
        else inventory.profitLoss.push({ id: randomUUID(), event: 'scrap', createdBy: userId, createdAt: new Date().toISOString(), documentId: document.id, productId: line.productId, kind: 'scrap', amount: -line.cost / 100, date: document.date });
      }
    }
    inventory.locks = inventory.locks.filter(lock => lock.documentId !== document.id);
    document.status = 'confirmed';
    document.version++;
    return document;
  }
  if (document.kind === 'supplierReturn') {
    validateReturnSupplier(inventory, document.supplierId, document.lines);
    for (const line of document.lines) {
      const balance = balanceFor(inventory, line.productId);
      if (balance.sellable < line.qty) throw new Error('可售库存不足');
      line.cost = line.qty === balance.qty ? balance.value : rounded(BigInt(balance.value) * BigInt(line.qty), balance.qty);
      if (productById(inventory, line.productId).serialized) {
        if (line.deviceIds.length !== line.quantity || new Set(line.deviceIds).size !== line.deviceIds.length) throw new Error('请选择对应数量的设备');
        for (const id of line.deviceIds) {
          const device = inventory.devices.find(item => item.id === id && item.productId === line.productId && item.state === 'sellable');
          if (!device) throw new Error('设备不可退回上下游');
          device.state = 'supplierReturned';
        }
      }
      movement(inventory, document, line, -line.qty, -line.cost);
    }
    document.receivable = document.lines.reduce((sum, line) => sum + line.amount, 0) / 100;
    document.received = 0;
    document.supplierOffsets = [];
    let remaining = scaled(document.receivable, 2);
    const purchases = inventory.documents.filter(item => item.kind === 'purchase' && item.status === 'confirmed' && item.supplierId === document.supplierId)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id));
    for (const purchase of purchases) {
      if (!remaining) break;
      const paid = supplierPaidCents(purchase);
      if (paid === undefined) continue;
      const payable = purchase.lines.reduce((sum, line) => sum + line.amount, 0);
      const amount = Math.min(remaining, Math.max(0, payable - paid - supplierOffsetCents(purchase)));
      if (!amount) continue;
      const offset = { id: randomUUID(), purchaseId: purchase.id, returnId: document.id, amount: amount / 100, date: document.date, createdBy: userId, createdAt: document.confirmedAt };
      purchase.supplierOffsets ||= [];
      purchase.supplierOffsets.push(offset);
      document.supplierOffsets.push(offset);
      purchase.version++;
      purchase.updatedBy = userId;
      purchase.updatedAt = document.confirmedAt;
      remaining -= amount;
    }
    const offset = scaled(document.receivable, 2) - remaining;
    if (offset) {
      const cost = document.lines.reduce((sum, line) => sum + line.cost, 0);
      const allocation = rounded(BigInt(cost) * BigInt(offset), scaled(document.receivable, 2));
      inventory.profitLoss.push({ id: randomUUID(), event: 'offset', createdBy: userId, createdAt: new Date().toISOString(), documentId: document.id, kind: 'supplierReturn', amount: (offset - allocation) / 100, date: document.date });
    }
    document.status = 'confirmed';
    document.version++;
    return document;
  }
  if (document.kind === 'customerReturn') {
    requirePermission(payload, userId, 'clients');
    const source = inventory.documents.find(item => item.id === document.sourceId && item.status === 'confirmed' && item.version === document.sourceVersion);
    if (!source) throw new Error('原出库单已变化');
    for (const line of document.lines) {
      const original = source.lines.find(item => item.productId === line.productId);
      if (!original) throw new Error('退货商品不属于原出库单');
      const prior = inventory.documents.filter(item => item.kind === 'customerReturn' && item.sourceId === source.id && item.status === 'confirmed').flatMap(item => item.lines).filter(item => item.productId === line.productId);
      const returned = prior.reduce((sum, item) => sum + item.qty, 0);
      if (returned + line.qty > original.qty) throw new Error('退货数量超过原出库数量');
      const prorate = key => rounded(BigInt(original[key]) * BigInt(returned + line.qty), original.qty) - prior.reduce((sum, item) => sum + item[key], 0);
      line.cost = prorate('cost');
      const sourceAllocations = returnSourceAllocations(original, prior, line, productById(inventory, line.productId).serialized);
      if (sourceAllocations) {
        line.sourceAllocations = sourceAllocations;
        line.cost = sourceAllocations.reduce((sum, allocation) => sum + allocation.value, 0);
      }
      line.amount = prorate('amount');
      if (line.requestedRefundAmount !== undefined && scaled(line.requestedRefundAmount, 2) > line.amount) throw new Error('应退金额不能超过退货商品金额');
      if (productById(inventory, line.productId).serialized) {
        if (line.deviceIds.length !== line.quantity || new Set(line.deviceIds).size !== line.deviceIds.length) throw new Error('请选择对应数量的退回设备');
        for (const id of line.deviceIds) {
          const device = inventory.devices.find(item => item.id === id && original.deviceIds.includes(id) && item.state === 'delivered' && item.dispatchId === source.id);
          if (!device) throw new Error('设备不属于原出库或已退回');
          device.state = document.bucket;
        }
      }
      movement(inventory, document, line, line.qty, line.cost, document.bucket);
      payload.costs.push({ id: randomUUID(), docId: source.feeDocId, clientId: source.clientId, amount: -line.cost / 100, sourceId: document.id, sourceLineId: line.id, note: `${line.productName}退货`, createdAt: document.confirmedAt, costType: '商品退货' });
      if (source.mode === 'sale') {
        const record = payload.records.find(item => item.docId === source.feeDocId && item.clientId === source.clientId);
        record.fee = (scaled(record.fee, 2) - line.amount) / 100;
        record.adjustments = [...(record.adjustments || []), { sourceId: document.id, amount: -line.amount / 100, date: document.date }];
      }
    }
    document.status = 'confirmed';
    document.version++;
    return document;
  }
  if (document.kind === 'dispatch') {
    requirePermission(payload, userId, 'clients');
    if (!payload.clients?.some(item => item.id === document.clientId)) throw new Error('客户不存在');
    if (document.mode === 'sale') {
      requirePermission(payload, userId, 'inventorySalePrice');
      document.feeDocId = `sale-${document.id}-${document.confirmation}`;
      const fee = document.lines.reduce((sum, line) => sum + line.amount, 0) / 100;
      payload.records.push({ id: randomUUID(), docId: document.feeDocId, clientId: document.clientId, fee, originalFee: fee, paid: 0, start: document.date, end: document.date, recordDate: document.date, paymentDate: '', method: '', feeType: '商品销售', employee: document.employee, note: document.note, sourceId: document.id, attachments: [] });
      for (const line of document.lines) {
        if (line.paymentStatus !== 'paid' || !line.amount) continue;
        if (!['银行转账', '微信支付', '支付宝', '现金'].includes(line.paymentMethod)) throw new Error('已支付商品请选择支付方式');
        payload.payments.push({ id: randomUUID(), docId: document.feeDocId, clientId: document.clientId, amount: line.amount / 100, paymentDate: document.date, method: line.paymentMethod, note: `${line.productName}销售收款`, sourceId: document.id, sourceLineId: line.id, attachments: [] });
      }
    } else if (!payload.records?.some(item => item.docId === document.feeDocId && item.clientId === document.clientId)) throw new Error('关联费用单不存在');
    for (const line of document.lines) {
      const balance = balanceFor(inventory, line.productId);
      if (balance.sellable < line.qty) throw new Error('库存不足');
      line.cost = line.qty === balance.qty ? balance.value : rounded(BigInt(balance.value) * BigInt(line.qty), balance.qty);
      const product = productById(inventory, line.productId);
      const sourceAllocations = dispatchSourceAllocations(inventory, line, document.sourceCosting, product.serialized);
      if (sourceAllocations) {
        line.sourceAllocations = sourceAllocations;
        line.cost = sourceAllocations.reduce((sum, allocation) => sum + allocation.value, 0);
      }
      if (product.serialized) {
        if (line.deviceIds.length !== line.quantity || new Set(line.deviceIds).size !== line.deviceIds.length) throw new Error('请选择对应数量的设备');
        for (const id of line.deviceIds) {
          const device = inventory.devices.find(item => item.id === id && item.productId === product.id && item.state === 'sellable');
          if (!device) throw new Error('设备已出库或不可售');
          device.state = 'delivered';
          device.dispatchId = document.id;
        }
      }
      movement(inventory, document, line, -line.qty, -line.cost);
      payload.costs.push({ id: randomUUID(), docId: document.feeDocId, clientId: document.clientId, amount: line.cost / 100, sourceId: document.id, sourceVersion: document.confirmation, sourceLineId: line.id, note: `${line.productName}出库`, createdAt: document.confirmedAt, costType: '商品出库' });
    }
    document.status = 'confirmed';
    document.version++;
    return document;
  }
  const total = document.lines.reduce((sum, line) => sum + line.amount, 0);
  if (!total && document.freight) throw new Error('采购金额为零，不能分摊运费');
  let allocated = 0;
  let cumulative = 0;
  for (const line of document.lines) {
    const product = productById(inventory, line.productId);
    if (!product.enabled && document.kind === 'purchase') throw new Error('停用商品不能新增采购');
    if (document.kind === 'opening' && inventory.movements.some(item => item.productId === line.productId)) throw new Error('商品已有流水，不能重复期初建账');
    cumulative += line.amount;
    const target = total ? rounded(BigInt(document.freight) * BigInt(cumulative), total) : 0;
    const freight = target - allocated;
    allocated += freight;
    line.cost = line.amount + freight;
    if (product.serialized) {
      if (line.serials.length !== line.quantity) throw new Error('设备清单数量必须与入库数量一致');
      line.receivedDeviceIds = [];
      for (const item of line.serials) {
        const prior = inventory.devices.find(device => device.serial === item.serial);
        if (prior && !(prior.state === 'reversed' && prior.sourceId === document.id && prior.productId === product.id)) throw new Error('设备序列号重复');
        if (prior) { Object.assign(prior, { state: 'sellable', mac: item.mac }); line.receivedDeviceIds.push(prior.id); }
        else { const device = { id: randomUUID(), productId: product.id, serial: item.serial, mac: item.mac, state: 'sellable', sourceId: document.id }; inventory.devices.push(device); line.receivedDeviceIds.push(device.id); }
      }
    }
    movement(inventory, document, line, line.qty, line.cost);
  }
  document.status = 'confirmed';
  document.version++;
  return document;
}

function reverseDocument(payload, inventory, userId, data) {
  requirePermission(payload, userId, inventoryDocumentPermission(inventory.documents.find(item => item.id === data.id)?.kind, 'reverse'));
  const document = findDocument(inventory, data, 'confirmed');
  if (invoiceRegistryEntries(inventory).some(item => item.documentId === document.id && !item.voidedAt)) throw new Error('单据已有发票登记，请先作废发票登记再撤销');
  if (!['purchase', 'dispatch', 'customerReturn'].includes(document.kind)) throw new Error('此类单据不能撤销');
  if (document.kind === 'purchase' && supplierOffsetCents(document)) throw new Error('采购单已有退货冲抵记录，不能撤销');
  const last = inventory.movements.findLastIndex(item => item.documentId === document.id);
  const affected = new Set(document.lines.map(line => line.productId));
  if (document.kind === 'customerReturn') {
    requirePermission(payload, userId, 'clients');
    if (inventory.refunds.some(item => !item.supplierId && item.status !== 'cancelled' && item.clientId === document.clientId && item.docId === document.feeDocId && (!item.sourceId || item.sourceId === document.id))) throw new Error('退货单已有退款，请先撤销退款记录');
    const subsequent = inventory.movements.slice(last + 1).filter(item => affected.has(item.productId));
    // Later receipts do not consume the returned stock or fix an outgoing cost.
    if (subsequent.some(item => !['purchase', 'customerReturn', 'opening'].includes(item.kind) || item.quantity < 0 || item.value < 0)) throw new Error('退回商品已有出库或库存调整，请先处理后续单据再撤销退货');
    const source = inventory.documents.find(item => item.id === document.sourceId && item.status === 'confirmed');
    if (!source) throw new Error('原出库单已变化');
    const reversal = { ...document, kind: 'reverse', sourceKind: document.kind, confirmedAt: new Date().toISOString(), confirmedBy: userId };
    for (const line of document.lines) {
      movement(inventory, reversal, line, -line.qty, -line.cost, document.bucket);
      for (const id of line.deviceIds || []) {
        const device = inventory.devices.find(item => item.id === id && item.state === document.bucket && item.dispatchId === source.id);
        if (!device) throw new Error('设备已有后续业务');
        device.state = 'delivered';
      }
      payload.costs.push({ id: randomUUID(), docId: document.feeDocId, clientId: document.clientId, amount: line.cost / 100, sourceId: document.id, sourceLineId: line.id, adjustment: true, costType: '商品退货撤销', note: `${line.productName}退货撤销`, createdAt: reversal.confirmedAt });
    }
    if (source.mode === 'sale') {
      const record = payload.records.find(item => item.docId === document.feeDocId && item.clientId === document.clientId);
      if (!record) throw new Error('关联费用单不存在');
      record.fee = (scaled(record.fee, 2) + document.lines.reduce((sum, line) => sum + line.amount, 0)) / 100;
      record.adjustments = (record.adjustments || []).filter(item => item.sourceId !== document.id);
    }
    Object.assign(document, { status: 'reversed', version: document.version + 1, reversedAt: reversal.confirmedAt, reversedBy: userId });
    return document;
  }
  if (document.kind === 'purchase' && inventory.movements.slice(last + 1).some(item => affected.has(item.productId))) throw new Error('商品已有后续流水，请使用退货单');
  if (document.kind === 'dispatch') {
    // 生效的客户退货（已确认、退回的是本单）一律挡撤销，两种出库模式相同。
    if (inventory.documents.some(item => item.sourceId === document.id && item.status === 'confirmed')) throw new Error('单据已有退货，请通过退货调整');
    // 客户收款/退款挂在费用单上，只有独立销售（mode=sale）的出库才是这些钱对应的那张费用单：
    // 撤销时必须由下面那段把费用单置零并标 reversed，否则收过的款和撤掉的货两头对不上，所以独立销售照旧拦截。
    // 关联费用出库只是按既有费用单出库（mode=linked，feeDocId 指向调用方选的那张费用单），
    // 确认与撤销都不碰那张费用单的收入/收款，费用单原有的收款或退款与本单无关；
    // 拿它当拦截理由，会让这类出库在费用单收过款或退过款之后永远撤不了。
    if (document.mode === 'sale' && (inventory.refunds.some(item => item.docId === document.feeDocId) || payload.payments.some(item => item.docId === document.feeDocId) || payload.records.some(item => item.docId === document.feeDocId && Number(item.paid) > 0))) throw new Error('单据已有收款或退款，请通过退货调整');
  }
  const reversal = { ...document, kind: 'reverse', sourceKind: document.kind, confirmedAt: new Date().toISOString(), confirmedBy: userId };
  for (const line of document.lines) {
    movement(inventory, reversal, line, document.kind === 'purchase' ? -line.qty : line.qty, document.kind === 'purchase' ? -line.cost : line.cost);
    for (const device of inventory.devices.filter(item => document.kind === 'purchase' ? (line.receivedDeviceIds || []).includes(item.id) : line.deviceIds.includes(item.id))) {
      if (device.state !== (document.kind === 'purchase' ? 'sellable' : 'delivered')) throw new Error('设备已有后续业务');
      device.state = document.kind === 'purchase' ? 'reversed' : 'sellable';
      if (document.kind === 'dispatch') delete device.dispatchId;
    }
  }
  if (document.kind === 'dispatch') {
    // 出库确认时记的成本行（金额=出库成本，sourceVersion=本次确认号）必须整笔冲回：
    // 货回到库存而成本仍留在费用单上，账实就对不上。只认本次确认号，撤销重存再确认生成的旧行不会被误冲。
    const costRows = payload.costs.filter(item => item.sourceId === document.id && item.sourceVersion === document.confirmation && item.amount > 0);
    if ((document.mode !== 'sale' && !costRows.length) || document.lines.some(line => !costRows.some(item => item.sourceLineId === line.id))) throw new Error(`${document.mode === 'sale' ? '出库' : '关联出库'}成本记录${document.mode !== 'sale' && !costRows.length ? '缺失' : '不完整'}，暂不能撤销`);
    for (const item of costRows) payload.costs.push({ ...item, id: randomUUID(), amount: -item.amount, sourceId: document.id, adjustment: true, createdAt: reversal.confirmedAt, note: '出库撤销冲减' });
    if (document.mode === 'sale') {
      const record = payload.records.find(item => item.docId === document.feeDocId);
      record.fee = 0;
      record.reversed = true;
    }
  }
  document.status = 'reversed';
  document.version++;
  document.reversedAt = reversal.confirmedAt;
  document.reversedBy = userId;
  return document;
}

export function protectInventorySync(current, next, userId) {
  // 附件只比 id 与 url：mime/size 是浏览器端 normalizeAttachments 补出来的展示字段，
  // 服务端 paymentAttachments 落库只保留 {id,name,url}，逐字段比较会把同一附件判成改动。
  const comparableAttachment = file => {
    const id = String(file?.id || '').trim();
    const url = String(file?.url || (id ? `/uploads/${encodeURIComponent(id)}` : '')).trim();
    return `${id}\u0000${url}`;
  };
  const comparable = item => JSON.stringify(Object.fromEntries(Object.entries(item).map(([key, value]) => [key, key === 'attachments' && Array.isArray(value) ? value.map(comparableAttachment) : value]).filter(([, value]) => value !== undefined && value !== '' && !(Array.isArray(value) && !value.length)).sort(([a], [b]) => a.localeCompare(b))));
  if (current.inventory && !permits(current, userId, 'inventorySalePrice')) {
    const hiddenDocs = new Set((current.records || []).filter(item => item.sourceId).map(item => item.docId));
    for (const key of ['records', 'payments']) {
      for (const item of (next[key] || []).filter(item => hiddenDocs.has(item.docId))) {
        const original = (current[key] || []).find(row => row.id === item.id);
        if (!original || comparable(original) !== comparable(item)) throw new Error('FORBIDDEN');
      }
      next[key] = [...(next[key] || []).filter(item => !hiddenDocs.has(item.docId)), ...(current[key] || []).filter(item => hiddenDocs.has(item.docId))];
    }
  }
  if (!['cost', 'clientProfitAnalysis', 'inventoryCost', 'costPaymentStatistics'].some(permission => permits(current, userId, permission))) {
    if (JSON.stringify(next.costs || []) !== JSON.stringify(current.costs || []) && (next.costs || []).length) throw new Error('FORBIDDEN');
    next.costs = current.costs;
  }
  for (const key of ['inventory', 'supplierEntities']) {
    if (next[key] !== undefined && JSON.stringify(next[key]) !== JSON.stringify(current[key])) throw new Error('库存数据只能通过业务操作修改');
    if (current[key] !== undefined) next[key] = current[key];
  }
  if (current.supplierEntities && JSON.stringify(next.suppliers) !== JSON.stringify(current.suppliers)) {
    const entities = structuredClone(current.supplierEntities);
    const added = (next.suppliers || []).filter(name => !(current.suppliers || []).includes(name));
    const removed = (current.suppliers || []).filter(name => !(next.suppliers || []).includes(name));
    if (added.length === 1 && removed.length === 1) {
      const renamed = entities.find(item => item.name === removed[0] && !item.archived);
      if (renamed) renamed.name = added[0];
    }
    for (const name of next.suppliers || []) {
      let entity = entities.find(item => item.name === name);
      if (!entity) { entity = { id: randomUUID(), name }; entities.push(entity); }
      Object.assign(entity, next.supplierDetails?.[name] || {}, { archived: false });
    }
    for (const entity of entities) if (!(next.suppliers || []).includes(entity.name)) entity.archived = true;
    next.supplierEntities = entities;
  } else if (current.supplierEntities) {
    next.supplierEntities = current.supplierEntities.map(item => ({ ...item, ...(next.supplierDetails?.[item.name] || {}) }));
  }
  const linkedIds = new Set((current.inventory?.documents || []).filter(item => item.kind === 'dispatch' && item.status !== 'draft').map(item => item.feeDocId));
  for (const key of ['records', 'costs', 'payments']) {
    const incoming = next[key] || [];
    for (const item of current[key] || []) {
      if (item.sourceId || (key === 'records' && linkedIds.has(item.docId))) {
        const submitted = incoming.find(row => row.id === item.id);
        if (!submitted) throw new Error('库存关联账目不能直接删除');
        const canUpdatePaymentDate = key === 'records' && typeof submitted.paymentDate === 'string' && (!submitted.paymentDate || validDate(submitted.paymentDate));
        const protectedSubmission = canUpdatePaymentDate ? { ...submitted, paymentDate: item.paymentDate } : submitted;
        if (item.sourceId && comparable(protectedSubmission) !== comparable(item)) throw new Error('自动账目只能从来源单据调整');
        if (item.sourceId) incoming[incoming.indexOf(submitted)] = { ...structuredClone(item), ...(canUpdatePaymentDate ? { paymentDate: submitted.paymentDate || '' } : {}) };
      }
    }
    for (const item of incoming) {
      if (item.sourceId && !(current[key] || []).some(row => row.id === item.id && row.sourceId === item.sourceId)) throw new Error('不能伪造库存来源账目');
    }
  }
}

function saveProduct(payload, inventory, userId, data) {
  requirePermission(payload, userId, 'inventoryProducts');
  const existing = inventory.products.find(item => item.id === data.id);
  if (data.id && !existing) throw new Error('商品不存在');
  if (existing && Number(data.version) !== existing.version) throw new Error('单据版本已变化，请刷新');
  const category = text(data.category ?? existing?.category ?? '未分类', '商品分类');
  if (!inventory.categories.some(item => item.name === category)) throw new Error('请选择已有商品分类');
  const nextCode = Math.max(0, ...inventory.products.filter(item => /^\d{1,4}$/.test(item.code)).map(item => Number(item.code))) + 1;
  if (!existing && !data.code && nextCode > 9999) throw new Error('四位商品编号已用完');
  const code = text(data.code || existing?.code || String(nextCode).padStart(4, '0'), '商品编号');
  if (inventory.products.some(item => item.code === code && item.id !== data.id)) throw new Error('商品编号重复');
  const unit = text(data.unit, '单位');
  const precision = ['台', '个'].includes(unit) ? 0 : Number(data.precision ?? 3);
  if (![0, 1, 2, 3].includes(precision)) throw new Error('数量精度不正确');
  if (existing && inventory.movements.some(item => item.productId === existing.id) && (precision !== existing.precision || Boolean(data.serialized) !== existing.serialized || unit !== existing.unit)) throw new Error('已有库存流水，不能改变单位、精度或序列号策略');
  if (!permits(payload, userId, 'inventorySaleEdit') && String(data.salePrice ?? existing?.salePrice ?? 0) !== String(existing?.salePrice ?? 0)) throw new Error('FORBIDDEN');
  if (!permits(payload, userId, 'inventorySaleEdit') && String(data.wholesalePrice ?? existing?.wholesalePrice ?? 0) !== String(existing?.wholesalePrice ?? 0)) throw new Error('FORBIDDEN');
  if (!permits(payload, userId, 'inventoryCost') && String(data.purchasePrice ?? existing?.purchasePrice ?? 0) !== String(existing?.purchasePrice ?? 0)) throw new Error('FORBIDDEN');
  const result = { id: existing?.id || randomUUID(), code, name: text(data.name, '商品名称'), unit, precision, specification: String(data.specification || ''), category, purchasePrice: scaled(data.purchasePrice ?? existing?.purchasePrice, 2) / 100, salePrice: scaled(data.salePrice ?? existing?.salePrice, 2) / 100, serialized: Boolean(data.serialized), enabled: data.enabled !== false, warning: scaled(data.warning, precision) / 10 ** precision, version: (existing?.version || 0) + 1 };
  if (result.serialized && precision !== 0) throw new Error('序列号商品必须按整数管理');
  result.wholesalePrice = scaled(data.wholesalePrice ?? existing?.wholesalePrice, 2) / 100;
  const scanSerials = data.scanSerials ?? existing?.scanSerials ?? [];
  if (!Array.isArray(scanSerials) || scanSerials.length > 500) throw new Error('建档序列号格式不正确');
  result.scanSerials = [...new Set(scanSerials.map(value => text(value, '建档序列号')))];
  for (const serial of result.scanSerials) {
    if (inventory.products.some(item => item.id !== result.id && item.scanSerials?.includes(serial)) || inventory.devices.some(item => item.productId !== result.id && (item.serial === serial || item.mac === serial))) throw new Error('序列号已关联其他商品');
  }
  result.createdBy = existing ? existing.createdBy : userId;
  result.updatedBy = userId;
  result.updatedAt = new Date().toISOString();
  if (existing) Object.assign(existing, result); else inventory.products.push(result);
  return result;
}

export function inventoryCommand(payload, userId, command) {
  if (command.type === 'dailyExpense.pay') return payDailyExpense(payload, userId, command, { permits, paymentAttachments });
  const supplierOperation = {
    'supplierPayment.save': ['supplierPurchaseView', 'supplierPaymentCreate'],
    'supplierPayment.add': ['supplierPurchaseView', 'supplierPaymentCreate'],
    'supplierPayment.attach': ['supplierPurchaseView', 'supplierPaymentCreate'],
    'supplierPayment.edit': ['supplierPurchaseView', 'supplierPaymentCreate'],
    'supplierPayment.delete': ['supplierPurchaseView', 'supplierPaymentDelete'],
    'supplierRefund.save': ['supplierReturnView', 'supplierRefundCreate'],
    'supplierRefund.edit': ['supplierReturnView', 'supplierRefundCreate'],
    'supplierRefund.delete': ['supplierReturnView', 'supplierRefundDelete'],
  }[command.type];
  if (supplierOperation) for (const key of [...supplierOperation, 'inventoryCost']) requirePermission(payload, userId, key);
  const customerRefundCommand = ['refund.save', 'refund.edit', 'refund.delete'].includes(command.type);
  if (command.type.startsWith('invoice.')) {
    requirePermission(payload, userId, 'invoiceLedgerView');
    requirePermission(payload, userId, ['invoice.updateAllocated', 'invoice.correctLegacy'].includes(command.type) ? 'invoiceLedgerEdit' : ['invoice.void', 'invoice.voidAllocated'].includes(command.type) ? 'invoiceLedgerVoid' : ['invoice.deleteVoided', 'invoice.deleteAllocated'].includes(command.type) ? 'invoiceLedgerDelete' : 'invoiceLedgerCreate');
  }
  if (customerRefundCommand) requireCustomerRefundCommand(payload, userId, command.type);
  else requirePermission(payload, userId, 'inventory');
  if (payload.users?.find(user => user.id === userId)?.role === '查看者') throw new Error('FORBIDDEN');
  const next = structuredClone(payload);
  const { inventory, suppliers } = inventoryState(payload);
  if (['invoice.allocate', 'invoice.updateAllocated', 'invoice.voidAllocated', 'invoice.deleteAllocated'].includes(command.type)) {
    const transition = command.type === 'invoice.allocate' ? registerAllocatedInvoice : command.type === 'invoice.updateAllocated' ? updateAllocatedInvoice : command.type === 'invoice.voidAllocated' ? voidAllocatedInvoice : deleteAllocatedInvoice;
    const executed = transition(inventory, userId, { ...command, version: command.data?.registryVersion }, {
      requirePermission: key => requirePermission(payload, userId, key), paymentAttachments, sourcePayload: payload,
    });
    if (executed.replay) return { payload, result: executed.result, replay: true };
    next.inventory = executed.inventory;
    return { payload: next, result: executed.result, replay: false };
  }
  const operationId = text(command.operationId, '操作ID');
  const fingerprint = createHash('sha256').update(JSON.stringify({ userId, type: command.type, data: command.data })).digest('hex');
  const previous = inventory.operations[operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    if (command.type === 'invoice.deleteVoided' && !previous.result.standalone) {
      const entry = previous.result;
      const keys = ['fee', 'cost'].includes(entry.sourceType) ? ['clients', entry.sourceType] : entry.kind === 'purchase' ? ['inventoryPurchaseView', 'inventoryCost'] : ['inventoryDispatchView', 'inventorySalePrice', 'clients'];
      for (const key of keys) requirePermission(payload, userId, key);
    }
    if (command.type === 'invoice.correctLegacy' && !previous.result.standalone) {
      for (const key of previous.result.kind === 'purchase' ? ['inventoryPurchaseView', 'inventoryCost'] : ['inventoryDispatchView', 'inventorySalePrice', 'clients']) requirePermission(payload, userId, key);
    }
    if (command.type === 'product.delete') requirePermission(payload, userId, 'inventoryProductDelete');
    if (command.type === 'supplier.delete') requirePermission(payload, userId, 'inventorySupplierDelete');
    if (command.type === 'product.import') {
      requirePermission(payload, userId, 'inventoryProducts');
      const permissions = inventoryPermissions.map(([key]) => key).filter(key => permits(payload, userId, key));
      const plan = productImportPlan(command.data?.rows, inventory.products, inventory.categories, permissions);
      if (plan.errors) throw new Error('导入数据错误或价格权限不足');
      if (plan.newCategories.length) requirePermission(payload, userId, 'inventoryCategories');
    }
    if (['supplierPayment.save', 'supplierPayment.add', 'supplierPayment.attach', 'supplierPayment.delete', 'supplierRefund.save', 'supplierRefund.delete'].includes(command.type)) {
      requirePermission(payload, userId, 'inventoryCost');
    }
    if (command.type === 'refund.cancel') {
      requirePermission(payload, userId, 'clients');
      requirePermission(payload, userId, 'inventorySalePrice');
    }
    const replayPermission = { 'category.save': 'inventoryCategories', 'category.delete': 'inventoryCategories', 'supplier.save': 'inventorySupplierManage', 'product.save': 'inventoryProducts', 'refund.cancel': 'customerRefundDelete' }[command.type];
    if (replayPermission) requirePermission(payload, userId, replayPermission);
    if (command.type.startsWith('document.')) requirePermission(payload, userId, inventoryDocumentPermission(previous.result.kind, command.type.slice(9)));
    return { payload, result: previous.result, replay: true };
  }
  const data = command.data || {};
  let result;
  if (command.type === 'invoice.deleteVoided') {
    const entry = invoiceRegistryEntries(inventory, payload).find(item => item.id === data.entryId);
    if (!entry) throw new Error('发票登记不存在');
    if (!entry.voidedAt) throw new Error('仅已作废的发票登记可以删除');
    if (entry.registryInvoiceId) {
      if (!canReadAllocatedInvoice(inventory, entry.registryInvoiceId, key => permits(payload, userId, key), payload)) throw new Error('FORBIDDEN');
    } else if (!entry.standalone) {
      for (const key of entry.kind === 'purchase' ? ['inventoryPurchaseView', 'inventoryCost'] : ['inventoryDispatchView', 'inventorySalePrice', 'clients']) requirePermission(payload, userId, key);
    }
    if (entry.registryInvoiceId) {
      const registry = inventory.invoiceRegistry;
      const invoice = registry?.model?.invoices?.find(item => item.id === entry.registryInvoiceId);
      if (!invoice || invoice.status !== 'voided') throw new Error('发票主票不存在或尚未作废');
      if (Number(data.registryVersion) !== registry.version) throw new Error('发票主票版本已变化，请刷新');
      if (registry.version === Number.MAX_SAFE_INTEGER) throw new Error('发票主票版本已达到上限');
      const removedAllocations = registry.model.allocations.filter(item => item.invoiceId === invoice.id);
      registry.model.invoices = registry.model.invoices.filter(item => item.id !== invoice.id);
      registry.model.allocations = registry.model.allocations.filter(item => item.invoiceId !== invoice.id);
      registry.version++;
      registry.audit.push({ id: randomUUID(), operationId, type: 'invoice.deleteVoided', actorId: userId, createdAt: new Date().toISOString(), snapshot: { invoice: structuredClone(invoice), allocations: structuredClone(removedAllocations) } });
      result = { ...entry };
    } else {
      inventory.invoiceEntries = inventory.invoiceEntries.filter(item => item.id !== entry.id);
      recordInvoiceChange(inventory, userId, command.type, entry, operationId);
      Object.assign(inventory.invoiceAudit.at(-1), { deleted: true });
      result = { ...entry };
    }
  } else if (['category.save', 'category.delete'].includes(command.type)) {
    requirePermission(payload, userId, 'inventoryCategories');
    const existing = inventory.categories.find(item => item.id === data.id);
    if (data.id && !existing) throw new Error('商品分类不存在，请刷新');
    if (existing && Number(data.version) !== existing.version) throw new Error('分类已变化，请刷新');
    if (command.type === 'category.delete') {
      if (!existing) throw new Error('请选择要删除的商品分类');
      if (inventory.products.some(item => item.category === existing.name)) throw new Error('该分类下已有商品，禁止删除，请先调整商品分类');
      inventory.categories = inventory.categories.filter(item => item.id !== existing.id);
      result = { ...existing };
    } else {
      const name = text(data.name, '分类名称');
      if (inventory.categories.some(item => item.id !== data.id && item.name === name)) throw new Error('商品分类名称重复');
      result = { id: existing?.id || randomUUID(), name, version: (existing?.version || 0) + 1 };
      if (existing) {
        inventory.products.filter(item => item.category === existing.name).forEach(item => { item.category = name; item.version++; });
        Object.assign(existing, result);
      } else inventory.categories.push(result);
    }
  } else if (command.type === 'supplier.save') {
    requirePermission(payload, userId, 'inventorySupplierManage');
    const name = text(data.name, '上下游名称');
    const existing = suppliers.find(item => item.id === data.id);
    if (data.id && !existing) throw new Error('上下游不存在');
    if (suppliers.some(item => item.id !== data.id && item.name === name)) throw new Error('上下游名称重复');
    result = { id: existing?.id || randomUUID(), name, contact: String(data.contact || ''), phone: String(data.phone || '') };
    if (existing) Object.assign(existing, result); else suppliers.push(result);
    next.suppliers = suppliers.map(item => item.name);
    next.supplierDetails = Object.fromEntries(suppliers.map(item => [item.name, { contact: item.contact, phone: item.phone }]));
  } else if (command.type === 'supplier.delete') {
    requirePermission(payload, userId, 'inventorySupplierDelete');
    const index = suppliers.findIndex(item => item.id === data.id);
    if (index < 0) throw new Error('上下游不存在，请刷新');
    const supplier = suppliers[index];
    if (inventory.documents.some(item => item.supplierId === supplier.id || item.supplierName === supplier.name)
      || inventory.refunds.some(item => item.supplierId === supplier.id)
      || (payload.costs || []).some(item => item.supplier === supplier.name || item.supplierId === supplier.id)) throw new Error('该上下游已关联业务记录，禁止删除');
    result = { ...supplier };
    suppliers.splice(index, 1);
    next.suppliers = suppliers.map(item => item.name);
    next.supplierDetails = Object.fromEntries(suppliers.map(item => [item.name, { contact: item.contact, phone: item.phone }]));
  } else if (command.type === 'product.delete') {
    requirePermission(payload, userId, 'inventoryProductDelete');
    const product = inventory.products.find(item => item.id === data.id);
    if (!product) throw new Error('商品不存在，请刷新');
    if (Number(data.version) !== product.version) throw new Error('商品版本已变化，请刷新');
    if (inventory.documents.some(item => item.lines?.some(line => line.productId === product.id))
      || inventory.movements.some(item => item.productId === product.id)
      || inventory.devices.some(item => item.productId === product.id)
      || inventory.locks.some(item => item.productId === product.id)
      || inventory.balances.some(item => item.productId === product.id && [item.qty, item.sellable, item.pending, item.value].some(value => Number(value || 0) !== 0))) throw new Error('该商品已有库存或关联业务记录，禁止删除，请改为停用');
    result = { ...product };
    inventory.products = inventory.products.filter(item => item.id !== product.id);
    inventory.balances = inventory.balances.filter(item => item.productId !== product.id);
  } else if (command.type === 'product.import') {
    requirePermission(payload, userId, 'inventoryProducts');
    const permissions = inventoryPermissions.map(([key]) => key).filter(key => permits(payload, userId, key));
    const plan = productImportPlan(data.rows, inventory.products, inventory.categories, permissions);
    if (plan.errors) throw new Error(plan.rows.filter(row => row.errors.length).map(row => `第${row.rowNumber}行：${row.errors.join('；')}`).join('；'));
    if (plan.newCategories.length) requirePermission(payload, userId, 'inventoryCategories');
    if (plan.newCategories.length && data.createCategories !== true) throw new Error('请确认创建新分类');
    for (const name of plan.newCategories) inventory.categories.push({ id: randomUUID(), name, version: 1 });
    for (const row of plan.rows.filter(row => row.status === 'new')) saveProduct(payload, inventory, userId, row.product);
    result = { added: plan.added, skipped: plan.skipped, categories: plan.newCategories.length };
  } else if (command.type === 'product.save') {
    result = saveProduct(payload, inventory, userId, data);
  } else if (command.type === 'invoice.correctLegacy') {
    const corrected = correctLegacyInvoice(inventory, userId, data, { clients: payload.clients || [], suppliers, requirePermission: key => requirePermission(payload, userId, key), scaled, validDate, paymentAttachments });
    Object.assign(inventory, corrected.inventory);
    result = corrected.result;
    recordInvoiceChange(inventory, userId, command.type, result, operationId);
    Object.assign(inventory.invoiceAudit.at(-1), { before: corrected.before, reason: corrected.reason });
  } else if (['invoice.add', 'invoice.void', 'invoice.status'].includes(command.type)) {
    result = invoiceCommand(inventory, userId, command.type, data, { clients: payload.clients || [], suppliers, requirePermission: key => requirePermission(payload, userId, key), scaled, validDate, paymentAttachments });
    recordInvoiceChange(inventory, userId, command.type, result, operationId);
  } else if (command.type === 'document.save') {
    result = saveDocument(payload, inventory, suppliers, userId, data);
  } else if (command.type === 'document.confirm') {
    result = confirmDocument(next, inventory, userId, data);
  } else if (command.type === 'document.reverse') {
    result = reverseDocument(next, inventory, userId, data);
  } else if (command.type === 'document.cancel') {
    result = findDocument(inventory, data, 'draft');
    if (result.status !== 'draft') throw new Error('仅草稿可以取消');
    requirePermission(payload, userId, inventoryDocumentPermission(result.kind, 'cancel'));
    inventory.locks = inventory.locks.filter(lock => lock.documentId !== result.id);
    result.status = 'cancelled'; result.version++;
  } else if (command.type === 'document.delete') {
    result = findDocument(inventory, data, 'cancelled');
    requirePermission(payload, userId, inventoryDocumentPermission(result.kind, 'delete'));
    inventory.locks = inventory.locks.filter(lock => lock.documentId !== result.id);
    inventory.documents = inventory.documents.filter(item => item.id !== result.id);
  } else if (command.type === 'supplierPayment.edit') {
    requirePermission(payload, userId, 'inventoryCost');
    result = editSupplierPayment(inventory, userId, data, { findDocument, scaled, paymentAttachments, supplierOffsetCents, text, validDate });
  } else if (command.type === 'supplierPayment.delete') {
    requirePermission(payload, userId, 'inventoryCost');
    result = deleteSupplierPayment(inventory, data, { findDocument, scaled });
  } else if (command.type === 'supplierPayment.attach') {
    requirePermission(payload, userId, 'inventoryCost');
    const document = findDocument(inventory, data, 'confirmed');
    if (document.kind !== 'purchase') throw new Error('只能补传已确认采购单的付款附件');
    const payment = document.supplierPayments?.find(item => item.id === data.paymentId);
    if (!payment) throw new Error('付款记录不存在');
    const attachments = paymentAttachments(data.attachments);
    payment.attachments = [...new Map([...(payment.attachments || []), ...attachments].map(file => [file.id, file])).values()];
    document.version++;
    result = document;
  } else if (command.type === 'supplierPayment.add') {
    requirePermission(payload, userId, 'inventoryCost');
    const document = findDocument(inventory, data, 'confirmed');
    if (document.kind !== 'purchase') throw new Error('只能登记已确认采购单的付款');
    if (document.supplierPaidAmount === undefined && document.lines.some(line => !['paid', 'onAccount'].includes(line.supplierPaymentStatus ?? document.supplierPaymentStatus))) throw new Error('历史付款状态未设置，请先核实原采购单付款金额');
    const before = document.supplierPaidAmount === undefined
      ? document.lines.reduce((sum, line) => sum + ((line.supplierPaymentStatus ?? document.supplierPaymentStatus) === 'paid' ? line.amount : 0), 0)
      : scaled(document.supplierPaidAmount, 2);
    const amount = scaled(data.amount, 2, '本次付款金额');
    const payable = document.lines.reduce((sum, line) => sum + line.amount, 0);
    if (!amount || before + amount + supplierOffsetCents(document) > payable) throw new Error('付款金额必须大于零且不能超过未付款金额');
    if (!validDate(data.date)) throw new Error('付款日期不正确');
    const method = text(data.method, '付款方式');
    const attachments = paymentAttachments(data.attachments);
    document.supplierPayments ||= [];
    document.supplierPayments.push({ id: command.operationId, amount: amount / 100, date: data.date, method, note: String(data.note || ''), attachments, createdBy: userId, createdAt: new Date().toISOString() });
    document.supplierPaidAmount = (before + amount) / 100;
    document.version++;
    result = document;
  } else if (command.type === 'supplierPayment.save') {
    requirePermission(payload, userId, 'inventoryCost');
    const document = findDocument(inventory, data, 'confirmed');
    if (document.kind !== 'purchase') throw new Error('只能编辑已确认采购单的付款');
    if (document.supplierPayments?.length) throw new Error('已存在逐笔付款明细，不能覆盖累计已付款');
    const amount = scaled(data.amount, 2, '累计已付款');
    const payable = document.lines.reduce((sum, line) => sum + line.amount, 0);
    if (amount + supplierOffsetCents(document) > payable) throw new Error('累计已付款不能超过应付金额（扣除退货冲抵）');
    if (!validDate(data.date)) throw new Error('付款日期不正确');
    const method = text(data.method, '付款方式');
    document.supplierPaymentHistory ||= [];
    document.supplierPaymentHistory.push({ amount: amount / 100, date: data.date, method, createdBy: userId, createdAt: new Date().toISOString() });
    document.supplierPaidAmount = amount / 100;
    document.version++;
    result = document;
  } else if (command.type === 'supplierRefund.save') {
    requirePermission(payload, userId, 'inventoryCost');
    const document = inventory.documents.find(item => item.id === data.id && item.kind === 'supplierReturn' && item.status === 'confirmed');
    if (!document) throw new Error('上下游退货单不存在');
    const amount = scaled(data.amount, 2);
    const before = scaled(document.received, 2);
    if (!amount || before + amount + supplierOffsetCents(document) > scaled(document.receivable, 2)) throw new Error('到账金额超过应收退款');
    if (!validDate(data.date)) throw new Error('退款日期不正确');
    const attachments = paymentAttachments(data.attachments, '退款');
    result = { id: randomUUID(), sourceId: document.id, supplierId: document.supplierId, amount: amount / 100, date: data.date, method: text(data.method, '到账方式'), note: String(data.note || ''), attachments, version: 1, createdBy: userId, createdAt: new Date().toISOString() };
    inventory.refunds.push(result);
    document.received = (before + amount) / 100;
    const cost = document.lines.reduce((sum, line) => sum + line.cost, 0);
    const expected = scaled(document.receivable, 2);
    const settled = before + supplierOffsetCents(document);
    const allocation = expected ? rounded(BigInt(cost) * BigInt(settled + amount), expected) - rounded(BigInt(cost) * BigInt(settled), expected) : 0;
    inventory.profitLoss.push({ id: randomUUID(), event: 'refund', createdBy: userId, createdAt: new Date().toISOString(), refundId: result.id, documentId: document.id, kind: 'supplierReturn', amount: (amount - allocation) / 100, date: data.date });
  } else if (command.type === 'supplierRefund.edit') {
    requirePermission(payload, userId, 'inventoryCost');
    const document = inventory.documents.find(item => item.id === data.id && item.kind === 'supplierReturn' && item.status === 'confirmed');
    if (!document) throw new Error('上下游退货单不存在');
    const refund = inventory.refunds.find(item => item.id === data.refundId && item.sourceId === document.id && item.supplierId === document.supplierId);
    if (!refund) throw new Error('退款记录不存在');
    if (data.version !== (refund.version || 1)) throw new Error('退款记录已变更，请刷新后重试');
    const amount = scaled(data.amount, 2);
    const before = scaled(document.received, 2);
    const previous = scaled(refund.amount, 2);
    if (!amount || before - previous + amount + supplierOffsetCents(document) > scaled(document.receivable, 2)) throw new Error('到账金额超过应收退款');
    if (!validDate(data.date)) throw new Error('退款日期不正确');
    const attachments = paymentAttachments(data.attachments, '退款');
    const settled = before - previous;
    const cost = document.lines.reduce((sum, line) => sum + line.cost, 0);
    const expected = scaled(document.receivable, 2);
    const offset = supplierOffsetCents(document);
    const profitFor = value => {
      const allocation = expected ? rounded(BigInt(cost) * BigInt(settled + value + offset), expected) - rounded(BigInt(cost) * BigInt(settled + offset), expected) : 0;
      return value - allocation;
    };
    const correction = profitFor(amount) - profitFor(previous);
    if (correction) inventory.profitLoss.push({ id: randomUUID(), event: 'refundCorrection', createdBy: userId, createdAt: new Date().toISOString(), refundId: refund.id, documentId: document.id, kind: 'supplierReturn', amount: correction / 100, date: data.date });
    Object.assign(refund, {
      amount: amount / 100, date: data.date, method: text(data.method, '到账方式'),
      note: String(data.note || ''), attachments, version: (refund.version || 1) + 1, updatedBy: userId, updatedAt: new Date().toISOString(),
    });
    document.received = (settled + amount) / 100;
    document.version++;
    result = document;
  } else if (command.type === 'supplierRefund.delete') {
    requirePermission(payload, userId, 'inventoryCost');
    const document = findDocument(inventory, data, 'confirmed');
    if (document.kind !== 'supplierReturn') throw new Error('只能删除上下游退货单的退款记录');
    const refund = inventory.refunds.find(item => item.id === data.refundId && item.sourceId === document.id && item.supplierId === document.supplierId);
    if (!refund) throw new Error('退款记录不存在');
    const amount = scaled(refund.amount, 2);
    const before = scaled(document.received, 2);
    if (amount > before) throw new Error('退款记录与已到账金额不一致，请核实');
    const after = before - amount;
    const cost = document.lines.reduce((sum, line) => sum + line.cost, 0);
    const expected = scaled(document.receivable, 2);
    const offset = supplierOffsetCents(document);
    const allocation = expected ? rounded(BigInt(cost) * BigInt(after + offset), expected) - rounded(BigInt(cost) * BigInt(before + offset), expected) : 0;
    inventory.profitLoss.push({ id: randomUUID(), event: 'refundDelete', createdBy: userId, createdAt: new Date().toISOString(), refundId: refund.id, documentId: document.id, kind: 'supplierReturn', amount: (-amount - allocation) / 100, date: refund.date });
    inventory.refunds = inventory.refunds.filter(item => item !== refund);
    document.received = after / 100;
    document.version++;
    result = document;
  } else if (['refund.edit', 'refund.delete'].includes(command.type)) {
    const refund = inventory.refunds.find(item => item.id === data.id && !item.supplierId);
    if (!refund || refund.status === 'cancelled') throw new Error('退款记录不存在或已撤销');
    if (data.version !== (refund.version || 1)) throw new Error('退款记录已变更，请刷新后重试');
    const payment = next.payments.find(item => item.id === refund.id && item.inventoryRefund && item.sourceId === refund.id && item.clientId === refund.clientId && item.docId === refund.docId);
    if (!payment || Math.round(Number(payment.amount) * 100) !== -scaled(refund.amount, 2)) throw new Error('关联退款账目不一致，请核实');
    next.payments = next.payments.filter(item => item !== payment);
    inventory.refunds = inventory.refunds.filter(item => item !== refund);
    if (command.type === 'refund.delete') result = { id: refund.id };
    else {
      const document = inventory.documents.find(item => item.id === refund.sourceId && item.kind === 'customerReturn' && item.status === 'confirmed');
      if (!document) throw new Error('原退货单不存在或未生效，不能修改退款');
      const balance = customerReturnBalances(next, inventory, refund.clientId, refund.docId).find(item => item.id === document.id);
      const amount = scaled(data.amount, 2);
      if (!amount || amount > Math.round((balance?.refundable || 0) * 100)) throw new Error('退款金额超过可退余额');
      if (!validDate(data.date)) throw new Error('退款日期不正确');
      const attachments = paymentAttachments(data.attachments, '退款');
      result = { ...refund, amount: amount / 100, date: data.date, method: text(data.method, '退款方式'), note: String(data.note || ''), attachments, version: (refund.version || 1) + 1, updatedBy: userId, updatedAt: new Date().toISOString() };
      inventory.refunds.push(result);
      next.payments.push({ ...payment, amount: -amount / 100, paymentDate: result.date, method: result.method, note: result.note, attachments });
    }
  } else if (command.type === 'refund.save') {
    const candidates = inventory.documents.filter(item => item.kind === 'customerReturn' && item.status === 'confirmed' && (data.sourceId ? item.id === data.sourceId : item.feeDocId === data.docId && (!data.clientId || item.clientId === data.clientId)));
    if (candidates.length !== 1) throw new Error('请选择具体客户退货单');
    const document = candidates[0];
    if ((data.docId && data.docId !== document.feeDocId) || (data.clientId && data.clientId !== document.clientId)) throw new Error('客户退货单与费用单不匹配');
    const settlement = customerSettlement(next, document.clientId, document.feeDocId);
    const balance = customerReturnBalances(next, inventory, document.clientId, document.feeDocId).find(item => item.id === document.id);
    const amount = scaled(data.amount, 2);
    if (!amount || amount > Math.round(Math.min(settlement.refundable, balance?.refundable || 0) * 100)) throw new Error('退款金额超过可退余额');
    if (!validDate(data.date)) throw new Error('退款日期不正确');
    const attachments = paymentAttachments(data.attachments, '退款');
    result = { id: randomUUID(), sourceId: document.id, docId: document.feeDocId, clientId: document.clientId, amount: amount / 100, date: data.date, method: text(data.method, '退款方式'), note: String(data.note || ''), attachments, status: 'confirmed', version: 1, createdAt: new Date().toISOString(), createdBy: userId };
    inventory.refunds.push(result);
    next.payments.push({ id: result.id, sourceId: result.id, inventoryRefund: true, docId: result.docId, clientId: result.clientId, amount: -amount / 100, paymentDate: data.date, method: result.method, note: result.note, attachments });
  } else if (command.type === 'refund.cancel') {
    requirePermission(payload, userId, 'customerRefundDelete');
    requirePermission(payload, userId, 'clients');
    requirePermission(payload, userId, 'inventorySalePrice');
    result = inventory.refunds.find(item => item.id === data.id && !item.supplierId);
    if (!result || result.status === 'cancelled') throw new Error('退款记录不存在或已撤销');
    const payment = next.payments.find(item => item.id === result.id && item.inventoryRefund && item.sourceId === result.id && item.clientId === result.clientId && item.docId === result.docId);
    if (!payment || Math.round(Number(payment.amount) * 100) !== -scaled(result.amount, 2)) throw new Error('关联退款账目不一致，请核实');
    next.payments = next.payments.filter(item => item !== payment);
    Object.assign(result, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: userId });
  } else throw new Error('不支持的库存操作');
  if (command.type.startsWith('document.') || command.type.startsWith('supplierPayment.') || command.type.startsWith('supplierRefund.')) {
    const document = inventory.documents.find(item => item.id === (command.type === 'document.save' ? result.id : data.id));
    if (document) {
      document.updatedBy = userId;
      document.updatedAt = new Date().toISOString();
      if (result.id === document.id) Object.assign(result, { updatedBy: document.updatedBy, updatedAt: document.updatedAt });
    }
  }
  inventory.operations[operationId] = { fingerprint, result };
  next.inventory = inventory;
  next.supplierEntities = suppliers;
  syncInventoryCustomerRecords(next);
  stampRecordOperators(payload, next, userId);
  return { payload: next, result };
}
