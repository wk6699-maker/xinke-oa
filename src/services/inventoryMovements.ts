/**
 * 库存流水展示：按流水定位商品、单据、往来方与序列号，拼出详情与搜索关键词。
 */
import type { InventoryData } from '../types/inventory';

export function movementDetails(data: InventoryData, movement: InventoryData['movements'][number]) {
  const product = data.products.find(item => item.id === movement.productId);
  const document = data.documents.find(item => item.id === movement.documentId);
  const party = document?.supplierName || data.suppliers.find(item => item.id === document?.supplierId)?.name
    || data.clients.find(item => item.id === document?.clientId)?.company || '-';
  const lines = document?.lines.filter(line => line.productId === movement.productId) || [];
  const deviceIds = new Set(lines.flatMap(line => line.deviceIds));
  const serials = [...new Set([
    ...lines.flatMap(line => line.serials.flatMap(item => [item.serial, item.mac])),
    ...data.devices.filter(device => deviceIds.has(device.id)).flatMap(device => [device.serial, device.mac]),
  ].filter(Boolean))];
  return { product, document, party, serials,
    date: new Date(movement.createdAt).toLocaleDateString('sv-SE'),
    keywords: [movement.documentId, product?.name, product?.specification, party, ...serials].join(' ').toLocaleLowerCase(),
  };
}

export function signedMovement(value: number, money = false) {
  return `${value > 0 ? '+' : ''}${money ? value.toFixed(2) : value}`;
}
