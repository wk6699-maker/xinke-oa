import { createHash, randomUUID } from 'node:crypto';

export const inventoryPermissions = [
  ['inventory', '进销存查看'], ['inventoryCost', '成本价格查看'],
  ['inventorySalePrice', '销售价格查看'], ['inventorySaleEdit', '销售价格修改'],
  ['inventoryProducts', '商品维护'], ['inventoryDrafts', '草稿维护'],
  ['inventoryReceive', '入库确认'], ['inventoryDispatch', '出库确认'],
  ['inventoryReturns', '退货确认'], ['inventoryOpening', '期初库存'],
  ['inventoryCount', '盘点'], ['inventoryRefund', '退款登记'],
  ['inventoryReverse', '撤销'], ['inventoryExport', '导出'], ['inventoryDisposition', '维修报废'],
];

export function permits(payload, userId, permission) {
  const user = payload.users?.find(user => user.id === userId && user.status !== '停用');
  if (user?.role === '查看者' && !['inventory', 'inventoryCost', 'inventorySalePrice', 'inventoryExport', 'clients'].includes(permission)) return false;
  return Boolean(user && (user.role === '管理员' || payload.permissionGroups?.find(group => group.id === user.permissionGroupId)?.permissions?.includes(permission)));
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
  const inventory = structuredClone(payload.inventory || { products: [], documents: [], balances: [], devices: [], movements: [], refunds: [], locks: [], operations: {} });
  inventory.profitLoss ||= [];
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
  inventory.balances = inventory.balances.map(balance => ({ ...balance, quantity: balance.qty / 1000, sellable: balance.sellable / 1000, pending: balance.pending / 1000, value: balance.value / 100, averageCost: balance.qty ? rounded(BigInt(balance.value) * 10000000n, balance.qty) / 1000000 : 0 }));
  const clients = permits(payload, userId, 'clients') ? payload.clients || [] : [];
  const fees = clients.length ? (payload.records || []).map(item => ({ id: item.id, docId: item.docId, clientId: item.clientId, fee: item.fee, feeType: item.feeType, employee: item.employee })) : [];
  const settlements = fees.map(fee => {
    const records = (payload.records || []).filter(item => item.docId === fee.docId);
    const received = records.reduce((sum, item) => sum + scaled(item.paid, 2), 0) + (payload.payments || []).filter(item => item.docId === fee.docId).reduce((sum, item) => sum + Math.round(Number(item.amount || 0) * 100), 0);
    const revenue = records.reduce((sum, item) => sum + scaled(item.fee, 2), 0);
    return { docId: fee.docId, clientId: fee.clientId, revenue: revenue / 100, received: received / 100, debt: Math.max(0, revenue - received) / 100, refundable: Math.max(0, received - revenue) / 100 };
  });
  return redactInventory({ ...inventory, suppliers: suppliers.filter(item => !item.archived), clients, fees, settlements, permissions: [...inventoryPermissions, ['costSuppliers']].filter(([key]) => permits(payload, userId, key)).map(([key]) => key) }, payload, userId);
}

