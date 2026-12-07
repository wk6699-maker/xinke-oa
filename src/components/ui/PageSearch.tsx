import { Search } from "lucide-react";

/** 工具条内的关键字搜索框，样式统一为公共 .search-wrap。 */
export function PageSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  return (
    <label className="search-wrap">
      <Search size={14} />
      <input
        value={value}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
