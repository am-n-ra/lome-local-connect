export interface SceneSheetSpec {
  id: string;
  titleFr: string;
  titleEn: string;
  moodFr: string;
  moodEn: string;
  lighting: string;
  promptFr: string;
  promptEn: string;
}

export interface CharacterSheetSpec {
  id: string;
  nameFr: string;
  nameEn: string;
  roleFr: string;
  roleEn: string;
  blockingColor: string;
  headshotPromptFr: string;
  headshotPromptEn: string;
  bodyPromptFr: string;
  bodyPromptEn: string;
  expressionNoteFr: string;
  expressionNoteEn: string;
}

export interface PropSheetSpec {
  id: string;
  titleFr: string;
  titleEn: string;
  specsFr: string;
  specsEn: string;
  promptFr: string;
  promptEn: string;
}

export interface KeyframePairSpec {
  id: string;
  inputRefs: string[];
  startFramePromptFr: string;
  startFramePromptEn: string;
  endFramePromptFr: string;
  endFramePromptEn: string;
}

export interface StoryboardBeat {
  id: string;
  index: number;
  actIndex: 1 | 2 | 3;
  actFr: string;
  actEn: string;
  startSec: number;
  durationSec: number;
  titleFr: string;
  titleEn: string;
  kickerFr: string;
  kickerEn: string;
  storyBeatFr: string;
  storyBeatEn: string;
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
  refsUsed: string[];
  pairFrame: KeyframePairSpec;
  veoPromptFr: string;
  veoPromptEn: string;
}

export const STORYBOARD_TOTAL_SEC = 54.0;

export const OMNI_SCENE_SHEETS: SceneSheetSpec[] = [
  {
    id: 'SC-01',
    titleFr: 'Rue matinale de Lomé (vide)',
    titleEn: 'Morning Lomé street (empty set)',
    moodFr: 'Façades blanches mates fermées, contraste calme avant l’ouverture',
    moodEn: 'Matte white closed storefronts, calm contrast before opening',
    lighting: '5600 K, ratio 3:1, soleil latéral doux 35°',
    promptFr:
      'Plan architectural réaliste vide d’une rue commerçante matinale à Lomé, façades minimalistes en crépi blanc mat et gris pierre (#E6E8E7), rideaux métalliques baissés, chaussée en asphalte anthracite (#161918), trottoirs nets sans foule, lumière du jour 5600 K douce (ratio 3:1), aucun personnage, aucun texte, aucune enseigne lisible, aucune filigrane.',
    promptEn:
      'Empty architectural photorealistic morning shopping street in Lomé, minimalist matte white and stone-gray facades (#E6E8E7), closed metal shutters, clean dark anthracite road (#161918), quiet sidewalks with zero crowd, soft 5600K daylight (3:1 ratio), zero characters, zero readable text, zero signage, zero watermark.',
  },
  {
    id: 'SC-02',
    titleFr: 'Maquette côtière Lomé (vue carte 3D)',
    titleEn: 'Coastal Lomé aerial model (3D map)',
    moodFr: 'Architecture blanche géométrique face à l’océan sombre #0B0E0D',
    moodEn: 'Geometric white architecture facing the dark #0B0E0D ocean',
    lighting: '5600 K zénithal doux, ombre douce directionnelle',
    promptFr:
      'Maquette architecturale aérienne minimaliste d’une ville côtière ouest-africaine (Lomé), îlots urbains blanc mat (#F7F8F7) et gris perle, grille de routes fines noir obsidienne (#161918), littoral face à un océan sombre calcaire (#0B0E0D) aux reflets discrets, cinq points de repère géométriques vert émeraude désaturé (#2E8B6F), zéro personnage, zéro texte, zéro néon.',
    promptEn:
      'Minimalist aerial architectural model of coastal Lomé, matte white urban blocks (#F7F8F7) and pearl gray roofs, razor-thin obsidian road grid (#161918), calm dark charcoal ocean (#0B0E0D) with subtle sheen, five desaturated emerald green (#2E8B6F) geometric pin markers, zero people, zero text, zero neon.',
  },
  {
    id: 'SC-03',
    titleFr: 'Boutique pierre blanche & comptoir',
    titleEn: 'White stone boutique & counter',
    moodFr: 'Intérieur lumineux, digne de confiance, prêt pour le retrait',
    moodEn: 'Bright, trustworthy interior ready for pickup',
    lighting: '5600 K naturel traversant, ombres douces ratio 2:1',
    promptFr:
      'Intérieur épuré d’une boutique moderne de quartier à Lomé sans personnage, comptoir minimaliste en pierre calcaire blanche mate, étagères murales géométriques claires bien rangées, une plante verte naturelle dans un pot gris, lumière matinale naturelle douce entrant à gauche (5600 K), atmosphère sereine et professionnelle, zéro texte, zéro logo parasite.',
    promptEn:
      'Empty modern minimalist neighborhood shop interior in Lomé, matte white limestone counter, neat pale geometric wall shelving, single lush green potted plant in gray ceramic, soft natural morning daylight from the left (5600K), calm professional mood, zero characters, zero text, zero logos.',
  },
  {
    id: 'SC-04',
    titleFr: 'Sas symétrique de validation',
    titleEn: 'Symmetrical approval threshold',
    moodFr: 'Espace clair minimaliste séparé par une paroi vitrée dépolie',
    moodEn: 'Minimalist bright space split by a frosted glass gate',
    lighting: '5600 K frontal équilibré + lueur douce ambre ou émeraude',
    promptFr:
      'Décor architectural symétrique épuré sans personnage, sol en béton ciré blanc cassé, murs géométriques gris clair, une élégante cloison centrale en verre dépoli monté sur cadre fin noir mat divisant l’espace en deux côtés égaux (gauche et droite), éclairage studio naturel 5600 K équilibré, prêt à accueillir deux personnages face à face, zéro texte.',
    promptEn:
      'Empty symmetrical minimalist architectural threshold, off-white micro-cement floor, pale gray geometric walls, sleek central frosted glass sliding partition in a thin matte black frame dividing left and right evenly, balanced 5600K natural studio light, ready for two actors facing each other, zero text.',
  },
  {
    id: 'SC-05',
    titleFr: 'Avenue de remise & piédestal QR',
    titleEn: 'Handover avenue & QR pedestal',
    moodFr: 'Perspective urbaine nette dédiée à la preuve et à la livraison',
    moodEn: 'Clean urban perspective built for proof and handover',
    lighting: '5600 K fin de matinée, reflet franc sur la pierre noire',
    promptFr:
      'Placette urbaine contemporaine vide le long d’une avenue propre à Lomé, façades blanches mates minimalistes à l’arrière-plan, route noire fine horizontale au second plan, au centre un piédestal cylindrique bas en pierre noire mate (#161918) éclairé par un soleil matinal clair 5600 K, espace dégagé pour un véhicule de livraison et un prisme de verre, zéro texte.',
    promptEn:
      'Empty contemporary minimalist urban plaza along a clean Lomé avenue, matte white facades in background, crisp black asphalt lane behind, low matte dark stone cylindrical pedestal (#161918) centered on pale paving under clear 5600K morning daylight, open space for a delivery van and crystal prism, zero text.',
  },
  {
    id: 'SC-06',
    titleFr: 'Vue aérienne réseau d’organisations',
    titleEn: 'Aerial organization network',
    moodFr: 'Quartier architectural connecté à grande échelle',
    moodEn: 'Connected architectural district at scale',
    lighting: '5600 K perlé, brume d’horizon gris très clair',
    promptFr:
      'Vue aérienne isométrique grand angle d’un quartier architectural épuré (boutiques indépendantes, atelier, entrepôt de livraison et espace d’organisation), volumes blanc mat et anthracite devant un océan sombre lointain (#0B0E0D), brume atmosphérique perlée très légère, sans câble ni personnage, zéro texte, prêt pour l’ajout de liens lumineux émeraude.',
    promptEn:
      'Wide isometric aerial view of a clean architectural district (independent shops, workshop, delivery hub, team workspace), matte white and charcoal pavilions near a calm dark distant ocean (#0B0E0D), subtle pearl horizon haze, zero cables, zero people, zero text, ready for emerald link arcs.',
  },
];

