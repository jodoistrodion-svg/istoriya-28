# -*- coding: utf-8 -*-
"""Генерирует PNG-иконки PWA и настоящий сканируемый QR-код SVG."""
import pathlib
from PIL import Image, ImageDraw, ImageFont
import qrcode
import qrcode.image.svg

ROOT = pathlib.Path(__file__).resolve().parent.parent
ICONS = ROOT / "public" / "icons"
ICONS.mkdir(parents=True, exist_ok=True)
URL = "https://jodoistrodion-svg.github.io/istoriya-28/"


def make_icon(size: int, filename: str, rounded: bool = True):
    scale = 4
    S = size * scale
    img = Image.new("RGBA", (S, S), (26, 25, 23, 255) if not rounded else (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    pad = int(S * 0.08)
    bg = (26, 25, 23, 255)
    red = (158, 42, 34, 255)
    paper = (246, 244, 238, 255)
    if rounded:
        draw.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.18), fill=bg)
        draw.rounded_rectangle([pad, pad, S - 1 - pad, S - 1 - pad], radius=int(S * 0.11), outline=red, width=max(4, int(S * 0.032)))
    else:
        draw.rectangle([pad, pad, S - 1 - pad, S - 1 - pad], outline=red, width=max(4, int(S * 0.032)))

    font = None
    for cand in [
        r"C:\Windows\Fonts\georgiab.ttf",
        r"C:\Windows\Fonts\georgia.ttf",
        r"C:\Windows\Fonts\timesbd.ttf",
    ]:
        if pathlib.Path(cand).exists():
            font = ImageFont.truetype(cand, int(S * 0.44))
            break
    if font is None:
        font = ImageFont.load_default()

    bbox = draw.textbbox((0, 0), "28", font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (S - tw) // 2 - bbox[0]
    ty = int(S * 0.44) - th // 2 - bbox[1]
    draw.text((tx, ty), "28", font=font, fill=paper)

    bar_w = int(S * 0.46)
    bar_h = max(4, int(S * 0.034))
    bx = (S - bar_w) // 2
    by = int(S * 0.72)
    draw.rounded_rectangle([bx, by, bx + bar_w, by + bar_h], radius=bar_h // 2, fill=red)

    out = img.resize((size, size), Image.Resampling.LANCZOS)
    if not rounded:
        out = out.convert("RGB")
    out.save(ICONS / filename)


make_icon(192, "icon-192.png", rounded=True)
make_icon(512, "icon-512.png", rounded=True)
make_icon(180, "apple-touch-icon.png", rounded=False)

qr = qrcode.QRCode(
    version=None,
    error_correction=qrcode.constants.ERROR_CORRECT_M,
    box_size=8,
    border=2,
)
qr.add_data(URL)
qr.make(fit=True)
img_qr = qr.make_image(image_factory=qrcode.image.svg.SvgPathImage, fill_color="#1A1917", back_color="#FFFFFF")
qr_path = ICONS / "share-qr.svg"
img_qr.save(str(qr_path))
# Поправляем fill/bg на чистый белый и тёмные чернила + адаптивные размеры
svg_txt = qr_path.read_text(encoding="utf-8")
import re as _re
svg_txt = svg_txt.replace("svg:svg", "svg").replace("svg:path", "path")
svg_txt = _re.sub(r'width="[^"]+" height="[^"]+"', 'width="180" height="180"', svg_txt, count=1)
svg_txt = svg_txt.replace('fill_color="#1A1917" back_color="#FFFFFF"', '').replace('fill="#000000"', 'fill="#1A1917"')
svg_txt = svg_txt.replace('<path', '<rect width="100%" height="100%" fill="#FFFFFF"/><path', 1)
qr_path.write_text(svg_txt, encoding="utf-8")
print("Generated icons & QR:", sorted(p.name for p in ICONS.iterdir()))
