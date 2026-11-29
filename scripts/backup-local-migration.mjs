import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sourceState } from './migrate-sqlite-to-mysql.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
function manifest(directory, prefix = '') {
  return readdirSync(directory).sort().flatMap(name => {
    const path = join(directory, name);
    const relative = prefix ? `${prefix}/${name}` : name;
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error('Symlinks are not supported in attachment backups.');
    return stat.isDirectory() ? manifest(path, relative) : [{ path: relative, bytes: stat.size, sha256: sha(readFileSync(path)) }];
  });
}
export function backupLocal(root, destination) {
  if (!destination) throw new Error('An explicit private backup destination is required. Stop the local API first.');
  if (existsSync(destination)) throw new Error('Backup destination already exists.');
  const sqlitePath = resolve(root, 'data/xinke-email.sqlite');
  const uploads = resolve(root, 'uploads');
  const before = sourceState(sqlitePath);
  mkdirSync(destination, { recursive: true });
  const snapshot = resolve(destination, 'database.sqlite');
  const db = new DatabaseSync(sqlitePath);
  let locked = false;
  try {
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare('VACUUM INTO ?').run(snapshot);
    db.exec('BEGIN IMMEDIATE');
    locked = true;
    const backedUp = sourceState(snapshot);
    const current = db.prepare('SELECT id, version, payload, updated_at FROM app_state').all();
    if (sha(JSON.stringify(before)) !== sha(JSON.stringify(backedUp)) || current.length !== 1 || current[0].id !== 1 || current[0].payload !== before.payload || current[0].version !== before.version || new Date(current[0].updated_at).toISOString().slice(0, 23).replace('T', ' ') !== before.updated_at) throw new Error('Source changed during backup.');
    const files = manifest(uploads);
    cpSync(uploads, resolve(destination, 'uploads'), { recursive: true, force: false, errorOnExist: true });
    if (sha(JSON.stringify(files)) !== sha(JSON.stringify(manifest(uploads))) || sha(JSON.stringify(files)) !== sha(JSON.stringify(manifest(resolve(destination, 'uploads'))))) throw new Error('Attachment backup mismatch.');
    // Restore into a separate directory without replacing the live SQLite or uploads.
    const restore = resolve(destination, 'restore-check');
    mkdirSync(restore);
    cpSync(snapshot, resolve(restore, 'database.sqlite'));
    cpSync(resolve(destination, 'uploads'), resolve(restore, 'uploads'), { recursive: true });
    if (sha(JSON.stringify(sourceState(resolve(restore, 'database.sqlite')))) !== sha(JSON.stringify(before)) || sha(JSON.stringify(manifest(resolve(restore, 'uploads')))) !== sha(JSON.stringify(files))) throw new Error('Restore verification failed.');
    const report = { verified: true, restoredCopyVerified: true, version: before.version, updatedAt: before.updated_at, payloadBytes: Buffer.byteLength(before.payload), payloadSha256: sha(before.payload), databaseSha256: sha(readFileSync(snapshot)), attachmentCount: files.length, attachmentBytes: files.reduce((sum, file) => sum + file.bytes, 0), attachmentManifestSha256: sha(JSON.stringify(files)), createdAt: new Date().toISOString() };
    writeFileSync(resolve(destination, 'attachments.json'), JSON.stringify(files, null, 2), { flag: 'wx' });
    writeFileSync(resolve(destination, 'backup-report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    return report;
  } finally {
    if (locked) db.exec('ROLLBACK');
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  console.log(JSON.stringify(backupLocal(root, process.argv[2]), null, 2));
}
