import { randomUUID } from 'node:crypto';

const portion = (value, qty, total) => {
  if (!Number.isSafeInteger(value) || !Number.isSafeInteger(qty) || !Number.isSafeInteger(total) || total <= 0) throw new Error('采购来源成本或数量不正确');
  return Number((BigInt(value) * BigInt(qty) + BigInt(total) / 2n) / BigInt(total));
};

function receiptLot(document, line, index) {
  return { id: `receipt:${document.id}:${line.id || index}`, productId: line.productId, documentId: document.id, lineId: line.id, date: document.date, supplierId: document.supplierId, legacy: false, qty: line.qty, sellable: line.qty, pending: 0, value: line.cost };
}

function legacyLot(inventory, balance, id = `legacy:${randomUUID()}`) {
  const lot = { id, productId: balance.productId, legacy: true, qty: balance.qty, sellable: balance.sellable, pending: balance.pending, value: balance.value };
  inventory.sourceLots.push(lot);
  return lot;
}

export function initializeInventorySources(inventory) {
  if (Array.isArray(inventory.sourceLots)) return;
  inventory.sourceLots = [];
  for (const balance of inventory.balances) {
    if (!balance.qty) continue;
    const movements = inventory.movements.filter(item => item.productId === balance.productId);
    const receipts = inventory.documents.filter(doc => ['purchase', 'opening'].includes(doc.kind) && doc.status === 'confirmed').flatMap(doc => doc.lines.flatMap((line, index) => line.productId === balance.productId ? [receiptLot(doc, line, index)] : []));
    // Only untouched receipts prove a historical batch balance. Never guess consumed stock.
    const proven = movements.length && movements.every(item => ['purchase', 'opening'].includes(item.kind) && item.quantity > 0 && item.value >= 0)
      && receipts.every(item => Number.isSafeInteger(item.qty) && Number.isSafeInteger(item.value))
      && receipts.reduce((sum, item) => sum + item.qty, 0) === balance.qty
      && receipts.reduce((sum, item) => sum + item.value, 0) === balance.value
      && balance.sellable === balance.qty && !balance.pending;
    if (proven) {
      inventory.sourceLots.push(...receipts);
      for (const device of inventory.devices.filter(item => item.productId === balance.productId && item.state === 'sellable')) {
        const document = inventory.documents.find(item => item.id === device.sourceId);
        const lineIndex = document?.lines.findIndex(line => line.receivedDeviceIds?.includes(device.id));
        const candidates = receipts.filter(lot => lot.documentId === device.sourceId);
        device.sourceLotId = lineIndex >= 0 ? receiptLot(document, document.lines[lineIndex], lineIndex).id
          : candidates.length === 1 ? candidates[0].id : undefined;
      }
    } else {
      const lot = legacyLot(inventory, balance, `legacy:initial:${balance.productId}`);
      for (const device of inventory.devices.filter(item => item.productId === balance.productId && ['sellable', 'pending'].includes(item.state))) device.sourceLotId = lot.id;
    }
  }
}

export function dispatchSourceAllocations(inventory, line, sourceCosting, serialized) {
  if (!sourceCosting && !line.purchaseSources?.length) return null;
  const available = inventory.sourceLots.filter(item => item.productId === line.productId && item.sellable > 0);
  let requests;
  if (serialized) {
    if (line.deviceIds.length !== line.quantity || new Set(line.deviceIds).size !== line.deviceIds.length) throw new Error('请选择对应数量的设备');
    requests = line.deviceIds.map(deviceId => {
      const device = inventory.devices.find(item => item.id === deviceId && item.productId === line.productId && item.state === 'sellable');
      if (!device) throw new Error('设备已出库或不可售');
      if (!device.sourceLotId) throw new Error('设备采购来源无法核实，请刷新后重试');
      return { sourceId: device.sourceLotId, qty: 1000, deviceId };
    });
  } else {
    requests = line.purchaseSources?.length ? line.purchaseSources.map(item => ({ sourceId: item.sourceId, qty: item.qty })) : available.length === 1 ? [{ sourceId: available[0].id, qty: line.qty }] : [];
  }
  if (!requests.length) throw new Error('请选择采购来源并分配出库数量');
  if (requests.reduce((sum, item) => sum + item.qty, 0) !== line.qty) throw new Error('采购来源分配数量必须等于出库数量');
  const remaining = new Map(available.map(item => [item.id, { ...item }]));
  return requests.map(request => {
    const lot = remaining.get(request.sourceId);
    if (!lot || !Number.isSafeInteger(request.qty) || request.qty <= 0 || lot.sellable < request.qty) throw new Error('采购来源可出库数量不足，请刷新后重新选择');
    const value = portion(lot.value, request.qty, lot.qty);
    lot.qty -= request.qty; lot.sellable -= request.qty; lot.value -= value;
    return { ...request, value };
  });
}

