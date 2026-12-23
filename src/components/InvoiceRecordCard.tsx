/**
 * 发票记录卡片：展示某个方向 / 往来单位（或某条客户费用记录）的已开票 / 已收票记录与汇总。
 * 票 14 起用于「多业务登记发票」弹窗；票 23 起客户费用行操作列的「查看」弹窗复用同一张卡片。
 * 传入操作回调（修改 / 作废 / 删除）时显示操作列，不传则只读展示。
 */
import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Paperclip, Pencil, Trash2 } from 'lucide-react';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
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
  disabled?: boolean;
  registryVersion?: number;
  canEditInvoice?: boolean;
  canVoidInvoice?: boolean;
  canDeleteVoided?: boolean;
  onRegister?: () => void;
  onEditInvoice?: (invoiceId: string) => void;
  onVoidInvoice?: (payload: { invoiceId: string; registryVersion: number; reason: string }) => Promise<boolean>;
  onDeleteVoided?: (invoiceId: string) => Promise<boolean>;
};

export function InvoiceRecordCard({ direction, invoices, registeredMinor, expectedMinor, remainingMinor, allocatedMinor, disabled = false, registryVersion = 1, canEditInvoice = false, canVoidInvoice = false, canDeleteVoided = false, onRegister, onEditInvoice, onVoidInvoice, onDeleteVoided }: InvoiceRecordCardProps) {
  const [recordAction, setRecordAction] = useState<{ mode: 'void' | 'delete'; invoice: InvoiceMaster } | null>(null);
  const [recordReason, setRecordReason] = useState('');
  const [recordError, setRecordError] = useState('');
  const [recordBusy, setRecordBusy] = useState(false);
  const title = direction === 'purchase' ? '已收票记录' : '已开票记录';
  const verb = direction === 'purchase' ? '已收票' : '已开票';
  const money = (minor: number) => (minor / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const showEdit = canEditInvoice;
  const showDelete = true;
  const canAct = canEditInvoice || canVoidInvoice || canDeleteVoided;
  const submitRecordAction = async (event: FormEvent) => {
    event.preventDefault();
    setRecordError('');
    if (!recordAction) return;
    setRecordBusy(true);
    try {
      if (recordAction.mode === 'void') {
        if (!onVoidInvoice) throw new Error('缺少作废入口');
        if (await onVoidInvoice({ invoiceId: recordAction.invoice.id, registryVersion, reason: recordReason })) { setRecordAction(null); setRecordReason(''); }
      } else {
        if (!onDeleteVoided) throw new Error('缺少删除入口');
        if (await onDeleteVoided(recordAction.invoice.id)) setRecordAction(null);
      }
    } catch (cause) { setRecordError((cause as Error).message); }
    finally { setRecordBusy(false); }
  };
  return <>
    <div className="invoice-record-card" aria-label={title}>
      <div className="invoice-record-head">
        <strong>{title}</strong>
        <span>{`${verb} ¥${money(registeredMinor)} · 应开 ¥${money(expectedMinor)} · 待开 ¥${money(remainingMinor)}`}</span>
        {onRegister && <button type="button" className="secondary-btn small" aria-label="登记发票" title="登记发票" disabled={disabled} onClick={() => onRegister()}>登记</button>}
      </div>
      <ScrollableRecords>
        <table className="invoice-record-table" aria-label={title}>
          <thead><tr>{['发票号码', '发票日期', '发票票种', '发票金额', '已分配金额', '状态', '附件', '备注', ...(canAct ? ['操作'] : [])].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>
            {invoices.map(invoice => {
              const voided = invoice.status === 'voided';
              return <tr key={invoice.id}>
                <td>{invoice.number || '-'}</td>
                <td>{invoice.date || '-'}</td>
                <td>{invoice.invoiceType ? invoiceTypes[invoice.invoiceType] || invoice.invoiceType : '-'}</td>
                <td>{(invoice.amountMinor / 100).toFixed(2)}</td>
                <td>{(allocatedMinor(invoice) / 100).toFixed(2)}</td>
                <td>{voided ? '已作废' : '有效'}</td>
                <td>{(invoice.attachments || []).map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name} aria-label={file.name}><Paperclip size={16} /></a>)}</td>
                <td>{invoice.note || '-'}</td>
                {canAct && <td>
                  {showEdit && !voided && <button type="button" className="icon-btn invoice-history-action" aria-label={`修改发票 ${invoice.number || invoice.id}`} title="修改发票" disabled={disabled} onClick={() => onEditInvoice?.(invoice.id)}><Pencil size={16} /></button>}
                  {showDelete && (voided ? (canDeleteVoided && <button type="button" className="icon-btn invoice-history-action" aria-label={`删除发票 ${invoice.number || invoice.id}`} title="删除发票" disabled={disabled} onClick={() => { setRecordError(''); setRecordReason(''); setRecordAction({ mode: 'delete', invoice }); }}><Trash2 size={16} /></button>) : (canVoidInvoice && <button type="button" className="icon-btn invoice-history-action" aria-label={`删除发票 ${invoice.number || invoice.id}`} title="删除发票（先作废）" disabled={disabled} onClick={() => { setRecordError(''); setRecordReason(''); setRecordAction({ mode: 'void', invoice }); }}><Trash2 size={16} /></button>))}
                </td>}
              </tr>;
            })}
            {!invoices.length && <tr><td colSpan={canAct ? 9 : 8}>暂无{title}</td></tr>}
          </tbody>
        </table>
      </ScrollableRecords>
    </div>
    {/* 二级确认弹窗走 portal 挂到 body：卡片可能嵌在「多业务登记发票」的 form 里，不能嵌套 form。 */}
    {recordAction && typeof document !== 'undefined' && createPortal(<Modal title={recordAction.mode === 'void' ? '作废发票' : '删除发票'} onClose={() => { if (!recordBusy) setRecordAction(null); }}>
      <form className="invoice-form" onSubmit={submitRecordAction}>
        <p>{recordAction.mode === 'void' ? `发票 ${recordAction.invoice.number || recordAction.invoice.id} 将作废并退出登记金额统计，作废后可再次删除。` : `将删除已作废的发票 ${recordAction.invoice.number || recordAction.invoice.id} 及其全部分配记录，删除后不可恢复。`}</p>
        {recordAction.mode === 'void' && <label>作废原因<input required maxLength={500} value={recordReason} onChange={event => setRecordReason(event.target.value)} /></label>}
        {recordError && <p role="alert">{recordError}</p>}
        <footer><button type="button" className="secondary-btn" disabled={recordBusy} onClick={() => setRecordAction(null)}>取消</button><button disabled={recordBusy}>{recordAction.mode === 'void' ? '确认作废' : '确认删除'}</button></footer>
      </form>
    </Modal>, document.body)}
  </>;
}
