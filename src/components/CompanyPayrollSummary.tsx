/**
 * 费用统计页的工资记录页签：按月区间、状态与员工筛选工资记录，汇总工资费用与已发放工资。
 * 两个口径都落在明细上：工资费用是应计口径（草稿以外全计），已发放工资是已核实明细之和。
 */
import { useEffect, useMemo, useState } from "react";
import { ToolbarClear } from "./ui";
import { DashboardPagination } from "./Common";
import { usePagination } from "../hooks/usePagination";
import { payrollExpenseSummary, payrollPaidSummary } from "../services/payrollExpenseSummary";
import { payrollStatusLabels } from "../services/payrollPayments";
import type { PayrollRecord } from "../types/payroll";

const statusLabels = payrollStatusLabels;

type PayrollFilters = { startMonth: string; endMonth: string; status: string };

/**
 * 来源定位：从资金核实页点来源编号过来时只留那一条工资记录。
 * 与日常费用侧的 `fundsSourceFocus` 同一口径——定位标识是业务记录 id，不是付款明细 id。
 */
export function payrollRecordsForSource(
  records: PayrollRecord[],
  sourceId?: string,
): PayrollRecord[] {
  return sourceId ? records.filter((record) => record.id === sourceId) : records;
}

/**
 * 页签列表的过滤与排序。有来源定位时**只按定位过滤**，不套用户自己的筛选：
 * 否则用户此前设过的月份区间或状态会把目标记录挡在外面，明明定位到了却看到空列表。
 * 清除来源筛选（sourceId 置空）后，用户自己的筛选原样生效。
 */
export function filterPayrollRecords(
  records: PayrollRecord[],
  options: {
    sourceId?: string;
    filters: PayrollFilters;
    search: string;
    monthDescending: boolean;
  },
): PayrollRecord[] {
  const { sourceId, filters, search, monthDescending } = options;
  const keyword = search.trim().toLowerCase();
  return payrollRecordsForSource(records, sourceId)
    .filter(
      (record) =>
        !!sourceId ||
        ((!filters.startMonth || record.month >= filters.startMonth) &&
          (!filters.endMonth || record.month <= filters.endMonth) &&
          (!filters.status || record.status === filters.status) &&
          (!keyword || record.employeeName.toLowerCase().includes(keyword))),
    )
    .sort(
      (left, right) =>
        (monthDescending ? -1 : 1) *
        (left.month.localeCompare(right.month) ||
          left.employeeName.localeCompare(right.employeeName, "zh-CN")),
    );
}

