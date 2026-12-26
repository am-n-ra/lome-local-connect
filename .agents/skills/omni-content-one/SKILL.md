---
name: omni-content-one
description: Production pipeline "From Draft to Cinema" for Omni films using Three.js blocking/previs animatics, numeric style sheets (estilo.md), complete Nano Banana Scene/Character/Prop sheets, Paired Start+End Keyframes, and Veo video prompts with exact reference mapping and dialogue timing.
---

# Omni Content One — From Draft to Cinema (Dossier complet)

Méthode de production cinématique reproductible pour Omni, conçue pour valider l’histoire et la caméra gratuitement dans Three.js avant toute génération média.

## Ordre obligatoire en 6 étapes

1. **Previs / Blocking 3D Three.js** (`src/trunk/OmniStoryboard3D.tsx`)
   - 8 plans répartis en 3 actes (`54 s`) codés couleur par rôle : Amina `#E67E45` (corail), Awa `#2E8B6F` (émeraude), Tobi `#3B82F6` (bleu ardoise), verrou `#D97706` (ambre), océan sombre `#0B0E0D`.
   - Bascule **Caméra cinéma / Vue réalisateur** (corps de caméra + bobines + cône de champ) et **Blocking / Argile**.
   - **Règle d'or** : ne jamais uploader le WebM Three.js brut comme entrée vidéo de Veo ; exporter plutôt ses **spécifications numériques** et suivre les étapes 2 à 5.

2. **Planches Scènes / Décors (`SC-01` à `SC-06` — Nano Banana)**
   - Toujours générer les décors **VIDES** (sans personnage ni texte) en premier pour figer l’architecture, la lumière (`5600 K`) et la palette.

3. **Planches Personnages (`CH-01` à `CH-03` — Nano Banana)**
   - **Séparation obligatoire** pour verrouiller les visages :
     - **A. Portrait tête seule (identité)** : face + profil `90°` sur fond `#F4F4F2`.
     - **B. Corps entier sans tête (tenue)** : strictement coupé sous les clavicules (face, profil, dos).

4. **Planches Objets & Véhicule (`PR-01` à `PR-05` — Nano Banana)**
   - 3 angles propres (face, 3/4, dessus/profil) sur fond `#F4F4F2` : Prisme QR Omni, Smartphone carte, Colis kraft scellé, Tablette comptoir, Mini-van électrique.

5. **Couples de scènes (`PF-01A/B` à `PF-08A/B` — Nano Banana)**
   - Pour chaque plan, générer l’**image de départ (A)** et l’**image de fin (B)** en combinant explicitement les références listées (`SC-xx + CH-xx + PR-xx`).

6. **Prompts vidéo Veo (Image-to-Video avec `PF-xxA + PF-xxB`)**
   - Fournir à Veo le couple `[Départ A + Fin B]` + les références clés + le prompt chiffré contenant focale (`FOV°`), vitesse travelling (`m/s`), élévation (`m`), dialogues exacts FR/EN et **respirations minutées** (`0.30–0.60 s`).

Tout le dossier est également consultable et copiable en 1 clic dans les 5 onglets du composant **Storyboard 3D** (`Scènes` / `Personnages` / `Objets` / `Couples` / `Vidéo Veo`).