export const OMNI_CHARACTER_SHEETS: CharacterSheetSpec[] = [
  {
    id: 'CH-01',
    nameFr: 'Amina',
    nameEn: 'Amina',
    roleFr: 'Acheteuse locale',
    roleEn: 'Local buyer',
    blockingColor: '#E67E45',
    headshotPromptFr:
      'Planche portrait d’identité ultra-nette (tête et épaules uniquement), fond studio gris neutre (#F4F4F2), femme ouest-africaine de 28 ans, tresses fines soignées, expression déterminée puis rassurée, peau lumineuse naturelle sans maquillage lourd, vue de face et vue profil 90 degrés côte à côte, lumière naturelle douce 5600 K, photographie éditoriale nette, zéro texte, zéro filigrane.',
    headshotPromptEn:
      'Ultra-clean identity headshot sheet (head and shoulders only), neutral light gray studio background (#F4F4F2), 28-year-old West African woman, neat braided hair, calm determined expression, natural skin texture, front view and 90-degree side profile side-by-side, soft 5600K daylight, sharp editorial photography, zero text, zero watermark.',
    bodyPromptFr:
      'Planche morphologie et tenue sans tête (cadrage strictement coupé sous les clavicules, aucune tête visible pour verrouiller la cohérence visage), trois angles face, profil et dos : veste légère minimaliste corail terreux (#E67E45) ouverte sur tee-shirt noir, pantalon fluide anthracite, baskets blanches propres, fond gris neutre (#F4F4F2), éclairage studio uniforme, zéro texte.',
    bodyPromptEn:
      'Headless body and wardrobe turnaround sheet (strictly cropped below the collarbone, zero head visible to preserve facial identity consistency), three angles front, side, and back: muted earthy coral lightweight jacket (#E67E45) over matte black tee, charcoal tailored trousers, clean white sneakers, neutral gray studio backdrop (#F4F4F2), even studio light, zero text.',
    expressionNoteFr: 'Acte I : légère lassitude face aux portes closes. Actes II et III : soulagement posé et regard direct.',
    expressionNoteEn: 'Act I: subtle fatigue facing closed doors. Acts II and III: grounded relief and steady gaze.',
  },
  {
    id: 'CH-02',
    nameFr: 'Awa',
    nameEn: 'Awa',
    roleFr: 'Vendeuse vérifiée',
    roleEn: 'Verified seller',
    blockingColor: '#2E8B6F',
    headshotPromptFr:
      'Planche portrait d’identité ultra-nette (tête et épaules uniquement), fond studio gris neutre (#F4F4F2), femme commerçante ouest-africaine de 34 ans, sourire franc et chaleureux, coiffure tressée élégante attachée bas, lumière naturelle douce matinale 5600 K, vue de face et profil 90 degrés côte à côte, rendu éditorial photographique net, zéro texte.',
    headshotPromptEn:
      'Ultra-clean identity headshot sheet (head and shoulders only), neutral light gray studio background (#F4F4F2), 34-year-old West African female shopkeeper, warm confident smile, neat low-tied braids, soft 5600K morning light, front view and 90-degree side profile side-by-side, sharp editorial photography, zero text.',
    bodyPromptFr:
      'Planche morphologie et tenue sans tête (cadrage strictement sous les clavicules, aucune tête visible), trois angles face, profil et dos : tablier sobre en lin vert émeraude sombre (#2E8B6F) sur tee-shirt noir mat, pantalon anthracite droit, baskets sombres minimalistes, fond gris neutre (#F4F4F2), éclairage studio régulier, zéro texte.',
    bodyPromptEn:
      'Headless body and wardrobe turnaround sheet (strictly cropped below neckline, zero head visible), three angles front, side, and back: crisp deep emerald linen apron (#2E8B6F) over matte black tee, straight charcoal trousers, minimalist dark sneakers, neutral gray studio background (#F4F4F2), even studio light, zero text.',
    expressionNoteFr: 'Gestes précis, calmes et accueillants : elle vérifie d’abord avant de promettre.',
    expressionNoteEn: 'Calm, accurate, welcoming gestures: she verifies first before promising.',
  },
  {
    id: 'CH-03',
    nameFr: 'Tobi',
    nameEn: 'Tobi',
    roleFr: 'Coursier partenaire',
    roleEn: 'Partner courier',
    blockingColor: '#3B82F6',
    headshotPromptFr:
      'Planche portrait d’identité ultra-nette (tête et épaules uniquement), fond studio gris neutre (#F4F4F2), homme ouest-africain de 26 ans, coupe courte nette, regard sérieux et fiable, léger sourire rassurant, vue de face et profil 90 degrés côte à côte, lumière naturelle douce 5600 K, photographie éditoriale réaliste, zéro texte.',
    headshotPromptEn:
      'Ultra-clean identity headshot sheet (head and shoulders only), neutral light gray studio background (#F4F4F2), 26-year-old West African man, crisp short haircut, reliable steady gaze, subtle reassuring smile, front view and 90-degree side profile side-by-side, soft 5600K daylight, realistic editorial photography, zero text.',
    bodyPromptFr:
      'Planche morphologie et tenue sans tête (cadrage strictement sous les clavicules, aucune tête visible), trois angles face, profil et dos : veste utilitaire minimaliste bleu ardoise sombre (#3B82F6), pantalon cargo sobre anthracite, bandoulière fine noire, baskets utilitaires noires, fond gris neutre (#F4F4F2), lumière uniforme, zéro texte.',
    bodyPromptEn:
      'Headless body and wardrobe turnaround sheet (strictly cropped below neckline, zero head visible), three angles front, side, and back: minimalist slate-blue utility jacket (#3B82F6), tailored dark charcoal trousers, slim black crossbody strap, matte black utility sneakers, neutral gray studio background (#F4F4F2), even studio light, zero text.',
    expressionNoteFr: 'Fiabilité calme, posture droite, remise propre en main propre.',
    expressionNoteEn: 'Calm reliability, upright posture, clean hand-to-hand delivery.',
  },
];

