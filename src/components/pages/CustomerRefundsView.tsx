/**
 * 客户退款视图：包装 CustomerRefundManagement，供 App 装配层挂载。
 */
import { CustomerRefundManagement } from '../CustomerRefundManagement';

export function CustomerRefundsView({ sourceId, onChanged }: { sourceId?: string; onChanged: () => void }) {
  return <CustomerRefundManagement sourceId={sourceId} onChanged={onChanged} />;
}
