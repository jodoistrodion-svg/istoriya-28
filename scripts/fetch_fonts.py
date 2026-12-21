# -*- coding: utf-8 -*-
"""Скачивает OFL-шрифты через curl (устойчиво к TLS) в public/fonts/."""
import pathlib
import re
import subprocess

OUT = pathlib.Path(__file__).resolve().parent.parent / "public" / "fonts"
OUT.mkdir(parents=True, exist_ok=True)

URL = (
    "https://fonts.googleapis.com/css2?"
    "family=Golos+Text:wght@400;500;600&"
    "family=IBM+Plex+Mono:wght@400;500&"
    "family=Literata:ital,opsz,wght@0,7..72,400;0,7..72,500;0,7..72,600;1,7..72,400&"
    "display=swap"
)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

def fetch_bytes(url: str) -> bytes:
    res = subprocess.run(
        ["curl.exe", "-sSL", "--retry", "4", "--retry-delay", "1", "-A", UA, url],
        capture_output=True,
        check=True,
        timeout=30,
    )
    return res.stdout

css = fetch_bytes(URL).decode("utf-8")
blocks = re.findall(r"/\* ([^*]+) \*/\s*@font-face \{([^}]+)\}", css)

local_css = []
saved = {}
total = 0

for subset, body in blocks:
    if subset not in ("cyrillic", "latin"):
        continue
    m_fam = re.search(r"font-family:\s*'([^']+)'", body)
    m_wt = re.search(r"font-weight:\s*(\d+)", body)
    m_st = re.search(r"font-style:\s*(\w+)", body)
    m_url = re.search(r"url\((https://[^)]+\.woff2)\)", body)
    if not (m_fam and m_wt and m_st and m_url):
        continue
    furl = m_url.group(1)
    if furl not in saved:
        slug = m_fam.group(1).lower().replace(" ", "-")
        fname = f"{slug}-{m_st.group(1)}-{m_wt.group(1)}-{subset}.woff2"
        dest = OUT / fname
        if not (dest.exists() and dest.stat().st_size > 1000):
            data = fetch_bytes(furl)
            dest.write_bytes(data)
        saved[furl] = fname
        total += dest.stat().st_size
    new_body = body.replace(furl, f"./{saved[furl]}")
    local_css.append(f"/* {subset} */\n@font-face {{{new_body}}}")

(OUT / "fonts.css").write_text("\n\n".join(local_css) + "\n", encoding="utf-8")
print(f"Ready: {len(saved)} woff2 files, total {total / 1024:.1f} KB")
