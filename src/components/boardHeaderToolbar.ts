/**
 * 板块头签行的工具条槽位：卡片第一行（`.supplier-accounting-header`）里
 * 标题之后留一个空 div，当前页签把「筛选 / 搜索 / 下拉 / 导出」等控件
 * 用 createPortal 投进来，控件因此紧挨标题排列，不另占一行。
 *
 * 公司费用管理、借款还款管理、退款管理与财务组的公司费用付款管理共用这一份槽位；
 * `embedded` 为 false 表示内容不在板块外壳里（独立页面、静态渲染），
 * 此时内容组件按原来的内联标题行布局渲染。
 */
import { createContext } from "react";

export type BoardHeaderToolbarSlot = {
  slot: HTMLDivElement | null;
  embedded: boolean;
};

export const boardHeaderToolbarContext = createContext<BoardHeaderToolbarSlot>({
  slot: null,
  embedded: false,
});

/**
 * 板块页签行的操作槽位：页签按钮右侧留一个空 div，当前页签把「登记记录 /
 * 费用类型 / 导入 / 登记工资」这类操作按钮用 createPortal 投进来，按钮因此
 * 与页签同排、靠右，随页签切换；筛选与搜索仍留在头签行的工具条里。
 *
 * 没有页签行的板块（例如未授予工资权限时的公司费用管理）不提供槽位，
 * 内容组件把操作按钮并回工具条，保持原来的单行布局。
 */
export type BoardTabActionsSlot = {
  slot: HTMLDivElement | null;
};

export const boardTabActionsContext = createContext<BoardTabActionsSlot>({ slot: null });
