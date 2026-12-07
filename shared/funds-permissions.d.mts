export type FundsSectionPermission = 'fundsHistoryView' | 'fundsLedgerView' | 'fundsTransfersView' | 'fundsAccountsView';
export const fundsSectionMarker: 'fundsSectionPermissions';
export const fundsSections: { key: FundsSectionPermission; label: string; view: 'history' | 'ledger' | 'transfers' | 'accounts' }[];
export function hasFundsPermission(permissions: readonly string[], key: string): boolean;
export function upgradeFundsPermissions(permissions: readonly string[]): string[];
