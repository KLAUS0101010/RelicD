import asyncio
import datetime
import logging
from aiogram import Bot, Dispatcher, F
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    LabeledPrice,
    MenuButtonWebApp,
    Message,
    PreCheckoutQuery,
    WebAppInfo,
)
from aiohttp import web

from catalog import CRAFT_COST, PACKS, get_pack, roll_blueprint
from config import Config, load_config
from db import Database
from web import create_app

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("kraft_stars")

dp = Dispatcher()


def resolve_webapp_url(cfg: Config) -> str:
    if cfg.webapp_url:
        return cfg.webapp_url
    return f"http://localhost:{cfg.port}/"


def stars_topup_url(cfg: Config) -> str:
    bot_name = cfg.stars_topup_bot.lstrip("@")
    return f"https://t.me/{bot_name}" if bot_name else ""


def main_kb(cfg: Config) -> InlineKeyboardMarkup:
    app_url = resolve_webapp_url(cfg)
    rows: list[list[InlineKeyboardButton]] = [
        [
            InlineKeyboardButton(
                text=f"Собрать модуль ({CRAFT_COST} зарядов)",
                callback_data="craft:run",
            )
        ],
        [
            InlineKeyboardButton(text="Коллекция", callback_data="inv:list"),
            InlineKeyboardButton(text="Звёзды", callback_data="pay:stars"),
        ],
        [
            InlineKeyboardButton(text="СБП через Stars", callback_data="pay:sbp_stars"),
        ],
    ]
    if app_url.startswith("https://"):
        rows.append(
            [InlineKeyboardButton(text="Открыть мастерскую", web_app=WebAppInfo(url=app_url))]
        )
    return InlineKeyboardMarkup(inline_keyboard=rows)


