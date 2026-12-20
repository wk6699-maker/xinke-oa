export const fundsSectionMarker = 'fundsSectionPermissions';
// 票 05：资金核实页签下线，资金账户管理只剩账户流水、资金划转、账户管理三个板块。
export const fundsSections = [
  { key: 'fundsLedgerView', label: '账户流水', view: 'ledger' },
  { key: 'fundsTransfersView', label: '资金划转', view: 'transfers' },
  { key: 'fundsAccountsView', label: '账户管理', view: 'accounts' },
];

export function hasFundsPermission(permissions, key) {
  const configured = permissions.includes(fundsSectionMarker) || fundsSections.some(section => permissions.includes(section.key));
  const section = fundsSections.find(section => section.key === key);
  if (section) return permissions.includes('fundsView') && (configured
    ? permissions.includes(key)
    : true);
  if (!configured) return permissions.includes(key);
  const sections = {
    fundsTransfer: ['fundsTransfersView'],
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
