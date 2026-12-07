export const productImportColumns = [
  ['category', '分类'], ['name', '商品名称'], ['specification', '型号'], ['unit', '单位'],
  ['purchasePrice', '采购价'], ['wholesalePrice', '批发价'], ['salePrice', '销售价'],
  ['warning', '库存预警'], ['serialized', '启用序列号'],
  ['code', '商品编号'],
];

export function productImportPlan(rows, products, categories, permissions) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw new Error('每次导入需要1至500行商品');
  const key = item => JSON.stringify([item.category, item.name, item.specification || ''].map(value => String(value || '').trim().toLocaleLowerCase()));
  const seen = new Set(products.map(key));
  const codes = new Set(products.map(item => String(item.code || '').trim().toLowerCase()).filter(Boolean));
  const categoryNames = new Set(categories.map(item => item.name));
  const newCategories = new Set();
  const result = rows.map((row, index) => {
    const errors = [];
    const warnings = [];
    const product = {};
    const code = String(row?.code ?? '').trim();
    if (code) {
      if (codes.has(code.toLowerCase())) errors.push(`重复编号：${code}`);
      codes.add(code.toLowerCase());
    }
    for (const field of ['category', 'name', 'specification', 'unit']) {
      product[field] = String(row?.[field] ?? '').trim();
      if (product[field].length > 500) errors.push(`${field === 'specification' ? '型号' : productImportColumns.find(([key]) => key === field)[1]}不能超过500字`);
    }
    product.unit ||= '台';
    if (!product.category) errors.push('分类不能为空');
    if (!product.name) errors.push('商品名称不能为空');
    if (!product.specification) errors.push('缺少型号');
    if (product.category && !categoryNames.has(product.category)) warnings.push(`分类不存在：${product.category}，需确认创建新分类`);
    const serial = String(row?.serialized ?? '').trim();
    if (!['', '否', '是', '0', '1', 'false', 'true'].includes(serial)) errors.push('启用序列号请填写是或否');
    product.serialized = ['是', '1', 'true'].includes(serial);
    product.precision = product.serialized || ['台', '个'].includes(product.unit) ? 0 : 3;
    for (const field of ['purchasePrice', 'wholesalePrice', 'salePrice', 'warning']) {
      const value = String(row?.[field] ?? '').trim() || '0';
      const digits = field === 'warning' ? product.precision : 2;
      const valid = new RegExp(`^\\d+(?:\\.\\d{1,${digits || 1}})?$`).test(value) && !(digits === 0 && value.includes('.')) && Number(value) * 10 ** digits <= 100000000000000;
      if (!valid) errors.push(`${productImportColumns.find(([key]) => key === field)[1]}须为非负数，最多${digits}位小数，且不能超过允许范围`);
      product[field] = valid ? Number(value) : 0;
      if (valid && Number(value) !== 0 && field === 'purchasePrice' && !permissions.includes('inventoryCost')) errors.push('无采购价权限');
      if (valid && Number(value) !== 0 && ['wholesalePrice', 'salePrice'].includes(field) && !permissions.includes('inventorySaleEdit')) errors.push('无销售价格修改权限');
    }
    product.enabled = true;
    const duplicate = seen.has(key(product));
    if (!errors.length) {
      seen.add(key(product));
      if (!duplicate && !categoryNames.has(product.category)) newCategories.add(product.category);
    }
    return { rowNumber: Number.isInteger(row?.rowNumber) && row.rowNumber >= 2 ? row.rowNumber : index + 2, code, product, status: errors.length ? 'error' : duplicate ? 'duplicate' : 'new', errors, warnings };
  });
  return { rows: result, newCategories: [...newCategories], added: result.filter(row => row.status === 'new').length, skipped: result.filter(row => row.status === 'duplicate').length, errors: result.filter(row => row.status === 'error').length };
}
