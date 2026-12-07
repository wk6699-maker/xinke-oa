/**
 * 防抖值（P2-8 派生 hooks 下沉）：输入/日期筛选在变化后延迟触发下游重算，
 * 用于避免逐键请求。
 */
import { useEffect, useState } from "react";

export function useDebouncedValue<T>(value: T, delayMs = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
