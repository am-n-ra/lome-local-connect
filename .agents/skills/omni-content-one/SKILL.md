---
name: omni-content-one
description: Production pipeline "From Draft to Cinema" for Omni films using Three.js blocking/previs animatics, numeric style sheets (estilo.md), Nano Banana character/object/environment sheets, and Veo/video generation prompts with exact dialogue timing.
---

# Omni Content One — From Draft to Cinema

Méthode de production cinématique reproductible pour Omni (sans gaspiller de crédits vidéo génératifs).

## Séquence obligatoire en 6 étapes

1. **Previs / Blocking 3D Three.js** (`src/trunk/OmniStoryboard3D.tsx`)
   - Chaque plan est d'abord bloqué en 3D temps réel dans Three.js avec des formes géométriques codées par rôle (acheteuse corail `#F08F5A`, vendeuse émeraude `#2E8B6F`, coursier bleu ardoise `#3B82F6`, décors neutres gris/blanc, océan sombre `#0B0E0D`).
   - Objectif : verrouiller le **placement spatial**, la **trajectoire caméra**, le **cône de champ (FOV°)** et le **rythme des dialogues** à la seconde près.
   - Règle critique : **ne jamais uploader l'animatic MP4 Three.js brut** en entrée de génération vidéo si l'on veut un vrai rendu cinéma. On exporte ses **spécifications numériques** + ses **fiches de référence**.

2. **Style chiffré (`references/estilo.md`)**
   - Zéro adjectif vague (« lent », « cinématique », « beau »).
   - Toujours chiffrer : focale/FOV°, distance caméra (m), vitesse travelling (m/s), élévation (m), angle yaw/pitch (°), durée exacte du plan (s), ratio lumière/contraste, palette hex exacte.

3. **Reference Bank (`references/reference-bank.md`)**
   - Indexer des styles nommés (ex. `Omni Editorial 2027`, `Lomé Daylight Documentary`, `Monochrome Clay Previs`) avec règles précises pour éviter la moyenne générique des modèles vidéo.

4. **Character / Prop / Environment Sheets (Nano Banana)**
   - **Astuce anti-hallucination visage** : générer **un gros plan visage isolé** (face + profil) comme référence principale d'identité ; sur les vues corps entier (face, profil, dos), **ne pas inclure la tête** ou la flouter volontairement pour empêcher le modèle de réinventer le visage entre les plans.
   - Pour les objets clés (Prisme QR Omni, sac kraft boutique, téléphone carte, van livraison), fournir **3 angles propres** sur fond neutre `#F4F4F2`.

5. **Prompts Veo / Vidéo prêts à copier (`references/prompts-veo-nanobanana.md`)**
   - Un prompt par plan contenant : cadrage chiffré, mouvement caméra exact, lumière/palette, actions physiques par horodatage (`0.0–2.0 s`, `2.0–4.5 s`…), **répliques exactes FR/EN**, durée de parole et **respiration**.

6. **Validation humaine avant rendu final**
   - Revoir le storyboard 3D plan par plan dans **« Découvrir Omni en 3D »**, ajuster si besoin le blocage ou les dialogues, puis générer plan par plan avec **Veo** + **Nano Banana** dès que les crédits API sont disponibles, ou exporter la vidéo de prévisualisation depuis le canvas Three.js.