export function redactInventory(value, payload, userId) {
  const canCost = permits(payload, userId, 'inventoryCost');
  const canSale = permits(payload, userId, 'inventorySalePrice');
  function redact(item, kind = '') {
    if (Array.isArray(item)) return item.map(row => redact(row, kind));
    if (!item || typeof item !== 'object') return item;
    const context = item.kind || (item.docId && item.amount !== undefined ? 'customerRefund' : item.supplierId && item.method ? 'supplierReturn' : kind);
    const hidden = new Set(canCost ? [] : ['purchasePrice', 'cost', 'value', 'averageCost', 'snapshotValue', 'freight', 'profitLoss', 'receivable']);
    if ((context === 'supplierReturn' && !canCost) || (!context && !canSale)) hidden.add('received');
    if (!canSale) hidden.add('salePrice');
    if (!canSale) ['fee', 'originalFee', 'revenue', 'debt', 'refundable'].forEach(key => hidden.add(key));
    if (['dispatch', 'customerReturn', 'customerRefund'].includes(context) ? !canSale : !canCost) ['unitPrice', 'amount'].forEach(key => hidden.add(key));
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
  inventory.movements.push({ id: randomUUID(), documentId: document.id, productId: line.productId, kind: document.kind, quantity: quantity / 1000, value: value / 100, bucket, balance: balance.qty / 1000, createdAt: document.confirmedAt, userId: document.confirmedBy });
}

function saveDocument(payload, inventory, suppliers, userId, data) {
  const permissions = { opening: 'inventoryOpening', purchase: 'inventoryDrafts', dispatch: 'inventoryDrafts', customerReturn: 'inventoryDrafts', supplierReturn: 'inventoryDrafts', repair: 'inventoryDisposition', scrap: 'inventoryDisposition', count: 'inventoryCount' };
  if (!permissions[data.kind]) throw new Error('不支持的单据类型');
  requirePermission(payload, userId, permissions[data.kind]);
  const existing = data.id ? findDocument(inventory, data, 'draft') : null;
  if (existing && existing.kind !== data.kind) throw new Error('不能改变单据类型');
  if (!validDate(data.date)) throw new Error('业务日期不正确');
  if (!Array.isArray(data.lines) || !data.lines.length || data.lines.length > 100) throw new Error('请填写1至100条商品明细');
  const productIds = new Set();
  const lines = data.lines.map((line, index) => {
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
    const result = { id: `${existing?.id || 'line'}-${index}`, productId: product.id, productName: product.name, quantity, qty: scaled(quantity, 3), unitPrice: unitPrice / 100, amount: rounded(BigInt(unitPrice) * BigInt(scaled(quantity, 3)), 1000), serials: Array.isArray(line.serials) ? line.serials.map(item => ({ serial: text(item.serial, '序列号'), mac: String(item.mac || '') })) : [], deviceIds: Array.isArray(line.deviceIds) ? line.deviceIds : [] };
    if (data.kind === 'count') Object.assign(result, { countedSellable: scaled(line.sellable, product.precision) * 10 ** (3 - product.precision), countedPending: scaled(line.pending, product.precision) * 10 ** (3 - product.precision) });
    return result;
  });
  const supplier = suppliers.find(item => item.id === data.supplierId && !item.archived);
  const source = data.kind === 'customerReturn' ? inventory.documents.find(item => item.id === data.sourceId && item.kind === 'dispatch' && item.status === 'confirmed') : null;
  if (data.kind === 'customerReturn' && (!source || !['sellable', 'pending'].includes(data.bucket))) throw new Error('请选择已确认出库单和退货库存状态');
  if (['purchase', 'supplierReturn'].includes(data.kind) && !supplier) throw new Error('请选择供应商');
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
  const document = { id: existing?.id || randomUUID(), kind: data.kind, date: data.date, note: String(data.note || ''), attachments: Array.isArray(data.attachments) ? data.attachments : [], supplierId: supplier?.id, supplierName: supplier?.name, clientId: data.clientId, feeDocId: data.feeDocId, mode: data.mode, employee: String(data.employee || ''), lines, freight: scaled(data.freight, 2), status: 'draft', version: (existing?.version || 0) + 1, createdBy: userId };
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
  return document;
}

function confirmDocument(payload, inventory, userId, data) {
  const document = findDocument(inventory, data, 'draft');
  if (document.status !== 'draft') throw new Error('撤销后请先修订草稿');
  requirePermission(payload, userId, document.kind === 'count' ? 'inventoryCount' : ['repair', 'scrap'].includes(document.kind) ? 'inventoryDisposition' : document.kind === 'opening' ? 'inventoryOpening' : document.kind === 'dispatch' ? 'inventoryDispatch' : ['customerReturn', 'supplierReturn'].includes(document.kind) ? 'inventoryReturns' : 'inventoryReceive');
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
          inventory.profitLoss.push({ id: randomUUID(), documentId: document.id, productId: line.productId, kind: 'count', amount: (difference < 0 ? -cost : cost) / 100, date: document.date });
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
        else inventory.profitLoss.push({ id: randomUUID(), documentId: document.id, productId: line.productId, kind: 'scrap', amount: -line.cost / 100, date: document.date });
      }
    }
    inventory.locks = inventory.locks.filter(lock => lock.documentId !== document.id);
    document.status = 'confirmed';
    document.version++;
    return document;
  }
  if (document.kind === 'supplierReturn') {
    for (const line of document.lines) {
      const balance = balanceFor(inventory, line.productId);
      if (balance.sellable < line.qty) throw new Error('可售库存不足');
      line.cost = line.qty === balance.qty ? balance.value : rounded(BigInt(balance.value) * BigInt(line.qty), balance.qty);
      if (productById(inventory, line.productId).serialized) {
        if (line.deviceIds.length !== line.quantity || new Set(line.deviceIds).size !== line.deviceIds.length) throw new Error('请选择对应数量的设备');
        for (const id of line.deviceIds) {
          const device = inventory.devices.find(item => item.id === id && item.productId === line.productId && item.state === 'sellable');
          if (!device) throw new Error('设备不可退回供应商');
          device.state = 'supplierReturned';
        }
      }
      movement(inventory, document, line, -line.qty, -line.cost);
    }
    document.receivable = document.lines.reduce((sum, line) => sum + line.amount, 0) / 100;
    document.received = 0;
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
      line.amount = prorate('amount');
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
        const record = payload.records.find(item => item.docId === source.feeDocId);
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
    } else if (!payload.records?.some(item => item.docId === document.feeDocId && item.clientId === document.clientId)) throw new Error('关联费用单不存在');
    for (const line of document.lines) {
      const balance = balanceFor(inventory, line.productId);
      if (balance.sellable < line.qty) throw new Error('库存不足');
      line.cost = line.qty === balance.qty ? balance.value : rounded(BigInt(balance.value) * BigInt(line.qty), balance.qty);
      const product = productById(inventory, line.productId);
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
  requirePermission(payload, userId, 'inventoryReverse');
  const document = findDocument(inventory, data, 'confirmed');
  if (!['purchase', 'dispatch'].includes(document.kind)) throw new Error('此类单据不能撤销');
  const last = inventory.movements.findLastIndex(item => item.documentId === document.id);
  const affected = new Set(document.lines.map(line => line.productId));
  if (document.kind === 'purchase' && inventory.movements.slice(last + 1).some(item => affected.has(item.productId))) throw new Error('商品已有后续流水，请使用退货单');
  if (document.kind === 'dispatch' && (inventory.documents.some(item => item.sourceId === document.id && item.status === 'confirmed') || inventory.refunds.some(item => item.docId === document.feeDocId) || payload.payments.some(item => item.docId === document.feeDocId) || payload.records.some(item => item.docId === document.feeDocId && Number(item.paid) > 0))) throw new Error('单据已有退货、收款或退款，请通过退货调整');
  const reversal = { ...document, kind: 'reverse', confirmedAt: new Date().toISOString(), confirmedBy: userId };
  for (const line of document.lines) {
    movement(inventory, reversal, line, document.kind === 'purchase' ? -line.qty : line.qty, document.kind === 'purchase' ? -line.cost : line.cost);
    for (const device of inventory.devices.filter(item => document.kind === 'purchase' ? (line.receivedDeviceIds || []).includes(item.id) : line.deviceIds.includes(item.id))) {
      if (device.state !== (document.kind === 'purchase' ? 'sellable' : 'delivered')) throw new Error('设备已有后续业务');
      device.state = document.kind === 'purchase' ? 'reversed' : 'sellable';
      if (document.kind === 'dispatch') delete device.dispatchId;
    }
  }
  if (document.kind === 'dispatch') {
    for (const item of payload.costs.filter(item => item.sourceId === document.id && item.sourceVersion === document.confirmation && item.amount > 0)) {
      payload.costs.push({ ...item, id: randomUUID(), amount: -item.amount, sourceId: document.id, adjustment: true, createdAt: reversal.confirmedAt, note: '出库撤销冲减' });
    }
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
  const comparable = item => JSON.stringify(Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined && value !== '' && !(Array.isArray(value) && !value.length)).sort(([a], [b]) => a.localeCompare(b))));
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
  if (!permits(current, userId, 'inventoryCost')) {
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
        if (item.sourceId && comparable(submitted) !== comparable(item)) throw new Error('自动账目只能从来源单据调整');
        if (item.sourceId) incoming[incoming.indexOf(submitted)] = structuredClone(item);
      }
    }
    for (const item of incoming) {
      if (item.sourceId && !(current[key] || []).some(row => row.id === item.id && row.sourceId === item.sourceId)) throw new Error('不能伪造库存来源账目');
    }
  }
}

