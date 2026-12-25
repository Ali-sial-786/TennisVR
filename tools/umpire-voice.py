#!/usr/bin/env python3
"""The umpire's voice: src/audio/umpire.ogg (one mono Opus file with every call) and src/audio/umpireClips.js
(where each call is in it).

  apt-get install flite ffmpeg; pip install numpy scipy soundfile
  python3 tools/umpire-voice.py [folder to keep the single calls in, .wav]

The calls are flite's `awb` voice (CMU ARCTIC, a Scottish English speaker), free to use and ship: README, "Credits".
tools/umpire-voice.json has, for each call, the text flite is given (some words are spelled as they sound: "fortee" keeps
its t), the duration stretch, the pitch (null: the voice's own) and the words meant. Those were chosen by a speech
recogniser (pocketsphinx, only the game's calls allowed) hearing each call through the arena's own reverberation with the
crowd's murmur 9 to 15 dB under it: 95 % of the calls were heard right.
Each is then a stadium loudspeaker's: band-limited, a presence lift, compression, a little saturation; the echo and
the room are added in the game (audio.js).
"""
import json
import os
import subprocess
import sys
import tempfile

import numpy as np
import soundfile as sf
from scipy import signal as sg

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'src', 'audio')
RATE = 16000
GAP = 0.08  # s of silence between two calls in the file
LEVEL = 0.16  # each call's RMS over its loud part


def speak(text, stretch, f0, path):
    cmd = ['flite', '-voice', 'awb', '--setf', f'duration_stretch={stretch}']
    if f0:
        cmd += ['--setf', f'int_f0_target_mean={f0}']
    subprocess.run(cmd + ['-t', text, '-o', path], check=True)
    x, r = sf.read(path)
    return x if r == RATE else sg.resample_poly(x, RATE, r)


def trim(x, th=0.012):
    i = np.where(np.abs(x) / np.abs(x).max() > th)[0]
    y = x[max(0, i[0] - 160):min(len(x), i[-1] + 640)].copy()
    y[:80] *= np.linspace(0, 1, 80)
    y[-480:] *= np.linspace(1, 0, 480)
    return y


def loudspeaker(x):
    x = sg.sosfilt(sg.butter(2, 260, 'high', fs=RATE, output='sos'), trim(x))
    x = sg.sosfilt(sg.butter(4, 6200, 'low', fs=RATE, output='sos'), x)
    # +5 dB at 2.6 kHz
    w, g = 2 * np.pi * 2600 / RATE, 10 ** (5 / 40)
    al = np.sin(w) / (2 * 0.8)
    x = sg.lfilter([1 + al * g, -2 * np.cos(w), 1 - al * g], [1 + al / g, -2 * np.cos(w), 1 - al / g], x)
    # compression over -18 dB of the peak (5 ms up, 80 ms down)
    x /= np.abs(x).max()
    up, down, env = np.exp(-1 / 80), np.exp(-1 / 1280), 0
    gain = np.ones_like(x)
    for i, v in enumerate(np.abs(x)):
        k = up if v > env else down
        env = k * env + (1 - k) * v
        if env >= 0.12:
            gain[i] = (env / 0.12) ** -0.55
    x = x * gain
    x = np.tanh(1.6 * x / np.abs(x).max()) / np.tanh(1.6)
    loud = np.abs(x) > 0.05
    x *= LEVEL / np.sqrt((x[loud] ** 2).mean())
    return x * min(1, 0.9 / np.abs(x).max())


def main():
    keep = sys.argv[1] if len(sys.argv) > 1 else None
    calls = json.load(open(os.path.join(HERE, 'umpire-voice.json')))
    gap = np.zeros(int(GAP * RATE))
    parts, table, n = [gap], [], len(gap)
    with tempfile.TemporaryDirectory() as tmp:
        for k, (text, stretch, f0, words) in calls.items():
            x = loudspeaker(speak(text, stretch, f0, os.path.join(tmp, 'x.wav')))
            if keep:
                os.makedirs(keep, exist_ok=True)
                sf.write(os.path.join(keep, k + '.wav'), x, RATE)
            table.append(f"  {k}: [{n / RATE:.3f}, {len(x) / RATE:.3f}], // {words}")
            parts += [x, gap]
            n += len(x) + len(gap)
        wav = os.path.join(tmp, 'all.wav')
        sf.write(wav, np.concatenate(parts), RATE)
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-ac', '1', '-c:a', 'libopus', '-b:a', '16k', '-vbr', 'on',
                        '-application', 'voip', '-frame_duration', '40', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', os.path.join(OUT, 'umpire.ogg')], check=True)
    path = os.path.join(OUT, 'umpireClips.js')
    js = open(path).read() if os.path.exists(path) else ''
    a, b = '// <clips>\n', '// </clips>'
    if a not in js:
        sys.exit('umpireClips.js has no // <clips> block')
    js = js[:js.index(a) + len(a)] + 'export const CLIPS = Object.freeze({\n' + '\n'.join(table) + '\n});\n' + js[js.index(b):]
    open(path, 'w').write(js)
    print(f'{len(calls)} calls, {n / RATE:.0f} s, {os.path.getsize(os.path.join(OUT, "umpire.ogg")) / 1024:.0f} KB')


main()
