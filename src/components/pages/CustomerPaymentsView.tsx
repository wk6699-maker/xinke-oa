/**
 * 客户付款明细视图：包装 UnpaidCostsPanel，供 App 装配层挂载。
 */
import { UnpaidCostsPanel } from '../UnpaidCostsPanel';
import type { Attachment, Client, CostItem } from '../../types/domain';
import type { CostPaymentCommand } from '../../types/costPayment';

interface CustomerPaymentsViewProps {
  userId: string;
  incomingUnknownFilter?: { start: string; end: string; metric?: 'total' | 'paid' | 'unpaid' } | null;
  onUnknownFilterConsumed?: () => void;
  costs: CostItem[];
  clients: Client[];
  canPay: boolean;
  canEditPayment: boolean;
  canDeletePayment: boolean;
  formatMoney: (amount: number) => string;
  onOpenClient: (clientId: string, docId?: string, costId?: string) => void;
  upload: (file: File) => Promise<Attachment>;
  removeUpload: (id: string) => Promise<void>;
  onPay: (command: CostPaymentCommand) => Promise<void>;
  onEditCost?: (cost: CostItem) => void;
}

export function CustomerPaymentsView({ userId, incomingUnknownFilter, onUnknownFilterConsumed, costs, clients, canPay, canEditPayment, canDeletePayment, formatMoney, onOpenClient, upload, removeUpload, onPay, onEditCost }: CustomerPaymentsViewProps) {
  return (
    <div className="clients-profit-analysis">
      <UnpaidCostsPanel
        key={userId}
        userId={userId}
        incomingUnknownFilter={incomingUnknownFilter}
        onUnknownFilterConsumed={onUnknownFilterConsumed}
        costs={costs}
        clients={clients}
        canPay={canPay}
        canEditPayment={canEditPayment}
        canDeletePayment={canDeletePayment}
        formatMoney={formatMoney}
        onOpenClient={onOpenClient}
        upload={upload}
        removeUpload={removeUpload}
        onPay={onPay}
        onEditCost={onEditCost}
      />
    </div>
  );
}
