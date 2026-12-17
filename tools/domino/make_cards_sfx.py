"""Card table sound effects, synthesized: app/assets/audio/cd_*.wav."""
import numpy as np, os
from scipy.signal import butter, sosfilt
from scipy.io import wavfile
SR = 44100
rng = np.random.default_rng(51)
OUT = os.path.join(os.path.dirname(__file__), '../../app/assets/audio')
def t(n): return np.arange(n) / SR
def band(x, lo, hi): return sosfilt(butter(3, [lo, hi], btype='band', fs=SR, output='sos'), x)
def write(name, x, gain=0.85):
    x = x / (np.max(np.abs(x)) + 1e-9) * gain
    f = int(SR * 0.004); x[-f:] *= np.linspace(1, 0, f)
    wavfile.write(os.path.join(OUT, name), SR, (x * 32767).astype(np.int16))
def swish(dur, lo=1500, hi=7000, peak=0.6):
    n = int(SR * dur); tt = np.linspace(0, 1, n)
    env = np.where(tt < peak, tt / peak, (1 - tt) / (1 - peak)) ** 1.6
    return band(rng.standard_normal(n), lo, hi) * env
def snap(dur=0.05, f=2400):
    n = int(SR * dur); tt = t(n)
    return band(rng.standard_normal(n), f * 0.6, f * 2.5) * np.exp(-tt * 180) + np.sin(2*np.pi*f*0.3*tt) * np.exp(-tt*120) * 0.3
# one card slid off the stock
write('cd_draw.wav', swish(0.16, 2000, 8000, 0.35))
# a card laid on the felt: soft slide ending in a muted tap
n = int(SR * 0.2); x = np.zeros(n); s = swish(0.12, 1200, 5000, 0.5) * 0.5; x[:len(s)] += s
k = snap(0.08, 900) * 0.9; a = int(SR * 0.1); x[a:a+len(k)] += k[:n-a]
write('cd_place.wav', x)
# melds put down: three quick cards
n = int(SR * 0.45); x = np.zeros(n)
for i in range(3):
    k = snap(0.09, 1100 + i * 120) * (0.8 + 0.1 * i); a = int(SR * (0.02 + i * 0.11)); x[a:a+len(k)] += k
write('cd_meld.wav', x)
# riffle shuffle and deal
n = int(SR * 0.9); x = np.zeros(n)
for i in range(46):
    k = snap(0.03, rng.uniform(2500, 4200)) * rng.uniform(0.3, 0.6); a = int(SR * (0.02 + i * 0.012)); x[a:a+len(k)] += k[:max(0, n-a)]
for i in range(3):
    s = swish(0.1, 1800, 7000, 0.4) * 0.6; a = int(SR * (0.62 + i * 0.09)); x[a:a+len(s)] += s[:n-a]
write('cd_shuffle.wav', x)
