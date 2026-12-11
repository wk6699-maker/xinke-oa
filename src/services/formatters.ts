/**
 * 通用格式化：本地日期键、单据编号生成、日期时间输入值、登录标识与密码强度、货币显示。
 */
import type { Client, DailyExpense, RecordItem } from "../types/domain";

export const companyInfoExternalUrl = (value: string) => {
  const url = value.trim();
  if (!url) return "";
  return /^(https?:\/\/|mailto:|tel:)/i.test(url) ? url : `https://${url}`;
};

export const localDateKey = (value = new Date()) => {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
};

export const makeDocId = (_date: string, records: RecordItem[]) => {
  // Document IDs are issued from the current local date and are immutable after creation.
  const prefix = localDateKey();
  const next =
    records
      .filter((record) => record.docId?.startsWith(prefix))
      .reduce(
        (max, record) =>
          Math.max(max, Number(String(record.docId).slice(prefix.length)) || 0),
        0,
      ) + 1;
  return `${prefix}${String(next).padStart(4, "0")}`;
};

export const makeDailyExpenseDocId = (_date: string, expenses: DailyExpense[]) => {
  // Issue the ID once from today's local date; the expense date is independent.
  const prefix = localDateKey();
  const next =
    expenses
      .filter((expense) => expense.docId?.startsWith(prefix))
      .reduce(
        (max, expense) =>
          Math.max(max, Number(expense.docId.slice(-4)) || 4999),
        4999,
      ) + 1;
  return `${prefix}${String(Math.max(5000, next)).padStart(4, "0")}`;
};

export const toLocalDateTimeInputValue = (value: string | Date = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
};

export const normalizeLoginIdentifier = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, "");

export const isPasswordValid = (value: string) => {
  const types = [
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /\d/.test(value),
    /[^A-Za-z0-9\s]/.test(value),
  ].filter(Boolean).length;
  return value.length >= 8 && types >= 3;
};

export const money = (n: number) =>
  "¥" +
  n.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const formatClientCreatedAt = (value: string) => {
  if (!value) return "未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const datePart = date
    .toLocaleDateString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
    .replace(/\//g, "-");
  const timePart = /T\d{2}:\d{2}/.test(value)
    ? date.toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "00:00";
  return `${datePart} ${timePart}`;
};

const customerNameLength = (client: Client) =>
  Array.from(client.company || client.name || "").length;

/**
 * 客户名排序：先按名称长度，再按中文名。
 * 两个键都必须容忍缺字段——company 与 name 同时缺失时，旧写法
 * `(a.company || a.name).localeCompare(...)` 会对 undefined 调方法直接抛错，
 * 调用点在客户目录页的渲染路径上，抛出即整页白屏。
 */
export const sortClientsByNameLength = (items: Client[]) =>
  [...items].sort((a, b) => {
    const lengthDifference = customerNameLength(a) - customerNameLength(b);
    return (
      lengthDifference ||
      String(a.company || a.name || "").localeCompare(String(b.company || b.name || ""), "zh-CN")
    );
  });

export const compareTextLength = (left: string, right: string) => {
  const lengthDifference =
    Array.from(left.trim()).length - Array.from(right.trim()).length;
  return lengthDifference || left.localeCompare(right, "zh-CN");
};

export const sortTextValues = (items: string[]) => [...items].sort(compareTextLength);

export const monthsBetween = (start: string, end: string) => {
  if (!start || !end) return 0;
  const s = new Date(start),
    e = new Date(end);
  if (e < s) return 0;
  return (
    (e.getFullYear() - s.getFullYear()) * 12 + e.getMonth() - s.getMonth() + 1
  );
};
