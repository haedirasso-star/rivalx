"""Tawla sound effects, synthesized: app/assets/audio/tw_*.wav."""
import numpy as np, os
from scipy.signal import butter, sosfilt
from scipy.io import wavfile
SR = 44100
rng = np.random.default_rng(11)
OUT = os.path.join(os.path.dirname(__file__), '../../app/assets/audio')
def t(n): return np.arange(n) / SR
def band(x, lo, hi): return sosfilt(butter(3, [lo, hi], btype='band', fs=SR, output='sos'), x)
def write(name, x, gain=0.9):
    x = x / (np.max(np.abs(x)) + 1e-9) * gain
    f = int(SR * 0.004); x[-f:] *= np.linspace(1, 0, f)
    wavfile.write(os.path.join(OUT, name), SR, (x * 32767).astype(np.int16))
def knock(f0, dur, bright=1.0, decay=55):
    n = int(SR * dur); tt = t(n)
    body = sum(np.sin(2*np.pi*f*tt) * np.exp(-tt*d) for f, d in [(f0, decay), (f0*1.7, decay*1.5), (f0*2.9, decay*2.2)])
    return body * 0.6 + band(rng.standard_normal(n), 1800, 7000) * np.exp(-tt*260) * bright
# dice shaken in the hand then rolling on wood: rattles then three bounces
n = int(SR * 0.95); x = np.zeros(n)
for i in range(14):
    k = knock(rng.uniform(1800, 2600), 0.05, 1.2, 140) * rng.uniform(0.2, 0.5)
    a = int(SR * (0.02 + i * 0.022 + rng.uniform(0, 0.008))); x[a:a+len(k)] += k
for at, g in [(0.42, 1.0), (0.56, 0.8), (0.66, 0.55), (0.73, 0.4), (0.78, 0.3)]:
    for die in range(2):
        k = knock(rng.uniform(700, 1100), 0.12, 0.9) * g * rng.uniform(0.7, 1.0)
        a = int(SR * (at + die * 0.012)); x[a:a+len(k)] += k
write('tw_roll.wav', x)
# a checker set down on the wooden board
n = int(SR * 0.18); k = knock(520, 0.18, 0.7, 40) + np.sin(2*np.pi*120*t(n)) * np.exp(-t(n)*30) * 0.5
write('tw_move.wav', k)
# a hit: harder knock and a short slide to the bar
n = int(SR * 0.4); x = np.zeros(n)
k1 = knock(440, 0.2, 1.3, 35); x[:len(k1)] += k1
sl = band(rng.standard_normal(int(SR*0.22)), 800, 4000) * np.sin(np.pi*np.linspace(0, 1, int(SR*0.22)))**2 * 0.25
x[int(SR*0.12):int(SR*0.12)+len(sl)] += sl
write('tw_hit.wav', x)
# bearing off: a light slide and a soft drop into the tray
n = int(SR * 0.3); x = band(rng.standard_normal(n), 1200, 5000) * np.sin(np.pi*np.clip(t(n)/0.2, 0, 1))**2 * 0.3
k = knock(900, 0.1, 0.5, 70) * 0.7; x[int(SR*0.18):int(SR*0.18)+len(k)] += k[:n-int(SR*0.18)]
write('tw_off.wav', x)
print('ok')
