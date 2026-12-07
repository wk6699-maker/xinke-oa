/**
 * 商品出库单详情：展示出库商品、成本与销售金额、收款信息和发票要求，并提供收款修改、开票、打印与撤销操作。
 */
import { Eye, Pencil, Printer, Undo2 } from 'lucide-react';
import { invoiceRequired, invoiceTypes } from '../../shared/invoice-ledger.mjs';
import type { InventoryData, InventoryDocument, InventoryLine } from '../types/inventory';
import { recordNumber } from '../services/recordNumber';
import { ScrollableRecords } from './Common';
import { RecordAttachmentLinks } from './ModulePages';
import { PurchaseSourceDetails } from './PurchaseSourcePicker';
import './DispatchDocumentDetails.css';

export function DispatchDocumentDetails({ document, data, can, busy, operator, onPayment, onInvoice, onClient, onPrint, onReverse, actions }: {
  document: InventoryDocument; data: InventoryData; can: (key: string) => boolean; busy: boolean;
  operator: (id?: string) => string; onPayment: (line: InventoryLine) => void; onInvoice: (line: InventoryLine) => void;
  onClient: () => void; onPrint: () => void; onReverse: () => void; actions?: React.ReactNode;
}) {
  const sale = document.mode === 'sale';
  const confirmed = document.status === 'confirmed';
  const cost = can('inventoryCost');
  const price = sale && can('inventorySalePrice');
  const editPayment = sale && confirmed && can('paymentEdit') && can('clients');
  const invoices = can('invoiceLedgerView');
  const operation = editPayment || invoices;
  const columns = 5 + Number(cost) + Number(price) + Number(sale) + Number(operation);
  const hasSources = document.lines.some(line => line.sourceAllocations?.length);
  const totalQuantity = document.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const totalCost = document.lines.reduce((sum, line) => sum + (line.cost || 0), 0) / 100;
  const totalSale = document.lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitPrice || 0), 0);
  const status = ({ draft: '草稿', confirmed: '已确认', reversed: '已撤销', cancelled: '已取消' } as Record<string, string>)[document.status] || document.status;
  return <article className="dispatch-sheet">
    <div className="dispatch-sheet-heading"><h2>商品出库单</h2><span className={`dispatch-sheet-status ${confirmed ? 'is-confirmed' : ''}`}>{status}</span></div>
    <dl className="dispatch-sheet-meta">
      <div><dt>客户名称</dt><dd>{data.clients.find(client => client.id === document.clientId)?.company?.trim() || '-'}</dd></div>
      <div><dt>出库日期</dt><dd>{document.date}</dd></div>
      <div><dt>单据编号</dt><dd>{recordNumber(document)}</dd></div>
      <div><dt>业务经理</dt><dd>{document.employee || '-'}</dd></div>
      <div><dt>出库类型</dt><dd>{sale ? '独立商品销售' : '关联费用单出库'}</dd></div>
    </dl>
    <ScrollableRecords className="inventory-table-wrap dispatch-sheet-table"><table><thead><tr>
      <th>序号</th><th>商品名称</th><th>型号</th><th>数量</th>{cost && <th>成本金额</th>}{price && <th>销售金额</th>}{sale && <th>收款信息</th>}<th>发票要求</th>{operation && <th>操作</th>}
    </tr></thead><tbody>{document.lines.map((line, index) => {
      const product = data.products.find(item => item.id === line.productId);
      const invoice = invoiceTypes[line.invoiceStatus || 'unknown'] || ({ included: '含票', excluded: '不含票', required: '需要发票', notRequired: '无需发票' } as Record<string, string>)[line.invoiceStatus || ''] || '-';
      const viewInvoice = invoices && line.id && invoiceRequired(line.invoiceStatus);
      return <tr key={line.id || index}><td>{index + 1}</td><td>{line.productName || product?.name || '-'}</td><td>{product?.specification || '-'}</td><td className="dispatch-sheet-quantity">{line.quantity}{product?.unit && <span> {product.unit}</span>}</td>
        {cost && <td>{line.cost === undefined ? '-' : (line.cost / 100).toFixed(2)}</td>}
        {price && <td>{line.unitPrice === undefined ? '-' : (Number(line.quantity) * Number(line.unitPrice)).toFixed(2)}</td>}
        {sale && <td className="dispatch-sheet-payment"><span>{line.paymentStatus === 'paid' ? '已收款' : '未收款'}</span><small>{line.paymentStatus === 'paid' ? line.paymentAccountName || '未选择账户' : line.expectedPaymentDate || document.expectedPaymentDate || '-'}</small></td>}
        <td>{invoice}</td>
        {operation && <td><div className="dispatch-sheet-row-actions">{editPayment && line.paymentStatus === 'paid' && <button type="button" title="修改支付方式" aria-label="修改支付方式" disabled={busy} onClick={() => onPayment(line)}><Pencil size={14} /></button>}{viewInvoice && <button type="button" title="发票明细" aria-label="发票明细" disabled={busy} onClick={() => onInvoice(line)}><Eye size={14} /></button>}{!(editPayment && line.paymentStatus === 'paid') && !viewInvoice && '-'}</div></td>}
      </tr>;
    })}</tbody><tfoot><tr><td colSpan={columns}><div className="dispatch-sheet-totals"><strong>合计</strong><span>数量 <b>{Number(totalQuantity.toFixed(6))}</b></span>{cost && <span>成本金额 <b>¥ {totalCost.toFixed(2)}</b></span>}{price && <span>销售金额 <b>¥ {totalSale.toFixed(2)}</b></span>}</div></td></tr></tfoot></table></ScrollableRecords>
    <div className="dispatch-sheet-notes"><strong>备注</strong><span>{document.note?.trim() || '-'}</span><strong>附件</strong><div>{document.attachments?.length ? <RecordAttachmentLinks attachments={document.attachments} iconOnly /> : '-'}</div></div>
    {hasSources && <details className="dispatch-sheet-sources"><summary>采购来源</summary><PurchaseSourceDetails data={data} lines={document.lines} canCost={cost} /></details>}
    <div className="dispatch-sheet-audit"><span>操作员：{operator(document.updatedBy || document.confirmedBy || document.createdBy)}</span><span>确认人：{operator(document.confirmedBy)}</span><details><summary>操作信息</summary><span>创建人：{operator(document.createdBy)}</span><span>版本：{document.version}</span></details></div>
    <footer className="dispatch-sheet-footer"><div>{document.clientId && document.feeDocId && <button type="button" disabled={busy} onClick={onClient}><Eye size={16} />查看客户费用单</button>}</div><div>{confirmed ? <>{can('inventoryExport') && <button type="button" disabled={busy} onClick={onPrint}><Printer size={16} />打印</button>}{can('inventoryDispatchReverse') && <button type="button" className="dispatch-sheet-danger" disabled={busy} onClick={onReverse}><Undo2 size={16} />撤销</button>}</> : actions}</div></footer>
  </article>;
}
