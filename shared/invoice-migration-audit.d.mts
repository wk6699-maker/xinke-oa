export type MigrationAuditRecord = { id?: string; sourceId?: string; sourceLineId?: string; sourceVersion?: number };
export type MigrationAuditDocument = { id: string; status: string; confirmation?: number; lines?: { id?: string }[] };
export function auditInvoiceMigration(payload: { inventory?: { documents?: MigrationAuditDocument[] }; costs?: MigrationAuditRecord[]; payments?: MigrationAuditRecord[] }): { results: { type: 'cost' | 'payment'; id: string | null; status: 'candidate' | 'review'; reason: string }[]; counts: { candidate: number; review: number } };
