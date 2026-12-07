import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inventoryFixture } from '../inventory-fixture.mjs';

describe('进销存业务接口', () => {
  let api: Awaited<ReturnType<typeof inventoryFixture>>;
  beforeAll(async () => { api = await inventoryFixture(); }, 20000);
  afterAll(async () => { await api?.close(); });

  it('迁移旧供应商并在改名后保留固定身份和联系方式', async () => {
    const first = await api.request('/api/inventory');
    expect(first.status).toBe(200);
    const supplier = first.body.suppliers[0];
    expect(supplier).toMatchObject({ name: '旧供应商', contact: '联系人', phone: '123' });
    const renamed = await api.command({ type: 'supplier.save', data: { ...supplier, name: '新供应商' } });
    expect(renamed.status).toBe(200);
    const next = await api.request('/api/inventory');
    expect(next.body.suppliers).toEqual([{ ...supplier, name: '新供应商' }]);
  });

  it('维护商品并校验唯一编号和数量精度', async () => {
    const saved = await api.command({ type: 'product.save', data: { code: 'ROUTER', name: '路由器', unit: '台', precision: 0, purchasePrice: '200', salePrice: '400', enabled: true } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await api.request('/api/inventory')).body.products[0]).toMatchObject({ code: 'ROUTER', name: '路由器', precision: 0 });
    expect((await api.command({ type: 'product.save', data: { code: 'ROUTER', name: '重复商品', unit: '台' } })).status).toBe(400);
  });

  it('期初确认只生效一次且旧同步不能覆盖库存', async () => {
    const product = (await api.request('/api/inventory')).body.products[0];
    const draft = await api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId: product.id, quantity: '10', unitPrice: '200' }] } });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const confirmation = { type: 'document.confirm', data: { id: draft.body.result.id, version: 1 }, operationId: 'opening-confirm' };
    expect((await api.command(confirmation)).status).toBe(200);
    expect((await api.command(confirmation)).body.replay).toBe(true);
    const view = (await api.request('/api/inventory')).body;
    expect(view.balances[0]).toMatchObject({ quantity: 10, value: 2000, averageCost: 200 });
    const state = await api.request('/api/state');
    const overwritten = await api.request('/api/state', { payload: { ...state.body.payload, inventory: { products: [] } } }, 'PUT', { 'if-match': String(state.body.version) });
    expect(overwritten.status).toBe(400);
    expect((await api.request('/api/inventory')).body.balances[0].quantity).toBe(10);
  });

  it('采购按移动平均成本入库并保存供应商历史名称', async () => {
    const view = (await api.request('/api/inventory')).body;
    const saved = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: view.suppliers[0].id, date: '2026-09-01', lines: [{ productId: view.products[0].id, quantity: '10', unitPrice: '300' }] } });
    expect(saved.status).toBe(200);
    const confirmed = await api.command({ type: 'document.confirm', data: { id: saved.body.result.id, version: 1 } });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect((await api.request('/api/inventory')).body.balances[0]).toMatchObject({ quantity: 20, value: 5000, averageCost: 250 });
    await api.command({ type: 'supplier.save', data: { ...view.suppliers[0], name: '再次改名' } });
    const history = (await api.request('/api/inventory')).body.documents.find(item => item.id === saved.body.result.id);
    expect(history.supplierName).toBe('新供应商');
  });

  it('设备入库拒绝重复序列号且保留整笔库存', async () => {
    const product = (await api.command({ type: 'product.save', data: { code: 'DEVICE', name: '设备', unit: '台', serialized: true } })).body.result;
    const make = serial => api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId: product.id, quantity: '1', unitPrice: '100', serials: [{ serial, mac: '' }] }] } });
    const draft = await make('SN-001');
    expect((await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } })).status).toBe(200);
    const view = (await api.request('/api/inventory')).body;
    expect(view.devices[0]).toMatchObject({ serial: 'SN-001', state: 'sellable' });
    const supplierId = view.suppliers[0].id;
    const duplicate = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId, date: '2026-10-12', lines: [{ productId: product.id, quantity: '1', unitPrice: '100', serials: [{ serial: 'SN-001' }] }] } });
    expect((await api.command({ type: 'document.confirm', data: { id: duplicate.body.result.id, version: 1 } })).status).toBe(400);
    expect((await api.request('/api/inventory')).body.balances.find(item => item.productId === product.id).quantity).toBe(1);
  });

  it('关联已有费用出库只生成成本且拒绝直接删除来源成本', async () => {
    const product = (await api.request('/api/inventory')).body.products[0];
    const draft = await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'linked', clientId: 'client', feeDocId: 'fee', date: '2026-10-12', lines: [{ productId: product.id, quantity: '2' }] } });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    expect((await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } })).status).toBe(200);
    const state = await api.request('/api/state');
    expect(state.body.payload.costs[0]).toMatchObject({ docId: 'fee', amount: 500 });
    expect(state.body.payload.records[0].fee).toBe(1000);
    expect((await api.request('/api/inventory')).body.balances[0].quantity).toBe(18);
    expect((await api.request('/api/state/costs', { items: [] }, 'PUT', { 'if-match': String(state.body.version) })).status).toBe(400);
  });

  it('独立销售原子生成收入和成本', async () => {
    const view = (await api.request('/api/inventory')).body;
    const draft = await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', date: '2026-10-12', lines: [{ productId: view.products[0].id, quantity: '2', unitPrice: '400' }] } });
    expect(draft.status).toBe(200);
    const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    const state = (await api.request('/api/state')).body.payload;
    const fee = state.records.find(item => item.sourceId === draft.body.result.id);
    expect(fee).toMatchObject({ fee: 800, feeType: '商品销售' });
    expect(state.costs.find(item => item.sourceId === draft.body.result.id).amount).toBe(500);
  });

  it('采购有后续流水不能撤销，无依赖采购可撤销重确认', async () => {
    const view = (await api.request('/api/inventory')).body;
    const old = view.documents.find(item => item.kind === 'purchase' && item.status === 'confirmed');
    expect((await api.command({ type: 'document.reverse', data: { id: old.id, version: old.version } })).status).toBe(400);
    const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: view.suppliers[0].id, date: '2026-10-12', lines: [{ productId: view.products[0].id, quantity: '1', unitPrice: '250' }] } });
    const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } });
    const reversed = await api.command({ type: 'document.reverse', data: { id: confirmed.body.result.id, version: 2 } });
    expect(reversed.status, JSON.stringify(reversed.body)).toBe(200);
    expect(reversed.body.result.status).toBe('reversed');
    const edit = await api.command({ type: 'document.save', data: { ...draft.body.result, version: 3, lines: [{ productId: view.products[0].id, quantity: '1', unitPrice: '250' }] } });
    expect(edit.status).toBe(200);
    expect((await api.command({ type: 'document.confirm', data: { id: edit.body.result.id, version: 4 } })).status).toBe(200);
  });

  it('独立销售撤销同时冲回收入成本并恢复库存', async () => {
    const before = (await api.request('/api/inventory')).body;
    const sale = before.documents.find(item => item.mode === 'sale');
    const reversed = await api.command({ type: 'document.reverse', data: { id: sale.id, version: sale.version } });
    expect(reversed.status, JSON.stringify(reversed.body)).toBe(200);
    const after = (await api.request('/api/inventory')).body;
    expect(after.balances[0].quantity).toBe(before.balances[0].quantity + 2);
    const state = (await api.request('/api/state')).body.payload;
    expect(state.records.find(item => item.sourceId === sale.id).fee).toBe(0);
    expect(state.costs.filter(item => item.sourceId === sale.id).reduce((sum, item) => sum + item.amount, 0)).toBe(0);
  });

  it('部分退货按原成本恢复待处理库存并按原售价冲减收入', async () => {
    const view = (await api.request('/api/inventory')).body;
    const sale = await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', date: '2026-10-12', lines: [{ productId: view.products[0].id, quantity: '2', unitPrice: '400' }] } });
    await api.command({ type: 'document.confirm', data: { id: sale.body.result.id, version: 1 } });
    const receiptState = (await api.request('/api/state')).body;
    const receiptFee = receiptState.payload.records.find(item => item.sourceId === sale.body.result.id);
    const paid = { id: 'receipt-test', clientId: 'client', docId: receiptFee.docId, amount: 800, date: '2026-10-12' };
    expect((await api.request('/api/state/payments', { items: [...receiptState.payload.payments, paid] }, 'PUT', { 'if-match': String(receiptState.version) })).status).toBe(200);
    const returned = await api.command({ type: 'document.save', data: { kind: 'customerReturn', sourceId: sale.body.result.id, bucket: 'pending', date: '2026-10-12', lines: [{ productId: view.products[0].id, quantity: '1' }] } });
    expect(returned.status, JSON.stringify(returned.body)).toBe(200);
    const confirmed = await api.command({ type: 'document.confirm', data: { id: returned.body.result.id, version: 1 } });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    const state = (await api.request('/api/state')).body.payload;
    const fee = state.records.find(item => item.sourceId === sale.body.result.id);
    expect(fee.fee).toBe(400);
    expect(state.costs.filter(item => item.docId === fee.docId).reduce((sum, item) => sum + item.amount, 0)).toBe(250);
    expect((await api.request('/api/inventory')).body.balances[0].pending).toBe(1);
  });
  it('同一原出库单不能重复创建客户退货草稿，编辑和取消后重建可用', async () => {
    const product = await api.command({ type: 'product.save', data: { code: 'RETURN-DRAFT', name: '退货草稿测试', unit: '台', purchasePrice: '200', salePrice: '400', enabled: true } });
    expect(product.status).toBe(200);
    const productId = product.body.result.id;
    const opening = await api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId, quantity: '2', unitPrice: '200' }] } });
    expect(opening.status).toBe(200);
    expect((await api.command({ type: 'document.confirm', data: { id: opening.body.result.id, version: 1 } })).status).toBe(200);
    const sale = await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', date: '2026-10-12', lines: [{ productId, quantity: '2', unitPrice: '400' }] } });
    expect(sale.status).toBe(200);
    expect((await api.command({ type: 'document.confirm', data: { id: sale.body.result.id, version: 1 } })).status).toBe(200);
    const data = { kind: 'customerReturn', sourceId: sale.body.result.id, bucket: 'pending', date: '2026-10-12', lines: [{ productId, quantity: '1' }] };
    const first = await api.command({ type: 'document.save', data });
    expect(first.status).toBe(200);
    const duplicate = await api.command({ type: 'document.save', data });
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error).toContain('退货草稿');
    expect((await api.request('/api/inventory')).body.documents.filter(item => item.kind === 'customerReturn' && item.sourceId === data.sourceId && item.status === 'draft')).toHaveLength(1);
    expect((await api.command({ type: 'document.save', data: { ...data, id: first.body.result.id, version: 1 } })).status).toBe(200);
    expect((await api.command({ type: 'document.cancel', data: { id: first.body.result.id, version: 2 } })).status).toBe(200);
    expect((await api.command({ type: 'document.save', data })).status).toBe(200);
  });
  it('退款保留原收款且不能超过可退余额', async () => {
    const view = (await api.request('/api/inventory')).body;
    const returned = view.documents.findLast(item => item.kind === 'customerReturn' && item.status === 'confirmed');
    const sale = view.documents.find(item => item.id === returned.sourceId);
    const state = (await api.request('/api/state')).body;
    const record = state.payload.records.find(item => item.docId === sale.feeDocId);
    expect(state.payload.payments.find(item => item.id === 'receipt-test')).toMatchObject({ docId: record.docId, amount: 800 });
    const uploaded = await api.request('/api/uploads', { name: 'proof.txt', mime: 'text/plain', dataUrl: 'data:text/plain;base64,dGVzdA==' });
    expect(uploaded.status).toBe(201);
    const refunded = await api.command({ type: 'refund.save', data: { docId: record.docId, amount: '400', date: '2026-10-12', method: '现金', attachments: [uploaded.body.attachment] } });
    expect(refunded.status, JSON.stringify(refunded.body)).toBe(200);
    expect((await api.command({ type: 'refund.save', data: { docId: record.docId, amount: '0.01', date: '2026-10-12', method: '现金' } })).status).toBe(400);
    expect((await api.request('/api/state')).body.payload.payments.some(item => item.id === 'receipt-test')).toBe(true);
  });
  it('供应商退货按当前成本出库，自动冲抵欠款并登记价差', async () => {
    const view = (await api.request('/api/inventory')).body;
    const draft = await api.command({ type: 'document.save', data: { kind: 'supplierReturn', supplierId: view.suppliers[0].id, date: '2026-10-12', lines: [{ productId: view.products[0].id, quantity: '1', unitPrice: '300' }] } });
    expect(draft.status, JSON.stringify(draft.body)).toBe(200);
    const confirmed = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.result.lines[0].cost).toBe(25000);
    expect(confirmed.body.result.supplierOffsets.reduce((sum, item) => sum + item.amount, 0)).toBe(300);
    expect(confirmed.body.result.received).toBe(0);
    const received = await api.command({ type: 'supplierRefund.save', data: { id: confirmed.body.result.id, amount: '300', date: '2026-10-12', method: '转账' } });
    expect(received.status, JSON.stringify(received.body)).toBe(400);
    expect((await api.request('/api/inventory')).body.profitLoss.some(item => item.amount === 50 && item.kind === 'supplierReturn')).toBe(true);
  });
  it('维修只转库存状态，报废记录损失；盘点锁定商品并核对差异', async () => {
    const view = (await api.request('/api/inventory')).body;
    const productId = view.products[0].id;
    const repair = await api.command({ type: 'document.save', data: { kind: 'repair', date: '2026-10-12', note: '维修完成', lines: [{ productId, quantity: '1' }] } });
    expect(repair.status, JSON.stringify(repair.body)).toBe(200);
    expect((await api.command({ type: 'document.confirm', data: { id: repair.body.result.id, version: 1 } })).status).toBe(200);
    const scrap = await api.command({ type: 'document.save', data: { kind: 'scrap', bucket: 'sellable', date: '2026-10-12', note: '损坏报废', lines: [{ productId, quantity: '1' }] } });
    expect((await api.command({ type: 'document.confirm', data: { id: scrap.body.result.id, version: 1 } })).status).toBe(200);
    const balance = (await api.request('/api/inventory')).body.balances[0];
    const count = await api.command({ type: 'document.save', data: { kind: 'count', date: '2026-10-12', note: '实物盘点', lines: [{ productId, sellable: String(balance.sellable - 1), pending: '0' }] } });
    expect(count.status, JSON.stringify(count.body)).toBe(200);
    const purchase = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: view.suppliers[0].id, date: '2026-10-12', lines: [{ productId, quantity: '1', unitPrice: '250' }] } });
    expect((await api.command({ type: 'document.confirm', data: { id: purchase.body.result.id, version: 1 } })).status).toBe(400);
    expect((await api.command({ type: 'document.confirm', data: { id: count.body.result.id, version: 1 } })).status).toBe(200);
    const after = (await api.request('/api/inventory')).body;
    expect(after.locks).toHaveLength(0);
    expect(after.balances[0].quantity).toBe(balance.quantity - 1);
    expect(after.profitLoss.filter(item => ['scrap', 'count'].includes(item.kind)).reduce((sum, item) => sum + item.amount, 0)).toBe(-500);
  });
  it('无成本权限的查询和出库响应不泄露成本，禁止越权确认采购', async () => {
    const login = await api.request('/api/auth/login', { identifier: 'operator', password: api.password });
    const cookie = login.response.headers.get('set-cookie')!.split(';')[0];
    const headers = { cookie };
    const view = (await api.request('/api/inventory', undefined, 'GET', headers)).body;
    expect(view.products[0].purchasePrice).toBeUndefined();
    expect(view.balances[0].value).toBeUndefined();
    expect(view.documents.find(item => item.kind === 'purchase').lines[0].cost).toBeUndefined();
    expect((await api.request('/api/state', undefined, 'GET', headers)).body.payload.costs).toEqual([]);
    const draft = await api.command({ type: 'document.save', data: { kind: 'purchase', supplierId: view.suppliers[0].id, date: '2026-10-12', lines: [{ productId: view.products[0].id, quantity: '1', unitPrice: '250' }] } });
    const response = await api.request('/api/inventory/commands', { operationId: crypto.randomUUID(), type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } }, 'POST', headers);
    expect(response.status).toBe(403);
  });

  it('序列号盘点逐台登记盘亏和盘盈，保持实物与数量一致', async () => {
    const product = (await api.command({ type: 'product.save', data: { code: 'COUNT-SN', name: '盘点设备', unit: '台', serialized: true } })).body.result;
    const opening = (await api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId: product.id, quantity: '2', unitPrice: '10', serials: [{ serial: 'COUNT-A' }, { serial: 'COUNT-B' }] }] } })).body.result;
    expect((await api.command({ type: 'document.confirm', data: { id: opening.id, version: 1 } })).status).toBe(200);
    const devices = (await api.request('/api/inventory')).body.devices.filter(item => item.productId === product.id);
    const count = await api.command({ type: 'document.save', data: { kind: 'count', date: '2026-10-12', note: '设备实物核对', lines: [{ productId: product.id, sellable: '2', pending: '0', deviceIds: [devices[0].id], serials: [{ serial: 'COUNT-C' }] }] } });
    expect(count.status, JSON.stringify(count.body)).toBe(200);
    expect((await api.command({ type: 'document.confirm', data: { id: count.body.result.id, version: 1 } })).status).toBe(200);
    const view = (await api.request('/api/inventory')).body;
    expect(view.devices.find(item => item.id === devices[1].id).state).toBe('missing');
    expect(view.devices.filter(item => item.productId === product.id && item.state === 'sellable')).toHaveLength(2);
    expect(view.balances.find(item => item.productId === product.id).value).toBe(20);
  });

  it('隔离数据库备份恢复后库存、设备和来源账目一致', async () => {
    const before = (await api.request('/api/state')).body.payload;
    const view = (await api.request('/api/inventory')).body;
    await api.restoreBackup();
    const after = (await api.request('/api/state')).body.payload;
    expect(after.records).toEqual(before.records);
    expect(after.costs).toEqual(before.costs);
    expect(after.payments).toEqual(before.payments);
    const restored = (await api.request('/api/inventory')).body;
    expect(restored.balances).toEqual(view.balances);
    expect(restored.devices).toEqual(view.devices);
    expect(restored.documents).toEqual(view.documents);
  });

  it('并发出库不超卖，缺货单整笔回滚', async () => {
    const product = (await api.command({ type: 'product.save', data: { code: 'ONE', name: '并发商品', unit: '台' } })).body.result;
    const opening = (await api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId: product.id, quantity: '1', unitPrice: '1' }] } })).body.result;
    await api.command({ type: 'document.confirm', data: { id: opening.id, version: 1 } });
    const drafts = [];
    for (let i = 0; i < 2; i++) drafts.push((await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'sale', employee: '业务员', clientId: 'client', date: '2026-10-12', lines: [{ productId: product.id, quantity: '1', unitPrice: '2' }] } })).body.result);
    let results;
    await api.withPeer(async peerCommand => {
      results = await Promise.all([
        api.command({ type: 'document.confirm', data: { id: drafts[0].id, version: 1 } }),
        peerCommand({ type: 'document.confirm', data: { id: drafts[1].id, version: 1 } }),
      ]);
    });
    expect(results.map(result => result.status).sort()).toEqual([200, 400]);
    const view = (await api.request('/api/inventory')).body;
    expect(view.balances.find(item => item.productId === product.id).quantity).toBe(0);
    expect(view.documents.filter(item => drafts.some(draft => draft.id === item.id) && item.status === 'draft')).toHaveLength(1);
    const state = (await api.request('/api/state')).body.payload;
    expect(state.records.filter(item => drafts.some(draft => draft.id === item.sourceId))).toHaveLength(1);
  });

  it('多行出库失败不改变库存和账目，旧单据版本被拒绝', async () => {
    const view = (await api.request('/api/inventory')).body;
    const stocked = view.products[0];
    const empty = view.products.find(item => item.code === 'ONE');
    const draft = (await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'sale', employee: '业务员', clientId: 'client', date: '2026-10-12', lines: [{ productId: stocked.id, quantity: '1', unitPrice: '400' }, { productId: empty.id, quantity: '1', unitPrice: '2' }] } })).body.result;
    const before = (await api.request('/api/state')).body;
    const stale = await api.command({ type: 'document.confirm', data: { id: draft.id, version: 0 } });
    expect(stale.status).toBe(400);
    expect(stale.body.error).toContain('版本已变化');
    expect((await api.request('/api/state/payments', { items: before.payload.payments }, 'PUT', { 'if-match': String(before.version - 1) })).status).toBe(409);
    expect((await api.command({ type: 'document.confirm', data: { id: draft.id, version: 1 } })).status).toBe(400);
    const after = (await api.request('/api/state')).body;
    expect(after.version).toBe(before.version);
    expect(after.payload).toEqual(before.payload);
  });

  it('数据库写入失败回滚后同一操作可重试且只入账一次', async () => {
    const product = (await api.command({ type: 'product.save', data: { code: 'FAIL-WRITE', name: '写入故障商品', unit: '台' } })).body.result;
    const draft = (await api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-12', lines: [{ productId: product.id, quantity: '1', unitPrice: '1' }] } })).body.result;
    const command = { operationId: crypto.randomUUID(), type: 'document.confirm', data: { id: draft.id, version: 1 } };
    const before = (await api.request('/api/state')).body;
    await api.withWriteFailure(async () => {
      const failed = await api.command(command);
      expect(failed.status).toBe(400);
      expect(failed.body.error).toContain('Injected acceptance write failure');
      expect((await api.request('/api/state')).body).toEqual(before);
    });
    expect((await api.command(command)).status).toBe(200);
    expect((await api.command(command)).body.replay).toBe(true);
    expect((await api.request('/api/inventory')).body.balances.find(item => item.productId === product.id)).toMatchObject({ quantity: 1, value: 1 });
  });

  it('采购运费及分批退货尾差持久化后库存金额准确清零和恢复', async () => {
    const product = (await api.command({ type: 'product.save', data: { code: 'CENTS', name: '尾差商品', unit: '台' } })).body.result;
    const supplierId = (await api.request('/api/inventory')).body.suppliers[0].id;
    async function confirm(data) {
      const draft = await api.command({ type: 'document.save', data: { date: '2026-10-12', ...data } });
      expect(draft.status, JSON.stringify(draft.body)).toBe(200);
      const result = await api.command({ type: 'document.confirm', data: { id: draft.body.result.id, version: 1 } });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body.result;
    }
    await confirm({ kind: 'purchase', supplierId, freight: '0.01', lines: [{ productId: product.id, quantity: '3', unitPrice: '0.01' }] });
    const sale = await confirm({ kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '业务员', lines: [{ productId: product.id, quantity: '3', unitPrice: '0.02' }] });
    expect((await api.request('/api/inventory')).body.balances.find(item => item.productId === product.id)).toMatchObject({ quantity: 0, value: 0 });
    for (let i = 0; i < 3; i++) await confirm({ kind: 'customerReturn', sourceId: sale.id, bucket: 'sellable', lines: [{ productId: product.id, quantity: '1' }] });
    const view = (await api.request('/api/inventory')).body;
    expect(view.balances.find(item => item.productId === product.id)).toMatchObject({ quantity: 3, value: 0.04 });
    const state = (await api.request('/api/state')).body.payload;
    expect(state.records.find(item => item.sourceId === sale.id).fee).toBe(0);
    expect(state.costs.filter(item => item.docId === sale.feeDocId).reduce((sum, item) => sum + Math.round(item.amount * 100), 0)).toBe(0);
  });
 
  it('客户添加销售回款并更新预计支付时间后结算同步到账及欠款', async () => {
    const product = (await api.command({ type: 'product.save', data: { name: '回款同步商品', unit: '台' } })).body.result;
    const opening = (await api.command({ type: 'document.save', data: { kind: 'opening', date: '2026-10-16', lines: [{ productId: product.id, quantity: '1', unitPrice: '20' }] } })).body.result;
    await api.command({ type: 'document.confirm', data: { id: opening.id, version: opening.version } });
    const draft = (await api.command({ type: 'document.save', data: { kind: 'dispatch', mode: 'sale', clientId: 'client', employee: '经理', date: '2026-10-16', lines: [{ productId: product.id, quantity: '1', unitPrice: '800' }] } })).body.result;
    const sale = (await api.command({ type: 'document.confirm', data: { id: draft.id, version: draft.version } })).body.result;
    const state = (await api.request('/api/state')).body;
    const payment = { id: 'customer-payment-sync', clientId: 'client', docId: sale.feeDocId, amount: 500, method: '微信支付', paymentDate: '2026-10-16', expectedPaymentDate: '2026-10-20', note: '客户回款', attachments: [] };
    const payload = { ...state.payload, records: state.payload.records.map(record => record.docId === sale.feeDocId ? { ...record, paymentDate: payment.expectedPaymentDate } : record), payments: [...state.payload.payments, payment] };
    const saved = await api.request('/api/state', { payload }, 'PUT', { 'if-match': String(state.version) });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const settlement = (await api.request('/api/inventory')).body.settlements.find(item => item.docId === sale.feeDocId);
    expect(settlement).toMatchObject({ revenue: 800, received: 500, debt: 300 });
    const persisted = (await api.request('/api/state')).body;
    expect(persisted.payload.records.find(record => record.docId === sale.feeDocId).paymentDate).toBe('2026-10-20');
    const forged = { ...persisted.payload, records: persisted.payload.records.map(record => record.docId === sale.feeDocId ? { ...record, fee: 1 } : record) };
    expect((await api.request('/api/state', { payload: forged }, 'PUT', { 'if-match': String(persisted.version) })).status).toBe(400);
    const fullyPaid = { ...persisted.payload, payments: persisted.payload.payments.map(item => item.id === payment.id ? { ...item, amount: 800 } : item) };
    expect((await api.request('/api/state', { payload: fullyPaid }, 'PUT', { 'if-match': String(persisted.version) })).status).toBe(200);
    expect((await api.request('/api/inventory')).body.settlements.find(item => item.docId === sale.feeDocId)).toMatchObject({ received: 800, debt: 0 });
  });

});