export function inventoryCommand(payload, userId, command) {
  requirePermission(payload, userId, 'inventory');
  if (payload.users?.find(user => user.id === userId)?.role === '查看者') throw new Error('FORBIDDEN');
  const next = structuredClone(payload);
  const { inventory, suppliers } = inventoryState(payload);
  const operationId = text(command.operationId, '操作ID');
  const fingerprint = createHash('sha256').update(JSON.stringify({ userId, type: command.type, data: command.data })).digest('hex');
  const previous = inventory.operations[operationId];
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error('操作ID已用于不同请求');
    const replayPermission = { 'supplier.save': 'costSuppliers', 'product.save': 'inventoryProducts', 'document.reverse': 'inventoryReverse', 'refund.save': 'inventoryRefund', 'supplierRefund.save': 'inventoryRefund' }[command.type];
    if (replayPermission) requirePermission(payload, userId, replayPermission);
    if (['document.save', 'document.confirm', 'document.cancel'].includes(command.type)) {
      const kind = previous.result.kind;
      const permission = command.type === 'document.confirm'
        ? ({ opening: 'inventoryOpening', count: 'inventoryCount', repair: 'inventoryDisposition', scrap: 'inventoryDisposition', dispatch: 'inventoryDispatch', customerReturn: 'inventoryReturns', supplierReturn: 'inventoryReturns' }[kind] || 'inventoryReceive')
        : ({ opening: 'inventoryOpening', count: 'inventoryCount', repair: 'inventoryDisposition', scrap: 'inventoryDisposition' }[kind] || 'inventoryDrafts');
      requirePermission(payload, userId, permission);
    }
    return { payload, result: previous.result, replay: true };
  }
  const data = command.data || {};
  let result;
  if (command.type === 'supplier.save') {
    requirePermission(payload, userId, 'costSuppliers');
    const name = text(data.name, '供应商名称');
    const existing = suppliers.find(item => item.id === data.id);
    if (data.id && !existing) throw new Error('供应商不存在');
    if (suppliers.some(item => item.id !== data.id && item.name === name)) throw new Error('供应商名称重复');
    result = { id: existing?.id || randomUUID(), name, contact: String(data.contact || ''), phone: String(data.phone || '') };
    if (existing) Object.assign(existing, result); else suppliers.push(result);
    next.suppliers = suppliers.map(item => item.name);
    next.supplierDetails = Object.fromEntries(suppliers.map(item => [item.name, { contact: item.contact, phone: item.phone }]));
  } else if (command.type === 'product.save') {
    requirePermission(payload, userId, 'inventoryProducts');
    const existing = inventory.products.find(item => item.id === data.id);
    if (data.id && !existing) throw new Error('商品不存在');
    if (existing && Number(data.version) !== existing.version) throw new Error('单据版本已变化，请刷新');
    const code = text(data.code, '商品编号');
    if (inventory.products.some(item => item.code === code && item.id !== data.id)) throw new Error('商品编号重复');
    const unit = text(data.unit, '单位');
    const precision = ['台', '个'].includes(unit) ? 0 : Number(data.precision ?? 3);
    if (![0, 1, 2, 3].includes(precision)) throw new Error('数量精度不正确');
    if (existing && inventory.movements.some(item => item.productId === existing.id) && (precision !== existing.precision || Boolean(data.serialized) !== existing.serialized || unit !== existing.unit)) throw new Error('已有库存流水，不能改变单位、精度或序列号策略');
    if (!permits(payload, userId, 'inventorySaleEdit') && String(data.salePrice ?? existing?.salePrice ?? 0) !== String(existing?.salePrice ?? 0)) throw new Error('FORBIDDEN');
    if (!permits(payload, userId, 'inventoryCost') && String(data.purchasePrice ?? existing?.purchasePrice ?? 0) !== String(existing?.purchasePrice ?? 0)) throw new Error('FORBIDDEN');
    result = { id: existing?.id || randomUUID(), code, name: text(data.name, '商品名称'), unit, precision, specification: String(data.specification || ''), category: String(data.category || ''), purchasePrice: scaled(data.purchasePrice ?? existing?.purchasePrice, 2) / 100, salePrice: scaled(data.salePrice ?? existing?.salePrice, 2) / 100, serialized: Boolean(data.serialized), enabled: data.enabled !== false, warning: scaled(data.warning, precision) / 10 ** precision, version: (existing?.version || 0) + 1 };
    if (result.serialized && precision !== 0) throw new Error('序列号商品必须按整数管理');
    if (existing) Object.assign(existing, result); else inventory.products.push(result);
  } else if (command.type === 'document.save') {
    result = saveDocument(payload, inventory, suppliers, userId, data);
  } else if (command.type === 'document.confirm') {
    result = confirmDocument(next, inventory, userId, data);
  } else if (command.type === 'document.reverse') {
    result = reverseDocument(next, inventory, userId, data);
  } else if (command.type === 'document.cancel') {
    result = findDocument(inventory, data, 'draft');
    if (result.status !== 'draft') throw new Error('仅草稿可以取消');
    requirePermission(payload, userId, ({ opening: 'inventoryOpening', count: 'inventoryCount', repair: 'inventoryDisposition', scrap: 'inventoryDisposition' }[result.kind] || 'inventoryDrafts'));
    inventory.locks = inventory.locks.filter(lock => lock.documentId !== result.id);
    result.status = 'cancelled'; result.version++;
  } else if (command.type === 'supplierRefund.save') {
    requirePermission(payload, userId, 'inventoryRefund');
    requirePermission(payload, userId, 'inventoryCost');
    const document = inventory.documents.find(item => item.id === data.id && item.kind === 'supplierReturn' && item.status === 'confirmed');
    if (!document) throw new Error('供应商退货单不存在');
    const amount = scaled(data.amount, 2);
    const before = scaled(document.received, 2);
    if (!amount || before + amount > scaled(document.receivable, 2)) throw new Error('到账金额超过应收退款');
    if (!validDate(data.date)) throw new Error('退款日期不正确');
    result = { id: randomUUID(), sourceId: document.id, supplierId: document.supplierId, amount: amount / 100, date: data.date, method: text(data.method, '到账方式'), createdBy: userId, createdAt: new Date().toISOString() };
    inventory.refunds.push(result);
    document.received = (before + amount) / 100;
    const cost = document.lines.reduce((sum, line) => sum + line.cost, 0);
    const expected = scaled(document.receivable, 2);
    const allocation = expected ? rounded(BigInt(cost) * BigInt(before + amount), expected) - rounded(BigInt(cost) * BigInt(before), expected) : 0;
    inventory.profitLoss.push({ id: randomUUID(), documentId: document.id, kind: 'supplierReturn', amount: (amount - allocation) / 100, date: data.date });
  } else if (command.type === 'refund.save') {
    requirePermission(payload, userId, 'inventoryRefund');
    requirePermission(payload, userId, 'clients');
    const records = next.records.filter(item => item.docId === data.docId);
    if (!records.length || !inventory.documents.some(item => item.feeDocId === data.docId && item.status === 'confirmed')) throw new Error('库存关联费用单不存在');
    const revenue = records.reduce((sum, item) => sum + scaled(item.fee, 2), 0);
    const received = records.reduce((sum, item) => sum + scaled(item.paid, 2), 0) + next.payments.filter(item => item.docId === data.docId).reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0);
    const amount = scaled(data.amount, 2);
    if (!amount || amount > received - revenue) throw new Error('退款金额超过可退余额');
    if (!validDate(data.date)) throw new Error('退款日期不正确');
    result = { id: randomUUID(), docId: data.docId, clientId: records[0].clientId, amount: amount / 100, date: data.date, method: text(data.method, '退款方式'), note: String(data.note || ''), createdAt: new Date().toISOString(), createdBy: userId };
    inventory.refunds.push(result);
    next.payments.push({ id: result.id, sourceId: result.id, inventoryRefund: true, docId: data.docId, clientId: result.clientId, amount: -amount / 100, paymentDate: data.date, method: result.method, note: result.note, attachments: [] });
  } else throw new Error('不支持的库存操作');
  inventory.operations[operationId] = { fingerprint, result };
  next.inventory = inventory;
  next.supplierEntities = suppliers;
  return { payload: next, result };
}
