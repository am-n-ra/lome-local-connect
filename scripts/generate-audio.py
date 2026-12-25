#!/usr/bin/env python3
"""
Synthesizes an upbeat, warm, commercial holiday soundtrack (44.1 kHz stereo WAV)
using only the Python standard library. Supports synced transition chimes/whooshes.

Usage:
  python3 scripts/generate-audio.py <out.wav> <duration_sec> <cut1,cut2,...>
"""
import math
import random
import struct
import sys
import wave

SR = 44100
BPM = 120.0
BEAT = 60.0 / BPM  # 0.5 s per beat

# Frequencies (Hz) in G Major
NOTES = {
    'G2': 98.00, 'A2': 110.00, 'B2': 123.47, 'C3': 130.81, 'D3': 146.83, 'E3': 164.81, 'Fs3': 185.00,
    'G3': 196.00, 'A3': 220.00, 'B3': 246.94, 'C4': 261.63, 'D4': 293.66, 'E4': 329.63, 'Fs4': 369.99,
    'G4': 392.00, 'A4': 440.00, 'B4': 493.88, 'C5': 523.25, 'D5': 587.33, 'E5': 659.25, 'Fs5': 739.99,
    'G5': 783.99, 'A5': 880.00, 'B5': 987.77, 'D6': 1174.66,
}

# Uplifting 4-bar chord loop: G -> D -> Em -> C (4 beats each)
CHORDS = [
    ('G2', ['G3', 'B3', 'D4', 'Fs4']),
    ('D3', ['Fs3', 'A3', 'D4', 'A4']),
    ('E3', ['G3', 'B3', 'E4', 'G4']),
    ('C3', ['G3', 'C4', 'E4', 'B4']),
]

# Catchy festive bell melody (8th-note steps, 16 steps = 2 bars)
MELODY_A = [
    'B4', 'D5', 'G5', 'Fs5', 'D5', None, 'B4', 'D5',
    'A4', 'D5', 'Fs5', 'E5', 'D5', None, 'A4', None,
    'B4', 'E5', 'G5', 'Fs5', 'E5', 'D5', 'B4', 'E5',
    'C5', 'E5', 'G5', 'E5', 'D5', 'B4', 'A4', None,
]

MELODY_B = [
    'D5', 'G5', 'A5', 'B5', 'G5', None, 'D5', 'G5',
    'Fs5', 'A5', 'D6', 'A5', 'Fs5', None, 'D5', None,
    'E5', 'G5', 'B5', 'G5', 'E5', 'G5', 'B5', 'A5',
    'G5', 'E5', 'D5', 'C5', 'D5', 'Fs5', 'G5', None,
]


def add_bell(left, right, start_s, freq, dur_s, amp, pan=0.0):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    gl = amp * math.cos((pan + 1.0) * math.pi * 0.25)
    gr = amp * math.sin((pan + 1.0) * math.pi * 0.25)
    for k in range(n):
        idx = i0 + k
        if idx >= len(left):
            break
        t = k / SR
        att = min(1.0, t / 0.008)
        env = att * math.exp(-t * 4.2)
        env_ov = att * math.exp(-t * 9.0)
        sig = (
            math.sin(2.0 * math.pi * freq * t)
            + 0.32 * math.sin(2.0 * math.pi * freq * 2.0 * t) * env_ov
            + 0.14 * math.sin(2.0 * math.pi * freq * 3.0 * t) * env_ov
        ) * env
        left[idx] += sig * gl
        right[idx] += sig * gr


def add_pad_chord(left, right, start_s, freqs, dur_s, amp):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    for k in range(n):
        idx = i0 + k
        if idx >= len(left):
            break
        t = k / SR
        env = min(1.0, t / 0.12) * math.exp(-t * 0.9) * min(1.0, (dur_s - t) / 0.18)
        sl = 0.0
        sr = 0.0
        for fi, f in enumerate(freqs):
            det = 1.0 + (fi - 1.5) * 0.0012
            v = math.sin(2.0 * math.pi * f * t) * 0.72 + math.sin(2.0 * math.pi * f * 2.0 * det * t) * 0.16
            if fi % 2 == 0:
                sl += v
                sr += v * 0.65
            else:
                sl += v * 0.65
                sr += v
        left[idx] += sl * env * amp / len(freqs)
        right[idx] += sr * env * amp / len(freqs)


def add_bass(left, right, start_s, freq, dur_s, amp):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    for k in range(n):
        idx = i0 + k
        if idx >= len(left):
            break
        t = k / SR
        env = min(1.0, t / 0.015) * math.exp(-t * 4.5)
        v = (math.sin(2.0 * math.pi * freq * t) + 0.25 * math.sin(2.0 * math.pi * freq * 2.0 * t)) * env * amp
        left[idx] += v
        right[idx] += v


def add_kick(left, right, start_s, amp):
    i0 = int(start_s * SR)
    n = int(0.18 * SR)
    phase = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(left):
            break
        t = k / SR
        f = 48.0 + 92.0 * math.exp(-t * 28.0)
        phase += 2.0 * math.pi * f / SR
        env = min(1.0, t / 0.003) * math.exp(-t * 18.0)
        v = math.sin(phase) * env * amp
        left[idx] += v
        right[idx] += v


