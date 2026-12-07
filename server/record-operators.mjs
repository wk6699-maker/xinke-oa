import { isDeepStrictEqual } from 'node:util';

export function stampRecordOperators(current, next, userId) {
  const actor = (current.users || []).find(item => item.id === userId);
  for (const key of ['records', 'dailyExpenses', 'payments', 'costs', 'customerInfos', 'companyInfoEntries']) {
    if (!Array.isArray(next[key])) continue;
    const previous = new Map((current[key] || []).map(item => [item.id, item]));
    next[key] = next[key].map(item => {
      const before = previous.get(item.id);
      const { operatorId, operatorName, operatorUpdatedAt, ...details } = item;
      const { operatorId: oldId, operatorName: oldName, operatorUpdatedAt: oldTime, ...oldDetails } = before || {};
      if (before && isDeepStrictEqual(details, oldDetails)) {
        // Preserve serialized evidence as well as server-owned attribution on no-op saves.
        return structuredClone(before);
      }
      return { ...details, operatorId: userId, operatorName: actor?.name || actor?.username || userId, operatorUpdatedAt: new Date().toISOString() };
    });
  }
}
