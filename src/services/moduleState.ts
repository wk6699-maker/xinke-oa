export type SyncModule =
  | "companyInfoEntries"
  | "customerInfos"
  | "clients"
  | "records"
  | "payments"
  | "costs"
  | "dailyExpenses"
  | "permissionGroups"
  | "users";

export type ModulePayload<T = unknown> = {
  module: SyncModule;
  items: T[];
  version?: number;
};

export function createModulePayload<T>(module: SyncModule, items: T[], version?: number): ModulePayload<T> {
  return { module, items, ...(version === undefined ? {} : { version }) };
}
