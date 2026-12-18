/**
 * 页签行工具条槽位。
 * 外壳（公司费用管理、退款管理）在页签行里留一个空位，并通过这个 context 告诉页签内容：
 * 你的「筛选 / 搜索 / 全部类型 / 导出」应当紧挨着页签后面排，而不是另起一行。
 * 页签内容用 createPortal 把自己的工具条塞进槽位；非当前页签拿不到槽位，隐藏面板里不会再出现一份同名按钮。
 *
 * `embedded` 为 true 表示内容渲染在带页签行的板块外壳内：工具条只走槽位；槽位尚未挂载（首帧）
 * 时先不渲染，避免工具条短暂地出现在内容区里。
 */
import { createContext } from "react";

export type TabRowToolbarSlot = {
  slot: HTMLDivElement | null;
  embedded: boolean;
};

export const tabRowToolbarContext = createContext<TabRowToolbarSlot>({
  slot: null,
  embedded: false,
});
