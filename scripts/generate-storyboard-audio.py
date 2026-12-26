#!/usr/bin/env python3
"""
Composes a warm modern afro-lounge soundtrack (44.1 kHz stereo) + bespoke
scene-synced sound design/foley for all 8 shots of OmniStoryboard3D, mixes it
with the generated French voiceovers using ffmpeg sidechain ducking and
broadcast loudness normalization (-14 LUFS), and exports:
  - public/demo/omni-storyboard-3d-fr.m4a
  - public/demo/omni-storyboard-3d-fr.vtt
  - public/demo/omni-storyboard-3d-manifest.json
  - /tmp/omni-sb3d-audio/master-mix.wav
"""
import json
import math
import os
import random
import struct
import subprocess
import wave

import sys

SR = 44100
LOCALE = 'fr'
for arg in sys.argv[1:]:
    if arg.startswith('--locale='):
        LOCALE = arg.split('=', 1)[1].strip().lower()

WORK_DIR = f'/tmp/omni-sb3d-v2-{LOCALE}'
MANIFEST_PATH = os.path.join(WORK_DIR, 'manifest.json')
MUSIC_WAV = os.path.join(WORK_DIR, 'music-bed.wav')
SFX_WAV = os.path.join(WORK_DIR, 'sfx-bed.wav')
MASTER_WAV = os.path.join(WORK_DIR, 'master-mix.wav')

OUT_DIR = 'public/demo'
OUT_M4A = os.path.join(OUT_DIR, f'omni-storyboard-3d-{LOCALE}.m4a')
OUT_VTT = os.path.join(OUT_DIR, f'omni-storyboard-3d-{LOCALE}.vtt')
OUT_PUBLIC_MANIFEST = os.path.join(OUT_DIR, f'omni-storyboard-3d-manifest-{LOCALE}.json')

BPM = 94.0
BEAT = 60.0 / BPM
BAR = BEAT * 4.0

# Warm modern key (F Major / D minor relative) - calm, editorial, West-African warmth
NOTES = {
    'D2': 73.42, 'F2': 87.31, 'G2': 98.00, 'A2': 110.00, 'Bb2': 116.54, 'C3': 130.81,
    'D3': 146.83, 'E3': 164.81, 'F3': 174.61, 'G3': 196.00, 'A3': 220.00, 'Bb3': 233.08,
    'C4': 261.63, 'D4': 293.66, 'E4': 329.63, 'F4': 349.23, 'G4': 392.00, 'A4': 440.00,
    'Bb4': 466.16, 'C5': 523.25, 'D5': 587.33, 'E5': 659.25, 'F5': 698.46, 'G5': 783.99,
    'A5': 880.00, 'C6': 1046.50, 'F6': 1396.91,
}

# Elegant 4-bar chord loop: Fmaj9 -> Dm9 -> Bbmaj9 -> C9sus4
CHORDS = [
    ('F2', ['F3', 'A3', 'C4', 'E4', 'G4']),
    ('D2', ['D3', 'F3', 'A3', 'C4', 'E4']),
    ('Bb2', ['Bb3', 'D4', 'F4', 'A4', 'C5']),
    ('C3', ['G3', 'Bb3', 'D4', 'F4', 'C4']),
]

# Gentle syncopated kalimba/marimba ostinato (16th-note grid indices out of 16 per bar)
KALIMBA_PATTERNS = [
    [(0, 'C5'), (3, 'A4'), (6, 'G4'), (8, 'F4'), (11, 'A4'), (14, 'C5')],
    [(0, 'A4'), (3, 'F4'), (6, 'E4'), (10, 'D4'), (12, 'F4'), (14, 'A4')],
    [(0, 'D5'), (3, 'C5'), (6, 'A4'), (8, 'F4'), (11, 'G4'), (14, 'A4')],
    [(0, 'C5'), (3, 'Bb4'), (6, 'G4'), (10, 'F4'), (12, 'G4'), (14, 'A4')],
]


def pan_gains(pan: float):
    # constant-power pan [-1, +1]
    theta = (max(-1.0, min(1.0, pan)) + 1.0) * math.pi * 0.25
    return math.cos(theta), math.sin(theta)


