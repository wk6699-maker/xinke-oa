/**
 * 业务发票明细视图：查看某条客户费用或采购记录关联的发票和已登记金额，并从该记录发起开票或收票登记。
 */
import { useEffect, useRef, useState } from 'react';
import { randomUUID } from '../services/uuid';
import { ChevronRight, FileText, Paperclip } from 'lucide-react';
import { Modal } from './Common';
import { AllocatedInvoiceDialog } from './AllocatedInvoiceDialog';
import type { InventoryAttachment, InventoryData } from '../types/inventory';
import './InvoiceLedger.css';
import { businessInvoiceSource, type BusinessInvoiceSource } from '../services/businessInvoiceSources';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';

export type { BusinessInvoiceSource } from '../services/businessInvoiceSources';

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { credentials: 'include', method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败');
  return result;
}

export function BusinessInvoiceDetails({ source, onClose }: { source: BusinessInvoiceSource; onClose: () => void }) {
  const [data, setData] = useState<InventoryData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [linkedSource, setLinkedSource] = useState<BusinessInvoiceSource | null>(null);
  const operations = useRef(new Map<string, string>());
  useEffect(() => {
    let active = true;
    void request<InventoryData>('/api/inventory').then(result => { if (active) setData(result); }).catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, [source.sourceType, source.sourceId, source.documentId]);
  const selectedSource = linkedSource || source;
  const links = data?.invoiceBusinessLinks?.find(item => item.sourceType === source.sourceType && item.sourceId === source.sourceId && item.documentId === source.documentId);
  const current = data ? businessInvoiceSource(data, selectedSource) : undefined;
  const customer = selectedSource.sourceType === 'fee' || selectedSource.sourceType === 'dispatchLine';
  const allocations = (data?.invoiceModel?.allocations || []).filter(item => item.sourceType === selectedSource.sourceType && item.sourceId === selectedSource.sourceId && item.documentId === selectedSource.documentId);
  const invoices = (data?.invoiceModel?.invoices || []).filter(item => allocations.some(allocation => allocation.invoiceId === item.id));
  const activeIds = new Set(invoices.filter(item => item.status === 'active').map(item => item.id));
  const registered = allocations.filter(item => activeIds.has(item.invoiceId)).reduce((sum, item) => sum + item.amountMinor, 0);
  async function save(payload: unknown) {
    const key = JSON.stringify(payload);
    const operationId = operations.current.get(key) || randomUUID();
    operations.current.set(key, operationId);
    setBusy(true); setError('');
    try {
      await request('/api/inventory/commands', { type: 'invoice.allocate', data: payload, operationId });
      setData(await request<InventoryData>('/api/inventory'));
      operations.current.delete(key);
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally { setBusy(false); }
  }
  async function upload(input: FileList) {
    const attachments: InventoryAttachment[] = [];
    for (const file of Array.from(input)) {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('文件读取失败')); reader.readAsDataURL(file); });
      const result = await request<{ attachment: InventoryAttachment }>('/api/uploads', { name: file.name, mime: file.type, dataUrl });
      attachments.push(result.attachment);
    }
    return attachments;
  }
  if (registering && data && current) return <AllocatedInvoiceDialog data={data} initialSource={current} busy={busy} error={error} onClose={() => { setRegistering(false); setError(''); }} onSave={save} onUpload={upload} />;
  return <Modal title={customer ? '客户开票明细' : '供应商收票明细'} onClose={onClose}>
    <div className="invoice-form business-invoice-details">
      {linkedSource && <button type="button" onClick={() => { setLinkedSource(null); setError(''); }}>返回商品行</button>}
      <div className="business-invoice-source"><span>关联单据</span><strong>{data?.documents.find(item => item.id === selectedSource.documentId)?.recordNumber || selectedSource.documentId || selectedSource.sourceId}</strong><small>记录编号：{current?.recordNumber || data?.fees.find(item => item.id === selectedSource.sourceId)?.recordNumber || selectedSource.sourceId}</small></div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">加载中…</p>}
      {data && links && !linkedSource ? <>{links.message && <p role="status">{links.message}</p>}<div className="business-invoice-linked-sources"><h4>关联商品</h4>{links.sources.map(item => <button type="button" key={JSON.stringify([item.documentId, item.sourceId])} aria-label={`查看关联商品行发票 ${item.sourceId}`} onClick={() => setLinkedSource(item)}><FileText size={18} aria-hidden="true" /><span><strong>{item.label}</strong><small>来源单号：{data.documents.find(doc => doc.id === item.documentId)?.recordNumber || item.documentId}</small></span><ChevronRight size={18} aria-hidden="true" /></button>)}{!links.sources.length && <p role="status">暂无关联商品</p>}</div></> : data && <>
        <div className="business-invoice-total"><span>已登记金额</span><strong>¥{(registered / 100).toFixed(2)}</strong></div>
        {!current && <p role="status">当前记录没有可登记发票来源，请核实发票要求、往来单位及查看权限。</p>}
        {invoices.length > 0 && <div className="business-invoice-table-scroll" role="region" aria-label="发票登记记录" tabIndex={0}>
          <table className="business-invoice-table">
            <colgroup><col /><col /><col /><col /><col /></colgroup>
            <thead><tr><th scope="col">发票号码</th><th scope="col">开票日期</th><th scope="col">发票税率</th><th scope="col">本记录分配金额</th><th scope="col">备注</th></tr></thead>
            <tbody>{invoices.map(invoice => <tr key={invoice.id}>
              <td><div className="business-invoice-number">{invoice.number}<span className={`business-invoice-status ${invoice.status === 'active' ? 'is-active' : 'is-voided'}`}>{invoice.status === 'active' ? '有效' : '已作废'}</span></div>
                {(invoice.attachments || []).length > 0 && <div className="invoice-files">{(invoice.attachments || []).map(file => <a key={file.id} href={file.url} target="_blank" rel="noreferrer"><Paperclip size={14} aria-hidden="true" />{file.name}</a>)}</div>}
              </td>
              <td>{invoice.date}</td>
              <td>{invoiceTypes[invoice.invoiceType || '']?.match(/^\d+%/)?.[0] || '-'}</td>
              <td className="business-invoice-amount">¥{(allocations.filter(item => item.invoiceId === invoice.id).reduce((sum, item) => sum + item.amountMinor, 0) / 100).toFixed(2)}</td>
              <td>{invoice.note?.trim() || '-'}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!invoices.length && <p role="status">暂无发票登记</p>}
        {current && (current.remainingMinor ?? current.expectedMinor - registered) > 0 && (current.remainingQuantity === undefined || current.remainingQuantity > 0) && data.permissions.includes('invoiceLedgerCreate') && <button type="button" onClick={() => { setError(''); setRegistering(true); }}>{customer ? '登记客户开票' : '登记供应商收票'}</button>}
      </>}
    </div>
  </Modal>;
}