export function returnSourceAllocations(original, prior, line, serialized) {
  if (!original.sourceAllocations?.length) return null;
  const used = new Map();
  for (const allocation of prior.flatMap(item => item.sourceAllocations || [])) {
    const key = allocation.deviceId || allocation.sourceId;
    const current = used.get(key) || { qty: 0, value: 0 };
    used.set(key, { qty: current.qty + allocation.qty, value: current.value + allocation.value });
  }
  let remaining = line.qty;
  const result = [];
  for (const allocation of original.sourceAllocations) {
    const returned = used.get(allocation.deviceId || allocation.sourceId) || { qty: 0, value: 0 };
    if (serialized && !line.deviceIds.includes(allocation.deviceId)) continue;
    const qty = Math.min(remaining, allocation.qty - returned.qty);
    if (qty <= 0) continue;
    const value = portion(allocation.value, returned.qty + qty, allocation.qty) - returned.value;
    result.push({ ...allocation, qty, value });
    remaining -= qty;
  }
  if (remaining) throw new Error('退货商品采购来源与原出库不一致');
  return result;
}

function applyAllocations(inventory, line, allocations, direction, bucket) {
  for (const allocation of allocations) {
    const lot = inventory.sourceLots.find(item => item.id === allocation.sourceId && item.productId === line.productId);
    if (!lot) throw new Error('采购来源已变化，请刷新');
    lot.qty += direction * allocation.qty;
    lot[bucket] += direction * allocation.qty;
    lot.value += direction * allocation.value;
    if (lot.qty < 0 || lot[bucket] < 0 || lot.value < 0) throw new Error('采购来源库存不足');
    if (allocation.deviceId) {
      const device = inventory.devices.find(item => item.id === allocation.deviceId);
      if (device) device.sourceLotId = lot.id;
    }
  }
}

export function updateInventorySources(inventory, document, line, quantity, value, bucket) {
  const sourceKind = document.kind === 'reverse' ? document.sourceKind : document.kind;
  if (['dispatch', 'customerReturn'].includes(sourceKind) && line.sourceAllocations?.length) {
    applyAllocations(inventory, line, line.sourceAllocations, quantity < 0 ? -1 : 1, bucket);
  } else if (document.kind === 'reverse' && sourceKind === 'purchase' && inventory.sourceLots.some(lot => lot.id === receiptLot(document, line, document.lines.indexOf(line)).id)) {
    applyAllocations(inventory, line, [{ sourceId: receiptLot(document, line, document.lines.indexOf(line)).id, qty: -quantity, value: -value }], -1, bucket);
  } else if (['purchase', 'opening'].includes(document.kind)) {
    const lot = receiptLot(document, line, document.lines.indexOf(line));
    const existing = inventory.sourceLots.find(item => item.id === lot.id);
    if (existing) Object.assign(existing, lot); else inventory.sourceLots.push(lot);
    for (const id of line.receivedDeviceIds || []) {
      const device = inventory.devices.find(item => item.id === id);
      if (device) device.sourceLotId = lot.id;
    }
  } else if (quantity > 0 && ['customerReturn', 'reverse'].includes(document.kind) && sourceKind !== 'purchase') {
    const lot = legacyLot(inventory, { productId: line.productId, qty: quantity, sellable: bucket === 'sellable' ? quantity : 0, pending: bucket === 'pending' ? quantity : 0, value });
    for (const id of line.deviceIds || []) {
      const device = inventory.devices.find(item => item.id === id);
      if (device) device.sourceLotId = lot.id;
    }
  } else {
    // An average-cost adjustment cannot prove which batch remains. Keep its residual
    // at the original cost instead of assigning that residual to a guessed receipt.
    for (const lot of inventory.sourceLots.filter(item => item.productId === line.productId)) Object.assign(lot, { qty: 0, sellable: 0, pending: 0, value: 0 });
    const balance = inventory.balances.find(item => item.productId === line.productId);
    if (balance.qty) {
      const lot = legacyLot(inventory, balance);
      for (const device of inventory.devices.filter(item => item.productId === line.productId && ['sellable', 'pending'].includes(item.state))) device.sourceLotId = lot.id;
    }
  }
  const lots = inventory.sourceLots.filter(item => item.productId === line.productId);
  const balance = inventory.balances.find(item => item.productId === line.productId);
  if (['qty', 'sellable', 'pending', 'value'].some(key => lots.reduce((sum, lot) => sum + lot[key], 0) !== balance[key])) throw new Error('采购来源余额与库存不一致');
}
