import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import { openDatabase } from "./db.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draw, commit } from "../client/fair.js";
test("MinsUp | Telegram, atomic wallet, inventory, two players, refund", async (t) => {
  const dir=mkdtempSync(join(tmpdir(),'minsup-'));
  process.env.DB_PATH=join(dir,'test.db');
  process.env.NODE_ENV='test';
  process.env.BOT_TOKEN=randomUUID();
  const { app, transaction }=await import('./app.js');
  const {db,close:closeDb}=openDatabase();
  t.after(async()=>{await app.close();await closeDb();rmSync(dir,{recursive:true,force:true});});
  async function call(
    session,
    a,
    payload = {},
    key = randomUUID(),
    code = 200,
  ) {
    const res = await app.inject({
      method: "POST",
      url: "/api/" + a,
      headers: { authorization: session, "idempotency-key": key },
      payload,
    });
    assert.equal(res.statusCode, code, res.body);
    return res.json();
  }
  function login(id, age = 0) {
    const p = new URLSearchParams({
      auth_date: String(Math.floor(Date.now() / 1000) - age),
      user: JSON.stringify({ id }),
    });
    const key = createHmac("sha256", "WebAppData")
      .update(process.env.BOT_TOKEN)
      .digest();
    p.set(
      "hash",
      createHmac("sha256", key)
        .update(decodeURIComponent(p.toString()).replace("&", "\n"))
        .digest("hex"),
    );
    return { initData: p.toString() };
  }
  await call("", "login", login(1, 600), undefined, 401);
  await call(
    "",
    "login",
    { initData: login(1).initData + "x" },
    undefined,
    401,
  );
  const [a, b] = await Promise.all(
    [1, 2, 1].map(async (id) => {
      const { session } = await call("", "login", login(id));
      await call(session, "age");
      return session;
    }),
  );
  const state = (u) => call(u, "state");
  assert.equal((await state(a)).balance, "1000");
  const r = await call(a, "prepare", { target: "b", amount: "200" });
  assert(!r.seed);
  const req = ({ id, commitment }) => ({
    id,
    commitment,
    salt: randomBytes(32).toString("hex"),
    amount: "50",
  });
  const body = req(r),
    key = randomUUID();
  db.exec("CREATE TRIGGER force_failure BEFORE INSERT ON inventory BEGIN SELECT RAISE(ABORT, 'forced failure'); END;");
  await call(a, "play", body, key, 500);
  assert.equal((await state(a)).balance, "1000");
  db.exec("DROP TRIGGER force_failure");
  const [x, y] = await Promise.all(
    [1, 2].map(() => call(a, "play", body, key)),
  );
  assert.deepEqual(x, y);
  assert.equal(x.commitment, await commit(x));
  assert.equal((await draw(x)).ticket, x.ticket);
  await call(a, "play", body, undefined, 409);
  await call(a, "play", req(r), key, 409);
  const s = await state(a);
  assert.equal(s.balance, "800");
  assert.equal(s.inventory.length, 1);
  const { handle } = await import("./admin.js");
  const owner = 1989955365;
  const calls = [];
  async function send(data, from = owner, type = "private") {
    const msg = {
      message_id: 1,
      chat: { type, id: owner },
      from: { id: from },
      text: "/admin",
    };
    await handle(
      data
        ? {
            callback_query: {
              message: msg,
              from: { id: from },
              id: "test",
              data,
            },
          }
        : { message: msg },
      transaction,
      async (method, payload) => {
        calls.push({ method, payload });
      },
    );
  }
  const item = { id: s.inventory[0].id };
  await call(b, "request", item, undefined, 409);
  const first = await call(a, "request", item);
  await call(b, "cancel", { id: first.id }, undefined, 409);
  await call(a, "cancel", { id: first.id });
  const k = randomUUID();
  const second = await call(a, "request", item, k);
  assert.deepEqual(second, await call(a, "request", item, k));
  const id = second.id;
  await send(null, 2);
  await send(null, owner, "group");
  await send("mu:take:" + id, 2);
  assert.equal(calls.length, 0);
  await send();
  assert.equal(calls[0].payload.chat_id, owner);
  assert.equal(
    calls[0].payload.reply_markup.inline_keyboard[0][0].callback_data,
    "mu:take:" + id,
  );
  await send("mu:take:" + id);
  await send("mu:take:" + id);
  await call(a, "cancel", { id }, undefined, 409);
  assert.equal((await state(a)).inventory[0].status, "processing");
  await assert.rejects(
    async()=>db.exec("UPDATE withdrawals SET status='cancelled' WHERE status='processing'"),
  );
  await send("mu:return:" + id);
  assert.equal((await state(a)).inventory[0].status, "available");
  const third = await call(a, "request", item);
  await send("mu:take:" + third.id);
  await send("mu:done:" + third.id);
  assert.equal((await state(a)).inventory[0].status, "sent");
  assert.equal(db.prepare("SELECT * FROM withdrawal_events").all().length, 8);
  const close = async () => {
    const before = Date.now;
    Date.now = () => before() + 21000;
    try {
      return (await call(a, "arena")).last;
    } finally {
      Date.now = before;
    }
  };
  const room = await call(a, "create");
  await Promise.all([a, b].map((u) => call(u, "play", req(room))));
  const last = await close();
  assert.equal(last.status, "done");
  assert.equal((await draw(last)).winner, last.winner);
  const sum = async () =>
    BigInt((await state(a)).balance) + BigInt((await state(b)).balance);
  assert.equal(await sum(), 1800n);
  const solo = await call(a, "create");
  await call(a, "play", req(solo));
  assert.equal((await close()).status, "refund");
  assert.equal(await sum(), 1800n);
});
