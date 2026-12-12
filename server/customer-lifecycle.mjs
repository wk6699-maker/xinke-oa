import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

export class CustomerDeletionError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function deleteCustomer(state, userId, clientId, command, requirePermission) {
  const current = state.payload || {};
  requirePermission(current, userId, ['clientDelete']);
  if (!command || typeof command.operationId !== 'string' || !command.operationId.trim() || command.operationId.length > 128 || !Number.isSafeInteger(command.expectedVersion)) {
    throw new CustomerDeletionError(400, '删除请求无效');
  }
  const operation = current.customerLifecycle?.operations;
  const previous = operation && Object.hasOwn(operation, command.operationId) ? operation[command.operationId] : undefined;
  if (previous) {
    if (previous.userId !== userId || previous.clientId !== clientId || previous.expectedVersion !== command.expectedVersion) throw new CustomerDeletionError(409, '操作编号已被其他请求使用');
    for (const permission of previous.permissions) requirePermission(current, userId, [permission]);
    return { payload: current, result: { clientId, cleanupPending: customerCleanupPending(current, command.operationId) }, replay: true };
  }
  if (state.version !== command.expectedVersion) throw new CustomerDeletionError(409, '数据已更新，请刷新后重试');
  const client = (current.clients || []).find(item => item.id === clientId);
  if (!client) throw new CustomerDeletionError(404, '客户不存在');
  const collections = { records: 'feeDelete', payments: 'paymentDelete', costs: 'costDelete', customerInfos: 'infoDelete' };
  const related = Object.keys(collections).flatMap(key => (current[key] || []).filter(item => item.clientId === clientId));
  const docs = (current.inventory?.documents || []);
  const feeIds = new Set((current.records || []).filter(item => item.clientId === clientId).map(item => item.docId));
  if (related.some(item => item.sourceId) || docs.some(item => item.clientId === clientId || (item.kind === 'dispatch' && feeIds.has(item.feeDocId)))) {
    throw new CustomerDeletionError(409, '客户存在库存关联业务，不能直接删除');
  }
  for (const [key, permission] of Object.entries(collections)) {
    if ((current[key] || []).some(item => item.clientId === clientId)) requirePermission(current, userId, [permission]);
  }
  const next = structuredClone(current);
  next.clients = next.clients.filter(item => item.id !== clientId);
  for (const key of Object.keys(collections)) next[key] = (next[key] || []).filter(item => item.clientId !== clientId);
  next.customerLifecycle ||= { deletedClientIds: [], operations: {}, cleanup: [] };
  next.customerLifecycle.deletedClientIds.push(clientId);
  const attachments = new Map([client, ...related].flatMap(item => item.attachments || []).map(item => [item.id, item]));
  for (const attachment of attachments.values()) {
    next.customerLifecycle.cleanup.push({ operationId: command.operationId, attachmentId: attachment.id, url: attachment.url, status: 'pending', attempts: 0, nextAttemptAt: 0 });
  }
  const actor = (current.users || []).find(item => item.id === userId);
  const auditId = randomUUID();
  next.auditLogs = [{ id: auditId, userId, username: actor.username || actor.name, action: 'delete', entity: '客户', entityId: clientId, summary: `删除客户：${client.company || clientId}`, createdAt: new Date().toISOString() }, ...(current.auditLogs || [])].slice(0, 1000);
  next.customerLifecycle.operations = { ...next.customerLifecycle.operations, [command.operationId]: { userId, clientId, expectedVersion: command.expectedVersion, auditId, permissions: ['clientDelete', ...Object.entries(collections).filter(([key]) => (current[key] || []).some(item => item.clientId === clientId)).map(([, permission]) => permission)] } };
  return { payload: next, result: { clientId, cleanupPending: attachments.size > 0 } };
}

function attachmentReferences(payload) {
  const references = [];
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (Array.isArray(value.attachments)) references.push(...value.attachments);
    for (const [key, item] of Object.entries(value)) if (key !== 'attachments') visit(item);
  }
  for (const [key, value] of Object.entries(payload || {})) if (key !== 'customerLifecycle') visit(value);
  return references;
}

