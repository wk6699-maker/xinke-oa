/**
 * 采购入库单详情：展示商品明细、付款账户与发票要求，并提供付款、发票、退货冲抵与操作记录信息。
 */
import { Eye, Pencil, Undo2 } from 'lucide-react';
import { invoiceTypes } from '../../shared/invoice-ledger.mjs';
import { purchaseSettlement, supplierOffsetAmount } from '../services/purchaseSettlement';
import { recordNumber } from '../services/recordNumber';
import type { InventoryData, InventoryDocument, InventoryLine } from '../types/inventory';
import { ScrollableRecords } from './Common';
import { RecordAttachmentLinks } from './ModulePages';
import { SupplierOffsetRecords } from './SupplierOffsetRecords';
import './DispatchDocumentDetails.css';

export function PurchaseDocumentDetails({ document, data, can, busy, operator, onInvoice, onPayment, onReverse, actions }: {
  document: InventoryDocument; data: InventoryData; can: (key: string) => boolean; busy: boolean;
  operator: (id?: string) => string; onInvoice: (line: InventoryLine) => void;
  onPayment?: (line: InventoryLine) => void;
  onReverse: () => void; actions?: React.ReactNode;
}) {
  const cost = can('inventoryCost');
  const invoices = can('invoiceLedgerView');
  const editPayment = document.status === 'confirmed' && cost && can('supplierPaymentCreate') && can('inventoryPurchaseView') && !!onPayment;
  const confirmed = document.status === 'confirmed';
  const settlement = purchaseSettlement(document);
  const offset = supplierOffsetAmount(document);
  // Later payments settle the document, not an arbitrarily selected product line.
  const paymentStatus = !settlement || settlement.paid === undefined ? '待核实'
    : settlement.debt === 0 ? offset > 0 ? '已结清' : '已付款'
      : offset > 0 ? '部分冲抵' : settlement.paid > 0 ? '部分付款' : '未付款';
  const quantity = document.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const amount = document.lines.reduce((sum, line) => sum + (line.amount ?? Math.round(Number(line.quantity) * Number(line.unitPrice || 0) * 100)), 0) / 100;
  const columns = 6 + (cost ? 2 : 0) + Number(invoices || editPayment);
  const status = ({ draft: '草稿', confirmed: '已确认', reversed: '已撤销', cancelled: '已取消' } as Record<string, string>)[document.status] || document.status;
  const serialLines = document.lines.filter(line => line.serials?.length);
  return <article className="dispatch-sheet">
    <div className="dispatch-sheet-heading"><h2>采购入库单</h2><span className={`dispatch-sheet-status ${confirmed ? 'is-confirmed' : ''}`}>{status}</span></div>
    <dl className="dispatch-sheet-meta">
      <div><dt>供应商</dt><dd>{data.suppliers?.find(supplier => supplier.id === document.supplierId)?.name?.trim() || document.supplierName?.trim() || '-'}</dd></div>
      <div><dt>入库日期</dt><dd>{document.date || '-'}</dd></div>
      <div><dt>单据编号</dt><dd>{recordNumber(document)}</dd></div>
      <div><dt>业务经理</dt><dd>{document.employee || '-'}</dd></div>
      <div><dt>付款状态</dt><dd>{confirmed ? paymentStatus : '-'}</dd></div>
    </dl>
    <ScrollableRecords className="inventory-table-wrap dispatch-sheet-table"><table><thead><tr>
      <th>序号</th><th>商品名称</th><th>型号</th><th>数量</th>{cost && <><th>采购单价</th><th>采购金额</th></>}<th>付款账户</th><th>发票要求</th>{(invoices || editPayment) && <th>操作</th>}
    </tr></thead><tbody>{document.lines.map((line, index) => {
      const product = data.products.find(item => item.id === line.productId);
      const invoice = invoiceTypes[line.invoiceStatus || 'unknown'] || ({ included: '含票', excluded: '不含票', required: '需要发票', notRequired: '无需发票' } as Record<string, string>)[line.invoiceStatus || ''] || '-';
      return <tr key={line.id || index}><td>{index + 1}</td><td>{line.productName || product?.name || '-'}</td><td>{product?.specification || '-'}</td><td className="dispatch-sheet-quantity">{line.quantity}{product?.unit && <span> {product.unit}</span>}</td>
        {cost && <><td>{line.unitPrice === undefined ? '-' : Number(line.unitPrice).toFixed(2)}</td><td>{((line.amount ?? Math.round(Number(line.quantity) * Number(line.unitPrice || 0) * 100)) / 100).toFixed(2)}</td></>}
        <td>{line.paymentAccountName || '请选择账户'}</td><td>{invoice}</td>{(invoices || editPayment) && <td><div className="dispatch-sheet-row-actions">{editPayment && line.id && <button type="button" title="修改付款账户" aria-label="修改付款账户" disabled={busy} onClick={() => onPayment?.(line)}><Pencil size={14} /></button>}{invoices && (line.id ? <button type="button" title="发票明细" aria-label="发票明细" disabled={busy} onClick={() => onInvoice(line)}><Eye size={14} /></button> : '-')}</div></td>}
      </tr>;
    })}</tbody><tfoot><tr><td colSpan={columns}><div className="dispatch-sheet-totals"><strong>合计</strong><span>数量 <b>{Number(quantity.toFixed(6))}</b></span>{cost && <span>采购金额 <b>¥ {amount.toFixed(2)}</b></span>}</div></td></tr></tfoot></table></ScrollableRecords>
    {cost && settlement && <div className="dispatch-sheet-totals purchase-sheet-settlement"><span>应付 <b>¥ {settlement.payable.toFixed(2)}</b></span><span>已付款 <b>{settlement.paid === undefined ? '-' : `¥ ${settlement.paid.toFixed(2)}`}</b></span>{offset > 0 && <span>退货冲抵 <b>¥ {offset.toFixed(2)}</b></span>}<span>未付款 <b>{settlement.debt === undefined ? '-' : `¥ ${settlement.debt.toFixed(2)}`}</b></span></div>}
    {cost && !!document.freight && <p>运费：¥ {(document.freight / 100).toFixed(2)}</p>}
    <div className="dispatch-sheet-notes"><strong>备注</strong><span>{document.note?.trim() || '-'}</span><strong>附件</strong><div>{document.attachments?.length ? <RecordAttachmentLinks attachments={document.attachments} iconOnly /> : '-'}</div></div>
    {!!serialLines.length && <details className="dispatch-sheet-sources"><summary>序列号 / MAC</summary>{serialLines.map((line, index) => <p key={line.id || index}>{line.productName || data.products.find(item => item.id === line.productId)?.name || '-'}：{line.serials.map(serial => serial.serial + (serial.mac ? ` / ${serial.mac}` : '')).join(', ')}</p>)}</details>}
    {cost && !!document.supplierOffsets?.length && <details className="dispatch-sheet-sources"><summary>退货冲抵明细</summary><SupplierOffsetRecords document={document} operator={operator} /></details>}
    <div className="dispatch-sheet-audit"><span>操作员：{operator(document.updatedBy || document.confirmedBy || document.createdBy)}</span><span>确认人：{operator(document.confirmedBy)}</span><details><summary>操作信息</summary><span>创建人：{operator(document.createdBy)}</span><span>版本：{document.version}</span></details></div>
    <footer className="dispatch-sheet-footer"><div /><div>{confirmed ? can('inventoryPurchaseReverse') && <button type="button" className="dispatch-sheet-danger" disabled={busy} onClick={onReverse}><Undo2 size={16} />撤销</button> : actions}</div></footer>
  </article>;
}