export const OMNI_PROP_SHEETS: PropSheetSpec[] = [
  {
    id: 'PR-01',
    titleFr: 'Prisme QR Omni (cristal)',
    titleEn: 'Omni QR crystal prism',
    specsFr: 'Verre optique facetté octaédrique, gravure QR monochrome, faisceau #2E8B6F',
    specsEn: 'Faceted octahedral optical glass, monochrome QR engraving, #2E8B6F beam',
    promptFr:
      'Planche objet produit 3 angles (face, 3/4, dessus) sur fond gris perle (#F4F4F2) : prisme octaédrique en verre optique translucide épais renfermant un motif carré géométrique noir fin, traversé par un mince faisceau laser vert émeraude désaturé (#2E8B6F), reflets propres studio, zéro texte, zéro filigrane.',
    promptEn:
      'Product turnaround sheet, three angles (front, 45-degree, top-down) on neutral pearl gray (#F4F4F2): thick translucent octahedral crystal glass prism containing a crisp fine black geometric square pattern, crossed by a delicate desaturated emerald (#2E8B6F) scan beam, clean studio reflections, zero text, zero watermark.',
  },
  {
    id: 'PR-02',
    titleFr: 'Smartphone carte minimaliste',
    titleEn: 'Minimalist map smartphone',
    specsFr: 'Châssis noir mat sans bordure, écran carte blanche + points émeraude',
    specsEn: 'Matte black bezel-less frame, white map screen + emerald dots',
    promptFr:
      'Planche objet produit 3 angles (face, 3/4 incliné, dos) sur fond gris neutre (#F4F4F2) : smartphone moderne noir mat ultra-fin sans bordure, écran affichant uniquement une carte architecturale blanche à routes fines noires et cinq points vert émeraude (#2E8B6F), zéro texte lisible, zéro notification encombrée.',
    promptEn:
      'Product turnaround sheet, three angles (front, tilted 3/4, back) on neutral light gray (#F4F4F2): sleek matte black bezel-less smartphone, screen displaying only a minimalist white architectural map with thin black roads and five emerald (#2E8B6F) dots, zero readable text, zero cluttered UI.',
  },
  {
    id: 'PR-03',
    titleFr: 'Colis kraft scellé',
    titleEn: 'Sealed kraft parcel',
    specsFr: 'Carton kraft naturel mat, bandeau papier vert émeraude #2E8B6F',
    specsEn: 'Natural matte kraft cardboard, emerald #2E8B6F paper seal strip',
    promptFr:
      'Planche objet produit 3 angles (face, 3/4, dessus) sur fond gris neutre (#F4F4F2) : boîte de livraison minimaliste en carton kraft naturel mat fermée proprement par un bandeau scellé en papier vert émeraude désaturé (#2E8B6F), petite étiquette carrée blanche vierge sans texte, éclairage studio doux.',
    promptEn:
      'Product turnaround sheet, three angles (front, 3/4, top-down) on neutral light gray (#F4F4F2): minimalist natural matte kraft delivery box neatly sealed with a desaturated emerald (#2E8B6F) paper band and a small blank white square sticker, zero text, soft studio light.',
  },
  {
    id: 'PR-04',
    titleFr: 'Tablette vendeur comptoir',
    titleEn: 'Seller counter tablet',
    specsFr: 'Aluminium anthracite, interface sobre verte/blanche sans texte',
    specsEn: 'Charcoal aluminum stand, minimal white/emerald indicator without text',
    promptFr:
      'Planche objet produit 3 angles (face, profil sur pied, 3/4) sur fond gris neutre (#F4F4F2) : tablette fine professionnelle posée sur un support incliné noir mat minimaliste, écran blanc lumineux affichant une simple pastille de confirmation vert émeraude (#2E8B6F), zéro texte lisible, rendu studio propre.',
    promptEn:
      'Product turnaround sheet, three angles (front, side on stand, 3/4) on neutral light gray (#F4F4F2): slim modern tablet resting on a matte black angled desk stand, clean white screen showing a single minimal emerald (#2E8B6F) check circle, zero readable text, crisp studio render.',
  },
  {
    id: 'PR-05',
    titleFr: 'Mini-van électrique Omni',
    titleEn: 'Omni electric delivery van',
    specsFr: 'Carrosserie blanche mate, vitre teintée noire, bandeau latéral #2E8B6F',
    specsEn: 'Matte white body, dark tinted windshield, #2E8B6F side stripe',
    promptFr:
      'Planche véhicule 3 angles (profil latéral, 3/4 avant, 3/4 arrière) sur fond gris neutre (#F4F4F2) : fourgonnette électrique compacte urbaine au design épuré blanc mat, vitrage panoramique teinté noir obsidienne, jantes anthracite minimalistes, unique bandeau horizontal fin vert émeraude (#2E8B6F) sur le flanc, zéro logo, zéro texte.',
    promptEn:
      'Vehicle turnaround sheet, three angles (side profile, front 3/4, rear 3/4) on neutral light gray (#F4F4F2): compact minimalist matte white electric urban delivery van, dark obsidian tinted glass, charcoal minimalist wheels, single thin horizontal emerald (#2E8B6F) stripe along the body, zero text, zero logo.',
  },
];

