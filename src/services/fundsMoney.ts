/**
 * 资金金额换算：安全整数「分」与两位小数字符串互转，用 BigInt 避免浮点误差。
 */
export function fundsMinorToDecimal(minor: number): string {
  if (!Number.isSafeInteger(minor)) throw new Error('金额须为安全整数分');
  const value = BigInt(minor);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

export function fundsDecimalToMinor(input: string): number {
  const text = input.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) throw new Error('金额须为最多两位小数的金额');
  const [whole, decimal = ''] = text.replace(/^-/, '').split('.');
  const minor = (BigInt(whole) * 100n + BigInt(decimal.padEnd(2, '0'))) * (text.startsWith('-') ? -1n : 1n);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < BigInt(Number.MIN_SAFE_INTEGER)) throw new Error('金额超出安全金额范围');
  return Number(minor);
}