def stars_packs_kb(cfg: Config) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    for pack in PACKS:
        rows.append(
            [
                InlineKeyboardButton(
                    text=f"{pack.title} — {pack.stars} ★",
                    callback_data=f"buy_stars:{pack.code}",
                )
            ]
        )
    topup_link = stars_topup_url(cfg)
    if topup_link:
        rows.append([InlineKeyboardButton(text="СБП через Stars", url=topup_link)])
    rows.append([InlineKeyboardButton(text="Назад", callback_data="menu:back")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def sbp_stars_kb(cfg: Config) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    topup_link = stars_topup_url(cfg)
    if topup_link:
        rows.append(
            [
                InlineKeyboardButton(
                    text=f"Открыть @{cfg.stars_topup_bot} (СБП → Stars)",
                    url=topup_link,
                )
            ]
        )
    rows.append([InlineKeyboardButton(text="Оплатить уже купленными ★", callback_data="pay:stars")])
    rows.append([InlineKeyboardButton(text="Назад", callback_data="menu:back")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


@dp.message(CommandStart())
async def cmd_start(message: Message, cfg: Config, db: Database) -> None:
    u = message.from_user
    if not u:
        return
    user = db.ensure_user(u.id, u.username, u.full_name)
    await message.answer(
        "<b>KRAFT</b> — цифровая мастерская\n"
        f"Баланс зарядов: <b>{user['credits']}</b>\n"
        "Собирай цифровые модули и пополняй баланс через Telegram Stars.",
        reply_markup=main_kb(cfg),
    )


@dp.callback_query(F.data == "menu:back")
async def cb_menu_back(callback: CallbackQuery, cfg: Config, db: Database) -> None:
    u = callback.from_user
    if not u:
        return
    user = db.ensure_user(u.id, u.username, u.full_name)
    await callback.message.edit_text(
        f"<b>KRAFT</b> — главное меню\nБаланс зарядов: <b>{user['credits']}</b>",
        reply_markup=main_kb(cfg),
    )
    await callback.answer()


@dp.callback_query(F.data == "craft:run")
async def cb_craft_run(callback: CallbackQuery, cfg: Config, db: Database) -> None:
    u = callback.from_user
    if not u:
        return
    db.ensure_user(u.id, u.username, u.full_name)
    bp = roll_blueprint()
    ok, balance = db.craft_item(u.id, CRAFT_COST, bp.code, bp.name, bp.tier)
    if not ok:
        await callback.message.answer(
            f"Недостаточно зарядов (нужно <b>{CRAFT_COST}</b>, доступно <b>{balance}</b>).",
            reply_markup=stars_packs_kb(cfg),
        )
        await callback.answer()
        return

    await callback.message.answer(
        f"Собран модуль: <b>{bp.name}</b> [Ур. {bp.tier}]\n"
        f"Категория: {bp.tag}\n"
        f"Остаток зарядов: <b>{balance}</b>",
        reply_markup=main_kb(cfg),
    )
    await callback.answer()


@dp.callback_query(F.data == "inv:list")
async def cb_inv_list(callback: CallbackQuery, cfg: Config, db: Database) -> None:
    u = callback.from_user
    if not u:
        return
    db.ensure_user(u.id, u.username, u.full_name)
    items = db.get_items_summary(u.id)
    if not items:
        text = "Коллекция пока пуста. Нажми «Собрать модуль»."
    else:
        lines = [
            f"• <b>{it['name']}</b> [Ур. {it['tier']}] — <b>{it['count']} шт.</b>"
            for it in items
        ]
        text = "<b>Твоя коллекция модулей:</b>\n\n" + "\n".join(lines)
    await callback.message.answer(text, reply_markup=main_kb(cfg))
    await callback.answer()


@dp.callback_query(F.data == "pay:stars")
async def cb_pay_stars(callback: CallbackQuery, cfg: Config) -> None:
    await callback.message.edit_text(
        "<b>Оплата звёздами (Telegram Stars)</b>\n"
        "Выбери пакет зарядов:",
        reply_markup=stars_packs_kb(cfg),
    )
    await callback.answer()


@dp.callback_query(F.data == "pay:sbp_stars")
async def cb_pay_sbp_stars(callback: CallbackQuery, cfg: Config) -> None:
    bot_name = cfg.stars_topup_bot.lstrip("@")
    if bot_name:
        text = (
            "<b>СБП через Stars</b>\n"
            f"Купить звёзды за рубли по СБП можно в боте <b>@{bot_name}</b>.\n"
            "После покупки вернись сюда и оплати пакет звёздами."
        )
    else:
        text = (
            "<b>СБП через Stars</b>\n"
            "Не задана переменная <code>STARS_TOPUP_BOT</code> с именем бота покупки звёзд."
        )
    await callback.message.edit_text(text, reply_markup=sbp_stars_kb(cfg))
    await callback.answer()


@dp.callback_query(F.data.startswith("buy_stars:"))
async def cb_buy_stars(callback: CallbackQuery, bot: Bot, db: Database) -> None:
    u = callback.from_user
    if not u or not callback.data:
        return
    db.ensure_user(u.id, u.username, u.full_name)
    code = callback.data.split(":", 1)[1]
    pack = get_pack(code)
    if not pack:
        await callback.answer("Пакет не найден", show_alert=True)
        return

    order_id = db.create_star_order(u.id, pack.code, pack.stars, pack.credits)
    await bot.send_invoice(
        chat_id=u.id,
        title=pack.title,
        description=f"Начисление {pack.credits} зарядов в KRAFT",
        payload=f"star_order:{order_id}",
        provider_token="",
        currency="XTR",
        prices=[LabeledPrice(label=pack.title, amount=pack.stars)],
    )
    await callback.answer()


@dp.pre_checkout_query()
async def on_pre_checkout(pre_checkout_query: PreCheckoutQuery) -> None:
    await pre_checkout_query.answer(ok=True)


@dp.message(F.successful_payment)
async def on_successful_payment(message: Message, cfg: Config, db: Database) -> None:
    sp = message.successful_payment
    if not sp or not message.from_user:
        return
    payload = sp.invoice_payload or ""
    if not payload.startswith("star_order:"):
        return
    try:
        order_id = int(payload.split(":", 1)[1])
    except ValueError:
        return

    applied, new_balance = db.complete_star_order(
        order_id, charge_id=sp.telegram_payment_charge_id or ""
    )
    if applied:
        await message.answer(
            f"Оплата звёздами прошла.\n"
            f"Начислено зарядов по заказу <b>#{order_id}</b>.\n"
            f"Текущий баланс: <b>{new_balance}</b>",
            reply_markup=main_kb(cfg),
        )


@dp.message(Command("stats"))
async def cmd_stats(message: Message, cfg: Config, db: Database) -> None:
    if not message.from_user or message.from_user.id != cfg.owner_id:
        return
    users_cnt, items_cnt, paid_stars = db.get_stats()
    await message.answer(
        f"<b>Сводка проекта</b>\n"
        f"Пользователей: <b>{users_cnt}</b>\n"
        f"Собрано модулей: <b>{items_cnt}</b>\n"
        f"Оплачено звёздами: <b>{paid_stars} ★</b>"
    )


async def daily_report_loop(bot: Bot, cfg: Config, db: Database) -> None:
    if cfg.owner_id <= 0:
        return
    offset = datetime.timezone(datetime.timedelta(hours=cfg.tz_offset))
    while True:
        now = datetime.datetime.now(offset)
        target = now.replace(hour=cfg.daily_report_hour, minute=0, second=0, microsecond=0)
        if target <= now:
            target += datetime.timedelta(days=1)
        await asyncio.sleep((target - now).total_seconds())
        try:
            users_cnt, items_cnt, paid_stars = db.get_stats()
            await bot.send_message(
                cfg.owner_id,
                f"<b>Ежедневный отчёт</b>\n"
                f"Пользователей: <b>{users_cnt}</b>\n"
                f"Собрано модулей: <b>{items_cnt}</b>\n"
                f"Оплачено звёздами: <b>{paid_stars} ★</b>",
            )
        except Exception as exc:
            logger.warning("Daily report error: %s", exc)


async def main() -> None:
    cfg = load_config()
    db = Database(cfg.db_path)
    bot = Bot(token=cfg.bot_token, default=DefaultBotProperties(parse_mode=ParseMode.HTML))

    dp["cfg"] = cfg
    dp["db"] = db

    app = create_app(db, bot, cfg.stars_topup_bot)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", cfg.port).start()

    app_url = resolve_webapp_url(cfg)
    if app_url.startswith("https://"):
        await bot.set_chat_menu_button(
            menu_button=MenuButtonWebApp(text="KRAFT", web_app=WebAppInfo(url=app_url))
        )

    asyncio.create_task(daily_report_loop(bot, cfg, db))
    await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
