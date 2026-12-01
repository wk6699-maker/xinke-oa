/**
 * 模块同步队列的 hook 封装：首次渲染创建 ModuleSyncQueue，返回绑定该实例的 sync 方法。
 */
import { useRef } from "react";
import { ModuleSyncQueue, type ApiFetch } from "../services/moduleSyncQueue";

export function useModuleSync(
  apiFetch: ApiFetch,
  serverVersion: { current: number | null },
) {
  const queue = useRef<ModuleSyncQueue | null>(null);
  if (!queue.current) queue.current = new ModuleSyncQueue(apiFetch, serverVersion);
  return queue.current.sync.bind(queue.current);
}