def add_epiano_chord(L, R, start_s, freqs, dur_s, amp):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        att = min(1.0, t / 0.045)
        rel = min(1.0, (dur_s - t) / 0.35)
        env = att * rel * math.exp(-t * 0.42)
        trem = 0.92 + 0.08 * math.sin(2.0 * math.pi * 2.4 * t)
        sl = 0.0
        sr = 0.0
        for fi, f in enumerate(freqs):
            p = -0.55 + (fi / max(1, len(freqs) - 1)) * 1.1
            gl, gr = pan_gains(p)
            body = math.sin(2.0 * math.pi * f * t)
            bell = math.sin(2.0 * math.pi * f * 2.0 * t) * math.exp(-t * 2.8) * 0.16
            tine = math.sin(2.0 * math.pi * f * 3.0 * t) * math.exp(-t * 7.5) * 0.05
            sig = (body + bell + tine) * env * trem
            sl += sig * gl
            sr += sig * gr
        s = amp / len(freqs)
        L[idx] += sl * s
        R[idx] += sr * s


def add_kalimba(L, R, start_s, freq, dur_s, amp, pan=0.0):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    gl, gr = pan_gains(pan)
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        att = min(1.0, t / 0.004)
        env = att * math.exp(-t * 5.2)
        sig = (
            math.sin(2.0 * math.pi * freq * t)
            + 0.28 * math.sin(2.0 * math.pi * freq * 2.0 * t) * math.exp(-t * 11.0)
            + 0.09 * math.sin(2.0 * math.pi * freq * 4.0 * t) * math.exp(-t * 22.0)
        ) * env * amp
        L[idx] += sig * gl
        R[idx] += sig * gr


def add_sub_bass(L, R, start_s, freq, dur_s, amp):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        att = min(1.0, t / 0.018)
        rel = min(1.0, (dur_s - t) / 0.12)
        env = att * rel * math.exp(-t * 1.4)
        sig = (math.sin(2.0 * math.pi * freq * t) + 0.18 * math.sin(2.0 * math.pi * freq * 2.0 * t)) * env * amp
        L[idx] += sig
        R[idx] += sig


def add_soft_kick(L, R, start_s, amp):
    i0 = int(start_s * SR)
    n = int(0.22 * SR)
    phase = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        f = 46.0 + 78.0 * math.exp(-t * 26.0)
        phase += 2.0 * math.pi * f / SR
        env = min(1.0, t / 0.005) * math.exp(-t * 13.5)
        v = math.sin(phase) * env * amp
        L[idx] += v
        R[idx] += v


def add_shaker(L, R, start_s, amp, rng, pan=0.2):
    i0 = int(start_s * SR)
    n = int(0.068 * SR)
    prev = 0.0
    gl, gr = pan_gains(pan)
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        raw = rng.random() * 2.0 - 1.0
        hp = raw - 0.8 * prev
        prev = raw
        env = min(1.0, t / 0.008) * math.exp(-t * 50.0)
        L[idx] += hp * env * amp * gl
        R[idx] += hp * env * amp * gr


def add_rim_click(L, R, start_s, amp, pan=-0.18):
    i0 = int(start_s * SR)
    n = int(0.035 * SR)
    gl, gr = pan_gains(pan)
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        env = min(1.0, t / 0.001) * math.exp(-t * 130.0)
        sig = (math.sin(2.0 * math.pi * 840.0 * t) + 0.5 * math.sin(2.0 * math.pi * 1680.0 * t)) * env * amp
        L[idx] += sig * gl
        R[idx] += sig * gr


def add_whoosh(L, R, center_s, dur_s, amp, rng, pan_from=-0.7, pan_to=0.7, cutoff=0.28):
    i0 = int(max(0.0, center_s - dur_s * 0.5) * SR)
    n = int(dur_s * SR)
    prev = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        u = k / max(1, n - 1)
        env = math.sin(math.pi * u) ** 1.65
        noise = rng.random() * 2.0 - 1.0
        alpha = 0.03 + cutoff * math.sin(math.pi * u)
        lp = prev + alpha * (noise - prev)
        prev = lp
        gl, gr = pan_gains(pan_from + (pan_to - pan_from) * u)
        L[idx] += lp * env * amp * gl
        R[idx] += lp * env * amp * gr


