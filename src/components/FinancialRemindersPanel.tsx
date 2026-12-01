/**
 * 客户收款提醒面板：列出待收款客户及其费用记录与预计支付时间，供财务跟进应收。
 */
import { Banknote, ChevronDown } from "lucide-react";
import { DashboardPagination } from "./Common";
import type { Client, RecordItem } from "../types/domain";

export default function FinancialRemindersPanel({
  collapsed,
  onToggle,
  records,
  entries,
  clients,
  paidFor,
  formatMoney,
  page,
  pageSize,
  pageCount,
  onPageChange,
  onPageSizeChange,
}: {
  collapsed: boolean;
  onToggle: () => void;
  records: RecordItem[];
  entries: RecordItem[];
  clients: Client[];
  paidFor: (record: RecordItem) => number;
  formatMoney: (value: number) => string;
  page: number;
  pageSize: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  return (
    <section className="financial-reminders">
      <div
        className={
          "panel dashboard-panel " +
          (collapsed ? "is-collapsed" : "")
        }
      >
        <div className="panel-head">
          <button
            className="panel-collapse-head"
            onClick={onToggle}
            aria-expanded={!collapsed}
          >
            <div>
              <h3>客户收款提醒</h3>
              <span>
                所有客户待收款 · 共{" "}
                {records.length} 条
              </span>
            </div>
            <ChevronDown size={17} />
          </button>
          <Banknote size={18} />
        </div>
        <div className="dashboard-panel-body">
          <div className="dashboard-reminder-grid">
            {entries.map((r) => {
              const c = clients.find((x) => x.id === r.clientId);
              return (
                <div className="dashboard-reminder-card" key={r.id}>
                  <div>
                    <strong>{c?.company ?? "未知客户"}</strong>
                    <small>
                      {c?.name || "未设置客户"} ·{" "}
                      {r.feeType || "费用记录"}
                    </small>
                    <small>预计支付 {r.paymentDate || "待定"}</small>
                  </div>
                  <b>{formatMoney(r.fee - paidFor(r))}</b>
                </div>
              );
            })}
            {!records.length && (
              <div className="empty">暂无收款提醒</div>
            )}
          </div>
          <DashboardPagination
            total={records.length}
            page={page}
            pageSize={pageSize}
            pageCount={pageCount}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
          />
        </div>
      </div>
    </section>
  );
}
