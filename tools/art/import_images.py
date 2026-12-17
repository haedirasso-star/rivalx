"""Turn the owner's game images into the content-server sizes.
icon.png (512, transparent where the source had a plain white background),
poster.jpg (4:5), background.jpg (16:9). Never upscales a picture past its source."""
import sys, os
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

UP = '/mnt/user-data/uploads/'
OUT = os.path.join(os.path.dirname(__file__), '../../site/content/games')

def remove_white(im, thr=236):
    im = im.convert('RGBA'); a = np.array(im)
    near = (a[..., :3].min(axis=2) >= thr) & (a[..., 3] > 0)
    lab, _ = ndimage.label(near)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    bg = np.isin(lab, list(border))
    alpha = np.where(bg, 0, a[..., 3]).astype(np.uint8)
    alpha = np.array(Image.fromarray(alpha).filter(ImageFilter.GaussianBlur(0.8)))
    a[..., 3] = np.minimum(a[..., 3], alpha)
    return Image.fromarray(a)

def square_to(im, size=512):
    bbox = im.getbbox() or (0, 0, *im.size)
    im = im.crop(bbox); w, h = im.size; s = max(w, h)
    canvas = Image.new('RGBA', (s, s), (0, 0, 0, 0)); canvas.paste(im, ((s - w) // 2, (s - h) // 2))
    return canvas.resize((size, size), Image.LANCZOS)

def cover(im, ratio, max_w, fx=0.5, fy=0.5):
    w, h = im.size
    if w / h > ratio: nw, nh = int(h * ratio), h
    else: nw, nh = w, int(w / ratio)
    x = int((w - nw) * fx); y = int((h - nh) * fy)
    im = im.crop((x, y, x + nw, y + nh)).convert('RGB')
    if nw > max_w: im = im.resize((max_w, int(max_w / ratio)), Image.LANCZOS)
    return im

def save(game, icon, scene, pfx=0.5, pfy=0.5, bfy=0.5):
    d = os.path.join(OUT, game); os.makedirs(d, exist_ok=True)
    icon.save(os.path.join(d, 'icon.png'), optimize=False)
    cover(scene, 4 / 5, 1080, pfx, pfy).save(os.path.join(d, 'poster.jpg'), quality=88)
    cover(scene, 16 / 9, 1920, 0.5, bfy).save(os.path.join(d, 'background.jpg'), quality=88)
    print(game, 'ok')

pubg = Image.open(UP + '5f776a67-image.jpg')
save('pubgm', pubg.crop((1010, 90, 1610, 690)).convert('RGBA').resize((512, 512), Image.LANCZOS), pubg, pfx=0.5, pfy=0.5, bfy=0.35)
pool_icon = Image.open(UP + '007cf025-image.png').convert('RGBA')
save('pool8', square_to(pool_icon), Image.open(UP + '9bf7742a-image.png'), pfx=0.42)
save('cards51', square_to(remove_white(Image.open(UP + 'ae3957a5-image.png'))), Image.open(UP + '63521494-image.png'), pfx=0.5)
save('cs2', square_to(remove_white(Image.open(UP + '635acc29-image.png'))), Image.open(UP + '9c78c4b5-image.jpg'), pfx=0.3)
