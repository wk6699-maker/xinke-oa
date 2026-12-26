/**
 * 费用统计页的工资记录页签：按月区间、状态与员工筛选工资记录，汇总工资费用与已发放工资。
 * 两个口径都落在明细上：工资费用是应计口径（草稿以外全计），已发放工资是已入账明细之和。
 * 界面与「日常费用登记付款」统一：筛选 / 搜索 / 全部状态 / 导出贴在板块标题行（`toolbarSlot`），
 * 下面直接是汇总卡与表格，不再套折叠面板。
 */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Banknote, Eye, Search } from "lucide-react";
import { ToolbarClear, ToolbarExport } from "./ui";
import { DashboardPagination, ScrollableRecords } from "./Common";
import RecordFilter from "./RecordFilter";
import { usePagination } from "../hooks/usePagination";
import { payrollExpenseSummary, payrollPaidAndUnpaidMinor, payrollPaidSummary } from "../services/payrollExpenseSummary";
import { payrollStatusLabels } from "../services/payrollPayments";
import { downloadCsv } from "../services/csvExport";
import type { PayrollRecord } from "../types/payroll";

const statusLabels = payrollStatusLabels;

type PayrollFilters = { startMonth: string; endMonth: string; status: string };

/**
 * 来源定位：从账户流水页点来源编号过来时只留那一条工资记录。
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
  onView,
  reloadToken = 0,
  sourceId,
  onClearSource,
  toolbarSlot = null,
  toolbarEmbedded = false,
}: {
  apiFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  formatMoney: (value: number) => string;
  /** 能否登记工资付款；与「登记付款」列的显隐一一对应。 */
  canPay?: boolean;
  onPay?: (record: PayrollRecord) => void;
  /** 票 35：给了查看回调时，已发放行用查看图标打开付款记录弹窗（与日常费用付款列表一致）。 */
  onView?: (record: PayrollRecord) => void;
  /** 变化即重新拉取工资记录：登记完一笔付款后由外层递增。 */
  reloadToken?: number;
  /** 从账户流水页带来的定位记录 id：只显示这一条。 */
  sourceId?: string;
  /** 清除来源筛选，回到该页签的常规列表。 */
  onClearSource?: () => void;
  /** 板块标题行的工具条槽位（照资金账户管理）：给了就把筛选行搬上去。 */
  toolbarSlot?: HTMLDivElement | null;
  /** 内容渲染在板块外壳内：工具条只走槽位，槽位未挂载时先不渲染。 */
  toolbarEmbedded?: boolean;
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
  const [filterOpen, setFilterOpen] = useState(false);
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
  // 已发放工资：所有已入账付款明细之和，部分发放如实显示。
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

  const exportRecords = () => {
    downloadCsv(
      [
        ["月份", "员工", "应发工资", "扣款合计", "实发工资", "已发工资", "未发工资", "状态"],
        ...filtered.map((record) => {
          const { paidMinor, unpaidMinor } = payrollPaidAndUnpaidMinor(record);
          return [
            record.month,
            record.employeeName,
            record.gross.toFixed(2),
            record.deduction.toFixed(2),
            record.net.toFixed(2),
            (paidMinor / 100).toFixed(2),
            (unpaidMinor / 100).toFixed(2),
            statusLabels[record.status] || record.status,
          ];
        }),
      ],
      "工资记录.csv",
    );
  };

  const toolbarControls = (
    <>
      <RecordFilter
        title="工资记录筛选"
        open={filterOpen}
        centered
        active={Boolean(filters.startMonth || filters.endMonth)}
        onOpenChange={setFilterOpen}
        onClear={() => setFilters({ ...filters, startMonth: "", endMonth: "" })}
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
      </RecordFilter>
      <label className="daily-expense-search" aria-label="搜索工资记录">
        <Search size={15} />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索员工姓名"
        />
      </label>
      <select
        className="daily-expense-filter-select"
        aria-label="筛选工资状态"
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
      <ToolbarExport onExport={exportRecords} disabled={!filtered.length} />
    </>
  );

  const toolbar = (
    <div
      className="funds-page-toolbar daily-expenses-toolbar payroll-toolbar"
      aria-label="工资记录工具栏"
    >
      {toolbarControls}
    </div>
  );

  return (
    <>
      {toolbarEmbedded ? (toolbarSlot ? createPortal(toolbarControls, toolbarSlot) : null) : toolbar}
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
          <small title="所有已入账付款明细的金额合计，部分发放如实显示">
            已入账明细之和
          </small>
        </div>
      </div>
      <ScrollableRecords className="daily-expenses-table payroll-expenses-table">
        <div className="daily-expense-row daily-expense-row-head payroll-expense-row">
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
          <span>已发工资</span>
          <span>未发工资</span>
          <span>状态</span>
          {canPay && <span>操作</span>}
        </div>
        {entries.map((record) => {
          const paidAndUnpaid = payrollPaidAndUnpaidMinor(record);
          return (
          <div className="daily-expense-row payroll-expense-row" key={record.id}>
            <span data-label="月份">{record.month}</span>
            <span data-label="员工">{record.employeeName}</span>
            <strong data-label="应发工资">{formatMoney(record.gross)}</strong>
            <span data-label="扣款合计">{formatMoney(record.deduction)}</span>
            <strong data-label="实发工资">{formatMoney(record.net)}</strong>
            <strong data-label="已发工资">{formatMoney(paidAndUnpaid.paidMinor / 100)}</strong>
            <span data-label="未发工资">{formatMoney(paidAndUnpaid.unpaidMinor / 100)}</span>
            <span data-label="状态">{statusLabels[record.status]}</span>
            {canPay && (
              <div className="record-actions">
                {record.status === "paid" && onView ? (
                  <button
                    type="button"
                    className="icon-btn payroll-record-view"
                    title="查看工资付款记录"
                    aria-label={`查看工资付款记录 ${record.employeeName} ${record.month}`}
                    onClick={() => onView(record)}
                  >
                    <Eye size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="icon-btn payroll-record-pay"
                    title="登记工资付款"
                    aria-label="登记付款"
                    onClick={() => onPay?.(record)}
                  >
                    <Banknote size={15} />
                  </button>
                )}
              </div>
            )}
          </div>
          );
        })}
        {!filtered.length && (
          <div className="empty">
            {loading ? "工资数据加载中…" : "暂无符合筛选条件的工资记录"}
          </div>
        )}
      </ScrollableRecords>
      {filtered.length > 0 && (
        <div className="daily-expense-pagination">
          <DashboardPagination
            total={filtered.length}
            page={page}
            pageSize={pageSize}
            pageCount={pageCount}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}
    </>
  );
}
