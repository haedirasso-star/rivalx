"""Builds every app icon from app/branding/icon_master_1024.png.
Android adaptive icon = full-bleed dark background with glow + the RIVALX mark on its own
layer inside the safe zone (+ monochrome layer for themed icons). Legacy, round and iOS
icons are the same picture flattened, edge to edge (the launcher/iOS rounds the corners)."""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

B = os.path.join(os.path.dirname(__file__), '../../app/branding')
master = Image.open(os.path.join(B, 'icon_master_1024.png')).convert('RGB')
INK = (14, 15, 18)

# the mark: everything bright inside the frame, on transparent
inner = master.crop((80, 80, 944, 944))
a = np.asarray(inner).astype(np.float32)
mx = a.max(axis=2)
alpha = np.clip((mx - 70) / 70, 0, 1)
mark = np.dstack([a, alpha * 255]).astype(np.uint8)
mark = Image.fromarray(mark, 'RGBA')
mark = mark.crop(mark.getbbox())

def background(size):
    img = Image.new('RGB', (size, size), INK)
    glow = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(glow)
    r = size * 0.36
    cx, cy = size * 0.5, size * 0.42
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=150)
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.14))
    orange = Image.new('RGB', (size, size), (255, 74, 28))
    return Image.composite(orange, img, glow.point(lambda v: int(v * 0.55)))

def foreground(size, safe=0.60):
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    w, h = mark.size
    s = safe * size / max(w, h)
    m = mark.resize((max(1, int(w * s)), max(1, int(h * s))), Image.LANCZOS)
    canvas.paste(m, ((size - m.size[0]) // 2, (size - m.size[1]) // 2), m)
    return canvas

def flat(size, safe=0.74):
    img = background(size).convert('RGBA')
    fg = foreground(size, safe)
    img.alpha_composite(fg)
    return img

def rounded(img, radius_ratio=0.22, circle=False):
    size = img.size[0]
    m = Image.new('L', (size * 4, size * 4), 0)
    d = ImageDraw.Draw(m)
    if circle: d.ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    else: d.rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=int(size * 4 * radius_ratio), fill=255)
    out = img.copy(); out.putalpha(m.resize((size, size), Image.LANCZOS)); return out

dens = {'mdpi': (48, 108), 'hdpi': (72, 162), 'xhdpi': (96, 216), 'xxhdpi': (144, 324), 'xxxhdpi': (192, 432)}
for d, (legacy, layer) in dens.items():
    p = os.path.join(B, 'android', 'mipmap-' + d); os.makedirs(p, exist_ok=True)
    background(layer).save(os.path.join(p, 'ic_launcher_background.png'))
    foreground(layer).save(os.path.join(p, 'ic_launcher_foreground.png'))
    fg = foreground(layer); mono = Image.new('RGBA', fg.size, (255, 255, 255, 0)); mono.putalpha(fg.getchannel('A'))
    mono.save(os.path.join(p, 'ic_launcher_monochrome.png'))
    big = flat(legacy * 4)
    rounded(big).resize((legacy, legacy), Image.LANCZOS).save(os.path.join(p, 'ic_launcher.png'))
    rounded(big, circle=True).resize((legacy, legacy), Image.LANCZOS).save(os.path.join(p, 'ic_launcher_round.png'))
xml = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
'''
for n in ('ic_launcher.xml', 'ic_launcher_round.xml'):
    open(os.path.join(B, 'android', 'mipmap-anydpi-v26', n), 'w').write(xml)
flat(512).convert('RGB').save(os.path.join(B, 'android', 'play_store_512.png'))

# iOS: square, edge to edge, no transparency (iOS rounds the corners itself)
big = flat(1024).convert('RGB')
for f in os.listdir(os.path.join(B, 'ios')):
    if f.endswith('.png'):
        px = Image.open(os.path.join(B, 'ios', f)).size[0]
        big.resize((px, px), Image.LANCZOS).save(os.path.join(B, 'ios', f))
# preview
prev = Image.new('RGBA', (900, 300), (200, 200, 200, 255))
prev.alpha_composite(rounded(flat(256), circle=True), (20, 20))
prev.alpha_composite(rounded(flat(256)), (320, 20))
layer = Image.alpha_composite(background(256).convert('RGBA'), foreground(256))
prev.alpha_composite(rounded(layer, 0.5), (620, 20))
prev.save('/tmp/shots/icon_preview.png')
print('icons ok')
