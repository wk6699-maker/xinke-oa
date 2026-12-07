// Read-only assessment; this does not create associations or modify business data.
export function auditInvoiceMigration(payload) {
  const inventory = payload.inventory || {};
  const documents = inventory.documents || [];
  const results = [];
  const add = (type, record, status, reason) => results.push({ type, id: record.id || null, status, reason });
  const documentsById = new Map();
  for (const document of documents) {
    const matches = documentsById.get(document.id) || [];
    matches.push(document);
    documentsById.set(document.id, matches);
  }

  for (const [type, records] of [['cost', payload.costs || []], ['payment', payload.payments || []]]) {
    const identityCounts = new Map();
    for (const record of records) if (record.id) identityCounts.set(record.id, (identityCounts.get(record.id) || 0) + 1);
    for (const record of records) {
      if (!record.sourceId && !record.sourceLineId) continue;
      if (!record.id || !record.sourceId || !record.sourceLineId) { add(type, record, 'review', 'missingIdentity'); continue; }
      if (identityCounts.get(record.id) !== 1) { add(type, record, 'review', 'duplicateIdentity'); continue; }
      const sources = documentsById.get(record.sourceId) || [];
      if (sources.length !== 1) { add(type, record, 'review', 'sourceUnavailable'); continue; }
      const source = sources[0];
      if (source.status !== 'confirmed') { add(type, record, 'review', 'sourceNotConfirmed'); continue; }
      if (!Number.isInteger(source.confirmation) || source.confirmation < 1) { add(type, record, 'review', 'missingConfirmation'); continue; }
      if (record.sourceVersion != null && record.sourceVersion !== source.confirmation) { add(type, record, 'review', 'confirmationMismatch'); continue; }
      if (record.sourceVersion == null && source.confirmation !== 1) { add(type, record, 'review', 'missingConfirmation'); continue; }
      const lines = (source.lines || []).filter(line => line.id === record.sourceLineId);
      if (lines.length !== 1) { add(type, record, 'review', 'lineUnavailableOrAmbiguous'); continue; }
      add(type, record, 'candidate', 'uniqueSource');
    }
  }
  const counts = results.reduce((result, item) => {
    result[item.status]++;
    return result;
  }, { candidate: 0, review: 0 });
  return { results, counts };
}
