#!/usr/bin/env python3
"""Draws the Windows installer artwork (NSIS) in Shift's own look: the app icon mark, indigo accent, Inter type.
Run: python3 installer/make-art.py   (needs Pillow). Outputs header.bmp (150x57) and sidebar.bmp (164x314), 24-bit as NSIS requires."""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ACCENT, DEEP, PAPER, INK, MUTED = (79, 70, 229), (49, 46, 129), (250, 250, 249), (28, 25, 23), (120, 113, 108)
FONTS = ["/usr/share/fonts/opentype/inter/Inter-Bold.otf", "/usr/share/fonts/opentype/inter/Inter-Regular.otf"]
S = 4  # draw at 4x and scale down for smooth edges

def font(path_index, size):
    try:
        return ImageFont.truetype(FONTS[path_index], size * S)
    except OSError:
        return ImageFont.load_default()

def mark(d, x, y, size, bg, bars):
    """The Shift mark: a rounded square with three bars (same shape as the app icon)."""
    d.rounded_rectangle([x * S, y * S, (x + size) * S, (y + size) * S], radius=size * 0.23 * S, fill=bg)
    bw, bh, gap = size * 0.5, size * 0.1, size * 0.17
    left = x + (size - bw) / 2
    top = y + (size - (3 * bh + 2 * gap)) / 2
    for i in range(3):
        t = top + i * (bh + gap)
        d.rectangle([left * S, t * S, (left + bw) * S, (t + bh) * S], fill=bars)

def finish(img, size, name):
    img.resize(size, Image.LANCZOS).convert("RGB").save(os.path.join(HERE, name), format="BMP")

# Sidebar: indigo gradient, the mark, the name and one line.
W, H = 164, 314
side = Image.new("RGB", (W * S, H * S))
px = ImageDraw.Draw(side)
for yy in range(H * S):
    t = yy / (H * S)
    px.line([(0, yy), (W * S, yy)], fill=tuple(int(ACCENT[i] + (DEEP[i] - ACCENT[i]) * t) for i in range(3)))
mark(px, (W - 64) / 2, 64, 64, (255, 255, 255), ACCENT)
f1, f2 = font(0, 26), font(1, 11)
for text, f, y, fill in [("Shift", f1, 146, (255, 255, 255)), ("One chat for", f2, 186, (224, 222, 255)), ("everything you do.", f2, 202, (224, 222, 255))]:
    w = px.textlength(text, font=f) / S
    px.text(((W - w) / 2 * S, y * S), text, font=f, fill=fill)
finish(side, (W, H), "sidebar.bmp")

# Header: light, small mark and name (it sits at the top right of the pages).
W, H = 150, 57
head = Image.new("RGB", (W * S, H * S), PAPER)
hd = ImageDraw.Draw(head)
mark(hd, 14, 12, 33, ACCENT, (255, 255, 255))
hd.text((56 * S, 14 * S), "Shift", font=font(0, 20), fill=INK)
hd.text((57 * S, 36 * S), "AI environment", font=font(1, 9), fill=MUTED)
finish(head, (W, H), "header.bmp")
print("wrote", os.listdir(HERE))
