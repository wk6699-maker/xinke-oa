/**
 * 成本发票供应商匹配：按名称在未归档供应商中唯一匹配，沿用已关联的供应商 id。
 */
export function costInvoiceSupplierId(
  supplierName: string,
  suppliers: { id: string; name: string; archived: boolean }[],
  existing?: { supplier?: string; invoiceSupplierId?: string },
) {
  if (existing?.supplier === supplierName && existing.invoiceSupplierId) return existing.invoiceSupplierId;
  const matches = suppliers.filter(supplier => !supplier.archived && supplier.name === supplierName);
  return matches.length === 1 ? matches[0].id : undefined;
}
