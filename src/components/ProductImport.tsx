/**
 * 商品批量导入：下载模板、读取商品数据并校验重复与必填项，支持勾选自动创建分类后确认导入。
 */
import { useRef, useState } from 'react';
import { Check, Download, Upload } from 'lucide-react';
import { ScrollableRecords } from './Common';
import { productImportPlan, type ProductImportRow } from '../../shared/product-import.mjs';
import type { Product, ProductCategory } from '../types/inventory';
import { downloadProductTemplate, readProductWorkbook } from '../services/productWorkbook';

export function ProductImport({ products, categories, permissions, busy, onImport }: {
  products: Product[]; categories: ProductCategory[]; permissions: string[]; busy: boolean;
  onImport: (rows: ProductImportRow[], createCategories: boolean) => Promise<{ added: number; skipped: number } | null>;
}) {
  const [rows, setRows] = useState<ProductImportRow[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [createCategories, setCreateCategories] = useState(false);
  const [result, setResult] = useState<{ added: number; skipped: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const plan = rows.length ? productImportPlan(rows, products, categories, permissions) : null;
  const disabled = busy || reading;
  async function read(file: File) {
    setReading(true); setError(''); setRows([]); setResult(null); setCreateCategories(false);
    try { setRows(await readProductWorkbook(file)); }
    catch (cause) { setError((cause as Error).message); }
    finally { setReading(false); }
  }
  return <>
    <div className="inventory-commands">
      <button disabled={disabled} onClick={async () => { setReading(true); setError(''); try { await downloadProductTemplate(categories); } catch { setError('模板下载失败，请重试'); } finally { setReading(false); } }}><Download size={16} />下载模板</button>
      <button disabled={disabled} onClick={() => input.current?.click()}><Upload size={16} />选择Excel文件</button>
      <input ref={input} aria-label="商品Excel文件" type="file" accept=".xlsx" hidden disabled={disabled} onChange={event => { const file = event.target.files?.[0]; if (file) void read(file); event.target.value = ''; }} />
    </div>
    {reading && <p role="status">正在处理文件…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <p role="status">导入完成：新增 {result.added} 个，跳过重复 {result.skipped} 个。</p>}
    {plan && !result && <>
      <p role="status">新增 {plan.added} 个 · 重复 {plan.skipped} 个 · 错误 {plan.errors} 行</p>
      <ul className="inventory-import-issues" aria-label="导入检查问题">{plan.rows.filter(row => row.errors.length || row.warnings.length).map(row => <li key={row.rowNumber} className={row.errors.length ? 'inventory-import-error' : undefined}>第{row.rowNumber}行{row.code ? `（编号 ${row.code}）` : ''}：{[...row.errors, ...row.warnings].join('；')}</li>)}</ul>
      {plan.newCategories.length > 0 && <label className="inventory-check"><input type="checkbox" checked={createCategories} disabled={disabled} onChange={event => setCreateCategories(event.target.checked)} />创建新分类：{plan.newCategories.join('、')}</label>}
      <ScrollableRecords className="inventory-table-wrap inventory-import-preview"><table><thead><tr><th>行号</th><th>分类</th><th>商品名称</th><th>型号</th><th>单位</th>{permissions.includes('inventoryCost') && <th>采购价</th>}{permissions.includes('inventorySaleEdit') && <><th>批发价</th><th>销售价</th></>}<th>库存预警</th><th>序列号</th><th>检查结果</th></tr></thead><tbody>{plan.rows.map(row => <tr key={row.rowNumber}><td>{row.rowNumber}</td><td>{row.product.category}</td><td>{row.product.name}</td><td>{row.product.specification}</td><td>{row.product.unit}</td>{permissions.includes('inventoryCost') && <td>{row.product.purchasePrice.toFixed(2)}</td>}{permissions.includes('inventorySaleEdit') && <><td>{row.product.wholesalePrice.toFixed(2)}</td><td>{row.product.salePrice.toFixed(2)}</td></>}<td>{row.product.warning}</td><td>{row.product.serialized ? '是' : '否'}</td><td className={row.status === 'error' ? 'inventory-import-error' : ''}>{row.errors.length ? row.errors.join('；') : row.status === 'duplicate' ? '重复，跳过' : '待新增'}</td></tr>)}</tbody></table></ScrollableRecords>
      <footer className="inventory-import-actions"><button disabled={disabled || plan.errors > 0 || !plan.added || (plan.newCategories.length > 0 && !createCategories)} onClick={async () => { const saved = await onImport(rows, createCategories); if (saved) setResult(saved); }}><Check size={16} />确认导入</button></footer>
    </>}
  </>;
}
