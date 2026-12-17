/**
 * 公司费用付款管理板块的标题行工具条槽位。
 * 外壳（CompanyExpensePaymentPage）把 `.supplier-accounting-header` 里工具栏位置通过 context
 * 传给页签内容，页签内容再用 createPortal 把自己那一行「筛选 / 搜索 / 全部类型 / 导出」塞进去，
 * 这样两个页签的控件都能贴在板块标题行，跟资金账户管理同一套布局。
 *
 * `embedded` 为 true 表示内容渲染在板块外壳内：工具条只走槽位；槽位尚未挂载（首帧、非当前页签）
 * 时先不渲染，避免隐藏面板里再出现一份同名按钮。
 */
import { createContext } from "react";

export type ExpensePaymentToolbarSlot = {
  slot: HTMLDivElement | null;
  embedded: boolean;
};

export const expensePaymentToolbarContext = createContext<ExpensePaymentToolbarSlot>({
  slot: null,
  embedded: false,
});
