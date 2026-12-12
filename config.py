import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    bot_token: str
    owner_id: int
    db_path: str
    port: int
    webapp_url: str
    tz_offset: float
    daily_report_hour: int
    stars_topup_bot: str


def load_config() -> Config:
    token = (os.getenv("RELICDROP_BOT_TOKEN") or os.getenv("BOT_TOKEN") or "").strip()
    if not token:
        raise RuntimeError("Не задан токен бота (RELICDROP_BOT_TOKEN или BOT_TOKEN).")

    owner_id = int((os.getenv("RELICDROP_OWNER_ID") or "0").strip() or "0")
    db_path = (os.getenv("RELICDROP_DB_PATH") or "/app/data/kraft_stars.db").strip()
    port = int((os.getenv("PORT") or "8080").strip() or "8080")
    webapp_url = (os.getenv("WEBAPP_URL") or "").strip()
    tz_offset = float((os.getenv("TZ_OFFSET") or "3").strip() or "3")
    daily_report_hour = int((os.getenv("DAILY_REPORT_HOUR") or "9").strip() or "9")
    stars_topup_bot = (
        (os.getenv("STARS_TOPUP_BOT") or os.getenv("RELICDROP_STARS_TOPUP_BOT") or "")
        .strip()
        .lstrip("@")
    )

    return Config(
        bot_token=token,
        owner_id=owner_id,
        db_path=db_path,
        port=port,
        webapp_url=webapp_url,
        tz_offset=tz_offset,
        daily_report_hour=daily_report_hour,
        stars_topup_bot=stars_topup_bot,
    )
