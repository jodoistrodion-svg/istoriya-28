# -*- coding: utf-8 -*-
"""Валидатор и сборщик базы вопросов -> public/data/questions.json."""
from __future__ import annotations

import collections
import importlib.util
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "data_src"
OUT_FILE = ROOT / "public" / "data" / "questions.json"

MODULES = [
    "q01_04.py",
    "q05_09.py",
    "q10_14.py",
    "q15_17.py",
    "q18_20.py",
    "q21_24.py",
    "q25_28.py",
]

WEAK_TOPICS = {3, 14, 17, 18, 22, 26}
ALLOWED_TYPES = {"fact", "date", "term", "person", "cause", "compare", "trap", "chrono", "quote", "except"}

FORBIDDEN_IN_PROMPT_OR_ANSWER = [
    r"\bссср\b",
    r"\bсталин",
    r"\bхрущёв|\bхрущев",
    r"\bбрежнев",
    r"\bгорбачёв|\bгорбачев",
    r"\bельцин",
    r"\bпутин",
    r"\bвов\b",
    r"великая отечественная",
    r"колхоз",
    r"пятилетк",
    r"\bнэп\b",
    r"октябрьск(?:ая|ой)\s+революц",
    r"февральск(?:ая|ой)\s+революц",
    r"гражданск(?:ая|ой)\s+войн",
]

BAD_STYLE = [
    r"TODO",
    r"\[NEED",
    r"lorem ipsum",
    r"подобрать",
    r"вставить",
]


def strip_leaky_paren(c: str, ds: list[str], e: str, kind: str) -> tuple[str, str]:
    """Переносит поясняющие скобки в конце правильного ответа в разбор (если в дистракторах скобок нет)."""
    if kind == "chrono":
        return c, e
    # Не трогаем, если большинство дистракторов тоже со скобками
    d_with_paren = sum(1 for d in ds if "(" in d and ")" in d)
    if d_with_paren >= 2:
        return c, e
    # Повторяем для вложенных/хвостовых скобок (но не одиночный «1917»/«I»)
    while True:
        m = re.search(r"\s*\(([^()]{4,})\)\s*\.?$", c)
        if not m:
            break
        prefix = c[:m.start()].strip(" ,;—–-")
        inner = m.group(1).strip()
        if len(prefix) < 4 or "(" in prefix or ")" in prefix:
            break
        # Не отрезаем, если в prefix нет слова (например, пусто)
        c = prefix
        if inner.lower() not in e.lower():
            base = e.strip()
            if base.endswith(".") and not re.search(r"\b(?:г|гг|в|вв|с|ст|тыс|млн|млрд|руб|им|др|т\.д|т\.п|см|ок|до н\.э|н\.э)\.$", base):
                base = base[:-1]
            e = f"{base} ({inner})."
    return c, e


