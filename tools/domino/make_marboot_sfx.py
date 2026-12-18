"""Dice cup sounds, synthesized: a plastic cup shaken with two dice inside, and the clack of a
die landing on wood. app/assets/audio/tw_cup.wav, tw_clack.wav."""
import numpy as np, os
from scipy.signal import butter, sosfilt
from scipy.io import wavfile
SR = 44100
rng = np.random.default_rng(7)
OUT = os.path.join(os.path.dirname(__file__), '../../app/assets/audio')
def band(x, lo, hi): return sosfilt(butter(3, [lo, hi], btype='band', fs=SR, output='sos'), x)
def click(f, dur, decay, amp=1.0):
    n = int(SR * dur); t = np.arange(n) / SR
    body = np.sin(2 * np.pi * f * t) * np.exp(-t * decay) * 0.6 + np.sin(2 * np.pi * f * 2.7 * t) * np.exp(-t * decay * 1.6) * 0.3
    hit = band(rng.standard_normal(n), f * 0.8, min(f * 6, 16000)) * np.exp(-t * decay * 2.2)
    return (body + hit) * amp
def write(name, x, gain=0.85):
    x = x / (np.max(np.abs(x)) + 1e-9) * gain
    f = int(SR * 0.004); x[-f:] *= np.linspace(1, 0, f)
    wavfile.write(os.path.join(OUT, name), SR, (x * 32767).astype(np.int16))
# shaking: dice knocking the plastic walls in a rhythm, with a hollow cup resonance
n = int(SR * 1.5); x = np.zeros(n); t = 0.02
while t < 1.42:
    for k in range(rng.integers(1, 3)):
        c = click(rng.uniform(1800, 3200), 0.05, rng.uniform(90, 140), rng.uniform(0.35, 0.9))
        a = int(SR * (t + k * rng.uniform(0.008, 0.02)))
        x[a:a + len(c)] += c[:max(0, n - a)]
    t += 1 / 9.0 * rng.uniform(0.8, 1.2) / 2
cup = band(rng.standard_normal(n), 300, 900) * 0.06 * (0.6 + 0.4 * np.abs(np.sin(np.arange(n) / SR * np.pi * 9)))
write('tw_cup.wav', x + cup)
# a die landing on wood: a short bright clack with a little wooden thud
c = click(2600, 0.09, 75, 1.0); th = click(180, 0.12, 40, 0.5)
m = np.zeros(max(len(c), len(th))); m[:len(c)] += c; m[:len(th)] += th
write('tw_clack.wav', m, 0.8)
