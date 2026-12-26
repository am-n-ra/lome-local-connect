export interface StoryboardBeat {
  id: string;
  index: number;
  startSec: number;
  durationSec: number;
  titleFr: string;
  titleEn: string;
  kickerFr: string;
  kickerEn: string;
  speakerFr: string;
  speakerEn: string;
  dialogueFr: string;
  dialogueEn: string;
  breathNoteFr: string;
  breathNoteEn: string;
  camera: {
    fov: number;
    from: [number, number, number];
    to: [number, number, number];
    lookFrom: [number, number, number];
    lookTo: [number, number, number];
    specLabel: string;
  };
  nanoBananaRef: string;
  veoPromptFr: string;
  veoPromptEn: string;
}

export const STORYBOARD_TOTAL_SEC = 34.0;

export const OMNI_STORYBOARD_BEATS: StoryboardBeat[] = [
  {
    id: 'shot-1-hook',
    index: 1,
    startSec: 0,
    durationSec: 5.0,
    titleFr: 'L’appel de trop',
    titleEn: 'One call too many',
    kickerFr: 'Plan 1 · Accroche',
    kickerEn: 'Shot 1 · Hook',
    speakerFr: 'Amina (acheteuse)',
    speakerEn: 'Amina (buyer)',
    dialogueFr: '« J’en ai assez d’appeler dix vendeurs sans savoir qui a vraiment le produit. »',
    dialogueEn: '"I am tired of calling ten sellers without knowing who actually has it."',
    breathNoteFr: 'Souffle court de 0,35 s à 3,1 s avant la fin de phrase.',
    breathNoteEn: 'Short 0.35s breath at 3.1s before closing phrase.',
    camera: {
      fov: 42,
      from: [-8.5, 3.2, 10.2],
      to: [-4.6, 2.3, 6.6],
      lookFrom: [-3.2, 1.2, 0.2],
      lookTo: [-2.8, 1.35, 0.0],
      specLabel: 'FOV 42° · Dolly -0,54 m/s · Élév. 3,2→2,3 m',
    },
    nanoBananaRef:
      'Amina headshot-only identity ref (28yo West African woman, braids, 5600K) + headless body turnaround (muted coral jacket, charcoal trousers) + gray matte closed shopfronts.',
    veoPromptFr:
      '[0.0-5.0s | FOV 42° | Dolly avant 0.54 m/s, élév. 3.2→2.3 m] Rue matinale de Lomé minimaliste blanche et grise, lumière 5600K ratio 3:1. Amina (veste corail sourd, pantalon anthracite) tient son smartphone devant trois boutiques fermées. 0.4-3.1s dialogue FR naturel : "J’en ai assez d’appeler dix vendeurs..." [respiration 0.35s] 3.45-4.7s "...sans savoir qui a vraiment le produit." Zéro néon, zéro texte à l’écran.',
    veoPromptEn:
      '[0.0-5.0s | FOV 42° | Dolly in 0.54 m/s, elev 3.2→2.3 m] Minimalist white-and-gray Lomé morning street, 5600K daylight 3:1 ratio. Amina (muted coral jacket, charcoal trousers) holds her phone in front of three closed storefronts. 0.4-3.1s natural speech: "I am tired of calling ten sellers..." [0.35s breath] 3.45-4.7s "...without knowing who actually has it." Zero neon, zero on-screen text.',
  },
  {
    id: 'shot-2-map',
    index: 2,
    startSec: 5.0,
    durationSec: 5.5,
    titleFr: 'Une seule carte',
    titleEn: 'One single map',
    kickerFr: 'Plan 2 · Révélation',
    kickerEn: 'Shot 2 · Reveal',
    speakerFr: 'Voix off',
    speakerEn: 'Voiceover',
    dialogueFr: '« Sur Omni, toute votre ville s’éclaire : lieux vérifiés d’abord, web ensuite. »',
    dialogueEn: '"On Omni, your whole city lights up: verified places first, web second."',
    breathNoteFr: 'Pause de 0,40 s après « s’éclaire ».',
    breathNoteEn: '0.40s pause right after "lights up".',
    camera: {
      fov: 46,
      from: [12.5, 11.4, 13.8],
      to: [4.8, 7.6, 10.2],
      lookFrom: [0.0, 0.2, 0.0],
      lookTo: [0.6, 0.6, -0.5],
      specLabel: 'FOV 46° · Orbite -28° · Élév. 11,4→7,6 m',
    },
    nanoBananaRef:
      'Architectural aerial model of coastal Lomé: matte white blocks, thin black road grid, dark charcoal-black ocean (#0B0E0D), 5 emerald (#2E8B6F) pins.',
    veoPromptFr:
      '[5.0-10.5s | FOV 46° | Plongée orbitale -28°, élév. 11.4→7.6 m] Maquette architecturale de Lomé blanche à routes noires fines et océan sombre #0B0E0D. Des ondes émeraude #2E8B6F partent d’Amina et allument 5 repères de commerces ouverts en cascade (0.3s d’intervalle). Voix off calme FR.',
    veoPromptEn:
      '[5.0-10.5s | FOV 46° | Orbital crane drop -28°, elev 11.4→7.6 m] Architectural white model of Lomé with razor-thin black roads and dark charcoal ocean #0B0E0D. Emerald #2E8B6F pulse waves radiate from Amina and light up 5 open storefronts sequentially (0.3s stagger). Calm studio voiceover.',
  },
  {
    id: 'shot-3-verify',
    index: 3,
    startSec: 10.5,
    durationSec: 5.5,
    titleFr: 'Vérifié d’abord',
    titleEn: 'Verified first',
    kickerFr: 'Plan 3 · Confiance',
    kickerEn: 'Shot 3 · Trust',
    speakerFr: 'Awa (vendeuse)',
    speakerEn: 'Awa (seller)',
    dialogueFr: '« Mon stock est compté ici. Quand vous demandez, je confirme en direct. »',
    dialogueEn: '"My stock is counted right here. When you ask, I confirm live."',
    breathNoteFr: 'Sourire calme 0,30 s avant de poser la boîte kraft.',
    breathNoteEn: 'Calm smile 0.30s before setting down the kraft parcel.',
    camera: {
      fov: 38,
      from: [5.4, 2.7, 7.6],
      to: [2.2, 2.1, 4.9],
      lookFrom: [2.6, 1.35, -0.4],
      lookTo: [2.9, 1.4, -0.6],
      specLabel: 'FOV 38° · Travelling +0,48 m/s · Élév. 2,7→2,1 m',
    },
    nanoBananaRef:
      'Awa headshot-only identity ref (34yo smiling shopkeeper) + headless charcoal apron body ref + sunlit white stone counter with kraft parcel and green plant.',
    veoPromptFr:
      '[10.5-16.0s | FOV 38° | Travelling latéral +0.48 m/s] Intérieur lumineux pierre blanche, lumière matinale naturelle. Awa (tablier anthracite) dépose proprement un colis kraft sur le comptoir et valide sur sa tablette. 11.1-15.4s dialogue FR chaleureux.',
    veoPromptEn:
      '[10.5-16.0s | FOV 38° | Lateral track +0.48 m/s] Sunlit white stone boutique interior, soft morning daylight. Awa (charcoal apron) sets down a neat kraft parcel and taps live stock confirmation. 11.1-15.4s warm dialogue.',
  },
  {
    id: 'shot-4-lock',
    index: 4,
    startSec: 16.0,
    durationSec: 6.0,
    titleFr: 'Le feu vert',
    titleEn: 'The green light',
    kickerFr: 'Plan 4 · Acceptation',
    kickerEn: 'Shot 4 · Acceptance',
    speakerFr: 'Amina & Awa',
    speakerEn: 'Amina & Awa',
    dialogueFr: '« C’est bien prêt ? » [0,4s] « Accepté ! Contact et salon ouverts. »',
    dialogueEn: '"Is it really ready?" [0.4s] "Accepted! Contact and chat are open."',
    breathNoteFr: 'Échange à deux temps séparé par une respiration nette de 0,40 s.',
    breathNoteEn: 'Two-beat exchange separated by a crisp 0.40s breath.',
    camera: {
      fov: 40,
      from: [0.0, 2.8, 9.6],
      to: [0.0, 2.2, 6.2],
      lookFrom: [0.0, 1.35, 0.0],
      lookTo: [0.0, 1.45, 0.0],
      specLabel: 'FOV 40° · Push-in axial -0,36 m/s · Élév. 2,8→2,2 m',
    },
    nanoBananaRef:
      'Symmetrical split staging: Amina left (muted coral) and Awa right (emerald apron), separated by a translucent frosted glass gate turning amber to emerald green.',
    veoPromptFr:
      '[16.0-22.0s | FOV 40° | Push-in axial -0.36 m/s] Cadrage symétrique face caméra. Une barrière vitrée ambre sépare Amina (gauche) et Awa (droite). À 18.0s Awa lève la main : la barrière bascule en arche ouverte vert émeraude #2E8B6F, les deux personnages se font signe et parlent.',
    veoPromptEn:
      '[16.0-22.0s | FOV 40° | Axial push-in -0.36 m/s] Symmetrical center framing. A frosted amber barrier separates Amina (left) and Awa (right). At 18.0s Awa raises her hand: the barrier opens into an emerald #2E8B6F arch as both characters nod and exchange dialogue.',
  },
  {
    id: 'shot-5-qr',
    index: 5,
    startSec: 22.0,
    durationSec: 6.0,
    titleFr: 'Double QR & livraison',
    titleEn: 'Dual QR & delivery',
    kickerFr: 'Plan 5 · Preuve',
    kickerEn: 'Shot 5 · Proof',
    speakerFr: 'Tobi (coursier)',
    speakerEn: 'Tobi (courier)',
    dialogueFr: '« Code scanné, remis en main propre. Preuve scellée pour les deux côtés. »',
    dialogueEn: '"Code scanned, handed over cleanly. Proof sealed for both sides."',
    breathNoteFr: 'Tonalité franche et rassurante, pause 0,30 s après « main propre ».',
    breathNoteEn: 'Clear reassuring tone, 0.30s pause after "cleanly".',
    camera: {
      fov: 36,
      from: [-4.8, 3.6, 8.2],
      to: [4.6, 2.8, 6.8],
      lookFrom: [0.0, 1.3, 0.0],
      lookTo: [0.4, 1.25, 0.0],
      specLabel: 'FOV 36° · Orbite +36° · Élév. 3,6→2,8 m',
    },
    nanoBananaRef:
      'Floating crystal prism QR turnaround sheet (3 angles) + subtle emerald laser beam + sleek white-and-black electric delivery van.',
    veoPromptFr:
      '[22.0-28.0s | FOV 36° | Orbite fluide +36°] Un prisme de verre QR flotte au-dessus du piédestal en pierre noire et projette un faisceau vert émeraude #2E8B6F. En arrière-plan, le mini-van électrique blanc et noir de Tobi avance le long de l’avenue épurée.',
    veoPromptEn:
      '[22.0-28.0s | FOV 36° | Smooth orbit +36°] A floating crystal QR prism above a matte dark stone plinth projects an emerald #2E8B6F scan beam. Behind it, Tobi’s sleek white-and-black electric van glides smoothly along the clean avenue.',
  },
  {
    id: 'shot-6-org',
    index: 6,
    startSec: 28.0,
    durationSec: 6.0,
    titleFr: 'Organisations & réseau',
    titleEn: 'Organizations & network',
    kickerFr: 'Plan 6 · Échelle',
    kickerEn: 'Shot 6 · Scale',
    speakerFr: 'Voix off',
    speakerEn: 'Voiceover',
    dialogueFr: '« Boutiques, équipes et organisations : tout tient sur une seule carte fiable. »',
    dialogueEn: '"Shops, teams, and organizations: everything fits on one trusted map."',
    breathNoteFr: 'Dernière phrase posée, silence musical final de 0,6 s.',
    breathNoteEn: 'Grounded closing line, 0.6s clean musical tail.',
    camera: {
      fov: 48,
      from: [0.0, 6.2, 11.8],
      to: [8.8, 11.2, 16.5],
      lookFrom: [0.0, 0.8, 0.0],
      lookTo: [0.0, 0.5, 0.0],
      specLabel: 'FOV 48° · Pull-back +0,92 m/s · Élév. 6,2→11,2 m',
    },
    nanoBananaRef:
      'Isometric architectural network of minimalist white/charcoal pavilions (shops, delivery hub, team workspace) linked by thin glowing emerald #2E8B6F fiber arcs.',
    veoPromptFr:
      '[28.0-34.0s | FOV 48° | Pull-back héroïque +0.92 m/s] Vue aérienne large révélant les pavillons reliés par de fines fibres lumineuses vert émeraude #2E8B6F (boutiques, entrepôt livraison, espace organisation). Lumière calme perlée, fin nette sur le logo Omni.',
    veoPromptEn:
      '[28.0-34.0s | FOV 48° | Hero pull-back +0.92 m/s] Wide aerial reveal of minimalist white/charcoal pavilions connected by thin emerald #2E8B6F arcs (shops, delivery hub, organization workspace). Serene pearl lighting resolving cleanly to the Omni mark.',
  },
];
