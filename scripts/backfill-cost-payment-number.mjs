import mysql from 'mysql2/promise';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const id = process.argv[2];
if (!id) throw new Error('Provide the exact cost payment ID');
if (process.env.STORAGE_MODE !== 'mysql' || !['127.0.0.1', 'localhost', '::1'].includes(process.env.MYSQL_HOST) || process.env.MYSQL_DATABASE !== 'xinke_oa_local' || process.env.DATABASE_URL || process.env.MYSQL_URL) throw new Error('Only the local xinke_oa_local database is supported');
const connection = await mysql.createConnection({ host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT), user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE });
try {
  await connection.beginTransaction();
  const [[state]] = await connection.query('SELECT version, payload FROM app_state WHERE id = 1 FOR UPDATE');
  const payload = JSON.parse(state.payload);
  const records = (payload.costs || []).flatMap(cost => cost.paymentRecords || []);
  const matches = records.filter(record => id === '--all' || record.id === id);
  if (!matches.length) throw new Error('Payment not found');
  if (id === '--all') {
    const original = structuredClone(payload);
    const registry = payload.recordNumbering ||= { counters: {}, assigned: {} };
    const groups = Map.groupBy(matches, record => record.id);
    const used = new Set(Object.values(registry.assigned).filter(number => /^FK\d{12}$/.test(String(number))));
    for (const record of records) if (/^FK\d{12}$/.test(record.recordNumber || '')) used.add(record.recordNumber);
    const changes = [];
    for (const [paymentId, projections] of groups) {
      const existing = projections[0].recordNumber;
      if (projections.some(record => record.recordNumber !== existing || record.paymentDate !== projections[0].paymentDate)) throw new Error(`Inconsistent payment projections: ${paymentId}`);
      if (/^FK\d{12}$/.test(existing || '')) continue;
      const legacy = String(existing || '').match(/^FK-(\d{8})-(\d{5})$/);
      if (existing && !legacy) throw new Error(`Unsupported payment number: ${existing}`);
      const date = projections[0].paymentDate;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error(`Missing payment date: ${paymentId}`);
      const day = legacy?.[1] || date.replaceAll('-', '');
      const bucket = `costPayment-FK-${day}`;
      let sequence = legacy ? Number(legacy[2]) : 0;
      let number = `FK${day}${String(sequence).padStart(4, '0')}`;
      if (!sequence || used.has(number)) {
        sequence = registry.counters[bucket] || 0;
        for (const value of used) if (value.startsWith(`FK${day}`)) sequence = Math.max(sequence, Number(value.slice(-4)));
        number = `FK${day}${String(++sequence).padStart(4, '0')}`;
      }
      if (sequence > 9999) throw new Error('Daily payment number limit reached');
      used.add(number);
      registry.counters[bucket] = Math.max(registry.counters[bucket] || 0, sequence);
      registry.assigned[JSON.stringify(['costPayment', paymentId])] = number;
      for (const record of projections) record.recordNumber = number;
      changes.push({ id: paymentId, before: existing || null, recordNumber: number });
    }
    const directory = resolve('backups/database');
    mkdirSync(directory, { recursive: true });
    const backup = resolve(directory, `before-all-cost-payment-numbers-${Date.now()}.json`);
    writeFileSync(backup, JSON.stringify({ version: state.version, payload: original }), { flag: 'wx' });
    const [result] = await connection.execute('UPDATE app_state SET payload = ?, version = version + 1, updated_at = NOW(3) WHERE id = 1 AND version = ?', [JSON.stringify(payload), state.version]);
    if (result.affectedRows !== 1) throw new Error('State changed; no changes committed');
    await connection.commit();
    console.log(JSON.stringify({ changes, backup }));
  } else {
  const key = JSON.stringify(['costPayment', id]);
  const registry = payload.recordNumbering ||= { counters: {}, assigned: {} };
  if (matches.some(record => record.recordNumber) || registry.assigned[key]) throw new Error('Payment already has a number; no changes made');
  const date = matches[0].paymentDate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || matches.some(record => record.paymentDate !== date)) throw new Error('Payment dates are missing or inconsistent');
  const day = date.replaceAll('-', '');
  const bucket = `costPayment-FK-${day}`;
  const numbers = [...records.map(record => record.recordNumber), ...Object.values(registry.assigned)];
  let sequence = registry.counters[bucket] || 0;
  for (const number of numbers) {
    const match = String(number || '').match(new RegExp(`^FK-?${day}-?(\\d{4,5})$`));
    if (match) sequence = Math.max(sequence, Number(match[1]));
  }
  if (++sequence > 9999) throw new Error('Daily payment number limit reached');
  const number = `FK${day}${String(sequence).padStart(4, '0')}`;
  const directory = resolve('backups/database');
  mkdirSync(directory, { recursive: true });
  const backup = resolve(directory, `before-payment-number-${id}-${Date.now()}.json`);
  writeFileSync(backup, JSON.stringify({ version: state.version, payload: JSON.parse(state.payload) }), { flag: 'wx' });
  registry.counters[bucket] = sequence;
  registry.assigned[key] = number;
  for (const record of matches) record.recordNumber = number;
  const [result] = await connection.execute('UPDATE app_state SET payload = ?, version = version + 1, updated_at = NOW(3) WHERE id = 1 AND version = ?', [JSON.stringify(payload), state.version]);
  if (result.affectedRows !== 1) throw new Error('State changed; no changes committed');
  await connection.commit();
  console.log(JSON.stringify({ id, recordNumber: number, projections: matches.length, backup }));
  }
} catch (error) {
  await connection.rollback();
  throw error;
} finally {
  await connection.end();
}
