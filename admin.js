import { setTimeout as delay } from "node:timers/promises";
const owner = 1989955365;
const button = (text, callback_data) => ({ text, callback_data });

export async function handle(update, transaction, api) {
  const cb = update.callback_query;
  const msg = cb ? cb.message : update.message;
  if (
    msg?.chat?.type !== "private" ||
    msg.chat.id !== owner ||
    (cb || msg).from?.id !== owner
  )
    return;
  if (!cb && !/^\/admin(?:@\w+)?$/.test(msg.text?.trim())) return;
  const match = /^mu:(page|take|done|return):(\d{1,18})$/.exec(
    cb?.data ?? "mu:page:0",
  );
  if (!match) return;
  const [, op, id] = match;
  const panel = await transaction(async (q) => {
    let notice = "Очередь обновлена";
    if (op !== "page") {
      const [from, to] = {
        take: ["pending", "processing"],
        done: ["processing", "done"],
        return: ["processing", "failed"],
      }[op];
      const [row] = await q(
        "UPDATE withdrawals SET status=$1 WHERE id=$2 AND status=$3 RETURNING id",
        to,
        id,
        from,
      );
      notice = row ? "Заявка #" + id + " обновлена" : "Статус уже изменился";
    }
    const cursor = op === "page" ? id : "0";
    const rows = await q(
      "SELECT w.id,w.status,i.uid,i.item,i.id AS number FROM withdrawals w JOIN inventory i ON i.id=w.item WHERE w.status IN ('pending','processing') AND w.id>$1 ORDER BY w.id LIMIT 6",
      cursor,
    );
    const [stats] = await q(
      "SELECT count(*) FILTER(WHERE status='pending') AS waiting,count(*) FILTER(WHERE status='processing') AS taken FROM withdrawals",
    );
    const lines = [
      "MinsUp · Демо-предметы",
      "Ожидают " + stats.waiting + " · В работе " + stats.taken,
      "Закрытие помечает предмет как выданный в демо. Переводов нет.",
    ];
    const keys = [];
    for (const r of rows.slice(0, 5)) {
      const pending = r.status === "pending";
      lines.push(
        "#" +
          r.id +
          " · " +
          { a: "Близнецы", b: "Полярис", c: "Комета" }[r.item] +
          " №" +
          r.number +
          " · ID " +
          r.uid +
          " · " +
          (pending ? "Ожидает" : "В работе"),
      );
      keys.push(
        pending
          ? [button("Взять #" + r.id, "mu:take:" + r.id)]
          : [
              button("Закрыть #" + r.id, "mu:done:" + r.id),
              button("Вернуть #" + r.id, "mu:return:" + r.id),
            ],
      );
    }
    keys.push([button("Обновить", "mu:page:0")]);
    if (rows.length > 5)
      keys.at(-1).push(button("Далее", "mu:page:" + rows[4].id));
    return {
      notice,
      body: {
        chat_id: owner,
        text: lines.join("\n\n"),
        reply_markup: { inline_keyboard: keys },
      },
    };
  });
  if (!cb) return api("sendMessage", panel.body);
  await api("answerCallbackQuery", {
    callback_query_id: cb.id,
    text: panel.notice,
  }).catch(() => {});
  await api("editMessageText", { ...panel.body, message_id: msg.message_id });
}

export function startAdmin(token, transaction, paymentHandler) {
  const controller = new AbortController();
  const api = async (method, body) => {
    const response = await fetch(
      "https://api.telegram.org/bot" + token + "/" + method,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(35000),
        ]),
      },
    );
    const data = await response.json();
    if (!data.ok) {
      if (
        method === "editMessageText" &&
        data.description?.includes("message is not modified")
      )
        return;
      throw new Error(String(response.status));
    }
    return data.result;
  };
  async function loop() {
    let offset;
    while (!controller.signal.aborted) {
      try {
        const updates = await api("getUpdates", {
          offset,
          timeout: 25,
          allowed_updates: ["message", "callback_query", "pre_checkout_query"],
        });
        for (const u of updates) {
          if (paymentHandler && await paymentHandler(u, api)) {
            offset = u.update_id + 1;
            continue;
          }
          try {
            await handle(u, transaction, api);
          } catch {
            console.error("Admin update failed");
          }
          offset = u.update_id + 1;
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        console.error(
          e.message === "409"
            ? "Telegram polling conflict"
            : "Telegram polling unavailable",
        );
        await delay(5000, undefined, { signal: controller.signal }).catch(
          () => {},
        );
      }
    }
  }
  const job = loop();
  return async () => {
    controller.abort();
    await job;
  };
}
