#!/usr/bin/env node
/**
 * Generates bilingual multi-voice voiceovers (FR & EN) for all 8 shots of the
 * unified Omni 3D product film (~65-75s per language):
 *   - Dedicated Narrator explaining what Omni does & what happens on screen
 *   - Distinct character voices for Amina, Awa, and Tobi
 *
 * Usage:
 *   node scripts/generate-storyboard-voiceovers.mjs --locale=fr
 *   node scripts/generate-storyboard-voiceovers.mjs --locale=en
 *   node scripts/generate-storyboard-voiceovers.mjs --locale=all
 *
 * Modes:
 *   1. If GEMINI_API_KEY is set -> uses Gemini 3.8 Flash TTS (fallback 3.8 Flash Lite TTS)
 *   2. Otherwise -> uses free Microsoft Edge Neural voices via msedge-tts (/tmp/tts-gen)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const argLocale = process.argv.find((a) => a.startsWith('--locale='))?.split('=')[1] || 'all';
const LOCALES = argLocale === 'all' ? ['fr', 'en'] : [argLocale];

const VOICE_CAST = {
  fr: {
    langTag: 'fr-FR',
    narrator: { label: 'Narrateur', geminiVoice: 'Charon', edgeVoice: 'fr-FR-RemyMultilingualNeural', rate: '+8%', pitch: '-1Hz' },
    amina: { label: 'Amina', geminiVoice: 'Kore', edgeVoice: 'fr-FR-DeniseNeural', rate: '+6%', pitch: '+0Hz' },
    awa: { label: 'Awa', geminiVoice: 'Aoede', edgeVoice: 'fr-FR-VivienneMultilingualNeural', rate: '+6%', pitch: '+1Hz' },
    tobi: { label: 'Tobi', geminiVoice: 'Puck', edgeVoice: 'fr-FR-HenriNeural', rate: '+7%', pitch: '+0Hz' },
  },
  en: {
    langTag: 'en-US',
    narrator: { label: 'Narrator', geminiVoice: 'Charon', edgeVoice: 'en-US-AndrewMultilingualNeural', rate: '+6%', pitch: '-1Hz' },
    amina: { label: 'Amina', geminiVoice: 'Kore', edgeVoice: 'en-US-AvaMultilingualNeural', rate: '+5%', pitch: '+0Hz' },
    awa: { label: 'Awa', geminiVoice: 'Aoede', edgeVoice: 'en-US-EmmaMultilingualNeural', rate: '+5%', pitch: '+0Hz' },
    tobi: { label: 'Tobi', geminiVoice: 'Puck', edgeVoice: 'en-US-BrianMultilingualNeural', rate: '+6%', pitch: '+0Hz' },
  },
};

const SCRIPTS = {
  fr: [
    {
      index: 1,
      id: 'shot-1-closed-doors',
      actIndex: 1,
      leadPad: 0.35,
      tailPad: 0.45,
      segments: [
        {
          role: 'narrator',
          text: 'Avant Omni, trouver un produit demandait de fouiller Google, TikTok et des dizaines de fiches business.',
          pauseAfter: 0.28,
        },
        {
          role: 'narrator',
          text: 'Du temps perdu, des vendeurs silencieux, et rarement au bon prix ou à la bonne distance.',
          pauseAfter: 0.32,
        },
        {
          role: 'amina',
          text: 'Trois appels, un taxi, et la boutique est déjà fermée. Personne ne confirme avant qu’on bouge ?',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 2,
      id: 'shot-2-search-trigger',
      actIndex: 1,
      leadPad: 0.3,
      tailPad: 0.45,
      segments: [
        { role: 'amina', text: 'Essayons sur Omni.', pauseAfter: 0.35 },
        {
          role: 'narrator',
          text: 'En une seule recherche, Omni interroge d’abord les lieux vérifiés autour de vous, selon votre distance et votre budget, puis le reste du web.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 3,
      id: 'shot-3-city-reveal',
      actIndex: 2,
      leadPad: 0.35,
      tailPad: 0.55,
      segments: [
        { role: 'narrator', text: 'Toute votre ville s’éclaire d’un coup.', pauseAfter: 0.3 },
        {
          role: 'narrator',
          text: 'Boutiques ouvertes, artisans, stocks confirmés en direct, et même des adresses en ligne prêtes à être revendiquées.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 4,
      id: 'shot-4-seller-check',
      actIndex: 2,
      leadPad: 0.3,
      tailPad: 0.45,
      segments: [
        {
          role: 'narrator',
          text: 'Côté vendeur, chacun vérifie réellement ce qu’il a devant lui avant de répondre.',
          pauseAfter: 0.32,
        },
        {
          role: 'awa',
          text: 'Le colis est bien devant moi. Je contrôle une dernière fois et je valide maintenant.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 5,
      id: 'shot-5-green-light',
      actIndex: 2,
      leadPad: 0.28,
      tailPad: 0.48,
      segments: [
        { role: 'amina', text: 'C’est bien disponible ?', pauseAfter: 0.35 },
        { role: 'awa', text: 'Accepté ! Mon contact et notre salon sont ouverts.', pauseAfter: 0.32 },
        {
          role: 'narrator',
          text: 'Votre prix et votre avantage Omni sont verrouillés avant tout déplacement.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 6,
      id: 'shot-6-courier-pickup',
      actIndex: 3,
      leadPad: 0.32,
      tailPad: 0.5,
      segments: [
        {
          role: 'narrator',
          text: 'Retrait sur place ou livraison suivie : la commande avance sans friction.',
          pauseAfter: 0.32,
        },
        {
          role: 'tobi',
          text: 'Colis pris en charge chez Awa. J’arrive chez vous dans quinze minutes.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 7,
      id: 'shot-7-dual-qr',
      actIndex: 3,
      leadPad: 0.28,
      tailPad: 0.5,
      segments: [
        { role: 'amina', text: 'Code scanné, colis reçu intact.', pauseAfter: 0.3 },
        { role: 'tobi', text: 'Preuve enregistrée pour chacun de nous.', pauseAfter: 0.32 },
        {
          role: 'narrator',
          text: 'Un scan QR scelle l’échange et protège acheteur comme vendeur.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 8,
      id: 'shot-8-org-network',
      actIndex: 3,
      leadPad: 0.35,
      tailPad: 1.65,
      segments: [
        {
          role: 'narrator',
          text: 'Fini la barrière du bouche-à-oreille. Profitez d’offres inédites chez vos fournisseurs préférés, sur une seule carte.',
          pauseAfter: 0.65,
        },
        { role: 'narrator', text: 'Omni.', pauseAfter: 0 },
      ],
    },
  ],
  en: [
    {
      index: 1,
      id: 'shot-1-closed-doors',
      actIndex: 1,
      leadPad: 0.35,
      tailPad: 0.45,
      segments: [
        {
          role: 'narrator',
          text: 'Before Omni, finding what you wanted meant jumping across Google, TikTok, and random business pages.',
          pauseAfter: 0.28,
        },
        {
          role: 'narrator',
          text: 'Wasted time, silent sellers, and rarely at the right distance or inside your budget.',
          pauseAfter: 0.32,
        },
        {
          role: 'amina',
          text: 'Three calls, a taxi ride, and the shop is already closed. Does nobody confirm before we leave?',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 2,
      id: 'shot-2-search-trigger',
      actIndex: 1,
      leadPad: 0.3,
      tailPad: 0.45,
      segments: [
        { role: 'amina', text: 'Let’s try Omni.', pauseAfter: 0.35 },
        {
          role: 'narrator',
          text: 'In one search, Omni checks verified places around you first, matching your distance and budget, then reaches across the open web.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 3,
      id: 'shot-3-city-reveal',
      actIndex: 2,
      leadPad: 0.35,
      tailPad: 0.55,
      segments: [
        { role: 'narrator', text: 'Your entire city lights up at once.', pauseAfter: 0.3 },
        {
          role: 'narrator',
          text: 'Open shops, local artisans, live confirmed stock, and online addresses ready to be claimed.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 4,
      id: 'shot-4-seller-check',
      actIndex: 2,
      leadPad: 0.3,
      tailPad: 0.45,
      segments: [
        {
          role: 'narrator',
          text: 'On the seller side, every shop physically checks what is on the counter before replying.',
          pauseAfter: 0.32,
        },
        {
          role: 'awa',
          text: 'The parcel is right here in front of me. One final check, and I’m confirming it now.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 5,
      id: 'shot-5-green-light',
      actIndex: 2,
      leadPad: 0.28,
      tailPad: 0.48,
      segments: [
        { role: 'amina', text: 'Is it really available?', pauseAfter: 0.35 },
        { role: 'awa', text: 'Accepted! My contact and our order room are now open.', pauseAfter: 0.32 },
        {
          role: 'narrator',
          text: 'Your price and exclusive Omni benefit are locked before you ever take a step.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 6,
      id: 'shot-6-courier-pickup',
      actIndex: 3,
      leadPad: 0.32,
      tailPad: 0.5,
      segments: [
        {
          role: 'narrator',
          text: 'In-store pickup or tracked delivery: your order moves forward without friction.',
          pauseAfter: 0.32,
        },
        {
          role: 'tobi',
          text: 'Picked up from Awa’s shop. I’ll be at your door in fifteen minutes.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 7,
      id: 'shot-7-dual-qr',
      actIndex: 3,
      leadPad: 0.28,
      tailPad: 0.5,
      segments: [
        { role: 'amina', text: 'Code scanned, parcel received intact.', pauseAfter: 0.3 },
        { role: 'tobi', text: 'Proof recorded for both of us.', pauseAfter: 0.32 },
        {
          role: 'narrator',
          text: 'One quick QR scan seals the handover and protects buyer and seller alike.',
          pauseAfter: 0,
        },
      ],
    },
    {
      index: 8,
      id: 'shot-8-org-network',
      actIndex: 3,
      leadPad: 0.35,
      tailPad: 1.65,
      segments: [
        {
          role: 'narrator',
          text: 'No more word-of-mouth barriers. Enjoy exclusive offers from your favorite suppliers, all on one living map.',
          pauseAfter: 0.65,
        },
        { role: 'narrator', text: 'Omni.', pauseAfter: 0 },
      ],
    },
  ],
};

function probeDurationSec(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' },
  ).trim();
  const val = Number.parseFloat(out);
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error(`Invalid duration for ${filePath}: ${out}`);
  }
  return val;
}

async function synthEdgeSegment(voiceCfg, text, outWav) {
  const edgeDir = process.env.EDGE_TTS_DIR || '/tmp/tts-gen';
  const req = createRequire(import.meta.url);
  const { MsEdgeTTS, OUTPUT_FORMAT } = req(resolve(edgeDir, 'node_modules/msedge-tts'));
  const tmpMp3 = outWav.replace(/\.wav$/, '.mp3');
  const fallbackVoice = voiceCfg.edgeVoice.startsWith('en-')
    ? (voiceCfg.edgeVoice.includes('Ava') || voiceCfg.edgeVoice.includes('Emma') ? 'en-US-AriaNeural' : 'en-US-GuyNeural')
    : (voiceCfg.edgeVoice.includes('Denise') || voiceCfg.edgeVoice.includes('Vivienne') ? 'fr-FR-EloiseNeural' : 'fr-FR-HenriNeural');
  const maxAttempts = 5;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let tts = null;
    try {
      const activeVoice = attempt >= 3 ? fallbackVoice : voiceCfg.edgeVoice;
      tts = new MsEdgeTTS();
      await tts.setMetadata(activeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(text, { rate: voiceCfg.rate, pitch: voiceCfg.pitch });
      const chunks = [];
      await new Promise((res, rej) => {
        audioStream.on('data', (d) => chunks.push(d));
        audioStream.on('end', res);
        audioStream.on('error', rej);
      });
      tts.close();
      tts = null;
      const buf = Buffer.concat(chunks);
      if (buf.length < 1000) throw new Error(`Audio buffer too small (${buf.length} bytes)`);
      writeFileSync(tmpMp3, buf);
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-i', tmpMp3,
        '-af', 'silenceremove=start_periods=1:start_silence=0.03:start_threshold=-46dB,areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-46dB,areverse',
        '-ar', '24000', '-ac', '1',
        outWav,
      ]);
      return;
    } catch (err) {
      lastErr = err;
      try { if (tts) tts.close(); } catch {}
      try { if (existsSync(tmpMp3)) unlinkSync(tmpMp3); } catch {}
      try { if (existsSync(outWav)) unlinkSync(outWav); } catch {}
      console.warn(`    [retry ${attempt}/${maxAttempts}] ${err?.message || err}`);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
  }
  throw lastErr || new Error(`Failed to synthesize "${text}"`);
}

async function synthGeminiSegment(voiceCfg, langTag, text, outWav, ai) {
  const primary = 'gemini-3.8-flash-tts';
  const fallback = 'gemini-3.8-flash-lite-tts';
  const build = (model) => ({
    model,
    input: [
      {
        type: 'text',
        text,
        annotations: [{ type: 'speech_metadata', style: 'Warm, crisp, natural commercial storytelling delivery.' }],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [{ language: langTag, voice: voiceCfg.geminiVoice }],
    },
    store: false,
  });
  let interaction;
  try {
    interaction = await ai.interactions.create(build(primary));
  } catch (err) {
    if ((err?.status ?? err?.statusCode) === 429) {
      interaction = await ai.interactions.create(build(fallback));
    } else {
      throw err;
    }
  }
  const b64 = interaction.output_audio?.data;
  if (!b64) throw new Error(`No Gemini audio returned for "${text}"`);
  writeFileSync(outWav, Buffer.from(b64, 'base64'));
}

function concatWithPauses(segWavs, pauses, outWav) {
  const inputs = [];
  const filterParts = [];
  let idx = 0;
  for (let i = 0; i < segWavs.length; i += 1) {
    inputs.push('-i', segWavs[i]);
    filterParts.push(`[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono[s${idx}]`);
    idx += 1;
    const p = pauses[i] ?? 0;
    if (p > 0.01) {
      inputs.push('-f', 'lavfi', '-t', String(p.toFixed(3)), '-i', 'anullsrc=r=24000:cl=mono');
      filterParts.push(`[${idx}:a]aformat=sample_rates=24000:channel_layouts=mono[s${idx}]`);
      idx += 1;
    }
  }
  const labels = Array.from({ length: idx }, (_, k) => `[s${k}]`).join('');
  filterParts.push(`${labels}concat=n=${idx}:v=0:a=1[out]`);
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    ...inputs,
    '-filter_complex', filterParts.join(';'),
    '-map', '[out]',
    '-ar', '24000', '-ac', '1',
    outWav,
  ]);
}

async function generateLocale(locale, useGemini, ai) {
  const outDir = `/tmp/omni-sb3d-v2-${locale}`;
  mkdirSync(outDir, { recursive: true });
  const cast = VOICE_CAST[locale];
  const script = SCRIPTS[locale];
  console.log(`\n=== Generating ${locale.toUpperCase()} (${useGemini ? 'Gemini 3.8 Flash TTS' : 'Free Neural msedge-tts'}) ===`);

  const shots = [];
  let cursor = 0;

  for (const shot of script) {
    const segWavs = [];
    const segMeta = [];
    const pauses = [];
    const leadPad = Number((shot.leadPad * 0.75).toFixed(3));
    let relCursor = leadPad;

    for (let i = 0; i < shot.segments.length; i += 1) {
      const seg = shot.segments[i];
      const voiceCfg = cast[seg.role];
      const segWav = resolve(outDir, `shot-${shot.index}-seg-${i}.wav`);
      if (existsSync(segWav) && statSync(segWav).size > 1500 && process.env.REGEN_TTS !== '1') {
        console.log(`  [cache] ${locale} ${shot.index}.${i + 1} [${voiceCfg.label}]`);
      } else {
        console.log(`  [synth] ${locale} ${shot.index}.${i + 1} [${voiceCfg.label}]: ${seg.text}`);
        if (useGemini) await synthGeminiSegment(voiceCfg, cast.langTag, seg.text, segWav, ai);
        else await synthEdgeSegment(voiceCfg, seg.text, segWav);
      }
      const dur = probeDurationSec(segWav);
      segWavs.push(segWav);
      pauses.push(seg.pauseAfter * 0.72);
      segMeta.push({
        role: seg.role,
        speaker: voiceCfg.label,
        text: seg.text,
        relStart: Number(relCursor.toFixed(3)),
        relEnd: Number((relCursor + dur).toFixed(3)),
        absStart: Number((cursor + relCursor).toFixed(3)),
        absEnd: Number((cursor + relCursor + dur).toFixed(3)),
        duration: Number(dur.toFixed(3)),
        pauseAfter: Number((seg.pauseAfter * 0.72).toFixed(3)),
      });
      relCursor += dur + seg.pauseAfter * 0.72;
    }

    const shotWav = resolve(outDir, `shot-${shot.index}.wav`);
    concatWithPauses(segWavs, pauses, shotWav);
    const voiceDur = probeDurationSec(shotWav);
    const tailPad = Number((shot.tailPad * (shot.index === 8 ? 0.85 : 0.72)).toFixed(3));
    const rawSlot = leadPad + voiceDur + tailPad;
    const minSlot = shot.index === 8 ? 6.8 : shot.index === 3 ? 6.0 : 5.2;
    const durationSec = Number(Math.max(minSlot, rawSlot).toFixed(3));
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number((cursor + durationSec).toFixed(3));

    shots.push({
      index: shot.index,
      id: shot.id,
      actIndex: shot.actIndex,
      startSec,
      endSec,
      durationSec,
      leadPad,
      voiceStart: Number((startSec + leadPad).toFixed(3)),
      voiceEnd: Number((startSec + leadPad + voiceDur).toFixed(3)),
      voiceDuration: Number(voiceDur.toFixed(3)),
      wavPath: shotWav,
      segments: segMeta,
    });

    console.log(`  => Shot ${shot.index}: ${startSec.toFixed(2)}s → ${endSec.toFixed(2)}s (${durationSec.toFixed(2)}s)`);
    cursor = endSec;
  }

  const voiceInputs = [];
  const vf = [];
  for (let i = 0; i < shots.length; i += 1) {
    const delayMs = Math.round(shots[i].voiceStart * 1000);
    voiceInputs.push('-i', shots[i].wavPath);
    vf.push(`[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay=${delayMs}|${delayMs}[v${i}]`);
  }
  const mixLabels = shots.map((_, i) => `[v${i}]`).join('');
  vf.push(`${mixLabels}amix=inputs=${shots.length}:duration=longest:normalize=0,apad=whole_dur=${cursor.toFixed(3)},atrim=0:${cursor.toFixed(3)}[vo]`);
  const masterVoWav = resolve(outDir, 'master-vo.wav');
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    ...voiceInputs,
    '-filter_complex', vf.join(';'),
    '-map', '[vo]',
    '-ar', '44100', '-ac', '2',
    masterVoWav,
  ]);

  const manifest = {
    locale,
    engine: useGemini ? 'gemini-3.8-flash-tts' : `msedge-neural-${locale}`,
    totalDuration: Number(cursor.toFixed(3)),
    masterVoWav,
    shots,
  };
  writeFileSync(resolve(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`DONE [${locale.toUpperCase()}]: total ${cursor.toFixed(2)}s -> ${resolve(outDir, 'manifest.json')}`);
}

async function main() {
  const useGemini = Boolean(process.env.GEMINI_API_KEY) && process.env.FORCE_EDGE_TTS !== '1';
  let ai = null;
  if (useGemini) {
    const { GoogleGenAI } = await import('@google/genai');
    ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  for (const loc of LOCALES) {
    if (!SCRIPTS[loc]) throw new Error(`Unknown locale: ${loc}`);
    await generateLocale(loc, useGemini, ai);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