def add_tone_pulse(L, R, start_s, freq, dur_s, amp, pan=0.0):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    gl, gr = pan_gains(pan)
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        att = min(1.0, t / 0.01)
        rel = min(1.0, (dur_s - t) / 0.025)
        sig = math.sin(2.0 * math.pi * freq * t) * att * rel * amp
        L[idx] += sig * gl
        R[idx] += sig * gr


def add_crystal_chime(L, R, start_s, freq, dur_s, amp, pan=0.0):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    gl, gr = pan_gains(pan)
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        att = min(1.0, t / 0.004)
        sig = (
            math.sin(2.0 * math.pi * freq * t) * math.exp(-t * 3.4)
            + 0.35 * math.sin(2.0 * math.pi * freq * 2.756 * t) * math.exp(-t * 7.2)
            + 0.14 * math.sin(2.0 * math.pi * freq * 5.0 * t) * math.exp(-t * 14.0)
        ) * att * amp
        L[idx] += sig * gl
        R[idx] += sig * gr


def add_thud(L, R, start_s, amp, pan=0.1):
    # Warm cardboard parcel set onto limestone counter
    i0 = int(start_s * SR)
    n = int(0.16 * SR)
    gl, gr = pan_gains(pan)
    phase = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        t = k / SR
        f = 72.0 + 95.0 * math.exp(-t * 34.0)
        phase += 2.0 * math.pi * f / SR
        env = min(1.0, t / 0.003) * math.exp(-t * 24.0)
        v = math.sin(phase) * env * amp
        L[idx] += v * gl
        R[idx] += v * gr


def add_ev_passby(L, R, start_s, dur_s, amp):
    # Smooth futuristic electric delivery van passing left -> right
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    phase1 = 0.0
    phase2 = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        u = k / max(1, n - 1)
        env = math.sin(math.pi * u) ** 1.8
        # Gentle Doppler pitch shift down as it passes center
        doppler = 1.0 + 0.14 * (1.0 - 2.0 * u)
        phase1 += 2.0 * math.pi * (142.0 * doppler) / SR
        phase2 += 2.0 * math.pi * (284.0 * doppler) / SR
        sig = (math.sin(phase1) * 0.72 + math.sin(phase2) * 0.22) * env * amp
        gl, gr = pan_gains(-0.85 + 1.7 * u)
        L[idx] += sig * gl
        R[idx] += sig * gr


def add_laser_sweep(L, R, start_s, dur_s, amp):
    i0 = int(start_s * SR)
    n = int(dur_s * SR)
    phase = 0.0
    for k in range(n):
        idx = i0 + k
        if idx >= len(L):
            break
        u = k / max(1, n - 1)
        env = math.sin(math.pi * u) ** 1.2
        f = 720.0 + 980.0 * math.sin(math.pi * u)
        phase += 2.0 * math.pi * f / SR
        sig = math.sin(phase) * env * amp
        gl, gr = pan_gains(-0.5 + u)
        L[idx] += sig * gl
        R[idx] += sig * gr


def write_wav(path, L, R):
    total = len(L)
    peak = max(1e-6, max(max(abs(x) for x in L), max(abs(x) for x in R)))
    norm = 0.88 / peak if peak > 0.88 else 1.0
    frames = bytearray(total * 4)
    for i in range(total):
        lv = max(-1.0, min(1.0, math.tanh(L[i] * norm * 1.08)))
        rv = max(-1.0, min(1.0, math.tanh(R[i] * norm * 1.08)))
        struct.pack_into('<hh', frames, i * 4, int(lv * 32767), int(rv * 32767))
    with wave.open(path, 'wb') as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(frames)


def apply_stereo_reverb(L, R, wet=0.22):
    out_l = L[:]
    out_r = R[:]
    taps = [(0.143, 0.45), (0.211, 0.34), (0.319, 0.24)]
    total = len(L)
    for delay_s, g in taps:
        d = int(delay_s * SR)
        for i in range(d, total):
            out_l[i] += R[i - d] * g * wet
            out_r[i] += L[i - d] * g * wet
    return out_l, out_r


