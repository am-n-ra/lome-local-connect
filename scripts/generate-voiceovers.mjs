#!/usr/bin/env node
/**
 * Generates bilingual (FR & EN) AI voiceover segments via Gemini 3.8 Flash TTS (v1beta).
 * Combines all three requested styles:
 *   - Style 1: Warm, dynamic modern ad narrator (15s Mini-film + 35s finale)
 *   - Style 2: Calm, clear professional product narrator (35s feature chapters)
 *   - Style 3: Natural Buyer / Seller dialogue (35s hook & zero-wasted-trip proof)
 *
 * Outputs WAV segments (24kHz mono) into /tmp/omni-video-audio/ and writes a
 * manifest.json with exact ffprobe durations so 3D motion graphics, SFX, music
 * ducking, and WebVTT/burned subtitles align precisely to the spoken audio.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GoogleGenAI } from '@google/genai';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is required in the environment to generate voiceovers.');
  process.exit(1);
}

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const OUT_ROOT = '/tmp/omni-video-audio';
mkdirSync(OUT_ROOT, { recursive: true });

const PRIMARY_MODEL = 'gemini-3.8-flash-tts';
const FALLBACK_MODEL = 'gemini-3.8-flash-lite-tts';

/**
 * Each scene has either:
 *   - mode: 'single' with voice + style + text
 *   - mode: 'duo' with turns: [{ speaker, voice, style, text }]
 */
