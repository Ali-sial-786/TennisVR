#!/usr/bin/env python3
"""The umpire's voice: src/audio/umpire.ogg (one mono Opus file with every call) and src/audio/umpireClips.js
(where each call is in it). ffmpeg and `pip install numpy scipy soundfile`, then one of:

  python3 tools/umpire-voice.py --list
      the script: each call's file name and the words to say
  python3 tools/umpire-voice.py --from <folder>
      a person's voice: one recording a call, named by the list (p10.wav, deuce.wav, ...; WAV, FLAC or Ogg, any
      sample rate, silence round it is cut off). All of them, or it says which are missing and changes nothing.
  python3 tools/umpire-voice.py --model <folder>      (also: pip install onnxruntime)
      the voice it has now, spoken again. The folder: `npm pack kokoro-q8-shards@1.0.0 kokoro-js@1.2.1` there and
      each .tgz unpacked into a folder of its package's name.
  --keep <folder>   also writes the finished single calls there

The calls are spoken by Kokoro-82M (Apache-2.0: README, "Credits"), a neural voice at 24 kHz: a blend of two of its
British male speakers. tools/umpire-voice.json has each call's words, the sounds given to the model (its own phoneme
letters: a word it says wrong is put right there) and the speed, chosen by a speech recogniser (pocketsphinx, only the
game's calls allowed) hearing each call through the arena's reverberation with the crowd's murmur 9 to 15 dB under it.
Each call, recorded or spoken, is then a stadium loudspeaker's: band-limited, a presence lift, light compression; the
echoes and the room are added in the game (audio.js).
"""
import argparse
import hashlib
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
RATE = 24000
GAP = 0.08  # s of silence between two calls in the file
LEVEL = 0.16  # each call's RMS over its loud part
BITRATE = '17k'


class Kokoro:
    def __init__(self, folder, spec):
        import onnxruntime as ort

        parts = [open(os.path.join(folder, 'kokoro-q8-shards', f'kokoro-q8.part{i}.bin'), 'rb').read() for i in range(6)]
        model = b''.join(parts)
        if hashlib.sha256(model).hexdigest() != spec['sha256']:
            sys.exit('the model is not the one this voice was made with (sha256)')
        self.run = ort.InferenceSession(model)
        self.vocab = spec['vocab']
        self.style = sum(w * np.fromfile(os.path.join(folder, 'kokoro-js', 'voices', f'{v}.bin'), dtype=np.float32).reshape(-1, 1, 256) for v, w in spec['voices'])

    def speak(self, sounds, speed):
        t = [self.vocab[c] for c in sounds]
        x = self.run.run(None, {self.run.get_inputs()[0].name: np.array([[0, *t, 0]], dtype=np.int64), 'style': self.style[len(t)].astype(np.float32), 'speed': np.array([speed], dtype=np.float32)})[0]
        return np.asarray(x, dtype=float).ravel()


def recording(folder, k):
    for ext in ('.wav', '.WAV', '.flac', '.ogg'):
        f = os.path.join(folder, k + ext)
        if os.path.exists(f):
            x, r = sf.read(f, always_2d=True)
            x = x.mean(1)
            return x if r == RATE else sg.resample_poly(x, RATE, r)
    return None


def trim(x, th=0.012):
    i = np.where(np.abs(x) / np.abs(x).max() > th)[0]
    a, b = int(0.01 * RATE), int(0.04 * RATE)
    y = x[max(0, i[0] - a):min(len(x), i[-1] + b)].copy()
    y[:a // 2] *= np.linspace(0, 1, a // 2)
    y[-b:] *= np.linspace(1, 0, b)
    return y


def loudspeaker(x):
    x = sg.sosfilt(sg.butter(2, 220, 'high', fs=RATE, output='sos'), trim(x))
    x = sg.sosfilt(sg.butter(3, 7800, 'low', fs=RATE, output='sos'), x)
    # +5 dB at 2.6 kHz
    w, g = 2 * np.pi * 2600 / RATE, 10 ** (5 / 40)
    al = np.sin(w) / (2 * 0.8)
    x = sg.lfilter([1 + al * g, -2 * np.cos(w), 1 - al * g], [1 + al / g, -2 * np.cos(w), 1 - al / g], x)
    # compression over -18 dB of the peak (5 ms up, 80 ms down)
    x /= np.abs(x).max()
    up, down, env = np.exp(-1 / (0.005 * RATE)), np.exp(-1 / (0.08 * RATE)), 0
    gain = np.ones_like(x)
    for i, v in enumerate(np.abs(x)):
        k = up if v > env else down
        env = k * env + (1 - k) * v
        if env >= 0.12:
            gain[i] = (env / 0.12) ** -0.5
    x = x * gain
    x = np.tanh(1.3 * x / np.abs(x).max()) / np.tanh(1.3)
    loud = np.abs(x) > 0.05
    x *= LEVEL / np.sqrt((x[loud] ** 2).mean())
    return x * min(1, 0.9 / np.abs(x).max())


def main():
    ap = argparse.ArgumentParser(description='The umpire\'s voice: see the top of this file.')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--from', dest='folder')
    ap.add_argument('--model')
    ap.add_argument('--keep')
    a = ap.parse_args()
    J = json.load(open(os.path.join(HERE, 'umpire-voice.json'), encoding='utf-8'))
    calls = J['calls']
    if a.list:
        for k, c in calls.items():
            print(f'{k}.wav'.ljust(24) + c['words'])
        return
    if not a.folder and not a.model:
        ap.error('--from <folder of recordings>, --model <folder>, or --list')
    raw = {}
    if a.folder:
        for k in calls:
            raw[k] = recording(a.folder, k)
        bad = [k for k, x in raw.items() if x is None or not len(x) or np.abs(x).max() < 1e-3]
        if bad:
            sys.exit(f'{len(bad)} of {len(calls)} calls are missing or silent (nothing changed): ' + ', '.join(bad))
    else:
        voice = Kokoro(a.model, J['voice'])
        for k, c in calls.items():
            raw[k] = voice.speak(c['sounds'], c['speed'])
    gap = np.zeros(int(GAP * RATE))
    parts, table, n = [gap], [], len(gap)
    for k, c in calls.items():
        x = loudspeaker(raw[k])
        if a.keep:
            os.makedirs(a.keep, exist_ok=True)
            sf.write(os.path.join(a.keep, k + '.wav'), x, RATE)
        table.append(f"  {k}: [{n / RATE:.3f}, {len(x) / RATE:.3f}], // {c['words']}")
        parts += [x, gap]
        n += len(x) + len(gap)
    path = os.path.join(OUT, 'umpireClips.js')
    js = open(path, encoding='utf-8').read() if os.path.exists(path) else ''
    b, e = '// <clips>\n', '// </clips>'
    if b not in js:
        sys.exit('umpireClips.js has no // <clips> block')
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, 'all.wav')
        sf.write(wav, np.concatenate(parts), RATE)
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-ac', '1', '-c:a', 'libopus', '-b:a', BITRATE, '-vbr', 'on',
                        '-application', 'audio', '-frame_duration', '40', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', os.path.join(OUT, 'umpire.ogg')], check=True)
    js = js[:js.index(b) + len(b)] + 'export const CLIPS = Object.freeze({\n' + '\n'.join(table) + '\n});\n' + js[js.index(e):]
    open(path, 'w', encoding='utf-8').write(js)
    print(f'{len(calls)} calls, {n / RATE:.0f} s, {os.path.getsize(os.path.join(OUT, "umpire.ogg")) / 1024:.0f} KB')


main()
