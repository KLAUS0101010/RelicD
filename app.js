import { makeDeposits, telegramApi } from "./deposits.js";
import { handlePayment } from "./bot-payments.js";
import { startAdmin } from "./admin.js";
import Fastify from "fastify";
import serve from "@fastify/static";
import { openDatabase } from "./db.js";

import { resolve } from "node:path";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { commit, draw } from "../client/fair.js";
const env = process.env,
  token = env.BOT_TOKEN;
if (!token) throw Error("BOT_TOKEN required");
const db = openDatabase();
export const app = Fastify({ bodyLimit: 16384 });
const hash = (s) => createHash("sha256").update(s).digest("hex");
const mac = (k, s) => createHmac("sha256", k).update(s).digest();
const secret = () => randomBytes(32).toString("hex");
const check = (ok, message = "Проверьте параметры", status = 400) => {
  if (!ok) throw Object.assign(Error(message), { status });
};
const items = [
  { id: "b", name: "Полярис", price: "200" },
  { id: "a", name: "Близнецы", price: "500" },
  { id: "c", name: "Комета", price: "1000" },
];
function login(data) {
  const p = new URLSearchParams(data),
    sig = p.get("hash");
  const deny = () => check(false, "Откройте MinsUp заново в Telegram", 401);
  if (!/^[a-f0-9]{64}$/.test(sig) || new Set(p.keys()).size !== p.size) deny();
  p.delete("hash");
  p.sort();
  const expected = mac(
    mac("WebAppData", token),
    [...p].map(([k, v]) => k + "=" + v).join("\n"),
  );
  const age = Math.floor(Date.now() / 1000) - Number(p.get("auth_date"));
  if (
    !timingSafeEqual(expected, Buffer.from(sig, "hex")) ||
    !(age >= -30 && age <= 300)
  )
    deny();
  let id;
  try {
    id = JSON.parse(p.get("user")).id;
  } catch {
    deny();
  }
  if (!Number.isSafeInteger(id) || id < 1) deny();
  return String(id);
}
export const transaction = db.transaction;
async function money(q, uid, d, reason, rid = null) {
  const [u] = await q(
    "UPDATE users SET balance=balance+$2 WHERE id=$1 AND balance+$2>=0 RETURNING balance",
    uid,
    String(d),
  );
  check(u, "Недостаточно MU", 409);
  await q(
    "INSERT INTO ledger(uid,delta,balance,reason,rid) VALUES($1,$2,$3,$4,$5)",
    uid,
    String(d),
    u.balance,
    reason,
    rid,
  );
}
async function prepare(q, kind, owner = null, item = null, stake = null) {
  const r = {
    id: crypto.randomUUID(),
    kind,
    owner,
    target: item?.id ?? null,
    price: item?.price ?? null,
    stake,
    seed: secret(),
    deadline: String(Date.now() + (kind === "arena" ? 20000 : 120000)),
  };
  r.commitment = await commit(r);
  await q(
    "INSERT INTO rounds(id,kind,owner,target,price,stake,seed,deadline,commitment,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'open')",
    r.id,
    kind,
    owner,
    r.target,
    r.price,
    stake,
    r.seed,
    r.deadline,
    r.commitment,
  );
  return { ...r, status: "open" };
}
const players = (q, r) =>
  q("SELECT uid,amount,salt FROM entries WHERE rid=$1 ORDER BY pos", r.id);
