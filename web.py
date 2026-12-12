import os
from aiogram import Bot
from aiogram.types import LabeledPrice
from aiohttp import web

from catalog import CRAFT_COST, catalog_payload, get_pack, roll_blueprint
from db import Database

WEBAPP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "webapp")


async def _index(_request: web.Request) -> web.StreamResponse:
    return web.FileResponse(os.path.join(WEBAPP_DIR, "index.html"))


async def _health(_request: web.Request) -> web.Response:
    return web.json_response({"ok": True, "service": "kraft_stars"})


async def _api_state(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    stars_topup_bot: str = request.app["stars_topup_bot"]
    q = request.query
    user_id = int(q.get("user_id") or "0")
    if user_id <= 0:
        return web.json_response({"ok": False, "error": "invalid_user_id"}, status=400)
    user = db.ensure_user(user_id, q.get("username") or "", q.get("full_name") or "")
    cat = catalog_payload(stars_topup_bot)
    return web.json_response(
        {
            "ok": True,
            "user_id": user_id,
            "credits": int(user["credits"]),
            "items": db.get_items_summary(user_id),
            **cat,
        }
    )


async def _api_craft(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "invalid_json"}, status=400)

    user_id = int(body.get("user_id") or 0)
    if user_id <= 0:
        return web.json_response({"ok": False, "error": "invalid_user_id"}, status=400)

    db.ensure_user(user_id, str(body.get("username") or ""), str(body.get("full_name") or ""))
    bp = roll_blueprint()
    ok, balance = db.craft_item(user_id, CRAFT_COST, bp.code, bp.name, bp.tier)
    if not ok:
        return web.json_response(
            {"ok": False, "error": "Недостаточно зарядов для сборки.", "credits": balance},
            status=400,
        )

    return web.json_response(
        {
            "ok": True,
            "credits": balance,
            "item": {
                "code": bp.code,
                "name": bp.name,
                "tier": bp.tier,
                "tag": bp.tag,
            },
            "items": db.get_items_summary(user_id),
        }
    )


async def _api_star_invoice(request: web.Request) -> web.Response:
    db: Database = request.app["db"]
    bot: Bot = request.app["bot"]
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "invalid_json"}, status=400)

    user_id = int(body.get("user_id") or 0)
    pack_code = str(body.get("pack_code") or "")
    if user_id <= 0:
        return web.json_response({"ok": False, "error": "invalid_user_id"}, status=400)

    pack = get_pack(pack_code)
    if not pack:
        return web.json_response({"ok": False, "error": "pack_not_found"}, status=404)

    db.ensure_user(user_id, str(body.get("username") or ""), str(body.get("full_name") or ""))
    order_id = db.create_star_order(user_id, pack.code, pack.stars, pack.credits)
    link = await bot.create_invoice_link(
        title=pack.title,
        description=f"Начисление {pack.credits} зарядов в KRAFT",
        payload=f"star_order:{order_id}",
        provider_token="",
        currency="XTR",
        prices=[LabeledPrice(label=pack.title, amount=pack.stars)],
    )
    return web.json_response(
        {
            "ok": True,
            "order_id": order_id,
            "pack_code": pack.code,
            "title": pack.title,
            "stars": pack.stars,
            "credits": pack.credits,
            "invoice_link": link,
        }
    )


def create_app(db: Database, bot: Bot, stars_topup_bot: str) -> web.Application:
    app = web.Application()
    app["db"] = db
    app["bot"] = bot
    app["stars_topup_bot"] = stars_topup_bot
    app.router.add_get("/", _index)
    app.router.add_get("/health", _health)
    app.router.add_get("/api/state", _api_state)
    app.router.add_post("/api/craft", _api_craft)
    app.router.add_post("/api/star-invoice", _api_star_invoice)
    return app