def format_vtt_ts(sec: float) -> str:
    ms_total = max(0, int(round(sec * 1000)))
    h = ms_total // 3_600_000
    m = (ms_total % 3_600_000) // 60_000
    s = (ms_total % 60_000) // 1000
    ms = ms_total % 1000
    return f'{h:02d}:{m:02d}:{s:02d}.{ms:03d}'


def build_music_bed(duration_s: float, shots):
    total = int(math.ceil(duration_s * SR))
    L = [0.0] * total
    R = [0.0] * total
    rng = random.Random(20261226)

    act2_start = shots[2]['startSec']  # Shot 3 reveal lifts the groove!
    shot8_start = shots[7]['startSec']
    num_bars = int(math.ceil(duration_s / BAR)) + 1

    for bar in range(num_bars):
        t0 = bar * BAR
        if t0 >= duration_s:
            break
        bass_key, chord_keys = CHORDS[bar % len(CHORDS)]
        chord_freqs = [NOTES[k] for k in chord_keys]

        # Dynamic energy arc: restrained Act I -> lifted Act II/III -> warm finale
        is_act1 = t0 < act2_start - 0.5
        pad_amp = 0.22 if is_act1 else 0.28
        add_epiano_chord(L, R, t0, chord_freqs, BAR * 1.05, pad_amp)

        # Rounded bass enters gently from bar 1, fuller from Act II
        bf = NOTES[bass_key]
        if bar >= 1:
            add_sub_bass(L, R, t0, bf, BEAT * 1.9, 0.16 if is_act1 else 0.22)
            add_sub_bass(L, R, t0 + BEAT * 2.5, bf * 1.5 if not is_act1 else bf, BEAT * 1.2, 0.11 if is_act1 else 0.15)

        # Soft Afro-lounge groove builds naturally
        if t0 >= shots[1]['startSec']:
            add_soft_kick(L, R, t0, 0.13 if is_act1 else 0.18)
            add_soft_kick(L, R, t0 + BEAT * 2.0, 0.11 if is_act1 else 0.15)
        if not is_act1 and t0 < duration_s - 2.6:
            add_rim_click(L, R, t0 + BEAT * 1.0, 0.055, -0.25)
            add_rim_click(L, R, t0 + BEAT * 3.0, 0.055, 0.25)
            for b in range(4):
                bt = t0 + b * BEAT
                # Slight organic swing
                add_shaker(L, R, bt, 0.026, rng, -0.22)
                add_shaker(L, R, bt + BEAT * 0.54, 0.042, rng, 0.24)

        # Kalimba ostinato (delicate melodic warmth)
        if t0 < duration_s - 2.8:
            pat = KALIMBA_PATTERNS[bar % len(KALIMBA_PATTERNS)]
            for idx16, note_name in pat:
                nt = t0 + idx16 * (BEAT * 0.25)
                if nt >= duration_s - 2.4:
                    break
                pan = -0.35 + ((idx16 % 6) / 5.0) * 0.7
                add_kalimba(L, R, nt, NOTES[note_name], 0.55, 0.045 if is_act1 else 0.068, pan)

    # Final resolving Fmaj9 shimmering sustain chord on "Omni."
    fin = max(0.0, shot8_start + shots[7]['durationSec'] - 2.8)
    for fi, nk in enumerate(['F4', 'A4', 'C5', 'E5', 'G5']):
        add_crystal_chime(L, R, fin + fi * 0.06, NOTES[nk], 2.5, 0.065, -0.35 + fi * 0.175)

    L, R = apply_stereo_reverb(L, R, wet=0.22)

    # Smooth fade in / out
    fade_in = int(0.45 * SR)
    fade_out = int(1.65 * SR)
    for i in range(total):
        env = 1.0
        if i < fade_in:
            env = i / fade_in
        elif i > total - fade_out:
            env = (total - i) / fade_out
        L[i] *= env
        R[i] *= env

    write_wav(MUSIC_WAV, L, R)


