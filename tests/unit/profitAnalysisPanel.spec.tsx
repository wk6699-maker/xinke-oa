import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProfitAnalysisPanel } from '../../src/components/ProfitAnalysisPanel';
import type { ProfitAnalysisRow } from '../../src/services/profitAnalysis';

const row: ProfitAnalysisRow = {
  id: 'fee-1', clientId: 'client', docId: 'FK-1', projectName: '演示项目', startDate: '2026-12-01', endDate: '2026-12-02',
  client: '甲公司', feeType: '技术服务', employee: '张三',
  revenue: 300, received: 120, cost: 30, profit: 270, arrears: 180, note: '',
};

const noop = () => {};
const props = {
  collapsed: false, onToggleCollapsed: noop, search: '', onSearchChange: noop,
  arrearsOnly: false, onToggleArrearsOnly: noop, zeroCostOnly: false, onToggleZeroCostOnly: noop,
  filters: { startDate: '', endDate: '', employee: '', customerTypeId: '', feeType: '' },
  onFiltersChange: noop, employees: ['张三'], clients: [], feeTypes: ['技术服务'], customerTypes: [],
  rows: [row], exportRows: [row], totalRows: 1,
  summary: { revenue: 300, received: 120, cost: 30, profit: 270, arrears: 180 },
  page: 1, pageSize: 20, pageCount: 1, onPageChange: noop, onPageSizeChange: noop, onReset: noop,
  formatMoney: (value: number) => `¥${value.toFixed(2)}`, onOpenClient: noop,
};

describe('利润分析面板的已收款标签与列', () => {
  it('统计标签按 营收、已收款、欠款、成本、利润 排序', () => {
    const html = renderToStaticMarkup(<ProfitAnalysisPanel {...props} />);
    const summary = html.slice(html.indexOf('profit-summary-grid'), html.indexOf('profit-analysis-table'));
    const labels = [...summary.matchAll(/<span>([^<]+)<\/span>/g)].map((match) => match[1]);
    expect(labels).toEqual(['营收', '已收款', '欠款', '成本', '利润']);
    expect(summary).toContain('¥120.00');
  });

  it('表头与数据行都按 营收、已收、欠款、成本、利润 排序', () => {
    const html = renderToStaticMarkup(<ProfitAnalysisPanel {...props} />);
    const start = html.indexOf('profit-analysis-row profit-analysis-head');
    const head = html.slice(start, html.indexOf('</div>', start));
    const headLabels = [...head.matchAll(/<span>([^<]*)<\/span>/g)].map((match) => match[1]).filter(Boolean);
    expect(headLabels).toEqual([
      '费用单据', '客户名称', '费用类型', '业务员', '开始时间', '结束时间',
      '营收', '已收', '欠款', '成本', '利润',
    ]);
    const dataLabels = [...html.matchAll(/data-label="([^"]+)"/g)].map((match) => match[1]);
    expect(dataLabels.slice(dataLabels.indexOf('营收'), dataLabels.indexOf('营收') + 5))
      .toEqual(['营收', '已收', '欠款', '成本', '利润']);
    expect(html).toContain('data-label="已收">¥120.00<');
  });

  it('费用单据列在单据 id 下面显示项目名称，没有项目名时不显示小字', () => {
    const html = renderToStaticMarkup(<ProfitAnalysisPanel {...props} />);
    expect(html).toContain('<div class="profit-doc-cell" data-label="费用单据"><strong>FK-1</strong><small>演示项目</small></div>');
    const withoutProject = renderToStaticMarkup(<ProfitAnalysisPanel {...props} rows={[{ ...row, projectName: '' }]} exportRows={[{ ...row, projectName: '' }]} />);
    expect(withoutProject).toContain('<div class="profit-doc-cell" data-label="费用单据"><strong>FK-1</strong></div>');
  });
});
