import random
from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class Blueprint:
    code: str
    name: str
    tier: int
    weight: int
    tag: str


@dataclass(frozen=True)
class StarPack:
    code: str
    title: str
    credits: int
    stars: int
    badge: str


CRAFT_COST = 5

BLUEPRINTS: list[Blueprint] = [
    Blueprint("chrono_cell", "Хроно-ячейка", 1, 50, "Базовый узел"),
    Blueprint("relay_core", "Реле-модуль", 1, 35, "Связь"),
    Blueprint("aegis_plate", "Пластина Эгиды", 2, 20, "Защита"),
    Blueprint("vector_drive", "Векторный привод", 2, 12, "Динамика"),
    Blueprint("singularity_node", "Узел Сингулярности", 3, 4, "Редкий"),
]

PACKS: list[StarPack] = [
    StarPack("pack_25", "Старт · 25 зарядов", 25, 25, "5 сборок"),
    StarPack("pack_70", "Студия · 70 зарядов", 70, 65, "14 сборок"),
    StarPack("pack_160", "Цех · 160 зарядов", 160, 140, "32 сборки"),
]


def roll_blueprint() -> Blueprint:
    weights = [b.weight for b in BLUEPRINTS]
    return random.choices(BLUEPRINTS, weights=weights, k=1)[0]


def get_pack(code: str) -> StarPack | None:
    for pack in PACKS:
        if pack.code == code:
            return pack
    return None


def extract_bot_username(topup_url: str) -> str:
    clean = (topup_url or "").strip()
    if "t.me/" in clean:
        tail = clean.split("t.me/", 1)[1]
        return tail.split("?", 1)[0].split("/", 1)[0].lstrip("@")
    return clean.lstrip("@")


def catalog_payload(stars_topup_url: str) -> dict:
    clean_url = (stars_topup_url or "").strip()
    bot_name = extract_bot_username(clean_url)
    return {
        "craft_cost": CRAFT_COST,
        "stars_topup_bot": bot_name,
        "stars_topup_url": clean_url,
        "blueprints": [asdict(b) for b in BLUEPRINTS],
        "packs": [asdict(p) for p in PACKS],
    }
