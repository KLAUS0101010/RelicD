import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { draw, commit } from "./fair.js";
import "./style.css";
const tg = (window as any).Telegram?.WebApp;
let session = "";
async function api(action: string, body = {}, key = "") {
  const r = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: session,
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
const play = (r, amount) =>
  api(
    "play",
    {
      id: r.id,
      commitment: r.commitment,
      amount,
      salt:
        crypto.randomUUID().replaceAll("-", "") +
        crypto.randomUUID().replaceAll("-", ""),
    },
    crypto.randomUUID(),
  );
const pct = (a, b) =>
  b
    ? String((BigInt(a || 0) * 10000n) / BigInt(b) / 100n) +
      "." +
      String(((BigInt(a || 0) * 10000n) / BigInt(b)) % 100n).padStart(2, "0") +
      "%"
    : "0%";
const total = (r) =>
  r?.players.reduce((s, p) => s + BigInt(p.amount), 0n) ?? 0n;
const titles = {
  welcome: "Стартовый бонус",
  arena: "Арена",
  wheel: "Апгрейд",
  prize: "Банк арены",
  refund: "Возврат",
};
const modes = [
  ["a", "Арена", "Общий банк"],
  ["b", "Апгрейд", "Колесо шансов"],
  ["c", "Crash", "Скоро"],
];
function Logo() {
  return (
    <strong>
      Mins<i>Up</i>
    </strong>
  );
}
function Amount({ value, set }) {
  return (
    <>
      <label>
        Ваш взнос
        <input
          type="text"
          inputMode="numeric"
          value={value}
          onChange={(e) =>
            set(
              e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 4),
            )
          }
        />{" "}
        MU
      </label>
      <div className="row">
        {[10, 50, 100, 200].map((x) => (
          <button
            key={x}
            className={+value === x ? "active" : ""}
            onClick={() => set(String(x))}
          >
            {x}
          </button>
        ))}
      </div>
    </>
  );
}
function Proof({ r }) {
  const [msg, report] = useState("");
  async function verify() {
    let local;
    try {
      local = localStorage.getItem("mu:" + r.id);
    } catch {}
    let ok =
      (await commit(r)) === r.commitment && (!local || local === r.commitment);
    if (r.status === "done") {
      const d = await draw(r);
      ok =
        ok &&
        d.ticket === r.ticket &&
        d.winner === r.winner &&
        (r.kind !== "wheel" || r.players[0].amount === r.stake);
    }
    report(
      ok
        ? local
          ? "Хеш и результат совпадают"
          : "Совпадает с данными сервера. Локального хеша нет"
        : "Данные расходятся",
    );
  }
  return (
    <details key={r.id}>
      <summary>
        {r.seed ? "Проверить раунд" : "Хеш до взноса"} ·{" "}
        {r.commitment.slice(0, 10)}…
      </summary>
      <code>{r.commitment}</code>
      {r.seed && (
        <>
          <pre>{JSON.stringify(r, null, 2)}</pre>
          <button onClick={verify}>Сверить на устройстве</button>
          <p>{msg}</p>
        </>
      )}
    </details>
  );
}
function remember(r) {
  try {
    localStorage.setItem("mu:" + r.id, r.commitment);
  } catch {}
}
function Wheel({ state, run, refresh }) {
  const [target, select] = useState(state.items[0]),
    [amount, set] = useState("50"),
    [r, round] = useState<any>(),
    [moving, spin] = useState(false);
  const chance =
    BigInt(amount || 0) <= BigInt(target.price)
      ? pct(amount, target.price)
      : "100%";
  const result = r?.seed && !moving;
  async function start() {
    if (!r) {
      const p = await api(
        "prepare",
        { target: target.id, amount },
        crypto.randomUUID(),
      );
      remember(p);
      round(p);
      return;
    }
    const out = await play(r, amount);
    round(out);
    spin(true);
    await new Promise((resolve) => setTimeout(resolve, 2400));
    spin(false);
    await refresh();
  }
  return (
    <>
      <h1>Апгрейд</h1>
      <div
        className="wheel"
        style={{
          background: "conic-gradient(#b8ff52 " + chance + ",#303547 0)",
        }}
      >
        <div className="core">
          <img src={"/" + target.id + ".webp"} />
          <b>{result ? (r.winner === 0 ? "В коллекции!" : "Мимо") : chance}</b>
          {target.name} · {target.price} MU
        </div>
        <div
          className="needle"
          style={{
            transform:
              "rotate(" +
              (r?.seed
                ? 1440 + (360 * (Number(r.ticket) + 0.5)) / Number(target.price)
                : 0) +
              "deg)",
            transition: r?.seed
              ? "transform 2.3s cubic-bezier(.15,.55,.15,1)"
              : "none",
          }}
        />
      </div>
      {!r ? (
        <>
          <div className="row">
            {state.items.map((i) => (
              <button
                key={i.id}
                className={target.id === i.id ? "active" : ""}
                onClick={() => select(i)}
              >
                <img width="46" src={"/" + i.id + ".webp"} />
                {i.price} MU
              </button>
            ))}
          </div>
          <Amount value={amount} set={set} />
        </>
      ) : (
        <>
          <p>
            Взнос {amount} MU · Шанс {chance}
          </p>
          {!moving && <Proof r={r} />}
        </>
      )}
      {result ? (
        <button className="cta" onClick={() => round(null)}>
          Ещё раунд
        </button>
      ) : (
        <>
          <button
            className="cta"
            disabled={moving || !+amount || +amount > +target.price}
            onClick={() => run(start)}
          >
            {moving
              ? "Вращение…"
              : r
                ? "Крутить за " + amount + " MU"
                : "Зафиксировать шанс"}
          </button>
          {r && !moving && (
            <button onClick={() => round(null)}>Изменить</button>
          )}
        </>
      )}
    </>
  );
}
const colors = [
  "#baff59",
  "#81c9ff",
  "#ba98ff",
  "#ff8a62",
  "#ffb9ec",
  "#65ecce",
  "#ffd057",
  "#ed6363",
  "#4d88ff",
  "#d7ec9b",
  "#acb9cc",
  "#e083ff",
];
function Field({ r, rolling }) {
  const boxes = [];
  function split(start, end, x, y, w, h) {
    if (end - start === 1) {
      boxes.push({ x, y, w, h });
      return;
    }
    const mid = Math.floor((start + end) / 2);
    const sum = (k) =>
      r.players.slice(start, k).reduce((a, p) => a + Number(p.amount), 0);
    const f = sum(mid) / sum(end);
    if (w * 1.35 >= h) {
      split(start, mid, x, y, w * f, h);
      split(mid, end, x + w * f, y, w * (1 - f), h);
    } else {
      split(start, mid, x, y, w, h * f);
      split(mid, end, x, y + h * f, w, h * (1 - f));
    }
  }
  if (!r?.players.length)
    return (
      <div className="field empty">
        <img src="/a.webp" />
        <b>Соберите соперников</b>
      </div>
    );
  split(0, r.players.length, 0, 0, 100, 100);
  const win = boxes[r.winner];
  return (
    <div className="field">
      {boxes.map(({ x, y, w, h }, i) => (
        <div
          className="box"
          key={i}
          style={{
            left: x + "%",
            top: y + "%",
            width: w + "%",
            height: h + "%",
            color: colors[i],
            background:
              "radial-gradient(ellipse at 30% 10%," +
              colors[i] +
              "88," +
              colors[i] +
              "22)",
          }}
        >
          {w > 15 && h > 15 && <b>{r.players[i].me ? "Вы" : "№" + (i + 1)}</b>}
        </div>
      ))}
      {rolling && win && (
        <div
          className="ball"
          style={{
            left: win.x + win.w / 2 + "%",
            top: win.y + win.h / 2 + "%",
          }}
        />
      )}
    </div>
  );
}
function Arena({ run, refresh }) {
  const [rolling, roll] = useState<any>();
  const [room, update] = useState<any>(),
    [amount, set] = useState("50"),
    [show, setShow] = useState<any>();
  useEffect(() => {
    let live = true,
      last = "",
      pending = false,
      joined = "",
      timeout;
    async function poll() {
      if (pending) return;
      pending = true;
      try {
        const x = await api("arena");
        if (!live) return;
        update(x);
        if (x.room?.players.some((p) => p.me)) joined = x.room.id;
        if (x.last && last !== x.last.id) {
          last = x.last.id;
          if (joined === last && x.last.status === "done") {
            roll(x.last);
            setShow(null);
            timeout = setTimeout(() => {
              roll(null);
              setShow(x.last);
              refresh().catch(() => {});
            }, 2850);
          } else {
            setShow(x.last);
            await refresh();
          }
        }
      } catch {
        if (live) update(null);
      } finally {
        pending = false;
      }
    }
    poll();
    const id = setInterval(poll, 900);
    return () => {
      live = false;
      clearInterval(id);
      clearTimeout(timeout);
    };
  }, []);
  const r = rolling || room?.room,
    pool = total(r),
    me = r?.players.find((p) => p.me);
  const name = (p, i) => (p.me ? "Вы" : "Игрок " + (i + 1));
  async function join() {
    if (!r) {
      const created = await api("create", {}, crypto.randomUUID());
      update({ room: created, now: Date.now() });
      return;
    }
    remember(r);
    const out = await play(r, amount);
    update({ ...room, room: out });
    setShow(null);
    await refresh();
  }
  return (
    <>
      <h1>Арена</h1>
      <div className="entry">
        <b>Банк · {String(pool)} MU</b>
        <i>
          {rolling
            ? "Розыгрыш…"
            : r
              ? Math.max(0, Math.ceil((+r.deadline - room.now) / 1000)) + " сек"
              : "Ожидание"}
        </i>
      </div>
      <Field r={r} rolling={rolling} />
      {r?.players.map((p, i) => (
        <div className="entry" key={p.salt}>
          <i style={{ color: colors[i] }}>● {name(p, i)}</i>
          <span>
            {p.amount} MU · {pct(p.amount, pool)}
          </span>
        </div>
      ))}
      {show && (
        <div className="result" key={show.id}>
          {show.status === "refund"
            ? "Нет соперников · взнос возвращён"
            : (show.players[show.winner].me
                ? "Вы забираете банк"
                : name(show.players[show.winner], show.winner) +
                  " забирает банк") +
              " · " +
              String(total(show)) +
              " MU"}
          <Proof r={show} />
        </div>
      )}
      {r && !rolling && <Proof r={r} />}
      {r && !me && <Amount value={amount} set={set} />}
      {room ? (
        <button
          disabled={!!me || !!rolling}
          className="cta"
          onClick={() => run(join)}
        >
          {!r
            ? "Открыть арену"
            : me
              ? "Вы в игре"
              : "Войти за " + amount + " MU"}
        </button>
      ) : (
        <p>{room === null ? "Восстанавливаем связь…" : "Подключение…"}</p>
      )}
      <p>
        20 секунд на вход · до 12 игроков. Шанс равен доле взноса в банке. Если
        соперников нет, взнос вернётся.
      </p>
    </>
  );
}
function App() {
  const [s, state] = useState<any>(),
    [page, go] = useState("home"),
    [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [proof, view] = useState<any>();
  const guard = React.useRef(false);
  async function refresh() {
    state(await api("state"));
  }
  async function run(fn) {
    if (guard.current) return;
    guard.current = true;
    lock(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e.message);
      if (session) await refresh().catch(() => {});
    } finally {
      guard.current = false;
      lock(false);
    }
  }
  useEffect(() => {
    tg?.ready();
    tg?.expand();
    if (tg?.initData)
      run(async () => {
        session = (await api("login", { initData: tg.initData })).session;
        await refresh();
      });
  }, []);
  if (!s?.age)
    return (
      <main className="gate">
        <Logo />
        <img src="/a.webp" />
        <h1>Только для взрослых</h1>
        <p>
          18+ · Демо с виртуальными MU. У предметов нет денежной стоимости.
          Заявки на выдачу действуют только внутри демо.
        </p>
        {s ? (
          <button
            className="cta"
            onClick={() =>
              run(async () => {
                await api("age");
                await refresh();
              })
            }
          >
            Мне есть 18 лет
          </button>
        ) : (
          <p>
            {error ||
              (busy ? "Проверяем вход…" : "Откройте MinsUp через Telegram")}
          </p>
        )}
        <button onClick={() => tg?.close()}>Закрыть</button>
      </main>
    );
  return (
    <main>
      <header>
        <Logo />
        <small>18+</small>
        <b>
          {s.balance} <i>MU</i>
        </b>
      </header>
      {error && <aside onClick={() => fail("")}>{error} ×</aside>}
      <fieldset disabled={busy} key={page}>
        {page === "home" ? (
          <>
            <div className="heading">
              <h1>Игры</h1>
              <small>● ДЕМО</small>
            </div>
            <div className="grid">
              {modes.map(([id, name, sub]) => (
                <button
                  key={id}
                  disabled={id === "c"}
                  onClick={() => go(id)}
                  className={"tile " + id}
                >
                  <img src={"/" + id + ".webp"} />
                  <span>
                    <b>{name}</b>
                    <em>{sub}</em>
                  </span>
                  {id !== "c" && <u aria-hidden="true" />}
                </button>
              ))}
            </div>
            <p>MU — игровые единицы без денежной стоимости.</p>
          </>
        ) : page === "b" ? (
          <Wheel {...{ state: s, run, refresh }} />
        ) : page === "a" ? (
          <Arena {...{ run, refresh }} />
        ) : page === "bag" ? (
          <>
            <h1>Хранилище · {s.inventory.length}</h1>
            <p>
              Ручная выдача в демо. Предмет останется в истории хранилища.
              Перевода денег или подарков в Telegram нет.
            </p>
            <button onClick={() => run(refresh)}>Обновить статусы</button>
            {!s.inventory.length && (
              <p>Здесь появятся предметы из колеса улучшений.</p>
            )}
            <div className="grid">
              {s.inventory.map((it) => (
                <article key={it.id}>
                  <img src={"/" + it.item + ".webp"} />
                  {s.items.find((i) => i.id === it.item).name} #{it.id}
                  <p>
                    {
                      {
                        available: "Доступен",
                        reserved: "Ожидает",
                        processing: "В работе",
                        review: "Проверяется",
                        sent: "Выдан в демо",
                      }[it.status]
                    }{" "}
                    {it.request && "· #" + it.request}
                  </p>
                  {["available", "reserved"].includes(it.status) && (
                    <button
                      className={it.request ? "" : "cta"}
                      onClick={() =>
                        run(async () => {
                          await api(
                            it.request ? "cancel" : "request",
                            { id: it.request || it.id },
                            crypto.randomUUID(),
                          );
                          await refresh();
                        })
                      }
                    >
                      {it.request ? "Отменить" : "Запросить выдачу"}
                    </button>
                  )}
                </article>
              ))}
            </div>
          </>
        ) : (
          <>
            <h1>История</h1>
            <p>Последние 50 операций · нажмите для проверки</p>
            {s.log.map((l, i) => (
              <React.Fragment key={i}>
                <button
                  className="entry"
                  disabled={!l.rid}
                  onClick={() =>
                    run(async () =>
                      view(
                        proof?.id === l.rid
                          ? null
                          : await api("proof", { id: l.rid }),
                      ),
                    )
                  }
                >
                  {titles[l.reason]}
                  <small>{new Date(l.created).toLocaleTimeString("ru")}</small>
                  <i>
                    {+l.delta > 0 ? "+" : ""}
                    {l.delta} MU
                  </i>
                </button>
                {proof && l.rid === proof.id && <Proof r={proof} />}
              </React.Fragment>
            ))}
          </>
        )}
      </fieldset>
      <nav>
        {[
          ["home", "Игры"],
          ["bag", "Хранилище"],
          ["log", "История"],
        ].map(([id, t]) => (
          <button
            key={id}
            disabled={busy}
            className={
              page === id || (id === "home" && ["a", "b"].includes(page))
                ? "on"
                : ""
            }
            onClick={() => {
              go(id);
              view(null);
              run(refresh);
              window.scrollTo(0, 0);
            }}
          >
            {t}
          </button>
        ))}
      </nav>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