export function CompanyPayrollSummary({
  apiFetch,
  formatMoney,
  canPay,
  onPay,
  reloadToken = 0,
  sourceId,
  onClearSource,
}: {
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  formatMoney: (value: number) => string;
  /** 能否登记工资付款；与「登记付款」列的显隐一一对应。 */
  canPay?: boolean;
  onPay?: (record: PayrollRecord) => void;
  /** 变化即重新拉取工资记录：登记完一笔付款后由外层递增。 */
  reloadToken?: number;
  /** 从资金核实页带来的定位记录 id：只显示这一条。 */
  sourceId?: string;
  /** 清除来源筛选，回到该页签的常规列表。 */
  onClearSource?: () => void;
}) {
  const [records, setRecords] = useState<PayrollRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<PayrollFilters>({
    startMonth: "",
    endMonth: "",
    status: "",
  });
  const [search, setSearch] = useState("");
  const [monthDescending, setMonthDescending] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch("/api/payroll")
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "工资数据加载失败");
        if (active) {
          setRecords(Array.isArray(body.records) ? body.records : []);
          setError("");
        }
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : "工资数据加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, reloadToken]);

  const filtered = useMemo(
    () => filterPayrollRecords(records, { sourceId, filters, search, monthDescending }),
    [records, filters, search, monthDescending, sourceId],
  );

  // 工资费用：应计口径，草稿不计、其余全计，金额是应发减缺勤。
  const salaryTotal = useMemo(() => payrollExpenseSummary(filtered), [filtered]);
  // 已发放工资：所有已核实付款明细之和，部分发放如实显示。
  const paidTotal = useMemo(() => payrollPaidSummary(filtered), [filtered]);
  const { pageCount, entries } = usePagination(filtered, page, pageSize);

  useEffect(() => {
    setPage(1);
  }, [filters, search, pageSize]);
  // 来源定位只留一条，别让它被分页挤到第二页去。
  useEffect(() => {
    setPage(1);
  }, [sourceId]);
  useEffect(() => {
    setPage((current) => Math.min(current, pageCount));
  }, [pageCount]);

  const filterActive = !!(
    filters.startMonth ||
    filters.endMonth ||
    filters.status ||
    search
  );

  return (
    <>
      <div
        className="profit-filter-bar company-expense-filter-bar"
        aria-label="工资记录筛选条件"
      >
        <label>
          开始月份
          <input
            type="month"
            value={filters.startMonth}
            onChange={(event) =>
              setFilters({ ...filters, startMonth: event.target.value })
            }
          />
        </label>
        <label>
          结束月份
          <input
            type="month"
            min={filters.startMonth || undefined}
            value={filters.endMonth}
            onChange={(event) =>
              setFilters({ ...filters, endMonth: event.target.value })
            }
          />
        </label>
        <label>
          工资状态
          <select
            value={filters.status}
            onChange={(event) =>
              setFilters({ ...filters, status: event.target.value })
            }
          >
            <option value="">全部状态</option>
            {Object.entries(statusLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          员工
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索员工姓名"
          />
        </label>
        <ToolbarClear
          filtered={filterActive}
          onClear={() => {
            setFilters({ startMonth: "", endMonth: "", status: "" });
            setSearch("");
          }}
        />
        {/* 来源定位与常规筛选是两回事：清除它回到该页签的完整列表，不动用户自己的筛选条件。 */}
        {sourceId && (
          <ToolbarClear
            filtered
            label="清除来源筛选"
            onClear={() => onClearSource?.()}
          />
        )}
      </div>
      {error && (
        <p className="company-expense-error" role="alert">
          {error}
        </p>
      )}
      <div className="profit-summary-grid company-expense-summary-grid">
        <div>
          <span>工资费用</span>
          <strong className="red">{formatMoney(salaryTotal)}</strong>
          <small title="按工资所属月份统计；应发工资减考勤扣款，草稿以外的工资都计入，代扣项不重复扣">
            草稿以外的工资都计入
          </small>
        </div>
        <div>
          <span>记录笔数</span>
          <strong>{filtered.length}</strong>
        </div>
        <div>
          <span>已发放工资</span>
          <strong>{formatMoney(paidTotal)}</strong>
          <small title="所有已核实付款明细的金额合计，部分发放如实显示">
            已核实明细之和
          </small>
        </div>
      </div>
      <div className="profit-analysis-table company-expense-analysis-table">
        <div className="profit-analysis-row profit-analysis-head">
          <button
            className="table-sort-button"
            type="button"
            onClick={() => setMonthDescending((current) => !current)}
            title={monthDescending ? "切换为正序" : "切换为倒序"}
          >
            月份 {monthDescending ? "↓" : "↑"}
          </button>
          <span>员工</span>
          <span>应发工资</span>
          <span>扣款合计</span>
          <span>实发工资</span>
          <span>状态</span>
          {canPay && <span>操作</span>}
        </div>
        {entries.map((record) => (
          <div
            className="profit-analysis-row company-expense-analysis-row"
            key={record.id}
          >
            <span data-label="月份">{record.month}</span>
            <span data-label="员工">{record.employeeName}</span>
            <span data-label="应发工资">{formatMoney(record.gross)}</span>
            <span data-label="扣款合计">{formatMoney(record.deduction)}</span>
            <strong data-label="实发工资">{formatMoney(record.net)}</strong>
            <span data-label="状态">{statusLabels[record.status]}</span>
            {canPay && (
              <span data-label="操作">
                <button
                  type="button"
                  className="text-btn payroll-record-pay"
                  onClick={() => onPay?.(record)}
                >
                  登记付款
                </button>
              </span>
            )}
          </div>
        ))}
        {!filtered.length && (
          <div className="empty">
            {loading ? "工资数据加载中…" : "暂无符合筛选条件的工资记录"}
          </div>
        )}
      </div>
      {filtered.length > 0 && (
        <DashboardPagination
          total={filtered.length}
          page={page}
          pageSize={pageSize}
          pageCount={pageCount}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      )}
    </>
  );
}
