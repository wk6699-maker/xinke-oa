/**
 * 凭据处理：持久化前剥离用户与企业信息密码，回填时用待提交密码补齐，避免密码下发到前端快照。
 */
import type { CompanyInfoEntry, StoredData, User } from "../types/domain";

export function withoutUserPasswords(users: User[]): User[] {
  return users.map(({ password: _password, ...user }) => user);
}

export function withPendingUserPasswords(data: StoredData, pending: ReadonlyMap<string, string>): StoredData {
  if (!pending.size) return data;
  return {
    ...data,
    users: data.users.map((user) => {
      const password = pending.get(user.id);
      return password ? { ...user, password } : user;
    }),
  };
}

export function withoutCompanyInfoPasswords(entries: CompanyInfoEntry[]): CompanyInfoEntry[] {
  return entries.map((entry) => ({ ...entry, password: "" }));
}

export function withPendingCompanyInfoPasswords(data: StoredData, pending: ReadonlyMap<string, string>): StoredData {
  if (!pending.size) return data;
  return {
    ...data,
    companyInfoEntries: data.companyInfoEntries.map((entry) => {
      const password = pending.get(entry.id);
      return password ? { ...entry, password } : entry;
    }),
  };
}