// Earliest moment at which some pending task becomes due, or Infinity when no
// task is pending. This is the whole short-circuit predicate for the 5s sweep,
// which otherwise reads and parses the whole 1.5MB state payload every tick
// even when the queue is empty (measured 15.5ms per tick, ~11s of blocked main
// thread per hour).
//
// The sweep may skip a tick only when BOTH hold:
//   - now < this value (the clock cannot make a task due), and
//   - the state version is unchanged since the last sweep (no other process can
//     have enqueued a task; the queue itself only changes through a write).
// The version check alone is not enough: a task inside its backoff window does
// not change the version, so relying on it would strand that task forever.
// A pending task without a retry timestamp yields 0, i.e. "due now", so
// historical or hand-written records are never skipped indefinitely.
export function cleanupEarliestDueAt(lifecycle) {
  const tasks = lifecycle?.cleanup;
  if (!Array.isArray(tasks)) return Infinity;
  let earliest = Infinity;
  for (const task of tasks) {
    if (!task || task.status !== 'pending') continue;
    const dueAt = Number(task.nextAttemptAt);
    const normalized = Number.isFinite(dueAt) ? dueAt : 0;
    if (normalized < earliest) earliest = normalized;
  }
  return earliest;
}

// Called while holding the state-store write lock, so references cannot change
// between the last check and unlinking a file, including in another API process.
export function cleanCustomerAttachments(payload, uploadsDir, now = Date.now()) {
  const tasks = payload.customerLifecycle?.cleanup || [];
  const references = attachmentReferences(payload);
  let changed = false;
  for (const task of tasks) {
    if (task.status !== 'pending' || task.nextAttemptAt > now) continue;
    changed = true;
    task.attempts += 1;
    try {
      if (typeof task.attachmentId !== 'string' || !/^upload-[0-9a-f-]{36}\.[a-z0-9]+$/i.test(task.attachmentId) || task.url !== `/uploads/${encodeURIComponent(task.attachmentId)}`) {
        throw new Error('INVALID_ATTACHMENT_IDENTITY');
      }
      if (references.some(item => item.id === task.attachmentId || item.url === task.url)) {
        task.status = 'shared';
      } else {
        const path = resolve(uploadsDir, task.attachmentId);
        if (existsSync(path)) {
          if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error('INVALID_ATTACHMENT_FILE');
          unlinkSync(path);
        }
        task.status = 'done';
      }
      delete task.error;
    } catch (error) {
      task.error = error.code || error.message;
      task.nextAttemptAt = now + Math.min(1000 * 2 ** task.attempts, 60000);
      if (task.attempts >= 8) task.status = 'failed';
    }
  }
  return changed;
}

export function customerCleanupPending(payload, operationId) {
  return (payload.customerLifecycle?.cleanup || []).some(item => item.operationId === operationId && ['pending', 'failed'].includes(item.status));
}

export function protectCustomerDeletion(current, next) {
  next.customerLifecycle = current.customerLifecycle;
  delete next.deletedClientIds;
  if ((current.clients || []).some(item => !(next.clients || []).some(candidate => candidate.id === item.id))) {
    throw new CustomerDeletionError(409, '请通过客户删除操作删除客户');
  }
  const deletionLogs = new Set(Object.values(current.customerLifecycle?.operations || {}).map(item => item.auditId));
  const retainedLogs = (current.auditLogs || []).filter(item => deletionLogs.has(item.id));
  next.auditLogs = [...retainedLogs, ...(next.auditLogs || []).filter(item => !deletionLogs.has(item.id))].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 1000);
  const deleted = new Set(current.customerLifecycle?.deletedClientIds || []);
  for (const key of ['clients', 'records', 'payments', 'costs', 'customerInfos']) {
    if ((next[key] || []).some(item => deleted.has(key === 'clients' ? item.id : item.clientId))) {
      throw new CustomerDeletionError(409, '客户已删除，请刷新后重试');
    }
  }
  const references = attachmentReferences(next);
  const existingReferences = attachmentReferences(current);
  for (const task of current.customerLifecycle?.cleanup || []) {
    const matches = item => item.id === task.attachmentId || item.url === task.url;
    if (!existingReferences.some(matches) && references.some(matches)) throw new CustomerDeletionError(409, '附件已进入删除清理流程，请重新上传');
  }
}
