CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, age_at TEXT, balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0));
CREATE TABLE IF NOT EXISTS sessions(
 hash text PRIMARY KEY, uid INTEGER REFERENCES users(id), expires TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rounds(
 id TEXT PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('arena','wheel')),
 owner INTEGER REFERENCES users(id), target text, price INTEGER, stake INTEGER,
 seed text NOT NULL, commitment text NOT NULL, deadline INTEGER NOT NULL,
 status text NOT NULL CHECK(status IN ('open','done','refund','expired')),
 ticket INTEGER, winner INTEGER REFERENCES users(id));
CREATE UNIQUE INDEX IF NOT EXISTS one_room ON rounds(kind) WHERE kind='arena' AND status='open';
CREATE TABLE IF NOT EXISTS entries(
 rid TEXT REFERENCES rounds(id), uid INTEGER REFERENCES users(id), amount INTEGER NOT NULL CHECK(amount>0),
 salt text NOT NULL, pos INTEGER PRIMARY KEY, UNIQUE(rid,uid));
CREATE TABLE IF NOT EXISTS ledger(
 id INTEGER PRIMARY KEY, uid INTEGER REFERENCES users(id), delta INTEGER NOT NULL, balance INTEGER NOT NULL,
 reason text NOT NULL, rid TEXT REFERENCES rounds(id), created TEXT DEFAULT (CURRENT_TIMESTAMP), UNIQUE(uid,reason,rid));
CREATE UNIQUE INDEX IF NOT EXISTS welcome ON ledger(uid) WHERE reason='welcome';
CREATE TABLE IF NOT EXISTS requests(
 uid INTEGER REFERENCES users(id), key TEXT, fingerprint text NOT NULL, response TEXT NOT NULL, PRIMARY KEY(uid,key));
CREATE TABLE IF NOT EXISTS inventory(
 id INTEGER PRIMARY KEY, uid INTEGER REFERENCES users(id), item text NOT NULL, rid TEXT UNIQUE REFERENCES rounds(id),
 status text DEFAULT 'available' NOT NULL CHECK(status IN ('available','reserved','processing','sent','review')));
CREATE TABLE IF NOT EXISTS withdrawals(
 id INTEGER PRIMARY KEY, item INTEGER REFERENCES inventory(id), status text NOT NULL DEFAULT 'pending'
 CHECK(status IN ('pending','processing','cancelled','done','review','failed')));
CREATE UNIQUE INDEX IF NOT EXISTS active_request ON withdrawals(item) WHERE status NOT IN ('cancelled','failed');
CREATE TABLE IF NOT EXISTS withdrawal_events (
 id INTEGER PRIMARY KEY, request_id INTEGER REFERENCES withdrawals(id),
 status TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP)
);
CREATE TRIGGER IF NOT EXISTS withdrawal_insert BEFORE INSERT ON withdrawals BEGIN
 SELECT CASE WHEN NEW.status!='pending' OR NOT EXISTS(SELECT 1 FROM inventory WHERE id=NEW.item AND status='available') THEN RAISE(ABORT,'item unavailable') END;
 UPDATE inventory SET status='reserved' WHERE id=NEW.item;
END;
CREATE TRIGGER IF NOT EXISTS withdrawal_update BEFORE UPDATE ON withdrawals BEGIN
 SELECT CASE WHEN NEW.item!=OLD.item OR NOT ((OLD.status='pending' AND NEW.status IN ('cancelled','processing')) OR (OLD.status='processing' AND NEW.status IN ('review','failed','done')) OR (OLD.status='review' AND NEW.status IN ('failed','done'))) THEN RAISE(ABORT,'illegal transition') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory WHERE id=NEW.item AND status=CASE OLD.status WHEN 'pending' THEN 'reserved' ELSE OLD.status END) THEN RAISE(ABORT,'item unavailable') END;
 UPDATE inventory SET status=CASE NEW.status WHEN 'cancelled' THEN 'available' WHEN 'failed' THEN 'available' WHEN 'done' THEN 'sent' ELSE NEW.status END WHERE id=NEW.item;
END;
CREATE TRIGGER IF NOT EXISTS withdrawal_delete BEFORE DELETE ON withdrawals BEGIN SELECT RAISE(ABORT,'illegal operation'); END;
CREATE TRIGGER IF NOT EXISTS withdrawal_log_insert AFTER INSERT ON withdrawals BEGIN INSERT INTO withdrawal_events(request_id,status) VALUES(NEW.id,NEW.status); END;
CREATE TRIGGER IF NOT EXISTS withdrawal_log_update AFTER UPDATE ON withdrawals BEGIN INSERT INTO withdrawal_events(request_id,status) VALUES(NEW.id,NEW.status); END;
