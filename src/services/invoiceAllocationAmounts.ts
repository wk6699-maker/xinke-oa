/**
 * 票 39：修改「发票总金额」时，已勾选业务来源的「分配金额」按当前分配比例自动重算。
 * 纯函数，金额一律用最小单位（分）计算：逐项不超过各自的可登记金额，封顶后把剩余额度按比例让给其它来源。
 */
import { invoiceMinorUnits } from '../../shared/invoice-model.mjs';

export type InvoiceAllocationAmountInput = { key: string; amountMinor: number; maxMinor: number };

/** 把输入框里的元金额转成分；空值或格式不对返回 null（调用方保持分配金额不变）。 */
export function invoiceAllocationAmountMinor(value: string): number | null {
  try {
    return invoiceMinorUnits(value);
  } catch {
    return null;
  }
}

/**
 * 按当前分配金额的比例把 totalMinor 分摊到各行，返回每行的新分配金额（分）。
 * totalMinor 无效、非正或没有已选行时返回 null；所有行的当前金额都为 0 时改按可登记金额的比例分摊。
 */
export function followInvoiceTotalAmount(totalMinor: number, rows: InvoiceAllocationAmountInput[]): Record<string, number> | null {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0 || !rows.length) return null;
  const result: Record<string, number> = {};
  let remaining = totalMinor;
  let active = rows
    .filter(row => Number.isSafeInteger(row.maxMinor) && row.maxMinor > 0)
    .map(row => ({ key: row.key, cap: row.maxMinor, weight: Math.min(Math.max(0, Number.isSafeInteger(row.amountMinor) ? row.amountMinor : 0), row.maxMinor) }));
  while (active.length && remaining > 0) {
    const weighted = active.some(row => row.weight > 0);
    const weights = active.map(row => (weighted ? row.weight : row.cap));
    const weightSum = weights.reduce((sum, value) => sum + value, 0);
    const capped = active.filter((row, index) => remaining * weights[index] > row.cap * weightSum);
    if (capped.length) {
      for (const row of capped) { result[row.key] = row.cap; remaining -= row.cap; }
      active = active.filter(row => !capped.includes(row));
      continue;
    }
    const floors = active.map((_, index) => Math.floor((remaining * weights[index]) / weightSum));
    let leftover = remaining - floors.reduce((sum, value) => sum + value, 0);
    const order = active
      .map((_, index) => ({ index, fraction: (remaining * weights[index]) % weightSum }))
      .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
    for (const { index } of order) {
      if (leftover <= 0) break;
      if (floors[index] < active[index].cap) { floors[index] += 1; leftover -= 1; }
    }
    active.forEach((row, index) => { result[row.key] = floors[index]; });
    remaining = 0;
  }
  for (const row of rows) if (result[row.key] === undefined) result[row.key] = 0;
  return result;
}
