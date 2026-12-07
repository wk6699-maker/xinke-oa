/**
 * 期初库存导入：逐行校验商品、数量、成本与序列号生成导入计划，并读写 .xlsx 导入模板。
 */
import type { InventoryData, InventoryLine } from '../types/inventory';

export const openingHeaders = ['商品编号', '数量', '单位成本', '序列号'];
export type OpeningRow = { row: number; code: string; quantity: string; unitPrice: string; serials: string };

export function openingImportPlan(rows: OpeningRow[], data: Pick<InventoryData, 'products' | 'movements' | 'devices' | 'documents' | 'permissions'>) {
  const products = new Set<string>();
  const serials = new Set(data.devices.map(item => item.serial));
  return rows.map(row => {
    const issues: string[] = [];
    const matches = data.products.filter(item => item.code === row.code);
    const product = matches.length === 1 ? matches[0] : undefined;
    const quantity = Number(row.quantity);
    const unitPrice = Number(row.unitPrice);
    const entries = row.serials.split(/[,，;；\r\n]+/).map(value => value.trim()).filter(Boolean);
    if (!product) issues.push('商品编号不存在或不唯一');
    if (product) {
      if (!product.enabled) issues.push('商品已停用');
      if (products.has(product.id)) issues.push('商品重复，请合并到一行');
      products.add(product.id);
      if (data.movements.some(item => item.productId === product.id)) issues.push('商品已有流水，不能重复期初建账');
      if (data.documents.some(doc => doc.kind === 'opening' && doc.status === 'draft' && doc.lines.some(line => line.productId === product.id))) issues.push('商品已有期初草稿');
      if (!/^\d+(\.\d+)?$/.test(row.quantity) || !Number.isFinite(quantity) || quantity <= 0 || (row.quantity.split('.')[1]?.length || 0) > product.precision) issues.push('数量无效或超过商品数量精度');
      if (product.serialized && (!Number.isInteger(quantity) || entries.length !== quantity)) issues.push('序列号数量必须等于整数库存数量');
      if (!product.serialized && entries.length) issues.push('商品未启用序列号管理');
    }
    if (!/^\d+(\.\d{1,2})?$/.test(row.unitPrice) || !Number.isFinite(unitPrice)) issues.push('单位成本须为非负金额，最多两位小数');
    if (!data.permissions.includes('inventoryCost') && row.unitPrice !== '' && unitPrice !== 0) issues.push('无成本价格权限，请将单位成本填写为0，保存时采用商品默认采购价');
    entries.forEach(serial => { if (serials.has(serial)) issues.push(`序列号重复：${serial}`); serials.add(serial); });
    const line: InventoryLine = { productId: product?.id || '', quantity: row.quantity, unitPrice: row.unitPrice, serials: entries.map(serial => ({ serial, mac: '' })), deviceIds: [] };
    return { ...row, product, issues, line };
  });
}

export async function readOpeningWorkbook(file: File): Promise<OpeningRow[]> {
  if (!/\.xlsx$/i.test(file.name) || file.size > 5 * 1024 * 1024) throw new Error('请选择不超过5MB的.xlsx文件');
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.getWorksheet('期初库存') || workbook.worksheets[0];
  if (!sheet || openingHeaders.some((header, index) => sheet.getRow(1).getCell(index + 1).text.trim() !== header)) throw new Error('表头不匹配，请使用期初库存导入模板');
  const rows: OpeningRow[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const values = openingHeaders.map((_, column) => {
      const cell = row.getCell(column + 1);
      if (cell.value !== null && !['string', 'number'].includes(typeof cell.value)) throw new Error(`第${index}行请填写实际值，不能使用公式或特殊单元格`);
      return cell.text.trim();
    });
    if (!values.some(Boolean)) return;
    rows.push({ row: index, code: values[0], quantity: values[1], unitPrice: values[2], serials: values[3] });
    if (rows.length > 100) throw new Error('每次最多导入100种商品');
  });
  if (!rows.length) throw new Error('文件中没有期初库存数据');
  return rows;
}

export async function downloadOpeningTemplate(data: InventoryData) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('期初库存');
  sheet.columns = openingHeaders.map(header => ({ header, width: 26 }));
  sheet.getRow(1).font = { bold: true };
  sheet.getColumn(1).numFmt = '@';
  sheet.getColumn(4).numFmt = '@';
  const products = workbook.addWorksheet('商品参考');
  products.columns = ['商品编号', '商品名称', '型号', '单位', '序列号管理'].map(header => ({ header, width: 24 }));
  products.getColumn(1).numFmt = '@';
  data.products.filter(item => item.enabled).forEach(item => products.addRow([item.code, item.name, item.specification, item.unit, item.serialized ? '是' : '否']));
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(buffer)]));
  const link = document.createElement('a');
  link.href = url; link.download = '期初库存导入模板.xlsx'; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
