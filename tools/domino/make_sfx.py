"""Domino sound effects, synthesized (no samples): writes app/assets/audio/dom_*.wav."""
import numpy as np, os
from scipy.signal import butter, sosfilt
from scipy.io import wavfile
SR = 44100
rng = np.random.default_rng(3)
OUT = os.path.join(os.path.dirname(__file__), '../../app/assets/audio')
def t(n): return np.arange(n) / SR
def band(x, lo, hi): return sosfilt(butter(3, [lo, hi], btype='band', fs=SR, output='sos'), x)
def write(name, x, gain=0.9):
    x = x / (np.max(np.abs(x)) + 1e-9) * gain
    f = int(SR * 0.004); x[-f:] *= np.linspace(1, 0, f)
    wavfile.write(os.path.join(OUT, name), SR, (x * 32767).astype(np.int16))

def knock(f0, dur=0.11, bright=1.0):
    n = int(SR * dur); tt = t(n)
    body = sum(np.sin(2*np.pi*f*tt) * np.exp(-tt*d) for f, d in [(f0, 55), (f0*2.31, 80), (f0*3.9, 120)])
    click = band(rng.standard_normal(n), 2500, 9000) * np.exp(-tt*320) * bright
    return body * 0.5 + click

# tile laid on the table: a hard double tap of ivory on wood
n = int(SR * 0.2); x = np.zeros(n)
k1 = knock(820, 0.12); x[:len(k1)] += k1
k2 = knock(760, 0.1, 0.6) * 0.45; o = int(SR * 0.018); x[o:o+len(k2)] += k2
thud = np.sin(2*np.pi*140*t(n)) * np.exp(-t(n)*35) * 0.35; x += thud
write('dom_place.wav', x)
# a double: same with a little ring
ring = np.sin(2*np.pi*1650*t(n)) * np.exp(-t(n)*18) * 0.12
write('dom_double.wav', x + ring)
# draw from the boneyard: a short slide and a light click
n = int(SR * 0.28); slide = band(rng.standard_normal(n), 900, 4500) * np.sin(np.pi*np.clip(t(n)/0.22, 0, 1))**2 * 0.35
k = knock(1100, 0.06, 0.8) * 0.6; s = int(SR*0.2); slide[s:s+len(k)] += k
write('dom_draw.wav', slide)
# pass: two soft knocks on the table
n = int(SR * 0.35); x = np.zeros(n)
for at in (0, 0.14):
    kk = np.sin(2*np.pi*180*t(int(SR*0.12))) * np.exp(-t(int(SR*0.12))*30) + band(rng.standard_normal(int(SR*0.12)), 200, 1200)*np.exp(-t(int(SR*0.12))*60)*0.4
    i = int(SR*at); x[i:i+len(kk)] += kk
write('dom_pass.wav', x, 0.7)
# clock tick in the last seconds
n = int(SR * 0.06); write('dom_tick.wav', knock(2200, 0.06, 1.2)[:n], 0.5)
# shuffle at the start of a round: a burst of tiles
n = int(SR * 0.9); x = np.zeros(n)
for i in range(22):
    kk = knock(rng.uniform(650, 1200), 0.07, rng.uniform(0.4, 1.0)) * rng.uniform(0.3, 1.0)
    at = int(SR * (0.02 + 0.8 * (i/22) + rng.uniform(-0.015, 0.015))); x[at:at+len(kk)] += kk[:max(0, min(len(kk), n-at))]
x *= np.sin(np.pi*np.clip(t(n)/0.9, 0, 1))**0.5
write('dom_shuffle.wav', x, 0.7)
# win: bright rising chord; lose: soft falling pair
def tone(f, dur, d=3.0):
    n = int(SR*dur); tt = t(n)
    return (np.sin(2*np.pi*f*tt) + 0.35*np.sin(2*np.pi*2*f*tt) + 0.12*np.sin(2*np.pi*3*f*tt)) * np.exp(-tt*d) * (1-np.exp(-tt*80))
n = int(SR*1.6); x = np.zeros(n)
for i, f in enumerate([523.25, 659.25, 783.99, 1046.5]):
    tt = tone(f, 1.6 - i*0.09, 2.2); a = int(SR*i*0.09); x[a:a+len(tt)] += tt[:n-a]
x += band(rng.standard_normal(n), 6000, 14000) * np.exp(-t(n)*3) * 0.05
write('dom_win.wav', x, 0.8)
n = int(SR*1.2); x = np.zeros(n)
for i, f in enumerate([392.0, 311.13]):
    tt = tone(f, 1.0, 3.5); a = int(SR*i*0.22); x[a:a+len(tt)] += tt[:n-a]
write('dom_lose.wav', x, 0.6)
# round over: a single bell
write('dom_round.wav', tone(880, 0.9, 4) + 0.5*tone(1320, 0.9, 5), 0.6)
print('ok')
