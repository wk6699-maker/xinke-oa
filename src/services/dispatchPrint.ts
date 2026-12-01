/**
 * 出库单打印：生成分页的 A4 打印 HTML（金额大写、序列号按行拆分）并打开打印预览窗口。
 */
import type { InventoryData, InventoryDocument } from '../types/inventory';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const money = (cents: number) => (cents / 100).toFixed(2);

export function amountInWords(cents: number) {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents >= 1e14) return '-';
  const digits = '零壹贰叁肆伍陆柒捌玖';
  const integer = Math.floor(cents / 100);
  const group = (value: number) => String(value).split('').map((digit, index, all) => Number(digit) ? digits[Number(digit)] + ['', '拾', '佰', '仟'][all.length - index - 1] : '零').join('').replace(/零+/g, '零').replace(/零$/, '');
  let whole = '';
  let remaining = integer;
  let previous = 0;
  for (let index = 0; remaining > 0; index++, remaining = Math.floor(remaining / 10000)) {
    const current = remaining % 10000;
    if (current) whole = group(current) + ['', '万', '亿'][index] + (whole && (previous < 1000 || remaining % 10000 === 0) ? '零' : '') + whole;
    previous = current;
  }
  const jiao = Math.floor(cents % 100 / 10);
  const fen = cents % 10;
  return (whole || '零') + '元' + (jiao ? digits[jiao] + '角' : fen && integer ? '零' : '') + (fen ? digits[fen] + '分' : jiao ? '' : '整');
}

export function dispatchPrintHtml(doc: InventoryDocument, data: InventoryData, operator: string, showPrices: boolean, printedAt = new Date()) {
  if (doc.kind !== 'dispatch' || doc.status !== 'confirmed') throw new Error('仅已确认的商品出库单可以打印');
  const priced = doc.mode === 'sale' && showPrices;
  const lines = doc.lines.map(line => {
    const product = data.products.find(item => item.id === line.productId);
    const missing = line.unitPrice === undefined || String(line.unitPrice).trim() === '';
    const price = Number(line.unitPrice);
    const amount = !missing && Number.isFinite(price) ? Math.round(Number(line.quantity) * price * 100) : undefined;
    return { line, product, amount, price, missing, serials: line.serials.map(item => item.serial + (item.mac ? ` / ${item.mac}` : '')).join('、') };
  });
  const complete = lines.every(item => item.amount !== undefined);
  const total = lines.reduce((sum, item) => sum + (item.amount ?? 0), 0);
  // Bound serial text per row so long serial lists cannot force a row across pages.
  const rows = lines.flatMap((item, index) => {
    const serials = item.serials.match(/.{1,90}/gu) || [''];
    return serials.map((serial, part) => ({ ...item, number: index + 1, serial, continuation: part > 0 }));
  });
  const pages = Array.from({ length: Math.max(1, Math.ceil(rows.length / 8)) }, (_, index) => rows.slice(index * 8, index * 8 + 8));
  const customer = data.clients.find(item => item.id === doc.clientId);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>商品出库单 ${escape(doc.recordNumber || doc.id)}</title><style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; } body { font: 12px Arial, sans-serif; color: #111; margin: 0; }
    .page { break-after: page; } .page:last-child { break-after: auto; }
    h1 { text-align: center; font-size: 24px; margin: 0 0 16px; } header, footer { display: flex; justify-content: space-between; gap: 16px; margin: 12px 0; }
    header span { overflow-wrap: anywhere; max-width: 45%; } table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #333; padding: 7px; overflow-wrap: anywhere; } tr { break-inside: avoid; } th { font-weight: 600; }
    .number { text-align: right; } .note { white-space: pre-wrap; overflow-wrap: anywhere; } small { display: block; margin-top: 4px; } .totals { text-align: right; margin: 12px 0; }
    .print-tools { display: flex; gap: 10px; padding: 12px 16px; background: #f3f6f5; border-bottom: 1px solid #d5dfdc; }
    .print-tools button { padding: 8px 14px; border: 1px solid #b9ccc5; border-radius: 4px; background: white; color: #164b3c; cursor: pointer; font: inherit; }
    @media screen { .page { margin: 20px auto; padding: 24px; max-width: 1120px; } }
    @media print { .print-tools { display: none; } }
  </style></head><body><nav class="print-tools" aria-label="打印操作"><button type="button" onclick="window.print()">打印 / 保存 PDF</button><button type="button" onclick="window.close()">关闭</button></nav>${pages.map((page, index) => {
    const subtotal = page.reduce((sum, item) => sum + (item.continuation ? 0 : item.amount ?? 0), 0);
    return `<section class="page"><h1>商品出库单</h1><header><span>客户名称：${escape(customer?.company || customer?.name || doc.clientId || '未设置')}</span><span>出库日期：${escape(doc.date)}</span><span>第 ${index + 1}/${pages.length} 页</span></header><p>单据编号：${escape(doc.recordNumber || doc.id)}</p><table><thead><tr><th style="width:7%">序号</th><th style="width:21%">商品名称</th><th style="width:16%">商品型号</th><th style="width:6%">单位</th><th style="width:7%">数量</th>${priced ? '<th style="width:9%">销售单价</th><th style="width:10%">金额</th>' : ''}<th>序列号 / 备注</th></tr></thead><tbody>${page.map(item => `<tr><td>${item.continuation ? '续' : item.number}</td><td>${escape(item.line.productName || item.product?.name || '商品已移除')}</td><td>${escape(item.product?.specification || '-')}</td><td>${escape(item.product?.unit || '-')}</td><td class="number">${item.continuation ? '-' : escape(item.line.quantity)}</td>${priced ? `<td class="number">${item.continuation ? '-' : item.missing || !Number.isFinite(item.price) ? '未填写' : item.price.toFixed(2)}</td><td class="number">${item.continuation ? '-' : item.amount === undefined ? '待核实' : money(item.amount)}</td>` : ''}<td>${escape(item.serial)}${priced && !item.continuation && item.amount === 0 ? '<small>零价（待核实）</small>' : ''}</td></tr>`).join('')}</tbody></table>${priced ? `<p class="totals">本页小计：${money(subtotal)} 元${page.some(item => item.amount === undefined) ? '（存在未填写价格）' : ''}　整单${complete ? '合计' : '已知金额'}：${money(total)} 元${complete ? `　金额大写：${amountInWords(total)}` : '（不完整）'}</p>` : ''}${index === pages.length - 1 ? `<p class="note">备注：${escape(doc.note || '-')}</p>` : ''}<footer><span>操作员：${escape(operator)}</span><span>打印时间：${escape(printedAt.toLocaleString('zh-CN'))}</span><span>客户签字：________________</span></footer></section>`;
  }).join('')}</body></html>`;
}

export function printDispatch(doc: InventoryDocument, data: InventoryData, operator: string, showPrices: boolean) {
  const html = dispatchPrintHtml(doc, data, operator, showPrices);
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const preview = window.open(url, '_blank', 'popup,width=1200,height=850');
  if (!preview) {
    URL.revokeObjectURL(url);
    window.alert('打印预览窗口被浏览器拦截，请允许本站弹出窗口后重试。');
    return;
  }
  preview.opener = null;
  const cleanup = window.setInterval(() => {
    if (preview.closed) {
      URL.revokeObjectURL(url);
      window.clearInterval(cleanup);
    }
  }, 1000);
}