export const VOICE_SCRIPTS = {
  teaser: {
    fr: {
      language: 'fr-FR',
      scenes: [
        {
          id: 'act1_hook',
          mode: 'single',
          voice: 'Kore',
          style: 'Warm, energetic modern commercial voiceover in crisp Parisian/West-African neutral French. Confident, inviting, lively pace, zero robotic cadence.',
          text: "Arrêtez d'appeler dix vendeurs pour rien.",
          caption: "Arrêtez d'appeler dix vendeurs pour rien.",
          leadPad: 0.25,
          tailPad: 0.35,
        },
        {
          id: 'act2_clarity',
          mode: 'single',
          voice: 'Kore',
          style: 'Bright, dynamic modern commercial voiceover in clear French. Crisp articulation, upbeat momentum, natural warmth.',
          text: 'Sur Omni, voyez le stock réel, le bon prix et la bonne distance, maintenant.',
          caption: 'Sur Omni, voyez le stock réel, le bon prix et la bonne distance, maintenant.',
          leadPad: 0.2,
          tailPad: 0.35,
        },
        {
          id: 'act3_payoff',
          mode: 'single',
          voice: 'Kore',
          style: 'Warm, assured closing commercial voiceover in clear French. Slightly smiling cadence on the brand name, clean finish.',
          text: 'Verrouillez votre prix et votre code QR avant même de sortir. Omni, sur web, Android et iOS.',
          caption: 'Verrouillez votre prix et votre code QR avant même de sortir. Omni, sur web, Android et iOS.',
          leadPad: 0.2,
          tailPad: 0.9,
        },
      ],
    },
    en: {
      language: 'en-US',
      scenes: [
        {
          id: 'act1_hook',
          mode: 'single',
          voice: 'Kore',
          style: 'Warm, energetic modern commercial voiceover. Confident, lively hook, crisp articulation, zero robotic cadence.',
          text: "Stop calling ten sellers just to check if it's in stock.",
          caption: "Stop calling ten sellers just to check if it's in stock.",
          leadPad: 0.25,
          tailPad: 0.35,
        },
        {
          id: 'act2_clarity',
          mode: 'single',
          voice: 'Kore',
          style: 'Bright, dynamic modern commercial voiceover. Upbeat momentum, clear warmth, punchy emphasis on right now.',
          text: 'On Omni, see real stock, the right price, and the exact distance, right now.',
          caption: 'On Omni, see real stock, the right price, and the exact distance, right now.',
          leadPad: 0.2,
          tailPad: 0.35,
        },
        {
          id: 'act3_payoff',
          mode: 'single',
          voice: 'Kore',
          style: 'Warm, assured closing commercial voiceover. Friendly smile on the brand name, confident final beat.',
          text: 'Lock your price and QR proof before you even head out. Omni, on web, Android, and iOS.',
          caption: 'Lock your price and QR proof before you even head out. Omni, on web, Android, and iOS.',
          leadPad: 0.2,
          tailPad: 0.9,
        },
      ],
    },
  },
  full: {
    fr: {
      language: 'fr-FR',
      scenes: [
        {
          id: 'ch1_spark',
          mode: 'duo',
          turns: [
            {
              speaker: 'Acheteur',
              voice: 'Kore',
              style: 'Relatable, expressive young buyer in natural French. Slightly exasperated then curious, conversational tone.',
              text: "Sérieusement, j'en ai marre du bouche-à-oreille pour trouver un simple produit.",
            },
            {
              speaker: 'Vendeur',
              voice: 'Puck',
              style: 'Friendly, enthusiastic local shop owner in natural French. Reassuring smile in the voice, upbeat reply.',
              text: 'Pareil avant ! Maintenant je publie mon stock en direct sur Omni.',
            },
          ],
          caption: 'Acheteur : Fini le bouche-à-oreille !  •  Vendeur : Mon stock est en direct sur Omni.',
          leadPad: 0.3,
          tailPad: 0.4,
        },
        {
          id: 'ch2_map',
          mode: 'single',
          voice: 'Charon',
          style: 'Calm, poised, trustworthy French product storyteller. Crisp pacing, clear modern tech documentary warmth.',
          text: 'Une seule recherche réunit boutiques, services et sites web. En parcourant les offres, la carte suit et met chaque lieu en avant en direct.',
          caption: 'Une seule recherche réunit boutiques, services et sites web : la carte suit chaque offre en direct.',
          leadPad: 0.2,
          tailPad: 0.4,
        },
        {
          id: 'ch3_alert',
          mode: 'duo',
          turns: [
            {
              speaker: 'Acheteur',
              voice: 'Kore',
              style: 'Curious, pragmatic buyer in natural French asking a quick honest question.',
              text: 'Et si un vendeur ne répond pas ?',
            },
            {
              speaker: 'Vendeur',
              voice: 'Puck',
              style: 'Warm, reassuring French voice explaining a smart solution with confidence.',
              text: 'Omni vous prévient tôt. Vous passez aussitôt à une alternative prête près de vous.',
            },
          ],
          caption: 'Sans réponse ? Omni vous prévient tôt et propose une alternative prête près de vous.',
          leadPad: 0.2,
          tailPad: 0.4,
        },
        {
          id: 'ch4_qr',
          mode: 'single',
          voice: 'Charon',
          style: 'Calm, confident French product narrator. Crisp emphasis on zero hidden fees, clean reassuring tone.',
          text: 'Au comptoir ou en livraison, le double code QR verrouille votre prix, vos avantages et votre reçu. Zéro frais cachés.',
          caption: 'Double code QR : prix, avantages et reçu verrouillés. Zéro frais cachés.',
          leadPad: 0.2,
          tailPad: 0.4,
        },
        {
          id: 'ch5_cta',
          mode: 'single',
          voice: 'Kore',
          style: 'Warm, inspiring modern commercial closing voice in clear French. Smiling invitation, crisp ending.',
          text: "Un seul compte gratuit pour acheter et vendre sur la même carte. Essayez Omni dès aujourd'hui.",
          caption: 'Un seul compte gratuit pour acheter et vendre sur la même carte. Essayez Omni.',
          leadPad: 0.2,
          tailPad: 1.1,
        },
      ],
    },
    en: {
      language: 'en-US',
      scenes: [
        {
          id: 'ch1_spark',
          mode: 'duo',
          turns: [
            {
              speaker: 'Buyer',
              voice: 'Kore',
              style: 'Relatable, expressive young buyer in natural conversational English. Slightly frustrated, authentic tone.',
              text: "Honestly, I'm tired of relying on word of mouth just to find something in stock.",
            },
            {
              speaker: 'Seller',
              voice: 'Puck',
              style: 'Friendly, upbeat local shop owner in natural English. Warm smile in the voice, confident reply.',
              text: 'Same before! Now I publish my live stock directly on Omni.',
            },
          ],
          caption: 'Buyer: Tired of word of mouth.  •  Seller: My live stock is now on Omni.',
          leadPad: 0.3,
          tailPad: 0.4,
        },
        {
          id: 'ch2_map',
          mode: 'single',
          voice: 'Charon',
          style: 'Calm, poised, trustworthy product narrator. Crisp modern Apple-style clarity and warmth.',
          text: 'One search brings together shops, services, and online stores. As you browse offers, the map follows along and highlights every place live.',
          caption: 'One search for shops, services, and online stores: the map follows every offer live.',
          leadPad: 0.2,
          tailPad: 0.4,
        },
        {
          id: 'ch3_alert',
          mode: 'duo',
          turns: [
            {
              speaker: 'Buyer',
              voice: 'Kore',
              style: 'Curious, pragmatic buyer asking a quick honest question.',
              text: "And what if a seller doesn't reply?",
            },
            {
              speaker: 'Seller',
              voice: 'Puck',
              style: 'Warm, reassuring voice explaining a smart solution smoothly.',
              text: 'Omni warns you early, so you switch straight to a ready alternative nearby.',
            },
          ],
          caption: 'No reply? Omni warns you early so you switch to a ready alternative nearby.',
          leadPad: 0.2,
          tailPad: 0.4,
        },
        {
          id: 'ch4_qr',
          mode: 'single',
          voice: 'Charon',
          style: 'Calm, confident product narrator. Crisp emphasis on zero hidden fees, clean reassuring finish.',
          text: 'For pickup or delivery, the dual QR code locks your price, perks, and receipt. Zero hidden fees.',
          caption: 'Dual QR code: price, perks, and receipt locked. Zero hidden fees.',
          leadPad: 0.2,
          tailPad: 0.4,
        },
        {
          id: 'ch5_cta',
          mode: 'single',
          voice: 'Kore',
          style: 'Warm, inspiring modern commercial closing voice. Smiling invitation, confident final beat.',
          text: 'One free account to buy and sell on the same map. Start with Omni today.',
          caption: 'One free account to buy and sell on the same map. Start with Omni today.',
          leadPad: 0.2,
          tailPad: 1.1,
        },
      ],
    },
  },
};

