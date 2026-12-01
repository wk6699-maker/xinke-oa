/**
 * 工具条「清除筛选」按钮：只在页面上确有筛选条件时出现，点击后由页面把自己的字段置空。
 * 显示条件与按钮外观收在这里，各页只传 filtered 与 onClear，避免四套写法散落。
 */
export function ToolbarClear({
  filtered,
  onClear,
  label = "清除筛选",
}: {
  filtered: boolean;
  onClear: () => void;
  label?: string;
}) {
  if (!filtered) return null;
  return (
    <button type="button" className="secondary-btn" onClick={onClear}>
      {label}
    </button>
  );
}
