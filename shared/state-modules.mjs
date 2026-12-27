/**
 * 可按模块级 PUT 单独提交的状态集合键（前后端同一份清单）。
 *
 * 前端据此决定「这次保存要发哪几个模块」，服务端 `handleStateModulePut`
 * 据此决定「允许写哪些模块键」。只收数组型集合：模块级写接口的契约是
 * `body: { items: [...] }`；`supplierDetails` / `emailSchedule` / `regionCatalog`
 * 是对象，`deletedClientIds` 是非集合字段，它们变化时前端回退整包 PUT。
 */
export const stateArrayModules = [
  'clients',
  'clientGroups',
  'clientSubgroups',
  'records',
  'payments',
  'costs',
  'dailyExpenses',
  'companyInfoEntries',
  'customerInfos',
  'permissionGroups',
  'feeTypes',
  'employees',
  'costTypes',
  'dailyExpenseTypes',
  'reimbursers',
  'suppliers',
  'auditLogs',
  'users',
];
