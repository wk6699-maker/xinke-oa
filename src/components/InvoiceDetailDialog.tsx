/**
 * 发票详情只读弹窗（票 40）：历史发票记录操作列的「查看」入口。
 * 纯只读展示发票基本信息、业务来源分配、备注、附件与作废原因，不提供任何修改 / 作废 / 删除操作。
 */
import { Paperclip } from 'lucide-react';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import type { InventoryData, InvoiceEntry } from '../types/inventory';
import { Modal } from './Common';
import './InvoiceLedger.css';

const sourceLabels: Record<string, string> = { purchaseLine: '采购入库', dispatchLine: '商品出库', fee: '客户费用', cost: '上下游成本' };
const money = (minor: number) => (minor / 100).toFixed(2);

export type InvoiceDetailDialogProps = { entry: InvoiceEntry; data: InventoryData; onClose: () => void };

export function InvoiceDetailDialog({ entry, data, onClose }: InvoiceDetailDialogProps) {
  const line = data.documents.find(doc => doc.id === entry.documentId)?.lines.find(item => item.productId === entry.productId);
  const invoiceType = entry.invoiceType || line?.invoiceStatus || '';
  const typeLabel = invoiceTypes[invoiceType] || invoiceType || '-';
  const allocations = entry.registryInvoiceId
    ? (data.invoiceModel?.allocations || []).filter(item => item.invoiceId === entry.registryInvoiceId)
    : [];
  const partyName = entry.partyName || data.suppliers.find(item => item.id === entry.supplierId)?.name || data.clients.find(item => item.id === entry.clientId)?.company || '-';
  const fields: [string, string][] = [
    ['发票号码', entry.number || '-'],
    ['发票日期', entry.date || '-'],
    ['发票票种', typeLabel],
    ['发票金额', money(Math.round((entry.amount || 0) * 100))],
    ['状态', entry.voidedAt ? '已作废' : '有效'],
    ['登记类型', entry.kind === 'purchase' ? '采购收票' : '客户开票'],
    ['往来单位', partyName],
    ['商品 / 型号', entry.productName || data.products.find(item => item.id === entry.productId)?.name || '-'],
    ['单据', entry.standalone ? '独立登记' : entry.documentId || '-'],
    ['操作员', data.operators?.find(user => user.id === entry.createdBy)?.name || entry.createdBy || '-'],
  ];
  return <Modal title="发票详情" onClose={onClose} className="invoice-detail-modal">
    <div className="invoice-form invoice-detail">
      <dl className="invoice-detail-fields">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <section className="invoice-detail-section">
        <h4>业务来源分配</h4>
        {allocations.length ? <ul className="invoice-detail-allocations">{allocations.map(item => <li key={item.id}>
          <span>{sourceLabels[item.sourceType] || item.sourceType}{item.documentId ? ` · ${item.documentId}` : ''}{item.sourceId ? ` / ${item.sourceId}` : ''}</span>
          <strong>{money(item.amountMinor)}</strong>
        </li>)}</ul> : <p>{entry.standalone ? '独立登记发票，无业务来源分配' : '暂无业务来源分配'}</p>}
      </section>
      {entry.voidedAt && <section className="invoice-detail-section"><h4>作废信息</h4><p>作废原因：{entry.voidReason || '-'}</p></section>}
      <section className="invoice-detail-section">
        <h4>附件</h4>
        {(entry.attachments || []).length ? <div className="invoice-files">{(entry.attachments || []).map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name} aria-label={file.name}><Paperclip size={16} />{file.name}</a>)}</div> : <p>暂无附件</p>}
      </section>
      <section className="invoice-detail-section"><h4>备注</h4><p>{entry.note || '-'}</p></section>
      <div className="modal-actions"><button type="button" className="secondary-btn" aria-label="关闭发票详情" onClick={onClose}>关闭</button></div>
    </div>
  </Modal>;
}
