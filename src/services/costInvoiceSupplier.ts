/**
 * 成本发票上下游匹配：按名称在未归档上下游中唯一匹配，沿用已关联的上下游 id。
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
