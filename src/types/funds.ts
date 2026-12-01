/**
 * 资金账户类型与权限：账户档案、账户审计、资金来源与资金操作权限清单。
 */
export { fundsSections } from '../../shared/funds-permissions.mjs';
export const fundsPermissions = [
  { key: 'fundsView', label: '资金账户管理' },
  { key: 'fundsPost', label: '登记实际收支' },
  { key: 'fundsReconcile', label: '核实历史资金' },
  { key: 'fundsExport', label: '导出资金记录' },
  { key: 'fundsCorrect', label: '更正资金记录' },
  { key: 'fundsTransfer', label: '内部转账' },
] as const;
export const fundsRights = [
  { key: 'view', label: '查看' }, { key: 'post', label: '登记收支' }, { key: 'reconcile', label: '历史核实' },
  { key: 'export', label: '导出' }, { key: 'correct', label: '更正' }, { key: 'transfer', label: '转账' },
] as const;
export type FundsRight = typeof fundsRights[number]['key'];
export type FundsAccount = {
  id: string; version: number; name: string; kind: 'bank' | 'cash' | 'wechat' | 'alipay'; ownership: 'corporate' | 'private';
  custodian: string; institution: string; last4: string; currency: 'CNY'; openingDate: string; openingBalanceMinor: number;
  enabled: boolean; grants?: { userId: string; rights: FundsRight[] }[];
  effectiveRights?: FundsRight[];
  createdBy: string; createdAt: string; updatedBy: string; updatedAt: string;
};
export type FundsAccountAudit = {
  id: string; accountId: string; actorId: string; at: string; reason: string;
  before: FundsAccount | null; after: FundsAccount;
};
export type FundsAccountsData = { version: number; accounts: FundsAccount[]; audit: FundsAccountAudit[] };
export type FundsSource = {
  type: string; id: string; label: string;
  records: { id: string; documentId: string; paymentId: string; clientId: string | null; date: string | null; inventoryDocumentId?: string; sourceNumber?: string; counterpartyName?: string; note?: string }[];
};