async function publish(q, r, uid) {
  if (!r) return null;
  const { seed, owner, winner, ...out } = r;
  const list = await players(q, r);
  return {
    ...out,
    players: list.map((p) => ({
      amount: p.amount,
      salt: p.salt,
      me: p.uid === uid,
    })),
    ...(r.status === "open"
      ? {}
      : { seed, winner: list.findIndex((p) => p.uid === winner) }),
  };
}
async function settle(q, r) {
  const list = await players(q, r);
  let status = "done",
    ticket = null,
    winner = null;
  if (r.kind === "arena" && list.length < 2) {
    status = "refund";
    if (list.length)
      await money(q, list[0].uid, list[0].amount, "refund", r.id);
  } else {
    const result = await draw({ ...r, players: list });
    ticket = result.ticket;
    winner = list[result.winner]?.uid ?? null;
    if (r.kind === "arena")
      await money(
        q,
        winner,
        list.reduce((a, p) => a + BigInt(p.amount), 0n),
        "prize",
        r.id,
      );
    else if (winner)
      await q(
        "INSERT INTO inventory(uid,item,rid) VALUES($1,$2,$3)",
        winner,
        r.target,
        r.id,
      );
  }
  const [updated] = await q(
    "UPDATE rounds SET status=$2,ticket=$3,winner=$4 WHERE id=$1 AND status='open' RETURNING *",
    r.id,
    status,
    ticket,
    winner,
  );
  check(updated, "Раунд завершён", 409);
  return updated;
}
async function room(q) {
  let [r] = await q(
    "SELECT * FROM rounds WHERE kind='arena' AND status='open'",
  );
  if (r && +r.deadline <= Date.now()) {
    await settle(q, r);
    r = null;
  }
  return r;
}
app.setErrorHandler((e, req, res) => {
  if (!e.status && !e.statusCode) console.error(e.code || e.name);
  res
    .code(e.status || e.statusCode || 500)
    .send({ error: e.status ? e.message : "Запрос не выполнен" });
});
app.post("/api/:action", async (req, res) => {
  res.header("Cache-Control", "no-store");
  check(req.headers["content-type"]?.startsWith("application/json"));
  const b = req.body || {},
    action = req.params.action;
  if (action === "login") {
    const uid = login(b.initData),
      session = secret();
    await transaction(async (q) => {
      const user = await q(
        "INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id",
        uid,
      );
      if (user.length) await money(q, uid, 1000n, "welcome");
      await q(
        "INSERT INTO sessions VALUES($1,$2,datetime('now','+12 hours'))",
        hash(session),
        uid,
      );
    });
    return { session };
  }
  const digest = hash(req.headers.authorization || "");
  return transaction(async (q) => {
    const [user] = await q(
      "SELECT u.* FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=$1 AND expires>CURRENT_TIMESTAMP",
      digest,
    );
    check(user, "Войдите через Telegram", 401);
    const uid = user.id;
    if (action === "age") {
      await q(
        "UPDATE users SET age_at=coalesce(age_at,CURRENT_TIMESTAMP) WHERE id=$1",
        uid,
      );
      return { ok: true };
    }
    if (!user.age_at) {
      check(action === "state", "Подтвердите возраст", 403);
      return { age: false };
    }
    if (action === "state") {
      const log = await q(
        "SELECT reason,delta,balance,created,rid FROM ledger WHERE uid=$1 ORDER BY id DESC LIMIT 50",
        uid,
      );
      const inventory = await q(
        "SELECT i.item,i.id,i.status,w.id AS request FROM inventory i LEFT JOIN withdrawals w ON w.item=i.id AND w.status IN ('pending','processing','done','review') WHERE i.uid=$1 ORDER BY i.id DESC",
        uid,
      );
      return { age: true, balance: user.balance, log, inventory, items };
    }
    if (action === "arena") {
      const r = await room(q);
      const [last] = await q(
        "SELECT r.* FROM rounds r JOIN entries e ON e.rid=r.id WHERE kind='arena' AND e.uid=$1 AND status IN ('done','refund') ORDER BY e.pos DESC LIMIT 1",
        uid,
      );
      return {
        now: Date.now(),
        room: await publish(q, r, uid),
        last: await publish(q, last, uid),
      };
    }
    if (action === "proof") {
      const [r] = await q(
        "SELECT r.* FROM rounds r JOIN entries e ON e.rid=r.id WHERE e.uid=$1 AND r.id=$2",
        uid,
        b.id,
      );
      check(r, "Нет такого раунда", 404);
      return publish(q, r, uid);
    }
    const key = req.headers["idempotency-key"];
    check(
      typeof key === "string" &&
        /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key),
    );
    const fp = hash(action + JSON.stringify(b));
    const [old] = await q(
      "SELECT * FROM requests WHERE uid=$1 AND key=$2",
      uid,
      key,
    );
    if (old) {
      check(old.fingerprint === fp, "Ключ уже использован", 409);
      return old.response;
    }
    if (action === "request" || action === "cancel") {
      check(typeof b.id === "string" && /^[1-9]\d{0,17}$/.test(b.id));
      const [row] =
        action === "request"
          ? await q(
              "INSERT INTO withdrawals(item) SELECT id FROM inventory WHERE uid=$1 AND id=$2 AND status='available' RETURNING id,status",
              uid,
              b.id,
            )
          : await q(
              "UPDATE withdrawals SET status='cancelled' WHERE item IN (SELECT id FROM inventory WHERE uid=$1) AND id=$2 AND status='pending' RETURNING id,status",
              uid,
              b.id,
            );
      check(row, "Заявка недоступна или уже в работе", 409);
      await q("INSERT INTO requests VALUES($1,$2,$3,$4)", uid, key, fp, row);
      return row;
    }
    let r;
    if (action === "create") {
      r = (await room(q)) || (await prepare(q, "arena"));
    } else if (action === "prepare") {
      const item = items.find((i) => i.id === b.target);
      check(
        item && valid(b.amount) && BigInt(b.amount) <= BigInt(item.price),
        "Выберите сумму от 1 до цены предмета",
      );
      r = await prepare(q, "wheel", uid, item, b.amount);
    } else {
      check(
        action === "play" &&
          typeof b.salt === "string" &&
          /^[a-f0-9]{64}$/.test(b.salt),
      );
      check(typeof b.id === "string" && /^[a-f0-9-]{36}$/.test(b.id));
      [r] = await q("SELECT * FROM rounds WHERE id=$1", b.id);
      check(
        r &&
          (!r.owner || r.owner === uid) &&
          r.commitment === b.commitment &&
          r.status === "open" &&
          +r.deadline > Date.now(),
        "Раунд закрыт или изменён",
        409,
      );
      const amount = r.stake ?? b.amount;
      check(valid(amount), "Введите от 1 до 1000 MU");
      check((await players(q, r)).length < 12, "Арена заполнена", 409);
      const added = await q(
        "INSERT INTO entries(rid,uid,amount,salt) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING pos",
        r.id,
        uid,
        amount,
        b.salt,
      );
      check(added.length, "Вы уже участвуете", 409);
      await money(q, uid, -BigInt(amount), r.kind, r.id);
      if (r.kind === "wheel") r = await settle(q, r);
    }
    const answer = await publish(q, r, uid);
    await q("INSERT INTO requests VALUES($1,$2,$3,$4)", uid, key, fp, answer);
    return answer;
  });
});
function valid(v) {
  return (
    typeof v === "string" && /^[1-9]\d{0,3}$/.test(v) && BigInt(v) <= 1000n
  );
}
const starsEnabled = env.STARS_ENABLED === "1";
const deposits = makeDeposits({transaction,api:telegramApi(token),min:Number(env.STARS_MIN_AMOUNT ?? 1),max:Number(env.STARS_MAX_AMOUNT ?? 1000)});
app.post('/deposits', async req => {
  check(starsEnabled && (env.ADMIN_POLLING ?? "1") === '1', 'Stars unavailable', 503);
  check(typeof req.body?.initData === 'string', 'Telegram initData required', 401);
  return deposits.create(login(req.body.initData),req.body.amount_xtr);
});
app.get('/deposits/:id', async req => {
  const [session] = await transaction(q=>q('SELECT uid FROM sessions WHERE hash=$1 AND expires>CURRENT_TIMESTAMP',hash(req.headers.authorization || '')));
  check(session,'Войдите через Telegram',401);
  return deposits.get(session.uid,req.params.id);
});
await app.register(serve, { root: resolve("client/dist") });
const timer = setInterval(
  () => transaction(room).catch((e) => console.error(e.code)),
  1000,
);
let stopAdmin;
app.addHook("onClose", async () => {
  clearInterval(timer);
  await stopAdmin?.();
  await db.close();
});
if (env.NODE_ENV !== "test")
  await app.listen({ port: Number(env.PORT || 3000), host: env.HOST || "0.0.0.0" });

if (env.NODE_ENV !== "test" && (env.ADMIN_POLLING ?? "1") === "1")
  stopAdmin = startAdmin(token, transaction, (u, api) => handlePayment(u, deposits, api));
