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
