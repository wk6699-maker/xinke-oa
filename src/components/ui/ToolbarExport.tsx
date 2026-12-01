/**
 * 工具条「导出」按钮：图标、文案、禁用态与权限收在这里，页面只传导出回调与状态。
 * canExport=false 时整颗按钮不渲染；导出进行中用 loadingLabel 反馈。
 */
import { Download } from "lucide-react";

export function ToolbarExport({
  onExport,
  disabled = false,
  loading = false,
  canExport = true,
  label = "导出",
  loadingLabel = "正在导出",
  className = "secondary-btn",
}: {
  onExport: () => void;
  disabled?: boolean;
  loading?: boolean;
  canExport?: boolean;
  label?: string;
  loadingLabel?: string;
  className?: string;
}) {
  if (!canExport) return null;
  return (
    <button
      type="button"
      className={className}
      disabled={disabled || loading}
      onClick={onExport}
    >
      <Download size={15} aria-hidden="true" />
      {loading ? loadingLabel : label}
    </button>
  );
}