export const OMNI_STORYBOARD_BEATS: StoryboardBeat[] = [
  {
    id: 'shot-1-closed-doors',
    index: 1,
    actIndex: 1,
    actFr: 'Acte I · Le problème',
    actEn: 'Act I · The problem',
    startSec: 0.0,
    durationSec: 6.5,
    titleFr: 'Le déplacement inutile',
    titleEn: 'The wasted trip',
    kickerFr: 'Plan 1 · Accroche émotionnelle',
    kickerEn: 'Shot 1 · Emotional hook',
    storyBeatFr: 'Amina a déjà appelé trois boutiques sans réponse certaine et arrive devant un rideau baissé.',
    storyBeatEn: 'Amina already called three shops without a sure answer and arrives to a closed shutter.',
    speakerFr: 'Amina (acheteuse)',
    speakerEn: 'Amina (buyer)',
    dialogueFr: '« Trois appels, un taxi, et la boutique est déjà fermée. Personne ne confirme avant qu’on bouge ? »',
    dialogueEn: '"Three calls, a cab ride, and the shop is already closed. Does nobody confirm before we leave?"',
    breathNoteFr: 'Soupir discret 0,35 s à 2,8 s avant la question finale.',
    breathNoteEn: 'Subtle 0.35s sigh at 2.8s before the closing question.',
    camera: {
      fov: 42,
      from: [-9.2, 3.0, 9.8],
      to: [-4.9, 2.15, 6.2],
      lookFrom: [-3.4, 1.25, -0.3],
      lookTo: [-3.0, 1.4, -0.2],
      specLabel: 'FOV 42° · Dolly -0,62 m/s · Élév. 3,0→2,15 m',
    },
    refsUsed: ['SC-01', 'CH-01', 'PR-02'],
    pairFrame: {
      id: 'PF-01',
      inputRefs: ['SC-01', 'CH-01', 'PR-02'],
      startFramePromptFr:
        'Image de départ (PF-01A) combinant SC-01 + CH-01 (tête + corps sans tête) + PR-02 : plan large moyen d’Amina de 3/4 arrêtée dans la rue matinale blanche de Lomé devant trois rideaux baissés, smartphone noir baissé à la main droite, épaules légèrement tombantes, lumière 5600 K latérale.',
      startFramePromptEn:
        'Start frame (PF-01A) combining SC-01 + CH-01 (headshot + headless body) + PR-02: medium-wide 3/4 shot of Amina paused on the empty white morning Lomé street before three closed shutters, phone lowered in her right hand, slightly tired posture, soft 5600K sidelight.',
      endFramePromptFr:
        'Image de fin (PF-01B) combinant SC-01 + CH-01 + PR-02 : cadrage rapproché (dolly avant) sur Amina qui relève son smartphone vers le niveau de la poitrine avec une expression de frustration contenue, arrière-plan flou doux des façades blanches mates fermées.',
      endFramePromptEn:
        'End frame (PF-01B) combining SC-01 + CH-01 + PR-02: tighter dolly-in framing on Amina lifting her smartphone to chest level with quiet frustration, soft shallow depth of field on the closed matte white facades.',
    },
    veoPromptFr:
      '[PF-01A → PF-01B | 0.0-6.5s | FOV 42° | Dolly avant 0.62 m/s, élév. 3.0→2.15 m] Rue matinale blanche et grise de Lomé (SC-01), lumière 5600 K ratio 3:1. Amina (CH-01) tient son smartphone (PR-02) face aux rideaux métalliques baissés. 0.6-2.8s dialogue FR : "Trois appels, un taxi, et la boutique est déjà fermée." [soupir 0.35s] 3.2-5.9s "Personne ne confirme avant qu’on bouge ?" Zéro néon, zéro texte à l’écran.',
    veoPromptEn:
      '[PF-01A -> PF-01B | 0.0-6.5s | FOV 42° | Dolly in 0.62 m/s, elev 3.0->2.15 m] Matte white-and-gray morning Lomé street (SC-01), 5600K 3:1 daylight. Amina (CH-01) holds smartphone (PR-02) before closed shutters. 0.6-2.8s speech: "Three calls, a cab ride, and the shop is already closed." [0.35s sigh] 3.2-5.9s "Does nobody confirm before we leave?" Zero neon, zero text.',
  },
  {
    id: 'shot-2-search-trigger',
    index: 2,
    actIndex: 1,
    actFr: 'Acte I · Le problème',
    actEn: 'Act I · The problem',
    startSec: 6.5,
    durationSec: 7.0,
    titleFr: 'Une seule recherche',
    titleEn: 'One single search',
    kickerFr: 'Plan 2 · Bascule vers Omni',
    kickerEn: 'Shot 2 · Shift to Omni',
    storyBeatFr: 'Au lieu d’appeler au hasard, Amina lance une recherche sur Omni : le local vérifié d’abord, le web ensuite.',
    storyBeatEn: 'Instead of guessing, Amina runs a single search on Omni: verified local shops first, web second.',
    speakerFr: 'Amina & Voix off',
    speakerEn: 'Amina & Voiceover',
    dialogueFr: '« Essayons ici. » [0,4s] « Omni interroge d’abord les lieux vérifiés près de vous, puis le reste du web. »',
    dialogueEn: '"Let us try here." [0.4s] "Omni checks verified places near you first, then the wider web."',
    breathNoteFr: 'Pause nette de 0,40 s après le geste sur l’écran avant la voix off.',
    breathNoteEn: 'Clean 0.40s pause after the screen tap before voiceover begins.',
    camera: {
      fov: 38,
      from: [-5.6, 2.2, 4.9],
      to: [-3.9, 1.85, 3.0],
      lookFrom: [-2.8, 1.35, 0.2],
      lookTo: [-2.6, 1.3, 0.3],
      specLabel: 'FOV 38° · Travelling doux -0,35 m/s · Élév. 2,2→1,85 m',
    },
    refsUsed: ['SC-01', 'CH-01', 'PR-02'],
    pairFrame: {
      id: 'PF-02',
      inputRefs: ['SC-01', 'CH-01', 'PR-02'],
      startFramePromptFr:
        'Image de départ (PF-02A) combinant SC-01 + CH-01 + PR-02 : plan épaule côté droit d’Amina en légère marche dans la rue claire, pouce prêt au-dessus de l’écran carte blanche du smartphone PR-02.',
      startFramePromptEn:
        'Start frame (PF-02A) combining SC-01 + CH-01 + PR-02: over-the-right-shoulder shot of Amina stepping slowly along the pale street, thumb hovering above the white map smartphone PR-02.',
      endFramePromptFr:
        'Image de fin (PF-02B) combinant SC-01 + CH-01 + PR-02 : gros plan net sur l’écran du smartphone tenu fermement où un premier anneau discret vert émeraude (#2E8B6F) s’allume au centre de la carte blanche.',
      endFramePromptEn:
        'End frame (PF-02B) combining SC-01 + CH-01 + PR-02: tight crisp shot of the held smartphone as a subtle emerald (#2E8B6F) ring blooms at the center of the minimalist white map.',
    },
    veoPromptFr:
      '[PF-02A → PF-02B | 6.5-13.5s | FOV 38° | Travelling avant 0.35 m/s] Plan épaule glissant sur Amina (CH-01) touchant son smartphone (PR-02). 7.0-8.1s Amina : "Essayons ici." [pause 0.4s] Un anneau émeraude #2E8B6F s’étend sur l’écran blanc. 8.5-12.8s Voix off calme : "Omni interroge d’abord les lieux vérifiés près de vous, puis le reste du web." Zéro texte superflu.',
    veoPromptEn:
      '[PF-02A -> PF-02B | 6.5-13.5s | FOV 38° | Slow push-in 0.35 m/s] Over-shoulder glide toward Amina (CH-01) tapping smartphone (PR-02). 7.0-8.1s Amina: "Let us try here." [0.4s pause] An emerald #2E8B6F ring radiates on the white map screen. 8.5-12.8s Calm VO: "Omni checks verified places near you first, then the wider web." Zero clutter.',
  },
  {
    id: 'shot-3-city-reveal',
    index: 3,
    actIndex: 2,
    actFr: 'Acte II · Découverte & confiance',
    actEn: 'Act II · Discovery & trust',
    startSec: 13.5,
    durationSec: 7.0,
    titleFr: 'La ville qui s’éclaire',
    titleEn: 'The city lights up',
    kickerFr: 'Plan 3 · Révélation cartographique',
    kickerEn: 'Shot 3 · Map reveal',
    storyBeatFr: 'L’onde part d’Amina et révèle cinq lieux ouverts en cascade face à la côte sombre de Lomé.',
    storyBeatEn: 'A pulse radiates from Amina, lighting up five open places along Lomé’s dark coastline.',
    speakerFr: 'Voix off',
    speakerEn: 'Voiceover',
    dialogueFr: '« Toute votre ville répond en un regard : boutiques ouvertes, artisans, et adresses en ligne à revendiquer. »',
    dialogueEn: '"Your whole city answers at a glance: open shops, makers, and online places waiting to be claimed."',
    breathNoteFr: 'Respiration posée de 0,35 s après « en un regard ».',
    breathNoteEn: 'Grounded 0.35s breath right after "at a glance".',
    camera: {
      fov: 46,
      from: [12.8, 12.2, 14.4],
      to: [4.2, 7.2, 9.8],
      lookFrom: [0.0, 0.2, -0.4],
      lookTo: [0.8, 0.6, -0.6],
      specLabel: 'FOV 46° · Plongée orbitale -32° · Élév. 12,2→7,2 m',
    },
    refsUsed: ['SC-02'],
    pairFrame: {
      id: 'PF-03',
      inputRefs: ['SC-02'],
      startFramePromptFr:
        'Image de départ (PF-03A) dérivée de SC-02 : vue aérienne haute de la maquette blanche de Lomé et de son océan sombre #0B0E0D, une première onde circulaire verte émeraude (#2E8B6F) commence juste autour d’un point unique à l’ouest.',
      startFramePromptEn:
        'Start frame (PF-03A) from SC-02: high aerial view of the white architectural Lomé model and dark #0B0E0D ocean, first emerald (#2E8B6F) pulse ring emerging around one western starting point.',
      endFramePromptFr:
        'Image de fin (PF-03B) dérivée de SC-02 : vue plus basse orbitée vers la droite montrant cinq repères géométriques vert émeraude (#2E8B6F) allumés et flottant doucement au-dessus des toits blancs, ainsi qu’un repère discret gris clair en bordure (adresse web non revendiquée).',
      endFramePromptEn:
        'End frame (PF-03B) from SC-02: lower right-orbited aerial angle revealing five glowing desaturated emerald (#2E8B6F) pins above white blocks plus one subtle pale-gray secondary marker (unclaimed web listing).',
    },
    veoPromptFr:
      '[PF-03A → PF-03B | 13.5-20.5s | FOV 46° | Plongée orbitale -32°, élév. 12.2→7.2 m] Maquette blanche de Lomé (SC-02) et océan sombre #0B0E0D. L’onde émeraude #2E8B6F s’étend et allume cinq repères en cascade (intervalle 0.35s). Voix off posée FR de 14.0 à 19.9s. Zéro néon, zéro texte.',
    veoPromptEn:
      '[PF-03A -> PF-03B | 13.5-20.5s | FOV 46° | Orbital crane drop -32°, elev 12.2->7.2 m] White Lomé model (SC-02) facing dark #0B0E0D ocean. Emerald #2E8B6F pulse wave illuminates five pins sequentially (0.35s stagger). Calm VO from 14.0-19.9s. Zero neon, zero text.',
  },
  {
    id: 'shot-4-seller-check',
    index: 4,
    actIndex: 2,
    actFr: 'Acte II · Découverte & confiance',
    actEn: 'Act II · Discovery & trust',
    startSec: 20.5,
    durationSec: 6.5,
    titleFr: 'Vérifié au comptoir',
    titleEn: 'Verified at the counter',
    kickerFr: 'Plan 4 · Côté vendeur',
    kickerEn: 'Shot 4 · Seller proof',
    storyBeatFr: 'Chez Awa, le colis existe réellement sur le comptoir avant même qu’elle valide la demande.',
    storyBeatEn: 'At Awa’s boutique, the parcel physically sits on the counter before she confirms the request.',
    speakerFr: 'Awa (vendeuse)',
    speakerEn: 'Awa (seller)',
    dialogueFr: '« Le colis est bien devant moi. Je vérifie une dernière fois et je valide maintenant. »',
    dialogueEn: '"The parcel is right in front of me. One quick check and I am confirming it live."',
    breathNoteFr: 'Sourire calme 0,30 s au moment où sa main effleure la tablette.',
    breathNoteEn: 'Calm 0.30s smile right as her hand touches the tablet.',
    camera: {
      fov: 38,
      from: [5.8, 2.75, 7.6],
      to: [2.1, 2.05, 4.7],
      lookFrom: [2.8, 1.35, -0.3],
      lookTo: [2.85, 1.38, -0.45],
      specLabel: 'FOV 38° · Travelling +0,52 m/s · Élév. 2,75→2,05 m',
    },
    refsUsed: ['SC-03', 'CH-02', 'PR-03', 'PR-04'],
    pairFrame: {
      id: 'PF-04',
      inputRefs: ['SC-03', 'CH-02', 'PR-03', 'PR-04'],
      startFramePromptFr:
        'Image de départ (PF-04A) combinant SC-03 + CH-02 (tête + corps sans tête) + PR-03 + PR-04 : plan moyen d’Awa derrière le comptoir en pierre blanche, posant le colis kraft scellé PR-03 près de la plante verte.',
      startFramePromptEn:
        'Start frame (PF-04A) combining SC-03 + CH-02 (headshot + headless body) + PR-03 + PR-04: medium shot of Awa behind the white stone counter setting down the sealed kraft parcel PR-03 beside the green plant.',
      endFramePromptFr:
        'Image de fin (PF-04B) combinant SC-03 + CH-02 + PR-03 + PR-04 : travelling rapproché vers Awa qui touche calmement la pastille émeraude (#2E8B6F) sur la tablette PR-04, regard confiant vers l’avant.',
      endFramePromptEn:
        'End frame (PF-04B) combining SC-03 + CH-02 + PR-03 + PR-04: closer track toward Awa tapping the emerald (#2E8B6F) confirmation circle on tablet PR-04 with a steady reassuring smile.',
    },
    veoPromptFr:
      '[PF-04A → PF-04B | 20.5-27.0s | FOV 38° | Travelling latéral +0.52 m/s] Intérieur boutique pierre blanche (SC-03). Awa (CH-02) dépose le colis kraft scellé (PR-03) puis valide sur sa tablette (PR-04). Dialogue FR chaleureux de 21.0 à 26.2s avec pause douce 0.30s avant le clic.',
    veoPromptEn:
      '[PF-04A -> PF-04B | 20.5-27.0s | FOV 38° | Lateral track +0.52 m/s] White stone shop interior (SC-03). Awa (CH-02) sets down kraft parcel (PR-03) and taps confirmation on tablet (PR-04). Warm speech from 21.0-26.2s with 0.30s breath before the tap.',
  },
  {
    id: 'shot-5-green-light',
    index: 5,
    actIndex: 2,
    actFr: 'Acte II · Découverte & confiance',
    actEn: 'Act II · Discovery & trust',
    startSec: 27.0,
    durationSec: 7.0,
    titleFr: 'Le feu vert & le contact',
    titleEn: 'Green light & contact',
    kickerFr: 'Plan 5 · Salon sécurisé',
    kickerEn: 'Shot 5 · Gated room',
    storyBeatFr: 'Tant que le vendeur n’accepte pas, la barrière reste close ; dès le feu vert, contact et salon s’ouvrent.',
    storyBeatEn: 'Before acceptance the gate stays closed; the instant the seller accepts, contact and chat unlock.',
    speakerFr: 'Amina & Awa',
    speakerEn: 'Amina & Awa',
    dialogueFr: '« Vous confirmez ? » [0,45s] « Accepté ! Mon contact et notre salon sont ouverts. »',
    dialogueEn: '"Is it confirmed?" [0.45s] "Accepted! My contact and our chat room are open."',
    breathNoteFr: 'Silence net 0,45 s pendant que la paroi ambre se soulève en arche émeraude.',
    breathNoteEn: 'Clean 0.45s silence as the amber glass gate lifts into an emerald arch.',
    camera: {
      fov: 40,
      from: [0.0, 2.7, 9.8],
      to: [0.0, 2.15, 6.2],
      lookFrom: [0.0, 1.35, 0.0],
      lookTo: [0.0, 1.4, 0.0],
      specLabel: 'FOV 40° · Push-in axial -0,42 m/s · Élév. 2,7→2,15 m',
    },
    refsUsed: ['SC-04', 'CH-01', 'CH-02'],
    pairFrame: {
      id: 'PF-05',
      inputRefs: ['SC-04', 'CH-01', 'CH-02'],
      startFramePromptFr:
        'Image de départ (PF-05A) combinant SC-04 + CH-01 + CH-02 : cadrage symétrique face caméra. Amina à gauche (corail) et Awa à droite (émeraude) séparées par la paroi centrale en verre dépoli teintée ambre (#D97706), postures attentives.',
      startFramePromptEn:
        'Start frame (PF-05A) combining SC-04 + CH-01 + CH-02: symmetrical center framing. Amina left (coral) and Awa right (emerald) divided by the frosted glass gate glowing soft amber (#D97706), attentive poses.',
      endFramePromptFr:
        'Image de fin (PF-05B) combinant SC-04 + CH-01 + CH-02 : la paroi vitrée est levée et vire au vert émeraude (#2E8B6F), les deux femmes échangent un signe de tête franc et souriant dans l’espace totalement ouvert.',
      endFramePromptEn:
        'End frame (PF-05B) combining SC-04 + CH-01 + CH-02: the frosted gate has risen high and turned emerald (#2E8B6F), both women nod warmly across the open space.',
    },
    veoPromptFr:
      '[PF-05A → PF-05B | 27.0-34.0s | FOV 40° | Push-in axial -0.42 m/s] Sas symétrique (SC-04), Amina gauche (CH-01), Awa droite (CH-02). 27.6-28.9s Amina : "Vous confirmez ?" [silence 0.45s] À 29.4s Awa lève la main : la barrière ambre s’ouvre et vire émeraude #2E8B6F. 29.6-33.2s Awa : "Accepté ! Mon contact et notre salon sont ouverts."',
    veoPromptEn:
      '[PF-05A -> PF-05B | 27.0-34.0s | FOV 40° | Axial push-in -0.42 m/s] Symmetrical threshold (SC-04), Amina left (CH-01), Awa right (CH-02). 27.6-28.9s Amina: "Is it confirmed?" [0.45s beat] At 29.4s Awa raises her hand: the amber gate opens into emerald #2E8B6F. 29.6-33.2s Awa: "Accepted! My contact and our chat room are open."',
  },
  {
    id: 'shot-6-courier-pickup',
    index: 6,
    actIndex: 3,
    actFr: 'Acte III · Preuve & échelle',
    actEn: 'Act III · Proof & scale',
    startSec: 34.0,
    durationSec: 6.5,
    titleFr: 'Le relais livraison',
    titleEn: 'Delivery handoff',
    kickerFr: 'Plan 6 · Logistique calme',
    kickerEn: 'Shot 6 · Calm logistics',
    storyBeatFr: 'Si l’acheteuse ne peut pas se déplacer, Tobi récupère le colis scellé et prend la route en silence.',
    storyBeatEn: 'When the buyer stays home, Tobi picks up the sealed parcel and glides quietly down the avenue.',
    speakerFr: 'Tobi (coursier)',
    speakerEn: 'Tobi (courier)',
    dialogueFr: '« Colis pris en charge chez Awa. J’arrive chez vous dans quinze minutes. »',
    dialogueEn: '"Parcel picked up from Awa. Reaching your door in fifteen minutes."',
    breathNoteFr: 'Rythme posé et net, respiration de 0,30 s après « chez Awa ».',
    breathNoteEn: 'Crisp reassuring pace, 0.30s breath right after "from Awa".',
    camera: {
      fov: 40,
      from: [-6.8, 2.9, 9.2],
      to: [3.2, 2.6, 8.2],
      lookFrom: [-2.0, 1.1, 2.2],
      lookTo: [2.2, 1.1, 2.2],
      specLabel: 'FOV 40° · Panoramique suivi +0,85 m/s · Élév. 2,9→2,6 m',
    },
    refsUsed: ['SC-05', 'CH-03', 'PR-03', 'PR-05'],
    pairFrame: {
      id: 'PF-06',
      inputRefs: ['SC-05', 'CH-03', 'PR-03', 'PR-05'],
      startFramePromptFr:
        'Image de départ (PF-06A) combinant SC-05 + CH-03 + PR-03 + PR-05 : le mini-van électrique blanc PR-05 est arrêté proprement à gauche de l’avenue, Tobi (CH-03) tient le colis kraft scellé PR-03 devant la portière latérale.',
      startFramePromptEn:
        'Start frame (PF-06A) combining SC-05 + CH-03 + PR-03 + PR-05: matte white electric van PR-05 stopped cleanly on the left lane, Tobi (CH-03) holding sealed kraft parcel PR-03 beside the sliding door.',
      endFramePromptFr:
        'Image de fin (PF-06B) combinant SC-05 + CH-03 + PR-05 : le mini-van électrique PR-05 file doucement vers la droite le long de la chaussée anthracite sous le soleil clair 5600 K.',
      endFramePromptEn:
        'End frame (PF-06B) combining SC-05 + CH-03 + PR-05: electric van PR-05 gliding smoothly rightward down the crisp anthracite lane under bright 5600K daylight.',
    },
    veoPromptFr:
      '[PF-06A → PF-06B | 34.0-40.5s | FOV 40° | Panoramique suivi latéral +0.85 m/s] Avenue épurée (SC-05). Tobi (CH-03) range le colis kraft scellé (PR-03) dans le mini-van électrique (PR-05) qui démarre silencieusement. Dialogue FR clair 34.8-39.6s. Zéro texte, zéro bruit moteur agressif.',
    veoPromptEn:
      '[PF-06A -> PF-06B | 34.0-40.5s | FOV 40° | Lateral tracking pan +0.85 m/s] Clean Lomé avenue (SC-05). Tobi (CH-03) loads sealed kraft parcel (PR-03) into the electric van (PR-05) gliding away quietly. Clear speech 34.8-39.6s. Zero text.',
  },
  {
    id: 'shot-7-dual-qr',
    index: 7,
    actIndex: 3,
    actFr: 'Acte III · Preuve & échelle',
    actEn: 'Act III · Proof & scale',
    startSec: 40.5,
    durationSec: 6.5,
    titleFr: 'Double QR & preuve scellée',
    titleEn: 'Dual QR & sealed proof',
    kickerFr: 'Plan 7 · Zéro litige',
    kickerEn: 'Shot 7 · Zero dispute',
    storyBeatFr: 'Au moment de la remise, le prisme QR fige le prix, l’avantage et la preuve pour les deux côtés.',
    storyBeatEn: 'At handover, the QR prism locks the price, benefit, and sealed receipt for both sides.',
    speakerFr: 'Amina & Tobi',
    speakerEn: 'Amina & Tobi',
    dialogueFr: '« Code scanné, colis reçu intact. » [0,35s] « Preuve enregistrée pour chacun de nous. »',
    dialogueEn: '"Code scanned, parcel received intact." [0.35s] "Proof locked for both of us."',
    breathNoteFr: 'Tonalité franche, micro-silence 0,35 s au croisement du faisceau émeraude.',
    breathNoteEn: 'Clear reassuring tone, 0.35s beat as the emerald scan line crosses.',
    camera: {
      fov: 36,
      from: [-4.8, 3.2, 7.6],
      to: [4.5, 2.7, 6.4],
      lookFrom: [0.0, 1.35, 0.0],
      lookTo: [0.2, 1.3, 0.0],
      specLabel: 'FOV 36° · Orbite fluide +42° · Élév. 3,2→2,7 m',
    },
    refsUsed: ['SC-05', 'CH-01', 'CH-03', 'PR-01'],
    pairFrame: {
      id: 'PF-07',
      inputRefs: ['SC-05', 'CH-01', 'CH-03', 'PR-01'],
      startFramePromptFr:
        'Image de départ (PF-07A) combinant SC-05 + CH-01 + CH-03 + PR-01 : le prisme de verre QR (PR-01) flotte doucement au-dessus du piédestal en pierre noire, Amina à gauche et Tobi à droite face à face, lumière matinale claire.',
      startFramePromptEn:
        'Start frame (PF-07A) combining SC-05 + CH-01 + CH-03 + PR-01: floating crystal QR prism (PR-01) centered above the dark stone pedestal, Amina left and Tobi right facing calmly in morning light.',
      endFramePromptFr:
        'Image de fin (PF-07B) combinant SC-05 + CH-01 + CH-03 + PR-01 : fin de l’orbite à droite, un mince faisceau émeraude (#2E8B6F) traverse nettement le cristal pendant qu’Amina et Tobi échangent un hochement confiant.',
      endFramePromptEn:
        'End frame (PF-07B) combining SC-05 + CH-01 + CH-03 + PR-01: orbited right angle, crisp emerald (#2E8B6F) laser scan passing through the glass prism as Amina and Tobi share a confident nod.',
    },
    veoPromptFr:
      '[PF-07A → PF-07B | 40.5-47.0s | FOV 36° | Orbite fluide +42°] Placette épurée (SC-05). Un prisme de verre QR (PR-01) flotte au-dessus du piédestal en pierre noire et projette un faisceau vert émeraude #2E8B6F entre Amina (CH-01) et Tobi (CH-03). 41.2-46.3s court dialogue FR rassurant avec pause 0.35s.',
    veoPromptEn:
      '[PF-07A -> PF-07B | 40.5-47.0s | FOV 36° | Smooth orbit +42°] Clean plaza (SC-05). Crystal QR prism (PR-01) floats above the dark stone pedestal projecting an emerald #2E8B6F beam between Amina (CH-01) and Tobi (CH-03). 41.2-46.3s calm two-beat dialogue with 0.35s pause.',
  },
  {
    id: 'shot-8-org-network',
    index: 8,
    actIndex: 3,
    actFr: 'Acte III · Preuve & échelle',
    actEn: 'Act III · Proof & scale',
    startSec: 47.0,
    durationSec: 7.0,
    titleFr: 'Organisations & ville connectée',
    titleEn: 'Organizations & connected city',
    kickerFr: 'Plan 8 · Clôture à grande échelle',
    kickerEn: 'Shot 8 · Scale finale',
    storyBeatFr: 'Chaque boutique, chaque équipe et chaque organisation rejoint une même carte locale fiable.',
    storyBeatEn: 'Every shop, team, and organization connects on one trusted local map.',
    speakerFr: 'Voix off',
    speakerEn: 'Voiceover',
    dialogueFr: '« Boutiques, équipes et organisations : trouvez ce qui existe vraiment, près de vous. Omni. »',
    dialogueEn: '"Shops, teams, and organizations: find what truly exists, near you. Omni."',
    breathNoteFr: 'Respiration finale de 0,60 s juste avant le mot « Omni ».',
    breathNoteEn: 'Clean 0.60s musical pause right before the final word "Omni".',
    camera: {
      fov: 48,
      from: [0.0, 6.2, 11.4],
      to: [9.2, 11.8, 17.2],
      lookFrom: [0.0, 0.8, 0.0],
      lookTo: [0.0, 0.4, -0.4],
      specLabel: 'FOV 48° · Pull-back héroïque +0,95 m/s · Élév. 6,2→11,8 m',
    },
    refsUsed: ['SC-06', 'PR-05'],
    pairFrame: {
      id: 'PF-08',
      inputRefs: ['SC-06', 'PR-05'],
      startFramePromptFr:
        'Image de départ (PF-08A) dérivée de SC-06 + PR-05 : vue aérienne intermédiaire centrée sur la boutique et l’avenue où circule le mini-van électrique PR-05, premiers traits fins émeraude (#2E8B6F) quittant la façade.',
      startFramePromptEn:
        'Start frame (PF-08A) from SC-06 + PR-05: mid-high aerial view centered on the shop and avenue where electric van PR-05 moves, first fine emerald (#2E8B6F) fiber arcs departing the roof.',
      endFramePromptFr:
        'Image de fin (PF-08B) dérivée de SC-06 : grand pull-back aérien serein embrassant toute la côte blanche devant l’océan sombre #0B0E0D, toutes les organisations et boutiques reliées par de fines fibres émeraude (#2E8B6F).',
      endFramePromptEn:
        'End frame (PF-08B) from SC-06: serene wide aerial pull-back framing the full white coastal district beside the dark #0B0E0D ocean, shops and organizations linked by fine emerald (#2E8B6F) arcs.',
    },
    veoPromptFr:
      '[PF-08A → PF-08B | 47.0-54.0s | FOV 48° | Pull-back héroïque +0.95 m/s] Vue aérienne large (SC-06) dévoilant les boutiques, entrepôts et organisations reliés par de fines fibres émeraude #2E8B6F face à l’océan sombre #0B0E0D. 47.8-52.8s voix off calme FR avec pause 0.6s avant "Omni." Fin nette lumineuse.',
    veoPromptEn:
      '[PF-08A -> PF-08B | 47.0-54.0s | FOV 48° | Hero pull-back +0.95 m/s] Wide aerial district (SC-06) revealing shops, hubs, and organizations connected by fine emerald #2E8B6F arcs near the dark #0B0E0D ocean. 47.8-52.8s calm VO with 0.6s tail before "Omni." Clean serene finish.',
  },
];

