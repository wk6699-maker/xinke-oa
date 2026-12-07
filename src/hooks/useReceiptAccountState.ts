/**
 * 收款账户与收款分账状态（P2-8c）：把 App.tsx 中收款恢复/账户/分账相关的 6 个 useState 收拢到独立 hooks 模块。
 */
import { useState } from 'react';
import type { FundsAccountsData } from '../types/funds';

export function useReceiptAccountState() {
  const [receiptRecoveryPending, setReceiptRecoveryPending] = useState(false);
  const [receiptAccounts, setReceiptAccounts] = useState<FundsAccountsData | null>(null);
  const [costAccountId, setCostAccountId] = useState('');
  const [receiptAccountError, setReceiptAccountError] = useState('');
  const [receiptAccountRevision, setReceiptAccountRevision] = useState(0);
  const [receiptSplits, setReceiptSplits] = useState([{ accountId: '', amount: '' }]);

  return {
    receiptRecoveryPending,
    setReceiptRecoveryPending,
    receiptAccounts,
    setReceiptAccounts,
    costAccountId,
    setCostAccountId,
    receiptAccountError,
    setReceiptAccountError,
    receiptAccountRevision,
    setReceiptAccountRevision,
    receiptSplits,
    setReceiptSplits,
  };
}
