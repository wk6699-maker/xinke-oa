function invalid(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

export function payCustomerCosts(payload, userId, command, requirePermission) {
  const permission = command.action === 'edit' ? 'costPaymentEdit' : command.action === 'delete' ? 'costPaymentDelete' : 'costPaymentCreate';
  requirePermission(payload, userId, [permission]);
  return executePayment(payload, userId, command);
}

function executePayment(payload, userId, command) {
  if (command.action === 'edit' || command.action === 'delete') {
    const affected = (payload.costs || []).filter(cost => cost.paymentRecords?.some(record => record.id === command.paymentId));
    if (!affected.length) invalid('付款记录不存在，请刷新后重试', 409);
    const original = affected[0].paymentRecords.find(record => record.id === command.paymentId);
    if (command.expectedUpdatedAt !== (original.updatedAt || original.createdAt)) invalid('付款记录已变更，请刷新后重试', 409);
    const stripped = affected.map(cost => ({ ...cost, paymentStatus: 'unpaid', paymentRecords: cost.paymentRecords.filter(record => record.id !== command.paymentId) }));
    const byId = new Map(stripped.map(cost => [cost.id, cost]));
    const base = { ...payload, costs: payload.costs.map(cost => byId.get(cost.id) || cost) };
    if (command.action === 'edit') {
      base.costs = base.costs.map(cost => original.costIds.includes(cost.id) ? { ...cost, paymentStatus: 'unpaid' } : cost);
      const result = executePayment(base, userId, { ...command, action: undefined, operationId: command.paymentId, costIds: original.costIds });
      result.payload.costs = result.payload.costs.map(cost => original.costIds.includes(cost.id) ? { ...cost, paymentStatus: (cost.paymentRecords || []).reduce((sum, record) => sum + Math.round(record.amount * 100), 0) >= Math.round(cost.amount * 100) ? 'paid' : 'unpaid', paymentRecords: cost.paymentRecords?.map(record => record.id === command.paymentId ? { ...record, createdAt: original.createdAt, updatedAt: new Date().toISOString() } : record) } : cost);
      return result;
    }
    const createdAt = new Date().toISOString();
    return { costs: stripped, payload: { ...base, auditLogs: [{ id: command.operationId, userId, action: 'delete', entity: '成本付款', entityId: command.paymentId, summary: `删除成本付款记录，金额 ${original.totalAmount}`, createdAt }, ...(payload.auditLogs || [])] } };
  }
  const { operationId, costIds, paymentDate, attachments } = command;
  if (typeof operationId !== 'string' || !operationId || operationId.length > 100) invalid('付款请求无效');
  if (!Array.isArray(costIds) || !costIds.length || costIds.some(id => typeof id !== 'string') || new Set(costIds).size !== costIds.length) invalid('请选择有效的成本词条');
  const replay = (payload.costs || []).filter(cost => cost.paymentRecords?.some(record => record.id === operationId));
  if (replay.length) {
    const original = replay[0].paymentRecords.find(record => record.id === operationId);
    if (original.costIds.length !== costIds.length || original.costIds.some(id => !costIds.includes(id))) invalid('付款请求编号已使用', 409);
    return { payload, replay: true, costs: replay };
  }
  if (typeof paymentDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || Number.isNaN(Date.parse(paymentDate)) || new Date(paymentDate).toISOString().slice(0, 10) !== paymentDate) invalid('请选择有效的付款日期');
  if (!Array.isArray(attachments) || attachments.some(file => !file || typeof file.id !== 'string' || file.url !== `/uploads/${encodeURIComponent(file.id)}` || typeof file.name !== 'string' || !file.name.trim())) invalid('请上传有效的付款凭证');
  const selected = costIds.map(id => (payload.costs || []).find(cost => cost.id === id));
  if (selected.some(cost => !cost || cost.paymentStatus !== 'unpaid' || !Number.isFinite(cost.amount) || cost.amount <= 0)) invalid('所选成本已付款、已删除或金额无效，请刷新后重试', 409);
  const supplier = selected[0].supplier?.trim();
  if (!supplier || selected.some(cost => cost.supplier?.trim() !== supplier)) invalid('只能合并同一供应商的成本');
  const actor = payload.users.find(user => user.id === userId);
  const createdAt = new Date().toISOString();
  const paidCents = cost => (cost.paymentRecords || []).reduce((sum, record) => sum + Math.round(record.amount * 100), 0);
  const remaining = cost => Math.max(0, Math.round(cost.amount * 100) - paidCents(cost));
  const outstanding = selected.reduce((sum, cost) => sum + remaining(cost), 0);
  const requested = command.amount === undefined ? outstanding : Math.round(command.amount * 100);
  if ((command.amount !== undefined && (typeof command.amount !== 'number' || !Number.isFinite(command.amount))) || !Number.isSafeInteger(requested) || requested <= 0 || requested > outstanding) invalid('付款金额必须大于0且不能超过未付款金额');
  const totalAmount = requested / 100;
  let unallocated = requested;
  const updated = selected.flatMap(cost => {
    const allocation = Math.min(remaining(cost), unallocated);
    unallocated -= allocation;
    if (!allocation) return [];
    return [{
      ...cost, paymentStatus: allocation === remaining(cost) ? 'paid' : 'unpaid',
      paymentRecords: [...(cost.paymentRecords || []), { id: operationId, costIds, supplier, amount: allocation / 100, totalAmount, paymentDate, createdAt, operatorId: userId, operatorName: actor?.name || actor?.username || userId, attachments }],
    }];
  });
  const byId = new Map(updated.map(cost => [cost.id, cost]));
  return { costs: updated, payload: { ...payload, costs: payload.costs.map(cost => byId.get(cost.id) || cost), auditLogs: [{ id: operationId, userId, username: actor?.username || userId, action: 'update', entity: '成本付款', summary: `供应商 ${supplier}，登记 ${updated.length} 笔成本付款，金额 ${totalAmount.toFixed(2)}`, entityId: operationId, createdAt }, ...(payload.auditLogs || [])] } };
}