def build_sfx_bed(duration_s: float, shots):
    total = int(math.ceil(duration_s * SR))
    L = [0.0] * total
    R = [0.0] * total
    rng = random.Random(9001)

    # Soft scene transitions (whooshes at each shot cut)
    for s in shots[1:]:
        add_whoosh(L, R, s['startSec'], 0.42, 0.095, rng, -0.65, 0.65, 0.24)

    # Shot 1: unanswered muted phone call tone (early morning hook)
    s1 = shots[0]['startSec']
    add_tone_pulse(L, R, s1 + 0.12, 440.0, 0.16, 0.048, -0.15)
    add_tone_pulse(L, R, s1 + 0.34, 440.0, 0.16, 0.048, -0.15)
    # Soft breeze texture
    add_whoosh(L, R, s1 + 3.2, 2.2, 0.032, rng, -0.4, 0.4, 0.06)

    # Shot 2: tactile phone tap + emerald pulse ring swell
    s2 = shots[1]
    tap_t = s2['segments'][0]['absEnd'] + 0.08
    add_rim_click(L, R, tap_t, 0.11, 0.0)
    add_crystal_chime(L, R, tap_t + 0.02, NOTES['A5'], 0.75, 0.075, 0.0)
    add_whoosh(L, R, tap_t + 0.25, 0.75, 0.075, rng, 0.0, 0.0, 0.18)

    # Shot 3: 5 staggered ascending emerald pins + 1 muted web marker
    s3 = shots[2]
    pin_notes = ['F4', 'A4', 'C5', 'D5', 'F5']
    for idx, nk in enumerate(pin_notes):
        pt = s3['startSec'] + 0.55 + idx * 0.48
        add_crystal_chime(L, R, pt, NOTES[nk], 0.9, 0.085, -0.5 + idx * 0.25)
    add_kalimba(L, R, s3['startSec'] + 3.1, NOTES['G4'], 0.55, 0.055, -0.65)

    # Shot 4: kraft parcel set gently on white stone counter + tablet confirmation tick
    s4 = shots[3]
    add_thud(L, R, s4['startSec'] + 0.28, 0.18, 0.12)
    confirm_t = s4['segments'][1]['absEnd'] - 0.15
    add_crystal_chime(L, R, confirm_t, NOTES['C5'], 0.55, 0.075, 0.18)
    add_crystal_chime(L, R, confirm_t + 0.09, NOTES['F5'], 0.85, 0.095, 0.18)

    # Shot 5: frosted amber glass gate lifts -> emerald harmonic unlock chord
    s5 = shots[4]
    open_t = s5['segments'][0]['absEnd'] + 0.10
    add_whoosh(L, R, open_t + 0.18, 0.65, 0.12, rng, -0.35, 0.35, 0.22)
    for fi, nk in enumerate(['F4', 'C5', 'A5']):
        add_crystal_chime(L, R, open_t + 0.16 + fi * 0.045, NOTES[nk], 1.1, 0.075, -0.2 + fi * 0.2)

    # Shot 6: parcel latch click + smooth electric delivery van stereo pass-by
    s6 = shots[5]
    add_thud(L, R, s6['startSec'] + 0.25, 0.12, -0.2)
    add_ev_passby(L, R, s6['startSec'] + 1.1, s6['durationSec'] - 1.35, 0.072)

    # Shot 7: crystal QR prism shimmer + emerald laser scan sweep + dual-lock chime
    s7 = shots[6]
    scan_t = s7['segments'][0]['absEnd'] + 0.06
    add_laser_sweep(L, R, scan_t, 0.42, 0.062)
    add_crystal_chime(L, R, scan_t + 0.34, NOTES['C5'], 0.55, 0.085, -0.15)
    add_crystal_chime(L, R, scan_t + 0.42, NOTES['F5'], 0.85, 0.095, 0.15)
    add_crystal_chime(L, R, scan_t + 0.50, NOTES['A5'], 1.1, 0.08, 0.0)

    # Shot 8: rising network arc shimmers
    s8 = shots[7]
    for ai, nk in enumerate(['F4', 'A4', 'C5', 'F5']):
        add_crystal_chime(L, R, s8['startSec'] + 0.35 + ai * 0.42, NOTES[nk], 1.25, 0.072, -0.5 + ai * 0.33)
    omni_word_t = s8['segments'][1]['absStart']
    add_crystal_chime(L, R, omni_word_t - 0.06, NOTES['C6'], 1.85, 0.07, 0.0)

    L, R = apply_stereo_reverb(L, R, wet=0.25)
    write_wav(SFX_WAV, L, R)


