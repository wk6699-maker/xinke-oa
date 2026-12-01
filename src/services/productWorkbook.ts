/**
 * 商品工作簿：生成带分类下拉与数值校验的商品导入模板，读取并按表头解析 .xlsx。
 */
import { productImportColumns, type ProductImportRow } from '../../shared/product-import.mjs';

export async function downloadProductTemplate(categories: { name: string }[]) {
  const { default: ExcelJS } = await import('exceljs');
  const { Workbook } = ExcelJS;
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('商品');
  sheet.columns = productImportColumns.map(([key, header]) => ({ key, header, width: ['name', 'specification'].includes(key) ? 26 : 18 }));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = 'A1:J1';
  sheet.getColumn(10).numFmt = '@';
  sheet.getColumn(3).numFmt = '@';
  for (const column of [5, 6, 7]) sheet.getColumn(column).numFmt = '0.00';
  for (let index = 2; index <= 501; index++) {
    sheet.getCell(index, 9).dataValidation = { type: 'list', allowBlank: true, formulae: ['"是,否"'] };
  }
  const categorySheet = workbook.addWorksheet('分类列表');
  categorySheet.columns = [{ header: '分类', key: 'name', width: 30 }];
  categories.forEach(category => categorySheet.addRow({ name: category.name }));
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '商品导入模板.xlsx';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readProductWorkbook(file: File): Promise<ProductImportRow[]> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('请选择.xlsx格式的Excel文件');
  if (file.size > 5 * 1024 * 1024) throw new Error('文件不能超过5MB');
  const { default: ExcelJS } = await import('exceljs');
  const { Workbook } = ExcelJS;
  const workbook = new Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.getWorksheet('商品') || workbook.worksheets[0];
  if (!sheet) throw new Error('文件中没有商品工作表');
  const headers = new Map<number, typeof productImportColumns[number][0]>();
  sheet.getRow(1).eachCell((cell, column) => {
    const header = cell.text.trim();
    const match = productImportColumns.find(([, label]) => label === header);
    if (!match) throw new Error(`无法识别表头“${header}”，请使用商品导入模板`);
    if ([...headers.values()].includes(match[0])) throw new Error(`表头“${header}”重复`);
    headers.set(column, match[0]);
  });
  if (!['category', 'name'].every(key => [...headers.values()].includes(key as 'category' | 'name'))) throw new Error('缺少分类或商品名称表头');
  const rows: ProductImportRow[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values: ProductImportRow = { rowNumber };
    let hasValue = false;
    row.eachCell((cell, column) => {
      const value = cell.value;
      if (value === null || value === undefined || value === '') return;
      hasValue = true;
      const key = headers.get(column);
      if (!key) throw new Error(`第${rowNumber}行有无表头的数据`);
      if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`第${rowNumber}行${productImportColumns.find(([field]) => field === key)?.[1]}请填写实际值，不能使用公式或特殊单元格`);
      values[key] = value as string | number | boolean;
    });
    if (hasValue) rows.push(values);
    if (rows.length > 500) throw new Error('每次最多导入500行商品');
  });
  if (!rows.length) throw new Error('文件中没有商品数据');
  return rows;
}
