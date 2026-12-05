// 轻量 toast 提示（#19 批 6c）：从 App.tsx 的 toast/setTimeout 逻辑抽出，行为不变。
import { useCallback, useRef, useState } from "react";

export function useToastNotice() {
  const [toast, setToast] = useState("");
  const toastTimeout = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    if (toastTimeout.current !== null) window.clearTimeout(toastTimeout.current);
    setToast(message);
    toastTimeout.current = window.setTimeout(() => {
      setToast("");
      toastTimeout.current = null;
    }, 8000);
  }, []);

  return { toast, notify };
}
