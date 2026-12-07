// 排序与分页辅助（#19 批 6c）：纯函数，便于单测与复用。
import type { User } from "../types/domain";

export function sortUsersByAdminFirst(users: User[]): User[] {
  return [...users].sort(
    (a, b) => Number(b.role === "管理员") - Number(a.role === "管理员"),
  );
}
