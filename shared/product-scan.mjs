export function matchScannedProducts(value, products, devices) {
  const code = String(value || '').trim();
  if (!code) return [];
  const ids = new Set(devices.filter(item => item.serial === code || item.mac === code).map(item => item.productId));
  return products.filter(item => ids.has(item.id) || item.code === code || item.specification === code || item.scanSerials?.includes(code));
}
