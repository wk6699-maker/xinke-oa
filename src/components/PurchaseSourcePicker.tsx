/**
 * 出库采购来源：为出库商品行分配可售的采购批次与数量，并提供来源标签与来源明细展示。
 */
import { Plus, Trash2 } from 'lucide-react';
import type { InventoryData, InventoryLine, InventorySourceLot, Product } from '../types/inventory';
import { recordNumber } from '../services/recordNumber';
import './PurchaseSourcePicker.css';

export function purchaseSourceLabel(data: InventoryData, lot?: InventorySourceLot) {
  if (!lot || lot.legacy) return '历史库存（原成本）';
  const document = data.documents.find(item => item.id === lot.documentId);
  const supplier = data.suppliers.find(item => item.id === lot.supplierId)?.name;
  return [document ? recordNumber(document) : lot.documentId, lot.date, supplier || '期初库存'].filter(Boolean).join(' · ');
}

export function PurchaseSourcePicker({ data, line, product, index, canCost, onChange }: {
  data: InventoryData; line: InventoryLine; product: Product; index: number; canCost: boolean;
  onChange: (sources: NonNullable<InventoryLine['purchaseSources']>) => void;
}) {
  const lots = (data.sourceLots || []).filter(lot => lot.productId === line.productId && lot.sellable > 0);
  if (product.serialized) {
    const devices = data.devices.filter(device => line.deviceIds.includes(device.id));
    return <section className="purchase-sources" aria-label={`采购来源 ${index + 1}`}><strong>采购来源</strong>
      {devices.length ? devices.map(device => <div className="purchase-source-device" key={device.id}><span>{device.serial}</span><span>{purchaseSourceLabel(data, data.sourceLots?.find(lot => lot.id === device.sourceLotId))}</span></div>) : <span className="purchase-source-status">待选择设备</span>}
    </section>;
  }
  const automatic = !line.purchaseSources?.length && lots.length === 1;
  const sources = line.purchaseSources?.length ? line.purchaseSources : [{ sourceId: automatic ? lots[0].id : '', quantity: line.quantity }];
  const total = sources.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  return <section className="purchase-sources" aria-label={`采购来源 ${index + 1}`}>
    <header><strong>采购来源</strong><span className={Math.abs(total - Number(line.quantity)) > 0.000001 ? 'purchase-source-error' : 'purchase-source-status'}>已分配 {total} / {line.quantity} {product.unit}</span></header>
    {sources.map((source, row) => {
      const lot = lots.find(item => item.id === source.sourceId);
      const change = (patch: Partial<typeof source>) => onChange(sources.map((item, position) => position === row ? { ...item, ...patch } : item));
      return <div className="purchase-source-row" key={row}>
        <label>入库来源<select aria-label={`入库来源 ${index + 1}-${row + 1}`} required value={source.sourceId} onChange={event => change({ sourceId: event.target.value })}>
          <option value="">请选择采购来源</option>
          {source.sourceId && !lot && <option value={source.sourceId} disabled>原来源已无可售库存</option>}
          {lots.filter(item => item.id === source.sourceId || !sources.some(selected => selected.sourceId === item.id)).map(item => <option key={item.id} value={item.id}>{purchaseSourceLabel(data, item)} · 可售 {item.sellable}{canCost && item.value !== undefined && item.quantity > 0 ? ` · 成本单价 ${(item.value / item.quantity).toFixed(2)}` : ''}</option>)}
        </select></label>
        <label>来源数量<input aria-label={`来源数量 ${index + 1}-${row + 1}`} required type="number" min={10 ** -product.precision} max={lot?.sellable} step={10 ** -product.precision} value={source.quantity} onChange={event => change({ quantity: event.target.value })} /></label>
        <button type="button" title="移除采购来源" aria-label={`移除采购来源 ${index + 1}-${row + 1}`} disabled={sources.length === 1} onClick={() => onChange(sources.filter((_, position) => position !== row))}><Trash2 size={16} /></button>
      </div>;
    })}
    <button type="button" title="增加采购来源" aria-label={`增加采购来源 ${index + 1}`} disabled={sources.length >= lots.length} onClick={() => onChange([...sources, { sourceId: '', quantity: Math.max(0, Number(line.quantity) - total) }])}><Plus size={16} /></button>
  </section>;
}

export function PurchaseSourceDetails({ data, lines, canCost }: { data: InventoryData; lines: InventoryLine[]; canCost: boolean }) {
  if (!lines.some(line => line.sourceAllocations?.length)) return null;
  return <section className="purchase-sources purchase-source-details"><strong>出库采购来源</strong>{lines.flatMap(line => (line.sourceAllocations || []).map((allocation, index) => <div key={`${line.productId}-${index}`}>
    <span>{line.productName || data.products.find(product => product.id === line.productId)?.name}</span>
    <span>{purchaseSourceLabel(data, data.sourceLots?.find(lot => lot.id === allocation.sourceId))}</span>
    <span>{allocation.deviceId ? data.devices.find(device => device.id === allocation.deviceId)?.serial : `${allocation.qty / 1000} ${data.products.find(product => product.id === line.productId)?.unit || ''}`}</span>
    {canCost && allocation.value !== undefined && <span>成本 {(allocation.value / 100).toFixed(2)}</span>}
  </div>))}</section>;
}
