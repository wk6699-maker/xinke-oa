/**
 * 费用统计页的工资记录页签：按月区间、状态与员工筛选工资记录，汇总已审批/已发放工资费用。
 */
import { useEffect, useMemo, useState } from "react";
import { ToolbarClear } from "./ui";
import { DashboardPagination } from "./Common";
import { usePagination } from "../hooks/usePagination";
import { payrollExpenseSummary } from "../services/payrollExpenseSummary";
import type { PayrollRecord } from "../types/payroll";

const statusLabels: Record<PayrollRecord["status"], string> = {
  draft: "草稿",
  pending: "待核实",
  approved: "待登记付款",
  paid: "已发放",
  rejected: "已驳回",
};

type PayrollFilters = { startMonth: string; endMonth: string; status: string };

export function CompanyPayrollSummary({
  apiFetch,
  formatMoney,
}: {
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  formatMoney: (value: number) => string;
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
  }, [apiFetch]);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return records
      .filter(
        (record) =>
          (!filters.startMonth || record.month >= filters.startMonth) &&
          (!filters.endMonth || record.month <= filters.endMonth) &&
          (!filters.status || record.status === filters.status) &&
          (!keyword || record.employeeName.toLowerCase().includes(keyword)),
      )
      .sort(
        (left, right) =>
          (monthDescending ? -1 : 1) *
          (left.month.localeCompare(right.month) ||
            left.employeeName.localeCompare(right.employeeName, "zh-CN")),
      );
  }, [records, filters, search, monthDescending]);

  // 与总览 KPI 同一口径：只计已审批与已发放，应发减考勤扣款。
  const salaryTotal = useMemo(() => payrollExpenseSummary(filtered), [filtered]);
  const paidTotal = useMemo(
    () =>
      filtered.reduce(
        (sum, record) =>
          sum + (record.status === "paid" ? Math.round(record.net * 100) : 0),
        0,
      ) / 100,
    [filtered],
  );
  const { pageCount, entries } = usePagination(filtered, page, pageSize);

  useEffect(() => {
    setPage(1);
  }, [filters, search, pageSize]);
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
        </div>
        <div>
          <span>记录笔数</span>
          <strong>{filtered.length}</strong>
        </div>
        <div>
          <span>已发放工资</span>
          <strong>{formatMoney(paidTotal)}</strong>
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
