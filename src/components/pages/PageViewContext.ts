import type { PermissionKey } from "../../types/domain";

/**
 * 页面装配的上下文：App 把页面的全部数据与回调汇成这个对象，
 * 每个页面视图只按需从 ctx 上取字段。
 */
export type PageAssemblyContext = {
  active: string;
  financialView: string;
  session: any;
  canAccess: (permission: PermissionKey) => boolean;
  apiFetch: (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>;
  notify: (message: string) => void;
  money: (value: number, options?: { decimals?: number }) => string;
  formatClientCreatedAt: (createdAt: string) => string;
  [key: string]: any;
};
