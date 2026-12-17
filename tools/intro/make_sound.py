"""RivalX intro sound, synthesized from scratch (no samples).

Timeline in seconds (the animation in app/lib/screens/intro_screen.dart and
site/intro/index.html uses the same numbers):
  0.00-0.36  slash whoosh
  0.38       R lands: sub boom + transient
  0.90 1.02 1.14 1.26  I V A L click out, rising pitch
  1.45       X hit with spark
  1.45-2.9   shimmer tail
Writes intro.wav next to this file; encode with ffmpeg for the app and site.
"""
import numpy as np
from scipy.signal import butter, sosfilt
from scipy.io import wavfile
import os

SR = 44100
DUR = 3.0
rng = np.random.default_rng(7)
out = np.zeros((int(SR * DUR), 2))


def t_of(n):
    return np.arange(n) / SR


def band(x, lo, hi):
    return sosfilt(butter(4, [lo, hi], btype='band', fs=SR, output='sos'), x)


def place(sig, at, pan=0.0, gain=1.0):
    i = int(at * SR)
    n = min(len(sig), len(out) - i)
    left = np.cos((pan + 1) * np.pi / 4)
    right = np.sin((pan + 1) * np.pi / 4)
    out[i:i + n, 0] += sig[:n] * gain * left * 1.414
    out[i:i + n, 1] += sig[:n] * gain * right * 1.414


def whoosh(length=0.42):
    n = int(SR * length)
    t = t_of(n)
    noise = rng.standard_normal(n)
    # sweep a band upward by filtering in chunks
    sig = np.zeros(n)
    chunks = 24
    for k in range(chunks):
        a, b = k * n // chunks, (k + 1) * n // chunks
        f = 300 + (4200 - 300) * (k / chunks) ** 1.6
        sig[a:b] = band(noise, f * 0.7, min(f * 1.5, 18000))[a:b]
    env = np.sin(np.pi * np.clip(t / length, 0, 1)) ** 1.5
    return sig * env * 0.5


def boom():
    n = int(SR * 1.1)
    t = t_of(n)
    f = 46 + 60 * np.exp(-t * 18)  # pitch drop
    phase = 2 * np.pi * np.cumsum(f) / SR
    sub = np.sin(phase) * np.exp(-t * 3.2)
    click = band(rng.standard_normal(n), 1500, 9000) * np.exp(-t * 90) * 0.6
    body = band(rng.standard_normal(n), 80, 400) * np.exp(-t * 9) * 0.5
    return np.tanh((sub * 1.1 + click + body) * 1.6) * 0.8


def tick(pitch):
    n = int(SR * 0.16)
    t = t_of(n)
    blip = np.sin(2 * np.pi * pitch * t) * np.exp(-t * 55)
    snap = band(rng.standard_normal(n), 2500, 12000) * np.exp(-t * 160)
    thump = np.sin(2 * np.pi * 120 * t) * np.exp(-t * 40) * 0.5
    return (blip * 0.45 + snap * 0.6 + thump) * 0.7


def hit():
    n = int(SR * 0.9)
    t = t_of(n)
    sub = np.sin(2 * np.pi * (60 + 90 * np.exp(-t * 25)) * t) * np.exp(-t * 4.5)
    crack = band(rng.standard_normal(n), 2000, 14000) * np.exp(-t * 45)
    metal = sum(np.sin(2 * np.pi * f * t) * np.exp(-t * d) for f, d in [(1320, 9), (1980, 12), (2790, 15)]) * 0.12
    return np.tanh((sub + crack * 0.8 + metal) * 1.4) * 0.85


def shimmer(length=1.5):
    n = int(SR * length)
    t = t_of(n)
    tones = sum(np.sin(2 * np.pi * f * t + p) for f, p in [(880, 0), (1320, 1.1), (1760, 2.3), (2640, 0.4)])
    trem = 0.6 + 0.4 * np.sin(2 * np.pi * 7 * t)
    air = band(rng.standard_normal(n), 6000, 16000) * 0.25
    env = (1 - np.exp(-t * 30)) * np.exp(-t * 2.6)
    return (tones * 0.06 * trem + air) * env


place(whoosh(), 0.0, pan=-0.4)
place(boom(), 0.38, gain=1.0)
for i, (at, p) in enumerate(zip([0.90, 1.02, 1.14, 1.26], [660, 740, 830, 990])):
    place(tick(p), at, pan=-0.15 + i * 0.12)
place(hit(), 1.45, pan=0.25)
place(shimmer(), 1.48, pan=0.1)

# tiny stereo room: short delayed copy, then normalize to -1 dBFS
d = int(SR * 0.021)
room = np.zeros_like(out)
room[d:, 0] = out[:-d, 1] * 0.18
room[d:, 1] = out[:-d, 0] * 0.18
mix = out + room
mix = mix / np.max(np.abs(mix)) * 0.89
fade = int(SR * 0.08)
mix[-fade:] *= np.linspace(1, 0, fade)[:, None]
here = os.path.dirname(os.path.abspath(__file__))
wavfile.write(os.path.join(here, 'intro.wav'), SR, (mix * 32767).astype(np.int16))
print('ok')
