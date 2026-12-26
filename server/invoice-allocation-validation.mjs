import { auditInvoiceAllocations } from '../shared/invoice-model.mjs';

const sourceKey = source => JSON.stringify([source.sourceType, source.documentId || '', source.sourceId]);
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const inventorySource = source => ['purchaseLine', 'dispatchLine'].includes(source.sourceType);

// Sources must be resolved from server state, never copied from the submitted request.
// This preflight does not persist, migrate, or assign identities to historical data.
export function validateInvoiceAllocationProposal(model, proposal, sources, requireSourceAccess) {
  if (typeof requireSourceAccess !== 'function') throw new Error('缺少发票来源权限校验');
  if (!['purchase', 'customer'].includes(proposal.direction) || !positiveInteger(proposal.amountMinor)) throw new Error('发票方向或金额不正确');
  const number = String(proposal.number || '').trim();
  if (!number || number.length > 100) throw new Error('请填写有效发票号码');
  if (model.invoices.some(invoice => invoice.status === 'active' && String(invoice.number || '').trim() === number)) throw new Error('该发票号码已登记');
  if (model.invoices.some(invoice => !['active', 'voided'].includes(invoice.status))) throw new Error('历史发票状态异常，请先核实');
  if (auditInvoiceAllocations(model).issues.length) throw new Error('历史发票分配异常，请先核实');
  if (!Array.isArray(proposal.allocations) || !proposal.allocations.length || proposal.allocations.length > 200) throw new Error('请选择1至200项业务来源');
  if (proposal.standalone) throw new Error('独立发票不能同时提交业务分配');
  const resolved = new Map();
  for (const source of sources) {
    const key = sourceKey(source);
    if (resolved.has(key)) throw new Error('业务来源身份不唯一');
    resolved.set(key, source);
  }
  const invoices = new Map(model.invoices.map(invoice => [invoice.id, invoice]));
  const seen = new Set();
  let allocated = 0n;
  let partyId;
  for (const allocation of proposal.allocations) {
    if (!['purchaseLine', 'dispatchLine', 'fee', 'cost'].includes(allocation.sourceType)
      || typeof allocation.sourceId !== 'string' || !allocation.sourceId.trim()
      || (inventorySource(allocation) && !allocation.documentId)) throw new Error('业务来源身份不正确');
    const key = sourceKey(allocation);
    if (seen.has(key)) throw new Error('同一业务来源不能重复分配');
    seen.add(key);
    const source = resolved.get(key);
    if (!source) throw new Error('业务来源不存在或不可用');
    requireSourceAccess(source);
    if (!Number.isSafeInteger(source.version) || source.version < 1 || source.version !== allocation.version) throw new Error('业务来源版本已变化，请刷新');
    const direction = ['purchaseLine', 'cost'].includes(source.sourceType) ? 'purchase' : 'customer';
    if (source.direction !== direction || source.direction !== proposal.direction) throw new Error('业务来源与发票方向不一致');
    if (typeof source.partyId !== 'string' || !source.partyId.trim()) throw new Error('业务往来单位缺失，请先核实');
    partyId ??= source.partyId;
    if (partyId !== source.partyId) throw new Error('同一发票只能分配给同一往来单位');
    if (!positiveInteger(allocation.amountMinor) || !Number.isSafeInteger(source.expectedMinor) || source.expectedMinor < 0) throw new Error('业务分配金额不正确');
    const existing = model.allocations.filter(item => sourceKey(item) === key && invoices.get(item.invoiceId)?.status === 'active');
    const previous = existing.reduce((sum, item) => sum + BigInt(item.amountMinor), 0n);
    if (previous + BigInt(allocation.amountMinor) > BigInt(source.expectedMinor)) throw new Error('累计发票金额不能超过业务金额');
    allocated += BigInt(allocation.amountMinor);
    if (inventorySource(source)) {
      if (![0, 1, 2, 3].includes(source.quantityPrecision) || !Number.isSafeInteger(source.quantityUnits) || source.quantityUnits < 0
        || !positiveInteger(allocation.quantityUnits) || allocation.quantityPrecision !== source.quantityPrecision) throw new Error('业务分配数量或精度不正确');
      let previousUnits = 0n;
      for (const item of existing) {
        if (!Number.isSafeInteger(item.quantityUnits) || item.quantityUnits < 0 || ![0, 1, 2, 3].includes(item.quantityPrecision)) throw new Error('历史发票数量待核实');
        // 票 41：采购登记数量改为千分位精度后，按商品精度登记的历史数量需换算后累计；
        // 客户开票仍要求精度一致，不做放宽。
        const scale = source.quantityPrecision - item.quantityPrecision;
        if (scale < 0 || (scale > 0 && source.sourceType !== 'purchaseLine')) throw new Error('历史发票数量待核实');
        previousUnits += BigInt(item.quantityUnits) * 10n ** BigInt(scale);
      }
      if (previousUnits + BigInt(allocation.quantityUnits) > BigInt(source.quantityUnits)) throw new Error('累计发票数量不能超过业务数量');
    } else if (allocation.quantityUnits != null || allocation.quantityPrecision != null) {
      throw new Error('费用和成本分配不能虚构商品数量');
    }
  }
  if (allocated !== BigInt(proposal.amountMinor)) throw new Error('业务分配合计必须等于发票金额');
  return { number, partyId, amountMinor: proposal.amountMinor, sourceCount: seen.size };
}
