/** 编辑器可引用 hooks 列表（P2-7：查看器/编辑器的 hooks 管理共用）。 */
import { useState } from "react";

export function useHooksState(initialHooks: string[] = []) {
  const [hooks, setHooks] = useState<string[]>(initialHooks);
  const [newHook, setNewHook] = useState("");
  const add = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setHooks((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setNewHook("");
  };
  const remove = (name: string) => {
    setHooks((prev) => prev.filter((hook) => hook !== name));
    setNewHook(name);
  };
  return { hooks, setHooks, newHook, setNewHook, add, remove };
}