def add_shaker(left, right, start_s, amp, rng, pan=0.18):
    i0 = int(start_s * SR)
    n = int(0.055 * SR)
    prev = 0.0
    gl = amp * (1.0 - max(0.0, pan))
    gr = amp * (1.0 + min(0.0, pan))
    for k in range(n):
        idx = i0 + k
        if idx >= len(left):
            break
        t = k / SR
        raw = rng.random() * 2.0 - 1.0
        hp = raw - 0.78 * prev  # crisp high-pass feel
        prev = raw
        env = min(1.0, t / 0.004) * math.exp(-t * 62.0)
        left[idx] += hp * env * gl
        right[idx] += hp * env * gr


def add_whoosh_chime(left, right, cut_s, rng):
    # Subtle pre-cut filtered air whoosh + sparkling chime right on cut
    dur = 0.34
    start = max(0.0, cut_s - 0.22)
    i0 = int(start * SR)
    n = int(dur * SR)
    prev = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(left):
            break
        u = k / n
        env = math.sin(math.pi * u) ** 1.8
        noise = rng.random() * 2.0 - 1.0
        alpha = 0.08 + 0.38 * u
        lp = prev + alpha * (noise - prev)
        prev = lp
        pan = -0.6 + 1.2 * u
        left[idx] += lp * env * 0.065 * (0.5 - 0.35 * pan)
        right[idx] += lp * env * 0.065 * (0.5 + 0.35 * pan)
    add_bell(left, right, cut_s, NOTES['G5'], 0.85, 0.065, -0.25)
    add_bell(left, right, cut_s + 0.045, NOTES['D6'], 0.9, 0.045, 0.25)


def generate(out_path, duration_s, cuts):
    total = int(duration_s * SR)
    left = [0.0] * total
    right = [0.0] * total
    rng = random.Random(20261225)

    bar_s = BEAT * 4.0  # 2.0 s per bar
    num_bars = int(math.ceil(duration_s / bar_s)) + 1

    for bar in range(num_bars):
        t0 = bar * bar_s
        if t0 >= duration_s:
            break
        bass_key, chord_keys = CHORDS[bar % len(CHORDS)]
        chord_freqs = [NOTES[k] for k in chord_keys]
        add_pad_chord(left, right, t0, chord_freqs, bar_s * 1.02, 0.14)

        # Warm bouncy bass
        bf = NOTES[bass_key]
        add_bass(left, right, t0, bf, 0.45, 0.16)
        add_bass(left, right, t0 + BEAT * 1.5, bf * 1.5, 0.3, 0.09)
        add_bass(left, right, t0 + BEAT * 2.0, bf, 0.45, 0.15)
        add_bass(left, right, t0 + BEAT * 3.5, bf * 1.25, 0.28, 0.08)

        # Subtle modern commercial pulse (kick + crisp sleigh-like shaker)
        add_kick(left, right, t0, 0.16)
        add_kick(left, right, t0 + BEAT * 2.0, 0.14)
        for beat in range(4):
            bt = t0 + beat * BEAT
            add_shaker(left, right, bt, 0.032, rng, -0.25)
            add_shaker(left, right, bt + BEAT * 0.5, 0.048, rng, 0.28)

        # Holiday bell melody (alternates A/B phrase every 4 bars)
        mel = MELODY_A if ((bar // 4) % 2 == 0) else MELODY_B
        step_offset = (bar % 4) * 8
        for s in range(8):
            note = mel[step_offset + s]
            if note is not None:
                nt = t0 + s * (BEAT * 0.5)
                if nt < duration_s - 0.5:
                    pan = -0.3 + 0.6 * ((s % 4) / 3.0)
                    add_bell(left, right, nt, NOTES[note], 0.58, 0.078, pan)

    # Transition whooshes & chimes synced to video cuts
    for cut_s in cuts:
        if 0.2 < cut_s < duration_s - 0.3:
            add_whoosh_chime(left, right, cut_s, rng)

    # Final resolving G-major sparkle chord
    fin_t = max(0.0, duration_s - 2.1)
    add_bell(left, right, fin_t, NOTES['G4'], 1.9, 0.06, -0.3)
    add_bell(left, right, fin_t + 0.06, NOTES['B4'], 1.85, 0.06, -0.1)
    add_bell(left, right, fin_t + 0.12, NOTES['D5'], 1.8, 0.065, 0.1)
    add_bell(left, right, fin_t + 0.18, NOTES['G5'], 1.75, 0.075, 0.3)

    # Light stereo slapback reverb/delay for warmth
    delay_l = int(0.185 * SR)
    delay_r = int(0.245 * SR)
    out_l = left[:]
    out_r = right[:]
    for i in range(delay_r, total):
        out_l[i] += right[i - delay_l] * 0.16
        out_r[i] += left[i - delay_r] * 0.16

    # Fade in/out + gentle soft limiting
    fade_in = int(0.35 * SR)
    fade_out = int(1.35 * SR)
    peak = max(1e-6, max(max(abs(x) for x in out_l), max(abs(x) for x in out_r)))
    norm = 0.86 / peak

    frames = bytearray(total * 4)
    for i in range(total):
        env = 1.0
        if i < fade_in:
            env = i / fade_in
        elif i > total - fade_out:
            env = (total - i) / fade_out
        lv = max(-1.0, min(1.0, math.tanh(out_l[i] * norm * env * 1.15)))
        rv = max(-1.0, min(1.0, math.tanh(out_r[i] * norm * env * 1.15)))
        struct.pack_into('<hh', frames, i * 4, int(lv * 32767), int(rv * 32767))

    with wave.open(out_path, 'wb') as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(frames)


if __name__ == '__main__':
    out_file = sys.argv[1]
    dur = float(sys.argv[2])
    cut_list = [float(x) for x in sys.argv[3].split(',') if x.strip()] if len(sys.argv) > 3 else []
    generate(out_file, dur, cut_list)
