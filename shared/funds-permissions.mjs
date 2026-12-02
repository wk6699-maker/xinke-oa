export const fundsSectionMarker = 'fundsSectionPermissions';
export const fundsSections = [
  { key: 'fundsHistoryView', label: '资金核实', view: 'history' },
  { key: 'fundsLedgerView', label: '账户流水', view: 'ledger' },
  { key: 'fundsTransfersView', label: '转账记录', view: 'transfers' },
  { key: 'fundsAccountsView', label: '账户管理', view: 'accounts' },
  { key: 'fundsAuditView', label: '账目审计', view: 'audit' },
];

export function hasFundsPermission(permissions, key) {
  const configured = permissions.includes(fundsSectionMarker) || fundsSections.some(section => permissions.includes(section.key));
  const section = fundsSections.find(section => section.key === key);
  if (key === 'fundsHistoryView' || key === 'fundsReconcile') return configured
    ? permissions.includes('fundsHistoryView')
    : permissions.includes('fundsView') && permissions.includes('fundsReconcile');
  if (section) return permissions.includes('fundsView') && (configured
    ? permissions.includes(key)
    : key !== 'fundsHistoryView' || permissions.includes('fundsReconcile'));
  if (!configured) return permissions.includes(key);
  const sections = {
    fundsReconcile: ['fundsHistoryView'], fundsTransfer: ['fundsTransfersView'],
    fundsCorrect: ['fundsLedgerView', 'fundsTransfersView'],
    fundsExport: fundsSections.map(section => section.key),
  };
  if (Object.hasOwn(sections, key)) return sections[key].some(section => hasFundsPermission(permissions, section));
  return permissions.includes(key);
}

export function upgradeFundsPermissions(permissions) {
  if (!permissions.includes('fundsView') || permissions.includes(fundsSectionMarker) || fundsSections.some(section => permissions.includes(section.key))) return [...permissions];
  return [...new Set([...permissions, fundsSectionMarker, ...fundsSections.filter(section => hasFundsPermission(permissions, section.key)).map(section => section.key)])];
}
