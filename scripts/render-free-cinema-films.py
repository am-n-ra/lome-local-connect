#!/usr/bin/env python3
"""
Assembles 4 free, studio-grade HD motion-design films (FR & EN teaser + presentation)
from generated 16:9 key visuals using local FFmpeg only (zero paid API calls).
Outputs H.264/AAC yuv420p +faststart MP4s, posters, and synced WebVTT captions
directly into public/demo/.
"""
import glob
import os
import shutil
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
IMG_DIR = os.path.join(ROOT, 'src', 'assets', 'images')
OUT_DIR = os.path.join(ROOT, 'public', 'demo')
WORK_DIR = '/tmp/omni_free_films'

os.makedirs(WORK_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)

FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
FONT_REG = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
if not os.path.exists(FONT):
    FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'
if not os.path.exists(FONT_REG):
    FONT_REG = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'


def find_latest(prefix: str) -> str:
    matches = sorted(glob.glob(os.path.join(IMG_DIR, f'{prefix}_*.jpg')))
    if not matches:
        raise FileNotFoundError(f'Missing generated image for {prefix}')
    return matches[-1]


SCENES = {
    'map': find_latest('omni_scene_map'),
    'search': find_latest('omni_scene_search'),
    'verify': find_latest('omni_scene_verify'),
    'qr': find_latest('omni_scene_qr'),
    'org': find_latest('omni_scene_org'),
}


def write_text_file(name: str, content: str) -> str:
    path = os.path.join(WORK_DIR, name)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)
    return path


def render_clip(scene_key: str, duration: float, motion: str, kicker: str, line1: str, line2: str, tag: str) -> str:
    fps = 24
    frames = int(round(duration * fps))
    img = SCENES[scene_key]
    out_mp4 = os.path.join(WORK_DIR, f'clip_{tag}.mp4')

    # Clean zoompan expressions at 1280x720 (gentle cinema drift)
    if motion == 'zoom_in':
        zp = f"scale=1920:1080,zoompan=z='min(zoom+0.0009,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1280x720:fps={fps}"
    elif motion == 'zoom_out':
        zp = f"scale=1920:1080,zoompan=z='if(lte(on,1),1.12,max(1.0,zoom-0.0009))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1280x720:fps={fps}"
    elif motion == 'pan_right':
        zp = f"scale=1920:1080,zoompan=z='1.08':x='(iw-iw/zoom)*on/{max(1, frames)}':y='ih/2-(ih/zoom/2)':d={frames}:s=1280x720:fps={fps}"
    else:
        zp = f"scale=1920:1080,zoompan=z='1.08':x='(iw-iw/zoom)*(1-on/{max(1, frames)})':y='ih/2-(ih/zoom/2)':d={frames}:s=1280x720:fps={fps}"

    kicker_file = write_text_file(f'k_{tag}.txt', kicker.upper())
    l1_file = write_text_file(f'l1_{tag}.txt', line1)
    l2_file = write_text_file(f'l2_{tag}.txt', line2)
    brand_file = write_text_file(f'b_{tag}.txt', 'OMNI')

    vf = (
        f"{zp},"
        # Subtle bottom dark gradient scrim for razor-sharp caption legibility
        "drawbox=x=0:y=515:w=1280:h=205:color=black@0.62:t=fill,"
        # Small top-left brand badge
        "drawbox=x=42:y=32:w=108:h=36:color=black@0.68:t=fill,"
        f"drawtext=fontfile='{FONT}':textfile='{brand_file}':fontcolor=white:fontsize=18:x=68:y=42,"
        "drawbox=x=52:y=44:w=10:h=10:color=#2E8B6F@1.0:t=fill,"
        # Kicker + headline + subtitle inside scrim
        f"drawtext=fontfile='{FONT}':textfile='{kicker_file}':fontcolor=#7EE2BE:fontsize=18:x=52:y=548,"
        f"drawtext=fontfile='{FONT}':textfile='{l1_file}':fontcolor=white:fontsize=36:x=52:y=582,"
        f"drawtext=fontfile='{FONT_REG}':textfile='{l2_file}':fontcolor=#E5E7EB:fontsize=22:x=52:y=634,"
        f"fade=t=in:st=0:d=0.45,fade=t=out:st={max(0.2, duration - 0.45):.2f}:d=0.45,format=yuv420p"
    )

    cmd = [
        'ffmpeg', '-y', '-loglevel', 'error',
        '-loop', '1', '-i', img,
        '-t', f'{duration:.2f}',
        '-vf', vf,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
        '-r', str(fps), '-pix_fmt', 'yuv420p',
        '-an', out_mp4,
    ]
    subprocess.run(cmd, check=True)
    return out_mp4