def clean_text(text: str) -> str:
    # Убираем случайную markdown-разметку (*слово*, **слово**) в чистый текст
    s = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    s = re.sub(r"(?<!\w)\*([^*]+)\*(?!\w)", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def tokenize(text: str) -> set[str]:
    words = re.findall(r"[а-яёa-z0-9]{3,}", text.lower())
    stop = {
        "какой", "какая", "какие", "какое", "какого", "какую", "каким", "каких",
        "что", "кто", "как", "где", "когда", "чем", "почему", "зачем", "сколько",
        "для", "при", "или", "это", "этот", "эта", "эти", "того", "был", "была",
        "были", "было", "стало", "стала", "россии", "россия", "руси", "русской",
        "русский", "русского", "году", "годы", "века", "веке", "эпохи", "эпоху",
        "времени", "истории", "называется", "назывался", "называлась", "называли",
        "означает", "относится", "главная", "главный", "главные", "главное",
        "основной", "основные", "после", "перед", "между", "через", "один",
        "этом", "его", "её", "их", "свой", "свою", "своей", "только",
    }
    return {w for w in words if w not in stop}


def load_all():
    raw = []
    for fname in MODULES:
        path = SRC_DIR / fname
        spec = importlib.util.spec_from_file_location(fname[:-3], path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        raw.extend(mod.QUESTIONS)
    return raw


def main():
    raw = load_all()
    errors = []
    warnings = []
    records = []
    seen_prompts: dict[str, int] = {}
    by_topic: dict[int, list[dict]] = collections.defaultdict(list)
    by_diff = collections.Counter()
    by_type = collections.Counter()

    for idx, item in enumerate(raw, start=1):
        if len(item) != 7:
            errors.append(f"#{idx}: expected 7-tuple, got {len(item)}")
            continue
        topic, diff, kind, prompt, correct, distractors, explanation = item

        if not (isinstance(topic, int) and 1 <= topic <= 28):
            errors.append(f"#{idx}: bad topic {topic}")
        if diff not in (1, 2, 3):
            errors.append(f"#{idx}: bad diff {diff}")
        if kind not in ALLOWED_TYPES:
            errors.append(f"#{idx}: bad type {kind}")

        p = clean_text(prompt)
        c = clean_text(correct)
        ds = [clean_text(x) for x in distractors]
        e = clean_text(explanation)

        if re.search(r"\?\s*Нет\s*[—–-]", p):
            errors.append(f"#{idx} (T{topic}): self-corrected prompt: {p!r}")

        c, e = strip_leaky_paren(c, ds, e, kind)

        if len(ds) != 3:
            errors.append(f"#{idx} (T{topic}): expected 3 distractors, got {len(ds)}")
            continue
        all_opts = [c] + ds
        norm_opts = [o.lower().strip(" .;") for o in all_opts]
        if any(not o for o in norm_opts):
            errors.append(f"#{idx} (T{topic}): empty option in {p!r}")
        if len(set(norm_opts)) != 4:
            errors.append(f"#{idx} (T{topic}): duplicate options {all_opts!r}")

        norm_p = p.lower().strip(" .?!")
        if norm_p in seen_prompts:
            errors.append(f"#{idx} (T{topic}): exact dup prompt of #{seen_prompts[norm_p]}: {p!r}")
        seen_prompts[norm_p] = idx

        for pat in BAD_STYLE:
            if re.search(pat, p + " " + c + " " + e, re.I):
                errors.append(f"#{idx} (T{topic}): bad style /{pat}/ in: {p!r}")

        if "*" in p or "*" in c or any("*" in d for d in ds) or "*" in e:
            warnings.append(f"#{idx} (T{topic}): leftover asterisk in text: {p!r}")

        # Строгий фильтр программы до 1 августа 1914 г.
        check_blob = (p + " " + c).lower()
        for pat in FORBIDDEN_IN_PROMPT_OR_ANSWER:
            if re.search(pat, check_blob, re.I):
                # разрешаем явные вопросы-исключения "НЕ относится" и дореволюционные гражданские войны (Смута, США 1863)
                if kind == "except" or "не входит" in p.lower() or "не относится" in p.lower():
                    continue
                if "гражданск" in pat and (topic == 12 or "сша" in check_blob):
                    continue
                errors.append(f"#{idx} (T{topic}): post-1914 leak /{pat}/ in prompt/answer: {p!r} => {c!r}")

        # Проверка длины правильного ответа (подсказка по длине)
        max_d = max(len(d) for d in ds)
        avg_d = sum(len(d) for d in ds) / 3
        if len(c) > max_d * 2.15 and (len(c) - avg_d) > 48:
            warnings.append(f"#{idx} (T{topic}) length giveaway ({len(c)} vs avg {avg_d:.0f}): {p[:70]!r} => {c[:60]!r}")

        # Проверка слишком длинной подсказки внутри правильного ответа
        if len(p) < 12 or len(e) < 15:
            warnings.append(f"#{idx} (T{topic}): very short prompt/explanation: {p!r}")

        rec = {
            "id": idx,
            "t": topic,
            "d": diff,
            "k": kind,
            "q": p,
            "a": c,
            "w": ds,
            "e": e,
        }
        records.append(rec)
        by_topic[topic].append(rec)
        by_diff[diff] += 1
        by_type[kind] += 1

    # Проверка почти-дубликатов внутри одной темы
    near_dups = []
    for t in range(1, 29):
        items = by_topic[t]
        toks = [tokenize(it["q"]) for it in items]
        for i in range(len(items)):
            for j in range(i + 1, len(items)):
                if not toks[i] or not toks[j]:
                    continue
                inter = len(toks[i] & toks[j])
                union = len(toks[i] | toks[j])
                if union >= 5 and inter / union >= 0.78:
                    near_dups.append((t, items[i]["id"], items[j]["id"], round(inter / union, 2), items[i]["q"][:60], items[j]["q"][:60]))

    # Проверка количества по темам
    for t in range(1, 29):
        cnt = len(by_topic[t])
        min_req = 50 if t in WEAK_TOPICS else 38
        if cnt < min_req:
            errors.append(f"Topic {t}: only {cnt} questions (min {min_req})")

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(
        json.dumps(records, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    is_longest = sum(1 for r in records if len(r["a"]) > max(len(x) for x in r["w"]))
    avg_ratio = sum(len(r["a"]) / max(1, sum(len(x) for x in r["w"]) / 3) for r in records) / len(records)
    print(f"Total questions: {len(records)}  (strict-longest correct: {is_longest}/{len(records)} = {is_longest/len(records):.1%}, mean_ratio: {avg_ratio:.2f})")
    by_tk = collections.defaultdict(list)
    for r in records:
        by_tk[r["k"]].append(r)
    for k, items in sorted(by_tk.items(), key=lambda x: -len(x[1])):
        slk = sum(1 for r in items if len(r["a"]) > max(len(x) for x in r["w"]))
        print(f"  type {k:7s}: {slk:3d}/{len(items):3d} ({slk/len(items):5.1%}) strict-longest")
    print(f"Output: {OUT_FILE} ({OUT_FILE.stat().st_size / 1024:.1f} KB)")
    print("By difficulty:", dict(sorted(by_diff.items())))
    print("By type:", dict(sorted(by_type.items())))
    print("Per topic counts:")
    for t in range(1, 29):
        mark = "*" if t in WEAK_TOPICS else " "
        print(f"  T{t:02d}{mark}: {len(by_topic[t])}", end="\n" if t % 7 == 0 else "  ")
    print(f"\nNear duplicates (>=0.78): {len(near_dups)}")
    for nd in near_dups[:25]:
        print("  NEAR:", nd)
    print(f"Warnings: {len(warnings)}")
    for w in warnings[:35]:
        print("  WARN:", w)
    print(f"Errors: {len(errors)}")
    for err in errors:
        print("  ERR:", err)

    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