function probeDurationSec(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' },
  ).trim();
  const val = Number.parseFloat(out);
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error(`Invalid duration probed for ${filePath}: ${out}`);
  }
  return val;
}

async function callTts(params, label) {
  const interaction = await audioAi.interactions.create(params);
  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error(`No output_audio returned for ${label} (status=${interaction.status ?? 'unknown'})`);
  }
  return Buffer.from(audio.data, 'base64');
}

function buildSingleParams(model, languageCode, voice, style, text) {
  return {
    model,
    input: [
      {
        type: 'text',
        text,
        annotations: [{ type: 'speech_metadata', style }],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [{ language: languageCode, voice }],
    },
    store: false,
  };
}

function buildDuoParams(model, turns) {
  const speakers = [];
  const seen = new Set();
  for (const turn of turns) {
    if (!seen.has(turn.speaker)) {
      seen.add(turn.speaker);
      speakers.push({ speaker: turn.speaker, voice: turn.voice });
    }
  }
  return {
    model,
    input: turns.map((turn) => ({
      type: 'text',
      text: `${turn.speaker}: ${turn.text}`,
      annotations: [{ type: 'speech_metadata', speaker: turn.speaker, style: turn.style }],
    })),
    response_format: { type: 'audio' },
    generation_config: { speech_config: { speakers } },
    store: false,
  };
}

async function generateSceneAudio(trackId, lang, languageCode, scene, outDir) {
  const wavPath = resolve(outDir, `${scene.id}.wav`);
  const label = `${trackId}/${lang}/${scene.id}`;

  let turnSplitRatio = 0.5;
  if (scene.mode === 'duo' && scene.turns.length === 2) {
    const l0 = scene.turns[0].text.length;
    const l1 = scene.turns[1].text.length;
    turnSplitRatio = l0 / Math.max(1, l0 + l1);
  }

  if (existsSync(wavPath) && statSync(wavPath).size > 1000) {
    console.log(`Reusing cached WAV: ${label}`);
  } else {
    console.log(`Generating TTS: ${label}...`);
    try {
      const params = scene.mode === 'single'
        ? buildSingleParams(PRIMARY_MODEL, languageCode, scene.voice, scene.style, scene.text)
        : buildDuoParams(PRIMARY_MODEL, scene.turns);
      writeFileSync(wavPath, await callTts(params, `${label} (${PRIMARY_MODEL})`));
    } catch (err) {
      const status = err?.status ?? err?.statusCode;
      if (status !== 429) throw err;
      console.warn(`  -> ${PRIMARY_MODEL} daily quota reached; falling back to ${FALLBACK_MODEL} for ${label}`);
      if (scene.mode === 'single') {
        const params = buildSingleParams(FALLBACK_MODEL, languageCode, scene.voice, scene.style, scene.text);
        writeFileSync(wavPath, await callTts(params, `${label} (${FALLBACK_MODEL})`));
      } else {
        const partPaths = [];
        for (let i = 0; i < scene.turns.length; i += 1) {
          const t = scene.turns[i];
          const p = resolve(outDir, `${scene.id}-turn-${i}.wav`);
          const params = buildSingleParams(FALLBACK_MODEL, languageCode, t.voice, t.style, t.text);
          writeFileSync(p, await callTts(params, `${label}/turn-${i} (${FALLBACK_MODEL})`));
          partPaths.push(p);
        }
        const d0 = probeDurationSec(partPaths[0]);
        const d1 = probeDurationSec(partPaths[1]);
        turnSplitRatio = d0 / Math.max(0.01, d0 + 0.22 + d1);
        execFileSync('ffmpeg', [
          '-y',
          '-i', partPaths[0],
          '-f', 'lavfi', '-t', '0.22', '-i', 'anullsrc=r=24000:cl=mono',
          '-i', partPaths[1],
          '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1[out]',
          '-map', '[out]',
          '-ar', '24000', '-ac', '1',
          wavPath,
        ], { stdio: 'ignore' });
      }
    }
  }

  const voiceDuration = probeDurationSec(wavPath);
  const totalDuration = Number((scene.leadPad + voiceDuration + scene.tailPad).toFixed(3));
  console.log(`  -> ${voiceDuration.toFixed(2)}s voice (${totalDuration.toFixed(2)}s slot)`);

  return {
    id: scene.id,
    mode: scene.mode,
    wavPath,
    voiceDuration: Number(voiceDuration.toFixed(3)),
    leadPad: scene.leadPad,
    tailPad: scene.tailPad,
    slotDuration: totalDuration,
    caption: scene.caption,
    speakers: scene.mode === 'duo' ? scene.turns.map((t) => t.speaker) : [scene.voice],
    turnSplitRatio: Number(turnSplitRatio.toFixed(3)),
  };
}

async function main() {
  const manifest = {};
  for (const trackId of ['teaser', 'full']) {
    manifest[trackId] = {};
    for (const lang of ['fr', 'en']) {
      const cfg = VOICE_SCRIPTS[trackId][lang];
      const outDir = resolve(OUT_ROOT, `${trackId}-${lang}`);
      mkdirSync(outDir, { recursive: true });
      const scenes = [];
      let cursor = 0;
      for (const scene of cfg.scenes) {
        const entry = await generateSceneAudio(trackId, lang, cfg.language, scene, outDir);
        scenes.push({
          ...entry,
          t0: Number(cursor.toFixed(3)),
          t1: Number((cursor + entry.slotDuration).toFixed(3)),
          voiceStart: Number((cursor + entry.leadPad).toFixed(3)),
          voiceEnd: Number((cursor + entry.leadPad + entry.voiceDuration).toFixed(3)),
        });
        cursor += entry.slotDuration;
      }
      manifest[trackId][lang] = {
        totalDuration: Number(cursor.toFixed(3)),
        scenes,
      };
      console.log(`=== ${trackId.toUpperCase()} [${lang.toUpperCase()}] total duration: ${cursor.toFixed(2)}s ===`);
    }
  }
  const manifestPath = resolve(OUT_ROOT, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`Saved manifest: ${manifestPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
