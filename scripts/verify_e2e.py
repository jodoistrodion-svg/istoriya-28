# -*- coding: utf-8 -*-
"""Полная E2E и визуальная проверка тренажёра История·28 в headless Chromium."""
import functools
import http.server
import pathlib
import socketserver
import threading
import time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUB = ROOT / "public"
SHOTS = ROOT / "shots"
SHOTS.mkdir(exist_ok=True)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(PUB))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def check_overflow(page, label):
    info = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
    assert info["sw"] <= info["iw"] + 1, f"OVERFLOW at {label}: scrollWidth={info['sw']} > innerWidth={info['iw']}"
    return info


def main():
    httpd, port = start_server()
    base = f"http://127.0.0.1:{port}/"
    console_errors = []
    bad_requests = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        )
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ru-RU")
        page = ctx.new_page()

        page.on("pageerror", lambda err: console_errors.append(f"PAGEERROR: {err}"))
        page.on("console", lambda msg: console_errors.append(f"CONSOLE {msg.type}: {msg.text}") if msg.type == "error" else None)
        page.on("response", lambda res: bad_requests.append(f"{res.status} {res.url}") if res.status >= 400 else None)

        page.goto(base, wait_until="networkidle")
        page.wait_for_selector("#cta-endless", timeout=10000)
        page.evaluate("() => document.fonts.ready")
        page.wait_for_timeout(300)

        # 1. Главная 1440 (light)
        check_overflow(page, "home 1440")
        loaded_fonts = page.evaluate("() => [...new Set([...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family+':'+f.weight))]")
        print("Loaded fonts:", loaded_fonts)
        page.screenshot(path=str(SHOTS / "home_1440.png"), full_page=True)

        # 2. Адаптив 1024, 768, 390, 320
        for w, h, name in [(1024, 768, "laptop_1024.png"), (768, 1024, "tablet_768.png"), (390, 844, "home_390.png"), (320, 640, "narrow_320.png")]:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_timeout(150)
            check_overflow(page, f"home {w}x{h}")
            page.screenshot(path=str(SHOTS / name), full_page=(w >= 768))

        page.set_viewport_size({"width": 1440, "height": 900})
        page.wait_for_timeout(120)

        # 3. Модалка Поделиться + QR
        page.click("#btn-share")
        page.wait_for_selector("#share-modal:not([hidden])")
        qr_loaded = page.evaluate("() => { const img = document.querySelector('#share-qr-wrap img'); return img && img.complete && img.naturalWidth > 0; }")
        assert qr_loaded, "QR SVG image did not load!"
        page.screenshot(path=str(SHOTS / "share_qr_1440.png"))
        page.keyboard.press("Escape")
        page.wait_for_timeout(100)

        # 4. Бесконечный квиз: ответ + проверка перемешивания и разбора + шторка
        page.click("#cta-endless")
        page.wait_for_selector(".q-prompt")
        seen_prompts = []
        for step in range(4):
            prompt = page.inner_text(".q-prompt")
            seen_prompts.append(prompt)
            page.click(f".opt-btn[data-opt='{step % 4}']")
            page.wait_for_selector(".explain-box")
            if step == 1:
                check_overflow(page, "quiz 1440")
                page.screenshot(path=str(SHOTS / "quiz_1440.png"), full_page=True)
                # Проверка выдвижной шторки конспекта
                page.click("#btn-quiz-drawer")
                page.wait_for_selector("#topic-drawer:not([hidden])")
                page.click("[data-drawer-tab='full']")
                page.wait_for_timeout(80)
                page.keyboard.press("Escape")
            page.click("#btn-next-q")
            page.wait_for_timeout(100)
        assert len(set(seen_prompts)) == 4, f"Repeated prompt in 4 steps: {seen_prompts}"

        # Клавиатура: 1..4 и Enter
        page.keyboard.press("1")
        page.wait_for_selector(".explain-box")
        page.keyboard.press("Enter")
        page.wait_for_timeout(100)

        # Проверка фильтра сложности 3
        page.click("[data-set-diff='3']")
        page.wait_for_timeout(100)
        diff_badge = page.inner_text(".q-meta")
        assert "Сложная" in diff_badge, f"Expected Сложная badge, got {diff_badge}"

        # Мобильный квиз 390
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(120)
        check_overflow(page, "quiz 390")
        page.screenshot(path=str(SHOTS / "quiz_390.png"), full_page=True)
        page.set_viewport_size({"width": 1440, "height": 900})

        # 5. Билет 20 вопросов -> проход до конца -> проверка оценки и разбора
        page.click("#quiz-exit")
        page.wait_for_selector("[data-mode='ticket']")
        page.click("[data-mode='ticket']")
        page.wait_for_selector(".ticket-strip")
        for i in range(20):
            page.click(".opt-btn[data-opt='0']")
            page.wait_for_selector("#btn-next-q")
            page.click("#btn-next-q")
        page.wait_for_selector(".result-card")
        res_title = page.inner_text(".result-title")
        print("Ticket result:", res_title)
        check_overflow(page, "ticket result 1440")

        # 6. Матрица 28 билетов
        page.click(".topnav [data-nav='tickets']")
        page.wait_for_selector(".t-tile")
        tile_count = page.locator(".t-tile").count()
        assert tile_count == 28, f"Expected 28 tiles, got {tile_count}"
        page.click(".t-tile[data-pick-ticket='17']")
        page.wait_for_timeout(120)
        page.evaluate("() => { document.activeElement?.blur(); window.scrollTo(0, 0); }")
        check_overflow(page, "tickets 1440")
        page.screenshot(path=str(SHOTS / "tickets_1440.png"), full_page=True)

        # 7. Устный билет + таймер + черновик + показ конспекта + самооценка
        page.click(".topnav [data-nav='oral']")
        page.wait_for_selector(".oral-card")
        assert page.locator(".oral-card").count() == 2
        t0 = page.inner_text("#oral-timer-val")
        page.click("#oral-toggle")
        page.wait_for_timeout(1300)
        t1 = page.inner_text("#oral-timer-val")
        assert t1 != t0, f"Oral timer did not tick: {t0} -> {t1}"
        page.click("#oral-toggle")  # пауза
        first_ta = page.locator(".oral-pad").first
        first_ta.fill("Причина -> Суть -> Итог (1762–1796)")
        page.locator("[data-oral-rev]").first.click()
        page.wait_for_selector(".oral-answer")
        page.locator("[data-oral-grade]").first.click()
        check_overflow(page, "oral 1440")
        page.screenshot(path=str(SHOTS / "oral_1440.png"), full_page=True)

        # 8. Шпора: поиск + 14 якорей + таблицы
        page.click(".topnav [data-nav='guide']")
        page.wait_for_selector("#guide-search")
        page.fill("#guide-search", "Екатерина")
        page.wait_for_timeout(150)
        found = page.locator(".guide-card").count()
        assert found >= 1, "Search for Екатерина returned 0 cards"
        check_overflow(page, "guide topics 1440")
        page.screenshot(path=str(SHOTS / "guide_1440.png"), full_page=True)

        page.click("[data-g-tab='anchors']")
        page.wait_for_selector(".tl-item")
        assert page.locator(".tl-item").count() == 14
        check_overflow(page, "guide anchors 1440")

        page.click("[data-g-tab='tables']")
        page.wait_for_selector(".cmp-table")
        assert page.locator(".cmp-table").count() == 6
        check_overflow(page, "guide tables 1440")
        page.screenshot(path=str(SHOTS / "guide_tables_1440.png"), full_page=True)

        # 9. Статистика + график + переключение цели
        page.click(".topnav [data-nav='stats']")
        page.wait_for_selector(".chart-wrap svg")
        check_overflow(page, "stats 1440")
        page.click("[data-goal='150']")
        page.wait_for_timeout(100)
        page.screenshot(path=str(SHOTS / "stats_1440.png"), full_page=True)

        # 10. Тёмная тема (Night Study) на главной
        page.click(".topnav [data-nav='home']")
        page.wait_for_selector("#btn-theme")
        page.click("#btn-theme")
        page.wait_for_timeout(200)
        theme = page.evaluate("() => document.documentElement.dataset.theme")
        assert theme == "dark"
        page.screenshot(path=str(SHOTS / "home_dark_1440.png"), full_page=True)

        # 11. Проверка сохранения в localStorage после reload
        page.reload(wait_until="networkidle")
        page.wait_for_selector("#cta-endless")
        answered_txt = page.inner_text(".summary-panel")
        assert "0/0" not in answered_txt, "Progress did not persist across reload!"
        print("Persistence verified across reload.")

        # 12. Проверка режима Слабые места (все вопросы только из weak)
        page.click("#cta-weak")
        page.wait_for_selector(".q-meta")
        badge = page.inner_text(".q-meta")
        assert "Приоритет" in badge, f"Weak mode served non-weak question: {badge}"

        browser.close()

    httpd.shutdown()
    print("Console errors:", len(console_errors), console_errors)
    print("Bad requests:", len(bad_requests), bad_requests)
    assert not console_errors, f"Console errors found: {console_errors}"
    assert not bad_requests, f"Failed requests found: {bad_requests}"
    print("ALL E2E CHECKS PASSED.")


if __name__ == "__main__":
    main()