export function buildFullDossierText(english = false): string {
  const lines: string[] = [];
  lines.push(english ? '=== OMNI CONTENT ONE · COMPLETE PRODUCTION DOSSIER (54 s / 8 SHOTS) ===' : '=== OMNI CONTENT ONE · DOSSIER DE PRODUCTION COMPLET (54 s / 8 PLANS) ===');
  lines.push('');
  lines.push(english ? '## 1. SCENE SHEETS (Nano Banana)' : '## 1. PLANCHES SCÈNES / DÉCORS (Nano Banana)');
  for (const s of OMNI_SCENE_SHEETS) {
    lines.push(`- ${s.id} · ${english ? s.titleEn : s.titleFr}: ${english ? s.promptEn : s.promptFr}`);
  }
  lines.push('');
  lines.push(english ? '## 2. CHARACTER SHEETS (Nano Banana · headshot-only + headless body)' : '## 2. PLANCHES PERSONNAGES (Nano Banana · tête isolée + corps sans tête)');
  for (const c of OMNI_CHARACTER_SHEETS) {
    lines.push(`- ${c.id} · ${english ? c.nameEn : c.nameFr} (${english ? c.roleEn : c.roleFr})`);
    lines.push(`  HEADSHOT: ${english ? c.headshotPromptEn : c.headshotPromptFr}`);
    lines.push(`  BODY: ${english ? c.bodyPromptEn : c.bodyPromptFr}`);
  }
  lines.push('');
  lines.push(english ? '## 3. PROP & VEHICLE SHEETS (Nano Banana)' : '## 3. PLANCHES OBJETS & VÉHICULE (Nano Banana)');
  for (const p of OMNI_PROP_SHEETS) {
    lines.push(`- ${p.id} · ${english ? p.titleEn : p.titleFr}: ${english ? p.promptEn : p.promptFr}`);
  }
  lines.push('');
  lines.push(english ? '## 4. PAIRED KEYFRAMES (Start + End Images · Nano Banana)' : '## 4. COUPLES DE SCÈNES (Images Départ + Fin · Nano Banana)');
  for (const b of OMNI_STORYBOARD_BEATS) {
    lines.push(`- ${b.pairFrame.id} (Plan ${b.index} · refs: ${b.pairFrame.inputRefs.join(' + ')})`);
    lines.push(`  START (${b.pairFrame.id}A): ${english ? b.pairFrame.startFramePromptEn : b.pairFrame.startFramePromptFr}`);
    lines.push(`  END (${b.pairFrame.id}B): ${english ? b.pairFrame.endFramePromptEn : b.pairFrame.endFramePromptFr}`);
  }
  lines.push('');
  lines.push(english ? '## 5. VEO VIDEO PROMPTS (Image-to-Video with Paired Frames)' : '## 5. PROMPTS VIDÉO VEO (avec couples d’images en référence)');
  for (const b of OMNI_STORYBOARD_BEATS) {
    lines.push(`- Plan ${b.index} (${b.startSec.toFixed(1)}s-${(b.startSec + b.durationSec).toFixed(1)}s) · ${english ? b.titleEn : b.titleFr} [refs: ${b.pairFrame.id}A + ${b.pairFrame.id}B + ${b.refsUsed.join(', ')}]`);
    lines.push(`  ${english ? b.veoPromptEn : b.veoPromptFr}`);
  }
  return lines.join('\n');
}