def make_ambient_audio(duration: float, out_wav: str) -> str:
    # Soft warm major-9th ambient pad (C3 + G3 + D4 + E4 + B4) with gentle breathing tremolo
    fade_out_start = max(0.5, duration - 1.8)
    expr = (
        "0.045*sin(2*PI*130.81*t)"
        "+0.032*sin(2*PI*196.00*t)*(0.8+0.2*sin(2*PI*0.18*t))"
        "+0.025*sin(2*PI*293.66*t)*(0.75+0.25*sin(2*PI*0.13*t))"
        "+0.020*sin(2*PI*329.63*t)"
        "+0.015*sin(2*PI*493.88*t)*(0.7+0.3*cos(2*PI*0.21*t))"
    )
    af = f"lowpass=f=1200,afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_start:.2f}:d=1.7"
    cmd = [
        'ffmpeg', '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', f"aevalsrc={expr}:s=44100:d={duration:.2f}",
        '-af', af,
        '-c:a', 'pcm_s16le', out_wav,
    ]
    subprocess.run(cmd, check=True)
    return out_wav


def write_vtt(out_path: str, segments: list[tuple[float, float, str]]) -> None:
    def fmt(sec: float) -> str:
        ms = int(round(sec * 1000))
        h = ms // 3600000
        ms %= 3600000
        m = ms // 60000
        ms %= 60000
        s = ms // 1000
        ms %= 1000
        return f'{h:02d}:{m:02d}:{s:02d}.{ms:03d}'

    lines = ['WEBVTT', '']
    for idx, (st, en, text) in enumerate(segments, 1):
        lines.append(str(idx))
        lines.append(f'{fmt(st)} --> {fmt(en)}')
        lines.append(text)
        lines.append('')
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))


def assemble_film(film_name: str, clips_spec: list[dict], out_mp4_name: str, out_vtt_name: str) -> None:
    clip_paths = []
    vtt_segments = []
    cursor = 0.0
    for idx, spec in enumerate(clips_spec):
        tag = f'{film_name}_{idx}'
        clip_path = render_clip(
            spec['scene'],
            spec['dur'],
            spec['motion'],
            spec['kicker'],
            spec['line1'],
            spec['line2'],
            tag,
        )
        clip_paths.append(clip_path)
        vtt_segments.append((cursor + 0.15, cursor + spec['dur'] - 0.15, f"{spec['line1']} {spec['line2']}"))
        cursor += spec['dur']

    list_file = os.path.join(WORK_DIR, f'concat_{film_name}.txt')
    with open(list_file, 'w', encoding='utf-8') as f:
        for p in clip_paths:
            f.write(f"file '{p}'\n")

    audio_wav = make_ambient_audio(cursor, os.path.join(WORK_DIR, f'audio_{film_name}.wav'))
    out_mp4 = os.path.join(OUT_DIR, out_mp4_name)
    out_vtt = os.path.join(OUT_DIR, out_vtt_name)

    cmd = [
        'ffmpeg', '-y', '-loglevel', 'error',
        '-f', 'concat', '-safe', '0', '-i', list_file,
        '-i', audio_wav,
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '22',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-shortest',
        '-movflags', '+faststart',
        out_mp4,
    ]
    subprocess.run(cmd, check=True)
    write_vtt(out_vtt, vtt_segments)
    size_mb = os.path.getsize(out_mp4) / (1024 * 1024)
    print(f'Rendered {out_mp4_name} ({cursor:.1f}s, {size_mb:.2f} MB) + {out_vtt_name}')


