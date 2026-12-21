"""Dice sounds for tawla and marboot, modelled on the reference the owner sent (a real dice throw
on a wooden backgammon board): short knocks with the board's resonances around 1.1-2.7 kHz that
die out in ~15 ms, and the dice rattling in a closed hand before the throw.

    python3 tools/domino/make_dice_sfx.py      -> app/assets/audio/tw_clack*.wav, tw_shake.wav, tw_roll.wav
"""
import pathlib
import wave

import numpy as np

SR = 44100
OUT = pathlib.Path(__file__).resolve().parents[2] / "app/assets/audio"
rng = np.random.default_rng(7)


def save(name, x):
    x = x / max(1e-9, np.abs(x).max()) * 0.92
    pcm = (x * 32767).astype(np.int16)
    with wave.open(str(OUT / name), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(name, f"{len(x) / SR:.2f}s")


def knock(amp=1.0, bright=1.0, length=0.09):
    """One die hitting the board: a click plus a few decaying wood modes."""
    n = int(length * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    modes = [(1120, 0.020, 0.7), (1400, 0.016, 0.8), (1960, 0.012, 1.0), (2700, 0.009, 0.7), (3600, 0.006, 0.45)]
    for f, d, a in modes:
        f *= rng.uniform(0.93, 1.07) * (0.9 + 0.1 * bright)
        out += a * np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) * np.exp(-t / (d * rng.uniform(0.8, 1.2)))
    click = rng.normal(0, 1, n) * np.exp(-t / 0.0012) * 1.4 * bright
    body = rng.normal(0, 1, n) * np.exp(-t / 0.006) * 0.25
    return amp * (out + click + body)


def place(buf, at, x):
    i = int(at * SR)
    j = min(len(buf), i + len(x))
    buf[i:j] += x[: j - i]


# single knocks (the game plays one at every landing of the physics throw)
for k, (a, b) in enumerate([(1.0, 1.0), (0.9, 0.85), (0.95, 1.1)]):
    save("tw_clack.wav" if k == 0 else f"tw_clack{k + 1}.wav", knock(a, b))

# the dice rattling in a closed hand (~0.9 s): soft high clicks, in the rhythm of the shake
n = int(0.95 * SR)
shake = np.zeros(n)
t = 0.03
while t < 0.88:
    phase = (t * 7.5) % 1.0  # ~7.5 shakes a second
    a = 0.35 + 0.65 * np.sin(np.pi * phase) ** 2
    x = knock(a * rng.uniform(0.25, 0.6), bright=1.6, length=0.03)
    # dice knocking each other inside the fingers: higher, muffled by the hand
    tt = np.arange(len(x)) / SR
    x = x * 0.5 + 0.6 * a * np.sin(2 * np.pi * rng.uniform(3600, 4600) * tt) * np.exp(-tt / 0.004)
    place(shake, t, x)
    t += rng.uniform(0.018, 0.05)
shake += rng.normal(0, 1, n) * 0.015 * np.exp(-((np.arange(n) / SR - 0.45) ** 2) / 0.08)  # skin rustle
save("tw_shake.wav", shake)

# a whole throw, timed like the reference: first hit, then bounces getting closer and softer,
# then the dice settle and stop
hits = [0.0, 0.03, 0.09, 0.14, 0.17, 0.24, 0.25, 0.30, 0.34, 0.39, 0.41, 0.47, 0.48, 0.50, 0.53, 0.56, 0.58]
n = int(0.75 * SR)
roll = np.zeros(n)
for i, h in enumerate(hits):
    a = 1.0 * (0.86 ** i) * rng.uniform(0.75, 1.1)
    place(roll, 0.02 + h, knock(a, bright=1.0 - i * 0.02))
tt = np.arange(n) / SR
roll += rng.normal(0, 1, n) * 0.03 * np.exp(-((tt - 0.3) ** 2) / 0.03)  # tumbling across the felt/wood
save("tw_roll.wav", roll)
