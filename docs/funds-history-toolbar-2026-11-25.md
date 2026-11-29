# Funds history toolbar and source references

## Scope

- Only the active transfer-history tab may render its filter/export portals.
- Historical verification toolbar order: date filter button, search, inline issue-type select, clear filters (when active), export.
- The button is labeled 筛选. Its compact anchored popover contains only start/end dates and matches the invoice ledger; issue type is outside the popover after search.
- Clearing filters resets search text, start/end dates, and issue selection together.
- Source numbers use exact, permission-checked business references. A multi-record source requires selection; missing references are not guessed.
- Payment methods show only the explicitly associated funds account name. No account is inferred from generic payment-method text.
- History view enrichment does not modify evidence fingerprints, payment amounts, posting state, or balances.

## Verification

- TypeScript: `npx tsc -b` passed.
- Unit: fundsHistoryAccountLabel, fundsHistoryReconcile, fundsHistory, fundsSource, customerReceiptFunds: 27 tests passed.
- Browser: funds-accounts `history toolbar` regression passed, including desktop/mobile popover layout, clearing all conditions, and tab-switch duplicate prevention.
- Screenshots: `test-results/history-filter-desktop.png`, `test-results/history-filter-mobile.png`.
- Broader costPaymentFunds suite: 3 passed, 1 failed. The existing cashier fixture lacks fundsView and still expects per-account grant removal to revoke access; current production authorization uses grouped permissions. No authorization behavior was changed for this task.
- Local API restarted on port 8788 against MySQL 127.0.0.1:3307/xinke_oa_local. No production deployment or business-data modification performed.
