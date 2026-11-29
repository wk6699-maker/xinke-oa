export function costInvoiceSupplierId(
  supplierName: string,
  suppliers: { id: string; name: string; archived: boolean }[],
  existing?: { supplier?: string; invoiceSupplierId?: string },
) {
  if (existing?.supplier === supplierName && existing.invoiceSupplierId) return existing.invoiceSupplierId;
  const matches = suppliers.filter(supplier => !supplier.archived && supplier.name === supplierName);
  return matches.length === 1 ? matches[0].id : undefined;
}
