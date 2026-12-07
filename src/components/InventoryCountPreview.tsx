/**
 * 库存盘点差异预览：逐商品对比账面与实盘数量，汇总盘盈盘亏，供盘点确认前核对。
 */
import type { InventoryData, InventoryLine } from '../types/inventory';
import { ScrollableRecords } from './Common';

export function InventoryCountPreview({ data, lines, editing = false }: { data: InventoryData; lines: InventoryLine[]; editing?: boolean }) {
  let gain = 0, loss = 0;
  const rows = lines.flatMap((line, index) => {
    const balance = data.balances.find(item => item.productId === line.productId);
    return (['sellable', 'pending'] as const).map(bucket => {
      const raw = editing ? line[bucket] : (bucket === 'sellable' ? line.countedSellable : line.countedPending);
      const actual = raw === '' || raw === undefined ? undefined : Number(raw) / (editing ? 1 : 1000);
      const book = balance?.[bucket] || 0;
      const difference = actual === undefined ? undefined : Number((actual - book).toFixed(3));
      if (difference !== undefined) { gain += Math.max(0, difference); loss += Math.max(0, -difference); }
      return <tr key={`${index}-${bucket}`}><td>{data.products.find(item => item.id === line.productId)?.name || line.productName}</td><td>{bucket === 'sellable' ? '可售' : '待处理'}</td><td>{book}</td><td>{actual ?? '未填写'}</td><td>{difference === undefined ? '—' : difference > 0 ? `+${difference}` : difference}</td></tr>;
    });
  });
  return <section aria-label="盘点差异预览"><ScrollableRecords className="inventory-table-wrap"><table><thead><tr><th>商品</th><th>库存状态</th><th>当前账面数量</th><th>实盘数量</th><th>差异数量</th></tr></thead><tbody>{rows}</tbody></table></ScrollableRecords><p>盘盈 {Number(gain.toFixed(3))} · 盘亏 {Number(loss.toFixed(3))}</p></section>;
}
