/**
 * 商品扫码识别：输入设备序列号、商品编号或型号匹配已有商品，未命中时转为新建商品。
 */
import { useState } from 'react';
import { ScanLine } from 'lucide-react';
import type { InventoryData, Product } from '../types/inventory';
import { matchScannedProducts } from '../../shared/product-scan.mjs';

export function ProductScan({ data, onExisting, onNew }: { data: InventoryData; onExisting: (product: Product) => void; onNew: (serial: string) => void }) {
  const [value, setValue] = useState('');
  const [matches, setMatches] = useState<Product[] | null>(null);
  const [scanned, setScanned] = useState('');
  return <form onSubmit={event => {
    event.preventDefault();
    const serial = value.trim();
    if (!serial) return;
    setScanned(serial);
    setMatches(matchScannedProducts(serial, data.products, data.devices));
  }}>
    <div className="inventory-fields"><label>设备序列号 / 商品编号 / 型号<input autoFocus required maxLength={500} value={value} onChange={event => { setValue(event.target.value); setMatches(null); }} /></label></div>
    <footer><button type="submit"><ScanLine size={16} />识别</button></footer>
    {matches?.length === 0 && <><p role="status">未找到对应商品，请补充商品名称、型号和分类。</p><footer><button type="button" onClick={() => onNew(scanned)}>新建商品</button></footer></>}
    {matches && matches.length > 0 && <><p role="status">找到 {matches.length} 个已有商品，请确认。</p><div className="inventory-device-options">{matches.map(item => <button type="button" key={item.id} onClick={() => onExisting(item)}>{item.name} · {item.specification || item.code}{item.enabled ? '' : '（已停用）'}</button>)}</div></>}
  </form>;
}
