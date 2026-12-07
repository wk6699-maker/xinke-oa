/**
 * 出库模式：独立商品销售与关联费用出库的显示标签及搜索关键词。
 */
export function dispatchModeLabel(mode?: string) {
  return mode === 'sale' ? '独立商品销售' : '关联费用出库';
}

export function dispatchModeKeywords(mode?: string) {
  return `${dispatchModeLabel(mode)} ${mode === 'sale' ? '独立销售 商品销售' : '关联费用单据 关联费用单出库'}`;
}
