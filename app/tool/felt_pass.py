# Gives the rendered board's green felt a real cloth look: wool fibres, a faint weave, soft
# mottling, and darker, worn edges along the wood. Only the felt pixels change.
import sys
import cv2
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
img = cv2.imread(src).astype(np.float32) / 255.0
h, w = img.shape[:2]
b, g, r = img[..., 0], img[..., 1], img[..., 2]
felt = ((g > r * 1.35) & (g > b * 1.08) & (g > 0.12)).astype(np.float32)
felt = cv2.morphologyEx(felt, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
soft = cv2.GaussianBlur(felt, (0, 0), 1.2)

rng = np.random.default_rng(7)
# fibres: fine noise smeared a little in random directions
n0 = rng.normal(0, 1, (h, w)).astype(np.float32)
fx = cv2.GaussianBlur(n0, (0, 0), sigmaX=2.2, sigmaY=0.5)
fy = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), sigmaX=0.5, sigmaY=2.2)
fuzz = cv2.GaussianBlur(rng.normal(0, 1, (h, w)).astype(np.float32), (0, 0), 0.6)
fib = 0.45 * fx / fx.std() + 0.45 * fy / fy.std() + 0.6 * fuzz / fuzz.std()
fib /= fib.std()
# weave: a very faint cross pattern
yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
weave = (np.sin(xx * 2 * np.pi / 3.1) * np.sin(yy * 2 * np.pi / 3.1)).astype(np.float32)
# mottling: big soft patches
mott = cv2.GaussianBlur(rng.normal(0, 1, (h // 8, w // 8)).astype(np.float32), (0, 0), 6)
mott = cv2.resize(mott / mott.std(), (w, h), interpolation=cv2.INTER_CUBIC)
# worn, darker edges: distance from the wood
dist = cv2.distanceTransform((felt > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
edge = np.clip(dist / (0.055 * w), 0, 1)
edge = 0.62 + 0.38 * (1 - (1 - edge) ** 2)
# assemble a brightness factor for the felt
k = (1 + 0.085 * fib + 0.025 * weave + 0.05 * mott) * edge * 0.86
k = cv2.GaussianBlur(k, (0, 0), 0.4)
out = img.copy()
for c in range(3):
    out[..., c] = img[..., c] * (1 - soft) + np.clip(img[..., c] * k, 0, 1) * soft
# a touch less saturated, deeper green
hsv = cv2.cvtColor((out * 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
hsv[..., 1] = hsv[..., 1] * (1 - 0.12 * soft)
out = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
cv2.imwrite(dst, out, [cv2.IMWRITE_JPEG_QUALITY, 88])
