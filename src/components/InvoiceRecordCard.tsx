/**
 * 发票记录卡片：展示某个方向 / 往来单位（或某条客户费用记录）的已开票 / 已收票记录与汇总。
 * 票 46 起「备注」之后提供「操作」列（修改 / 删除）；传入操作回调与权限时显示操作列，不传则只读展示。
 */
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Paperclip, Pencil, Trash2 } from 'lucide-react';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { formatInvoiceQuantity } from '../../shared/invoice-model.mjs';
import type { InvoiceMaster } from '../../shared/invoice-model.mjs';
import { Modal, ScrollableRecords } from './Common';

export type InvoiceRecordDirection = 'purchase' | 'customer';

export type InvoiceRecordCardProps = {
  direction: InvoiceRecordDirection;
  invoices: InvoiceMaster[];
  registeredMinor: number;
  expectedMinor: number;
  remainingMinor: number;
  allocatedMinor: (invoice: InvoiceMaster) => number;
  /** 票 41：采购已收票记录的「登记数量」（千分位单位，null 表示无数量登记）；仅采购方向传入时显示该列。 */
  allocatedQuantity?: (invoice: InvoiceMaster) => number | null;
  disabled?: boolean;
  canEditInvoice?: boolean;
  /** 一步删除 active 发票（作废 + 删除）需要同时具备作废与删除权限。 */
  canDeleteInvoice?: boolean;
  canDeleteVoided?: boolean;
  onEditInvoice?: (invoiceId: string) => void;
  onDeleteInvoice?: (invoiceId: string) => Promise<boolean>;
  onDeleteVoided?: (invoiceId: string) => Promise<boolean>;
};

export function InvoiceRecordCard({ direction, invoices, registeredMinor, expectedMinor, remainingMinor, allocatedMinor, allocatedQuantity, disabled = false, canEditInvoice = false, canDeleteInvoice = false, canDeleteVoided = false, onEditInvoice, onDeleteInvoice, onDeleteVoided }: InvoiceRecordCardProps) {
  const [pendingDelete, setPendingDelete] = useState<InvoiceMaster | null>(null);
  const [recordError, setRecordError] = useState('');
  const [recordBusy, setRecordBusy] = useState(false);
  const title = direction === 'purchase' ? '已收票记录' : '已开票记录';
  const verb = direction === 'purchase' ? '已收票' : '已开票';
  const showQuantity = direction === 'purchase' && Boolean(allocatedQuantity);
  const canAct = canEditInvoice || canDeleteInvoice || canDeleteVoided;
  const columns = ['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', ...(showQuantity ? ['登记数量'] : []), '状态', '附件', '备注', ...(canAct ? ['操作'] : [])];
  const money = (minor: number) => (minor / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setRecordError('');
    setRecordBusy(true);
    try {
      const voided = pendingDelete.status === 'voided';
      const removed = voided ? onDeleteVoided?.(pendingDelete.id) : onDeleteInvoice?.(pendingDelete.id);
      if (!removed) throw new Error('缺少删除入口');
      if (await removed) setPendingDelete(null);
    } catch (cause) { setRecordError((cause as Error).message); }
    finally { setRecordBusy(false); }
  };
  return <>
    <div className="invoice-record-card" aria-label={title}>
      <div className="invoice-record-head">
        <strong>{title}</strong>
        <span>{`${verb} ¥${money(registeredMinor)} · ${direction === 'purchase' ? '应收' : '应开'} ¥${money(expectedMinor)} · ${direction === 'purchase' ? '待收' : '待开'} ¥${money(remainingMinor)}`}</span>
      </div>
      <ScrollableRecords>
        <table className="invoice-record-table" aria-label={title}>
          <thead><tr>{columns.map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>
            {invoices.map(invoice => {
              const voided = invoice.status === 'voided';
              const quantity = showQuantity ? allocatedQuantity!(invoice) : null;
              return <tr key={invoice.id}>
                <td>{invoice.number || '-'}</td>
                <td>{invoice.date || '-'}</td>
                <td>{invoice.invoiceType ? invoiceTypes[invoice.invoiceType] || invoice.invoiceType : '-'}</td>
                <td>{(invoice.amountMinor / 100).toFixed(2)}</td>
                <td>{(allocatedMinor(invoice) / 100).toFixed(2)}</td>
                {showQuantity && <td>{quantity === null ? '-' : formatInvoiceQuantity(quantity)}</td>}
                <td>{voided ? '已作废' : '有效'}</td>
                <td>{(invoice.attachments || []).map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name} aria-label={file.name}><Paperclip size={16} /></a>)}</td>
                <td>{invoice.note || '-'}</td>
                {canAct && <td>
                  {canEditInvoice && !voided && <button type="button" className="icon-btn invoice-history-action" aria-label={`修改发票 ${invoice.number || invoice.id}`} title="修改发票" disabled={disabled} onClick={() => onEditInvoice?.(invoice.id)}><Pencil size={16} /></button>}
                  {voided ? (canDeleteVoided && <button type="button" className="icon-btn invoice-history-action" aria-label={`删除发票 ${invoice.number || invoice.id}`} title="删除发票" disabled={disabled} onClick={() => { setRecordError(''); setPendingDelete(invoice); }}><Trash2 size={16} /></button>)
                    : (canDeleteInvoice && <button type="button" className="icon-btn invoice-history-action" aria-label={`删除发票 ${invoice.number || invoice.id}`} title="删除发票" disabled={disabled} onClick={() => { setRecordError(''); setPendingDelete(invoice); }}><Trash2 size={16} /></button>)}
                </td>}
              </tr>;
            })}
            {!invoices.length && <tr><td colSpan={columns.length}>暂无{title}</td></tr>}
          </tbody>
        </table>
      </ScrollableRecords>
    </div>
    {/* 二级确认弹窗走 portal 挂到 body：卡片可能嵌在「多业务登记发票」的 form 里，不能嵌套 form。 */}
    {pendingDelete && typeof document !== 'undefined' && createPortal(<Modal title="删除发票" className="confirm-modal" backdropClassName="confirm-backdrop" onClose={() => { if (!recordBusy) setPendingDelete(null); }}>
      <p className="confirm-message">确认删除这张发票？</p>
      <p className="confirm-message">{pendingDelete.status === 'voided' ? `已作废的发票 ${pendingDelete.number || pendingDelete.id} 将被永久删除，删除后不可恢复。` : `发票 ${pendingDelete.number || pendingDelete.id} 将作废并删除，全部分配记录一并移除，删除后不可恢复。`}</p>
      {recordError && <p role="alert">{recordError}</p>}
      <div className="modal-actions"><button type="button" className="secondary-btn" disabled={recordBusy} onClick={() => setPendingDelete(null)}>取消</button><button type="button" className="primary-btn" disabled={recordBusy} onClick={() => void confirmDelete()}><Trash2 size={16} />确认删除</button></div>
    </Modal>, document.body)}
  </>;
}
