/**
 * 工资条打印视图：一条记录按付款批次展开成多行，末尾给合计与未登记余额。
 * 打印走 HTML 字符串 + 新窗口（与 dispatchPrint 同一套写法），这样视图本身能被静态用例覆盖。
 */
import { salaryLabels, type PayrollRecord, type SalaryAmounts } from '../types/payroll';
import { payrollPaidMinor, payrollPaymentBatches, payrollPaymentStatusLabels, payrollStatusLabels, payrollUnpaidMinor } from './payrollPayments';

const salaryFields = Object.keys(salaryLabels) as (keyof SalaryAmounts)[];
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const money = (minor: number) => (minor / 100).toFixed(2);

export type PayrollPayslipOptions = {
  accountNames?: Record<string, string>;
  printedAt?: Date;
};

export function payrollPayslipHtml(record: PayrollRecord, options: PayrollPayslipOptions = {}) {
  const printedAt = options.printedAt ?? new Date();
  const accountName = (id: string) => options.accountNames?.[id] || id || '-';
  const batches = payrollPaymentBatches(record);
  // 合计与未登记余额都走 payrollPayments 的口径函数，不在视图里另算一套。
  const registered = money(payrollPaidMinor(record));
  const unpaid = money(payrollUnpaidMinor(record));
  const salaryRows: [string, string][] = [...salaryFields.map(key => [salaryLabels[key], money(Math.round(record[key] * 100))] as [string, string]),
    ['应发合计', money(Math.round(record.gross * 100))], ['扣款合计', money(Math.round(record.deduction * 100))],
    ['实发工资', money(Math.round(record.net * 100))], ['记录状态', payrollStatusLabels[record.status]]];
  const batchRows = batches.map((payment, index) => `<tr><td class="number">${index + 1}</td><td>${escape(payment.date)}</td><td class="number">${money(Math.round(payment.amount * 100))}</td><td>${escape(payment.method)}</td><td>${escape(accountName(payment.accountId))}</td><td>${escape(payment.recordNumber || '-')}</td><td>${escape(payrollPaymentStatusLabels[payment.status])}${payment.status === 'rejected' && payment.rejectionReason ? `<small>驳回原因：${escape(payment.rejectionReason)}</small>` : ''}</td></tr>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(record.month)} 工资条</title><style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; } body { font: 12px Arial, sans-serif; color: #111; margin: 0; }
    h1 { text-align: center; font-size: 22px; margin: 0 0 4px; }
    .meta { display: flex; justify-content: space-between; gap: 12px; margin: 10px 0 16px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    th, td { border: 1px solid #333; padding: 7px; overflow-wrap: anywhere; }
    th { font-weight: 600; background: #f2f2f2; } .number { text-align: right; }
    caption { text-align: left; font-weight: 600; padding: 6px 0; }
    tr { break-inside: avoid; }
    /* 汇总行与明细行分开：单独底色、加粗、上边框加粗，对账时不会把合计当成又一批付款。 */
    tfoot tr { background: #f7f7f7; font-weight: 600; }
    tfoot td { border-top: 2px solid #333; }
    small { display: block; margin-top: 4px; font-weight: 400; }
    .totals { margin: 0 0 8px; }
    .print-tools { display: flex; gap: 10px; padding: 12px 16px; background: #f3f6f5; border-bottom: 1px solid #d5dfdc; }
    .print-tools button { padding: 8px 14px; border: 1px solid #b9ccc5; border-radius: 4px; background: white; color: #164b3c; cursor: pointer; font: inherit; }
    @media screen { body { max-width: 820px; margin: 24px auto; } }
    @media print { .print-tools { display: none; } }
  </style></head><body><nav class="print-tools" aria-label="打印操作"><button type="button" onclick="window.print()">打印 / 保存 PDF</button><button type="button" onclick="window.close()">关闭</button></nav>
    <h1>${escape(record.employeeName)} · ${escape(record.month)} 工资条</h1>
    <div class="meta"><span>记录编号：${escape(record.recordNumber || record.id)}</span><span>操作员：${escape(record.operatorName)}</span><span>打印时间：${escape(printedAt.toLocaleString('zh-CN'))}</span></div>
    <table><caption>工资构成</caption><tbody>${salaryRows.map(row => `<tr><th>${escape(row[0])}</th><td class="number">${escape(row[1])}</td></tr>`).join('')}</tbody></table>
    ${batches.length ? `<table><caption>付款批次</caption><thead><tr><th style="width:8%">批次</th><th style="width:16%">付款日期</th><th style="width:14%">付款金额</th><th style="width:14%">付款方式</th><th>付款账户</th><th style="width:16%">付款单号</th><th style="width:12%">批次状态</th></tr></thead><tbody>${batchRows}</tbody><tfoot><tr><td colspan="2">已登记合计</td><td class="number">${registered}</td><td colspan="4">共 ${batches.length} 笔</td></tr></tfoot></table>`
      : '<p class="totals">尚未登记付款。</p>'}
    ${batches.length && unpaid !== '0.00' ? `<p class="totals">未登记余额：${unpaid} 元</p>` : ''}
    <p>备注：${escape(record.note || '-')}</p>
  </body></html>`;
}

export function printPayrollPayslip(record: PayrollRecord, options: PayrollPayslipOptions = {}) {
  const url = URL.createObjectURL(new Blob([payrollPayslipHtml(record, options)], { type: 'text/html;charset=utf-8' }));
  const preview = window.open(url, '_blank', 'popup,width=960,height=720');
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
