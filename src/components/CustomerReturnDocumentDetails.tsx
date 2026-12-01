/**
 * 客户退货单详情：展示退货单的商品、成本合计、采购来源与序列号，并提供关联客户费用单和撤销退货的操作。
 */
import { Eye, Undo2 } from 'lucide-react';
import type { InventoryData, InventoryDocument } from '../types/inventory';
import { recordNumber } from '../services/recordNumber';
import { ScrollableRecords } from './Common';
import { RecordAttachmentLinks } from './ModulePages';
import { PurchaseSourceDetails } from './PurchaseSourcePicker';
import './DispatchDocumentDetails.css';

export function CustomerReturnDocumentDetails({ document, data, can, busy, operator, onSource, onClient, onReverse, actions }: {
  document: InventoryDocument; data: InventoryData; can: (key: string) => boolean; busy: boolean;
  operator: (id?: string) => string; onSource: () => void; onClient: () => void; onReverse: () => void; actions?: React.ReactNode;
}) {
  const confirmed = document.status === 'confirmed';
  const cost = can('inventoryCost');
  const status = ({ draft: '草稿', confirmed: '已确认', reversed: '已撤销', cancelled: '已取消' } as Record<string, string>)[document.status] || document.status;
  const quantity = document.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  const totalCost = document.lines.reduce((sum, line) => sum + (line.cost || 0), 0) / 100;
  const hasSources = document.lines.some(line => line.sourceAllocations?.length);
  const serialLines = document.lines.filter(line => line.serials?.length);
  return <article className="dispatch-sheet">
    <div className="dispatch-sheet-heading"><h2>客户退货单</h2><span className={`dispatch-sheet-status ${confirmed ? 'is-confirmed' : ''}`}>{status}</span></div>
    <dl className="dispatch-sheet-meta">
      <div><dt>客户名称</dt><dd>{data.clients.find(client => client.id === document.clientId)?.company?.trim() || '-'}</dd></div>
      <div><dt>退货日期</dt><dd>{document.date || '-'}</dd></div>
      <div><dt>单据编号</dt><dd>{recordNumber(document)}</dd></div>
      <div><dt>业务经理</dt><dd>{document.employee || '-'}</dd></div>
      <div><dt>退回库存</dt><dd>{document.bucket === 'sellable' ? '可售' : document.bucket === 'pending' ? '待处理' : '-'}</dd></div>
    </dl>
    <ScrollableRecords className="inventory-table-wrap dispatch-sheet-table"><table><thead><tr><th>序号</th><th>商品名称</th><th>型号</th><th>数量</th>{cost && <th>成本金额</th>}</tr></thead><tbody>{document.lines.map((line, index) => {
      const product = data.products.find(item => item.id === line.productId);
      return <tr key={line.id || index}><td>{index + 1}</td><td>{line.productName || product?.name || '-'}</td><td>{product?.specification || '-'}</td><td className="dispatch-sheet-quantity">{line.quantity}{product?.unit && <span> {product.unit}</span>}</td>{cost && <td>{line.cost === undefined ? '-' : (line.cost / 100).toFixed(2)}</td>}</tr>;
    })}</tbody><tfoot><tr><td colSpan={cost ? 5 : 4}><div className="dispatch-sheet-totals"><strong>合计</strong><span>数量 <b>{Number(quantity.toFixed(6))}</b></span>{cost && <span>成本金额 <b>¥ {totalCost.toFixed(2)}</b></span>}</div></td></tr></tfoot></table></ScrollableRecords>
    <div className="dispatch-sheet-notes"><strong>备注</strong><span>{document.note?.trim() || '-'}</span><strong>附件</strong><div>{document.attachments?.length ? <RecordAttachmentLinks attachments={document.attachments} iconOnly /> : '-'}</div></div>
    {hasSources && <details className="dispatch-sheet-sources"><summary>采购来源</summary><PurchaseSourceDetails data={data} lines={document.lines} canCost={cost} /></details>}
    {!!serialLines.length && <details className="dispatch-sheet-sources"><summary>序列号 / MAC</summary>{serialLines.map((line, index) => <p key={line.id || index}>{line.productName || data.products.find(item => item.id === line.productId)?.name || '-'}：{line.serials.map(serial => serial.serial + (serial.mac ? ` / ${serial.mac}` : '')).join(', ')}</p>)}</details>}
    <div className="dispatch-sheet-audit"><span>操作员：{operator(document.updatedBy || document.confirmedBy || document.createdBy)}</span><span>确认人：{operator(document.confirmedBy)}</span><details><summary>操作信息</summary><span>创建人：{operator(document.createdBy)}</span><span>版本：{document.version}</span></details></div>
    <footer className="dispatch-sheet-footer"><div>{document.sourceId && <button type="button" disabled={busy} onClick={onSource}><Eye size={16} />原出库单</button>}{document.clientId && document.feeDocId && <button type="button" disabled={busy} onClick={onClient}><Eye size={16} />查看客户费用单</button>}</div><div>{confirmed ? can('inventoryCustomerReturnReverse') && <button type="button" className="dispatch-sheet-danger" disabled={busy} onClick={onReverse}><Undo2 size={16} />撤销</button> : actions}</div></footer>
  </article>;
}
