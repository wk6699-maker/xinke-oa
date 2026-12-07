/**
 * 退货冲抵明细：列出退货与采购单据间的冲抵日期、关联单据、金额与操作员。
 */
import type { InventoryDocument } from '../types/inventory';
import { ScrollableRecords } from './Common';

export function SupplierOffsetRecords({ document, operator }: { document?: InventoryDocument; operator: (id?: string) => string }) {
  if (!document?.supplierOffsets?.length) return null;
  return <section aria-label="退货冲抵明细"><h4>退货冲抵明细</h4>
    <ScrollableRecords className="inventory-table-wrap"><table><thead><tr><th>日期</th><th>关联单据</th><th>冲抵金额</th><th>操作员</th></tr></thead>
      <tbody>{document.supplierOffsets.map(item => <tr key={item.id}><td>{item.date}</td><td>{document.kind === 'purchase' ? item.returnId : item.purchaseId}</td><td>{item.amount.toFixed(2)}</td><td>{operator(item.createdBy)}</td></tr>)}</tbody>
    </table></ScrollableRecords>
  </section>;
}
