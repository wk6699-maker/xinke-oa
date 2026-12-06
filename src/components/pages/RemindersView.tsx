/**
 * 客户收款提醒视图：包装 FinancialRemindersPanel，供 App 装配层挂载。
 */
import FinancialRemindersPanel from '../FinancialRemindersPanel';
import type { Client, RecordItem } from '../../types/domain';

export function RemindersView(props: {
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
  return <FinancialRemindersPanel {...props} />;
}
