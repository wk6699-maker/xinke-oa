/**
 * 发票台账待核实问题：列出记录身份、金额、方向、号码或关联单据异常的登记，并可定位到对应发票记录。
 */
import type { InvoiceModel } from '../../shared/invoice-model.mjs';
import type { InvoiceEntry } from '../types/inventory';
import { useState } from 'react';
import { DashboardPagination, ScrollableRecords } from './Common';

const labels: Record<string, string> = {
  invalidIdentity: '记录身份缺失或重复', invalidAmount: '发票金额不正确',
  invalidDirection: '发票方向不正确', missingNumber: '缺少发票号码',
  duplicateNumber: '有效发票号码重复', sourceUnavailable: '关联单据不可用',
  ambiguousLine: '关联商品行不唯一', missingLineIdentity: '关联商品行身份缺失',
};

export function InvoiceVerificationIssues({ model, entries, onLocate }: {
  model?: InvoiceModel; entries: InvoiceEntry[]; onLocate: (entry: InvoiceEntry) => void;
}) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  if (!model?.issues.length) return null;
  const pages = Math.max(1, Math.ceil(model.issues.length / size));
  const current = Math.min(page, pages);
  return <details className="invoice-verification">
    <summary>待核实问题（{model.issues.length}）</summary>
    <ScrollableRecords><table><thead><tr><th>发票号码</th><th>待核实原因</th><th>操作</th></tr></thead><tbody>
      {model.issues.slice((current - 1) * size, current * size).map((issue, index) => {
        const matching = entries.filter(entry => entry.id === issue.entryId);
        const entry = matching.length === 1 ? matching[0] : null;
        return <tr key={`${issue.entryId}-${issue.code}-${index}`}>
          <td>{entry?.number || issue.entryId || '-'}</td>
          <td>{labels[issue.code] || '登记信息需核实'}</td>
          <td>{entry && ['purchase', 'dispatch'].includes(entry.kind) && <button type="button" className="text-btn" onClick={() => onLocate(entry)}>查看登记</button>}</td>
        </tr>;
      })}
    </tbody></table></ScrollableRecords>
    <DashboardPagination total={model.issues.length} page={current} pageSize={size} pageCount={pages} onPageChange={setPage} onPageSizeChange={value => { setSize(value); setPage(1); }} />
  </details>;
}
