/**
 * 日常费用明细表：按日期排序列出费用单据、金额、已付/待付金额与付款状态，提供登记付款、编辑与删除操作。
 * 附件列已下掉（台账组与付款页签都不显示）；已付清的行不再给「登记付款」按钮，
 * 改为「查看」图标入口（票 24：点击交互与已开票记录的「查看」一致，打开只读付款记录弹窗；票 35：文字改图标）。
 */
import { Banknote, Edit3, Eye, Trash2 } from 'lucide-react';
import type { DailyExpense } from '../types/domain';
import { dailyExpenseStatusLabels, dailyExpenseTotals } from '../services/dailyExpensePayment';
import { ScrollableRecords } from './Common';

type Props = {
  expenses: DailyExpense[];
  permissions: { pay: boolean; edit: boolean; delete: boolean };
  dateDescending: boolean;
  onToggleDateSort: () => void;
  onPay: (expense: DailyExpense) => void;
  onEdit: (expense: DailyExpense) => void;
  onDelete: (id: string) => void;
  /** 票 24：给了查看回调才渲染查看图标；只对已付清的行显示（票 35：文字改图标）。 */
  onView?: (expense: DailyExpense) => void;
};

const money = (value: number) => '¥' + value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function DailyExpenseTable({ expenses, permissions, dateDescending, onToggleDateSort, onPay, onEdit, onDelete, onView }: Props) {
  return (
    <ScrollableRecords className="daily-expenses-table">
      <div className="daily-expense-row daily-expense-row-head">
        <span>费用单据ID</span>
        <button className="table-sort-button" type="button" onClick={onToggleDateSort} title={dateDescending ? '切换为正序' : '切换为倒序'}>时间 {dateDescending ? '↓' : '↑'}</button>
        <span>费用类型</span><span>报销人</span><span>成本费用（元）</span>
        <span>已付金额（元）</span><span>待付金额（元）</span><span>付款状态</span>
        <span>备注</span><span>操作员</span><span>操作</span>
      </div>
      {expenses.map(expense => {
        const payments = expense.paymentRecords || [];
        const totals = dailyExpenseTotals(expense);
        const canEdit = permissions.edit && (!payments.length || payments.length === 1 && payments[0].status === 'rejected');
        return (
          <div className="daily-expense-row" key={expense.id}>
            <strong>{expense.docId}</strong><span>{expense.recordDate}</span>
            <span>{expense.expenseType}</span><span>{expense.reimburser}</span>
            <strong>{money(expense.amount)}</strong>
            <span>{money(totals.paidMinor / 100)}</span>
            <span>{money(totals.remainingMinor / 100)}</span>
            <span className={totals.status === 'paid' ? 'funds-paid-status' : 'funds-unpaid-status'}>{dailyExpenseStatusLabels[totals.status]}</span>
            <span className="daily-expense-note">{expense.note}{payments.some(payment => payment.status === 'rejected') && <small className="funds-rejected-status">已驳回</small>}</span>
            <span>{expense.operatorName || expense.operatorId || '未记录'}</span>
            <div className="record-actions">
              {permissions.pay && totals.status !== 'paid' && <button className="icon-btn" title="登记付款" aria-label={`登记付款${expense.docId}`} onClick={() => onPay(expense)}><Banknote size={15} /></button>}
              {permissions.pay && onView && totals.status === 'paid' && <button type="button" className="icon-btn" title="查看付款记录" aria-label={`查看付款记录${expense.docId}`} onClick={() => onView(expense)}><Eye size={15} /></button>}
              {/* 票 02：没有录入权限的付款页签里不渲染编辑/删除按钮（票 03 e2e 按「没有入口」断言）。 */}
              {permissions.edit && <button className="icon-btn" onClick={() => onEdit(expense)} disabled={!canEdit} aria-label={`编辑${expense.docId}`} title="编辑日常费用"><Edit3 size={15} /></button>}
              {permissions.delete && <button className="icon-btn danger" onClick={() => onDelete(expense.id)} disabled={!!payments.length} aria-label={`删除${expense.docId}`} title="删除日常费用"><Trash2 size={15} /></button>}
            </div>
          </div>
        );
      })}
      {!expenses.length && <div className="empty">暂无日常费用记录</div>}
    </ScrollableRecords>
  );
}
