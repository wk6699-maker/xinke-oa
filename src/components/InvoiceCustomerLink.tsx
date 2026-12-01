/**
 * 发票业务来源链接：把客户名称或费用单据编号渲染为可点击链接，用于打开对应客户或单据详情。
 */
export type OpenInvoiceCustomer = (clientId: string, documentId?: string) => void;

export function InvoiceCustomerLink({ clientId, documentId, label, onOpen }: {
  clientId?: string;
  documentId?: string;
  label?: string;
  onOpen?: OpenInvoiceCustomer;
}) {
  if (!clientId || !onOpen || !label || label === '-') return <>{label || '-'}</>;
  return <button type="button" className="invoice-customer-link" title={documentId ? `查看费用单据 ${label}` : `查看客户 ${label}`} onClick={() => onOpen(clientId, documentId)}>{label}</button>;
}
