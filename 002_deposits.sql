CREATE TABLE IF NOT EXISTS deposit_orders (
 id TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES users(id),
 amount_xtr integer NOT NULL CHECK(amount_xtr > 0),
 status text NOT NULL DEFAULT 'CREATED' CHECK(status IN ('CREATED','PAID','CANCELED')),
 invoice_payload text NOT NULL UNIQUE, telegram_charge_id text UNIQUE,
 created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP), paid_at TEXT,
 CHECK ((status='PAID') = (paid_at IS NOT NULL AND telegram_charge_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS ledger_entries (
 id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES users(id),
 delta INTEGER NOT NULL, idempotency_key text NOT NULL UNIQUE,
 reason text NOT NULL, created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
);