def write_vtt(shots):
    lines = ['WEBVTT', '']
    for s in shots:
        for seg in s['segments']:
            st = format_vtt_ts(seg['absStart'])
            en = format_vtt_ts(seg['absEnd'])
            prefix = f"{seg['speaker']}: " if seg.get('role') != 'narrator' and LOCALE == 'en' else (f"{seg['speaker']} : " if seg.get('role') != 'narrator' else '')
            lines.append(f'{st} --> {en}')
            lines.append(f"{prefix}{seg['text']}")
            lines.append('')
    with open(OUT_VTT, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))


def main():
    with open(MANIFEST_PATH, 'r', encoding='utf-8') as f:
        manifest = json.load(f)

    duration_s = float(manifest['totalDuration'])
    shots = manifest['shots']
    vo_wav = manifest['masterVoWav']

    print(f'Composing music bed ({duration_s:.2f}s)...')
    build_music_bed(duration_s, shots)
    print('Synthesizing 8-shot sound design & foley...')
    build_sfx_bed(duration_s, shots)

    print('Mixing voiceover + sidechain-ducked music + SFX (-14 LUFS)...')
    # Vocal clarity chain (gentle HPF + presence lift + subtle compression),
    # music sidechain-ducked cleanly under VO, SFX blended crisply on top.
    filter_complex = (
        '[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,'
        'highpass=f=85,acompressor=threshold=-20dB:ratio=2.8:attack=12:release=140:makeup=2.5,'
        'equalizer=f=3200:t=q:w=1.2:g=1.8,volume=1.35,'
        'aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asplit=2[vo_main][vo_sc];'
        '[1:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=0.38[mus_raw];'
        '[mus_raw][vo_sc]sidechaincompress=threshold=0.03:ratio=4.5:attack=18:release=320[mus_duck];'
        '[2:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=0.62[sfx_clean];'
        '[vo_main][mus_duck][sfx_clean]amix=inputs=3:duration=first:normalize=0,'
        'loudnorm=I=-14:TP=-1.5:LRA=11,'
        'aformat=sample_fmts=s16:sample_rates=44100:channel_layouts=stereo[out]'
    )
    subprocess.run([
        'ffmpeg', '-y', '-loglevel', 'error',
        '-i', vo_wav,
        '-i', MUSIC_WAV,
        '-i', SFX_WAV,
        '-filter_complex', filter_complex,
        '-map', '[out]',
        '-ar', '44100', '-ac', '2',
        '-t', f'{duration_s:.3f}',
        MASTER_WAV,
    ], check=True)

    os.makedirs(OUT_DIR, exist_ok=True)
    subprocess.run([
        'ffmpeg', '-y', '-loglevel', 'error',
        '-i', MASTER_WAV,
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
        OUT_M4A,
    ], check=True)

    write_vtt(shots)

    public_manifest = {
        'locale': LOCALE,
        'engine': manifest['engine'],
        'totalDuration': duration_s,
        'audioUrl': f'/demo/omni-storyboard-3d-{LOCALE}.m4a',
        'vttUrl': f'/demo/omni-storyboard-3d-{LOCALE}.vtt',
        'shots': [
            {
                'index': s['index'],
                'id': s['id'],
                'actIndex': s['actIndex'],
                'startSec': s['startSec'],
                'endSec': s['endSec'],
                'durationSec': s['durationSec'],
                'segments': s['segments'],
            }
            for s in shots
        ],
    }
    with open(OUT_PUBLIC_MANIFEST, 'w', encoding='utf-8') as f:
        json.dump(public_manifest, f, ensure_ascii=False, indent=2)

    print(f'DONE! Exported:\n  - {OUT_M4A}\n  - {OUT_VTT}\n  - {OUT_PUBLIC_MANIFEST}')


if __name__ == '__main__':
    main()
