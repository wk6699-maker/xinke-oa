/**
 * 期初库存导入：下载模板、读取商品期初数据并校验，确认后导入为期初库存草稿。
 */
import { useRef, useState } from 'react';
import { Check, Download, Upload } from 'lucide-react';
import { ScrollableRecords } from './Common';
import { downloadOpeningTemplate, openingImportPlan, readOpeningWorkbook, type OpeningRow } from '../services/openingImport';
import type { InventoryData, InventoryLine } from '../types/inventory';

export function OpeningImport({ data, busy, onImport }: { data: InventoryData; busy: boolean; onImport: (date: string, note: string, lines: InventoryLine[]) => Promise<unknown> }) {
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<OpeningRow[]>([]);
  const [date, setDate] = useState(new Date().toLocaleDateString('sv-SE'));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const plan = openingImportPlan(rows, data);
  const disabled = busy || reading;
  async function read(file: File) {
    setReading(true); setError(''); setRows([]);
    try { setRows(await readOpeningWorkbook(file)); }
    catch (cause) { setError((cause as Error).message); }
    finally { setReading(false); }
  }
  return <>
    <div className="inventory-fields"><label>日期<input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label><label>备注<input value={note} onChange={event => setNote(event.target.value)} /></label></div>
    <div className="inventory-commands"><button disabled={disabled} onClick={async () => { setReading(true); setError(''); try { await downloadOpeningTemplate(data); } catch { setError('模板下载失败'); } finally { setReading(false); } }}><Download size={16} />下载模板</button><button disabled={disabled} onClick={() => input.current?.click()}><Upload size={16} />选择Excel文件</button><input ref={input} hidden type="file" accept=".xlsx" aria-label="期初库存Excel文件" disabled={disabled} onChange={event => { const file = event.target.files?.[0]; if (file) void read(file); event.target.value = ''; }} /></div>
    {error && <p role="alert">{error}</p>}
    {reading && <p role="status">正在处理文件...</p>}
    {!!plan.length && <><p role="status">共 {plan.length} 种商品，错误 {plan.filter(row => row.issues.length).length} 行</p><ScrollableRecords className="inventory-table-wrap inventory-import-preview"><table><thead><tr><th>行号</th><th>商品编号</th><th>商品名称</th><th>型号</th><th>数量</th>{data.permissions.includes('inventoryCost') && <th>单位成本</th>}<th>序列号</th><th>检查结果</th></tr></thead><tbody>{plan.map(row => <tr key={row.row}><td>{row.row}</td><td>{row.code}</td><td>{row.product?.name || '-'}</td><td>{row.product?.specification || '-'}</td><td>{row.quantity}</td>{data.permissions.includes('inventoryCost') && <td>{row.unitPrice}</td>}<td>{row.line.serials.map(item => item.serial).join('、') || '-'}</td><td className={row.issues.length ? 'inventory-import-error' : ''}>{row.issues.join('；') || '可导入'}</td></tr>)}</tbody></table></ScrollableRecords></>}
    <footer className="inventory-import-actions"><button disabled={disabled || !date || !plan.length || plan.some(row => row.issues.length)} onClick={() => void onImport(date, note, plan.map(row => row.line))}><Check size={16} />导入为期初草稿</button></footer>
  </>;
}
