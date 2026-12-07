/**
 * 库存行搜索：预建商品与设备索引，为每行合并商品名、型号、序列号与 MAC 搜索关键词。
 */
import type { InventoryData, InventoryLine, Product } from '../types/inventory';

type SearchProduct = Pick<Product, 'id' | 'name' | 'specification'>;
type SearchDevice = Pick<InventoryData['devices'][number], 'id' | 'serial' | 'mac'>;
type SearchLine = Pick<InventoryLine, 'productId' | 'productName' | 'deviceIds' | 'serials'>;

export function createInventoryLineKeywords(products: readonly SearchProduct[], devices: readonly SearchDevice[]) {
  const productsById = new Map<string, SearchProduct>();
  for (const product of products) {
    if (!productsById.has(product.id)) productsById.set(product.id, product);
  }
  const devicesById = new Map<string, { device: SearchDevice; order: number }[]>();
  devices.forEach((device, order) => {
    const entries = devicesById.get(device.id) || [];
    entries.push({ device, order });
    devicesById.set(device.id, entries);
  });

  return (lines: readonly SearchLine[]) => lines.flatMap(line => {
    const product = productsById.get(line.productId);
    // Preserve dataset order and filter semantics, even when IDs are repeated.
    const selected = [...new Set(line.deviceIds)].flatMap(id => devicesById.get(id) || [])
      .sort((a, b) => a.order - b.order);
    return [line.productName, product?.name, product?.specification,
      ...line.serials.flatMap(serial => [serial.serial, serial.mac]),
      ...selected.flatMap(({ device }) => [device.serial, device.mac])];
  });
}