def main() -> int:
    # Export fresh clean posters from key generated 16:9 visuals
    for src_key, poster_name in [('map', 'omni-teaser-poster.jpg'), ('search', 'omni-demo-poster.jpg')]:
        dst = os.path.join(OUT_DIR, poster_name)
        subprocess.run([
            'ffmpeg', '-y', '-loglevel', 'error',
            '-i', SCENES[src_key],
            '-vf', 'scale=1280:720',
            '-q:v', '3', dst,
        ], check=True)

    # 1. Teaser FR (~15s)
    assemble_film('teaser_fr', [
        {'scene': 'map', 'dur': 5.0, 'motion': 'zoom_in', 'kicker': 'Une seule carte', 'line1': 'Trouvez autour de vous', 'line2': 'Sans appeler dix vendeurs pour rien.'},
        {'scene': 'search', 'dur': 5.0, 'motion': 'pan_right', 'kicker': 'Stock en direct', 'line1': 'Lieux locaux et Web', 'line2': 'Les entités vérifiées Omni passent en premier.'},
        {'scene': 'qr', 'dur': 5.2, 'motion': 'zoom_out', 'kicker': 'Confiance tracée', 'line1': 'Votre prix et code QR', 'line2': 'Verrouillés avant même de vous déplacer.'},
    ], 'omni-teaser-15s.mp4', 'omni-teaser-15s.fr.vtt')

    # 2. Teaser EN (~15s)
    assemble_film('teaser_en', [
        {'scene': 'map', 'dur': 5.0, 'motion': 'zoom_in', 'kicker': 'One map for everything', 'line1': 'Find it right now', 'line2': 'Stop calling ten sellers for nothing.'},
        {'scene': 'search', 'dur': 5.0, 'motion': 'pan_right', 'kicker': 'Live local stock', 'line1': 'Local places and Web', 'line2': 'Verified Omni places always appear first.'},
        {'scene': 'qr', 'dur': 5.2, 'motion': 'zoom_out', 'kicker': 'Traced trust', 'line1': 'Locked price and QR', 'line2': 'Confirmed before you even leave home.'},
    ], 'omni-teaser-15s-en.mp4', 'omni-teaser-15s.en.vtt')

    # 3. Presentation Film FR (natural narrative pacing ~30s)
    assemble_film('full_fr', [
        {'scene': 'map', 'dur': 6.0, 'motion': 'zoom_in', 'kicker': 'Découvrir', 'line1': 'Toute votre ville sur Omni', 'line2': 'Boutiques, services et sites officiels réunis.'},
        {'scene': 'search', 'dur': 6.0, 'motion': 'pan_right', 'kicker': 'Recherche universelle', 'line1': 'Le local vérifié en priorité', 'line2': 'Avec le web en renfort si vous cherchez en ligne.'},
        {'scene': 'verify', 'dur': 6.0, 'motion': 'pan_left', 'kicker': 'Disponibilité réelle', 'line1': 'Fini les trajets à vide', 'line2': 'Contact et salon s’ouvrent dès acceptation vendeur.'},
        {'scene': 'qr', 'dur': 6.0, 'motion': 'zoom_in', 'kicker': 'Preuve cryptographique', 'line1': 'Code QR et livraison suivie', 'line2': 'Chaque étape est scellée et vérifiée.'},
        {'scene': 'org', 'dur': 6.2, 'motion': 'zoom_out', 'kicker': 'Équipes & Organisations', 'line1': 'Pensé pour grandir ensemble', 'line2': 'Portefeuilles isolés et lieux partagés sur web, Android et iOS.'},
    ], 'omni-demo-35s.mp4', 'omni-demo-35s.fr.vtt')

    # 4. Presentation Film EN (natural narrative pacing ~30s)
    assemble_film('full_en', [
        {'scene': 'map', 'dur': 6.0, 'motion': 'zoom_in', 'kicker': 'Discover', 'line1': 'Your city mapped on Omni', 'line2': 'Shops, services, and official web links together.'},
        {'scene': 'search', 'dur': 6.0, 'motion': 'pan_right', 'kicker': 'Universal search', 'line1': 'Verified local places first', 'line2': 'Plus web discovery whenever you search online.'},
        {'scene': 'verify', 'dur': 6.0, 'motion': 'pan_left', 'kicker': 'Live availability', 'line1': 'Zero wasted trips', 'line2': 'Contact and chat unlock once the seller accepts.'},
        {'scene': 'qr', 'dur': 6.0, 'motion': 'zoom_in', 'kicker': 'Cryptographic proof', 'line1': 'QR code and tracked delivery', 'line2': 'Every milestone is signed and verified.'},
        {'scene': 'org', 'dur': 6.2, 'motion': 'zoom_out', 'kicker': 'Teams & Organizations', 'line1': 'Built to scale together', 'line2': 'Isolated wallets and shared places on web, Android, and iOS.'},
    ], 'omni-demo-35s-en.mp4', 'omni-demo-35s.en.vtt')

    shutil.rmtree(WORK_DIR, ignore_errors=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
