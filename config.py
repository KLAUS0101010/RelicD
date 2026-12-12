import os
from dataclasses import dataclass

DEFAULT_WEBAPP_URL = "https://bot-1797068445-9033-alxim010102.bothost.tech"
DEFAULT_STARS_TOPUP_URL = "https://t.me/starsovnew_bot?start=1989955365"


def _normalize_topup_url(raw: str) -> str:
    val = (raw or "").strip()
    if not val:
        return DEFAULT_STARS_TOPUP_URL
    if val.startswith(("http://", "https://")):
        return val
    return f"https://t.me/{val.lstrip('@')}"


@dataclass(frozen=True)
class Config:
    bot_token: str
    owner_id: int
    db_path: str
    port: int
    webapp_url: str
    tz_offset: float
    daily_report_hour: int
    stars_topup_url: str


def load_config() -> Config:
    token = (os.getenv("RELICDROP_BOT_TOKEN") or os.getenv("BOT_TOKEN") or "").strip()
    if not token:
        raise RuntimeError("Не задан токен бота (RELICDROP_BOT_TOKEN или BOT_TOKEN).")

    owner_id = int((os.getenv("RELICDROP_OWNER_ID") or "0").strip() or "0")
    db_path = (
        os.getenv("RELICDROP_DB_PATH")
        or os.getenv("RELIC_DROP_DB")
        or "/app/data/kraft_stars.db"
    ).strip()
    port = int((os.getenv("PORT") or "8080").strip() or "8080")
    webapp_url = (
        os.getenv("WEBAPP_URL")
        or os.getenv("WEB_APP")
        or DEFAULT_WEBAPP_URL
    ).strip()
    tz_offset = float((os.getenv("TZ_OFFSET") or "1").strip() or "1")
    daily_report_hour = int(
        (os.getenv("DAILY_REPORT_HOUR") or os.getenv("DAILY_REPORT") or "12").strip() or "12"
    )
    raw_topup = (
        os.getenv("STARS_TOPUP_URL")
        or os.getenv("STARS_TOPUP_BOT")
        or os.getenv("START_STOP_UP")
        or os.getenv("RELICDROP_STARS_TOPUP_BOT")
        or ""
    )
    stars_topup_url = _normalize_topup_url(raw_topup)

    return Config(
        bot_token=token,
        owner_id=owner_id,
        db_path=db_path,
        port=port,
        webapp_url=webapp_url,
        tz_offset=tz_offset,
        daily_report_hour=daily_report_hour,
        stars_topup_url=stars_topup_url,
    )
