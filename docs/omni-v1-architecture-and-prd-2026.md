# Omni V1 — Architecture Produit, Stratégie Marché, Mobile/Hors-Ligne & Modèle Économique (2026–2027)

**Statut :** Document de référence stratégique et technique  
**Horizon :** Mise en marché Lomé (Phase 1) → Extension Afrique de l'Ouest & Index Global (Phase 2+)  
**Principe directeur :** *Un moteur de recherche géolocalisé de l'offre physique réelle, conçu pour coûter ~0 € au lancement et fonctionner avec les contraintes réelles de connectivité et de trésorerie du terrain.*

---

## 1. Pertinence stratégique en 2026–2027 à l'ère de l'IA

L'essor massif des assistants IA (LLMs, recherche conversationnelle, agents vocaux) pose une question légitime : **un moteur de recherche local sur carte a-t-il encore de la valeur ?**

**Réponse directe : Oui, mais uniquement s'il possède la donnée que les LLMs ne peuvent pas deviner.**

| Ce que les LLMs savent déjà (commoditisé) | Ce que les LLMs ignorent totalement (avantage défendable d'Omni) |
| :--- | :--- |
| Donner des idées de restaurants ou expliquer comment réparer un pneu. | Savoir si **ce vendeur précis à Tokoin ou Agbalépédogan** est **ouvert en ce moment même** et a encore **2 unités disponibles**. |
| Lister des annonces statiques expirées d'il y a 6 mois. | Référencer les **vendeurs ambulants, particuliers avec pièce unique et micro-commerces informels** absents du web et de Google Maps. |
| Générer du texte marketing. | Produire une **preuve de transaction physique traçable par QR** et une fiabilité empirique basée sur de vraies rencontres. |

En 2026–2027, l'IA rend la couche *interface* triviale mais rend **l'index temps réel du monde physique (Ground-Truth Hyperlocal Supply Graph)** infiniment plus précieux. Si Omni reste un simple annuaire figé, Google Maps et les LLMs l'écrasent. Si Omni devient le **registre vivant de la disponibilité locale vérifiée** (fixe, particulier et ambulant), il devient l'infrastructure sur laquelle même des agents IA devront s'appuyer.

---

## 2. Diagnostic de la slice verticale actuelle vs. Cœur V1 Marché

### 2.1 Ce qui est solide aujourd'hui dans la codebase
1. **Modèle de données structurant (`v2_*`) :** séparation claire entre *Entité*, *Point de vente / Facilité* et *Offre*, avec l'échelle d'existence `0 → 4` (`Discoverable → Queryable → Available → Transactable`).
2. **Double dimension d'état (`D-01`) :** séparation saine entre la **confiance** (`Non revendiquée` / `Vérifié`) et l'**ouverture opérationnelle** (`Ouvert` / `Fermé` / `Temp. indisponible`).
3. **Preuve par QR et remise incitative (`S-19`) :** mécanisme puissant pour forcer le passage du contact en ligne vers une validation physique réelle.
4. **Résilience cartographique :** globe 3D vectoriel monochrome immédiat dès l'ouverture sans flash plat et avec fallback GeoJSON local en cas de coupure réseau/provider.

### 2.2 Manques critiques à verrouiller pour que la V1 soit vendable sur le terrain
1. **Friction de trésorerie (Wallet / FedaPay) :** un vendeur informel ou une vendeuse de nourriture à Lomé vit sur son fonds de roulement du jour. Bloquer ses recettes avec un délai de règlement de 3 à 7 jours empêchera toute adoption organique.
2. **Multi-vendeurs dans un même lieu & multi-succursales :** dans un grand marché (Assigamé, Hedzranawoé) ou un immeuble commercial, 15 vendeurs partagent quasiment les mêmes coordonnées GPS. Il faut un regroupement par **Bâtiment / Marché** (un pin parent ouvrant un tiroir multi-occupants) et une **hiérarchie Entreprise → Succursales** pour les enseignes établies.
3. **Absence de levier anti-abus / capture d'utilisateurs sur la recherche :** laisser les utilisateurs anonymes consommer sans limite les coordonnées exactes, contacts et stocks expose le serveur aux scrapers et n'incite pas à la création de compte.
4. **Coût de saisie côté vendeur :** demander à un commerçant de saisir 7 champs texte par produit freine la densité d'offre. La V1 terrain doit intégrer une **création d'offre par photo + dictée vocale assistée** (1 photo + prix + voix -> fiche structurée automatiquement).

---

## 3. Périmètre Produit Recommandé : V1 Marché vs. Vision Long Terme

Pour lancer vite et utile sans diluer l'ingénierie, il faut tracer une frontière nette entre la **V1 Marché** et la **Phase 2 (Centralisation & Contenu)**.

### 3.1 Cœur V1 Marché (À livrer et verrouiller maintenant)
* **Carte Globe → Quartier avec prévisualisation interactive :**
  * Ouverture directe sur le globe 3D monochrome (aucun flash carte plate).
  * Filtres immédiats et responsifs : `Tout`, `Commerces`, `Particuliers`, `Ambulants`.
  * **Pin Preview Card :** au survol ou au focus d'un pin sur la carte, une carte compacte flottante indique instantanément le statut (`Vérifié`, `Particulier`, `Ambulant`, `Non revendiqué`), le nom et le raccourci `Ouvrir`.
* **Moteur de recherche universel avec modèle "Aperçu public / Déblocage sur compte" :**
  * Tout visiteur anonyme peut taper n'importe quoi (*« attiéké », « chargeur USB-C », « studio à louer », « Toyota Corolla »*), voir le **nombre de résultats sur la carte**, les zones où ils existent et un aperçu des fiches.
  * Pour **débloquer la disponibilité vérifiée en direct, l'itinéraire exact, le contact/chat ou générer le QR de remise**, l'utilisateur crée son compte gratuitement en 15 secondes (ou se connecte). *Bénéfice double : protection contre le scraping/coût serveur et croissance rapide de la base d'utilisateurs identifiés.*
* **Organisation des lieux complexes :**
  * **Immeubles & Marchés :** superposer les pins par proximité (< 15 m) dans un **Pin Immeuble/Marché** affichant le compteur d'occupants et ouvrant la liste des vendeurs présents à cet endroit.
  * **Entreprises Multi-Succursales :** un compte Entreprise crée 1 entité légale et rattache $N$ points de vente, chacun piloté localement par un gérant via délégation de rôle.
* **Parcours QR léger + Remise `S-19` :**
  * Aucun séquestre obligatoire pour les achats courants : l'acheteur réserve ou se rend sur place, paie en direct (Cash / TMoney / Flooz), scanne le QR pour appliquer la remise promise (`S-19`) et génère un événement réel d'intégrité (`S-32`).

### 3.2 Phase 1.5 / Phase 2 : Centralisation Média & "Univers d'Entreprise"
Votre vision à terme est de faire d'Omni l'endroit unique où une entreprise expose tout son univers sans obliger le client à jongler entre TikTok, YouTube, Instagram et Google Maps.

* **Stratégie technique pragmatique (éviter de brûler la trésorerie en bande passante vidéo dès la V1) :**
  * **Étape 1.5 (Zéro coût stockage vidéo) :** Permettre aux comptes *Pro* de coller leurs liens **TikTok, YouTube Shorts, Instagram Reels et catalogues WhatsApp**. Omni extrait les métadonnées/vignettes (oEmbed) et affiche un **carrousel "En direct des réseaux de cette enseigne"** directement dans la fiche de l'entreprise sur la carte, en plus de son catalogue structuré.
  * **Étape 2 (Hébergement natif & Flux vidéo géo-indexé) :** Activation d'un lecteur vertical court hébergé sur CDN vidéo (ex. Cloudflare Stream / R2) pour afficher une *preview vidéo* directement dans la bulle d'aperçu d'un pin lorsque l'utilisateur survole ou déplace la carte dans un quartier.

---

## 4. Architecture Infrastructure « Zero-to-One » (~0 €/mois au lancement)

L'architecture doit permettre de tenir **0 à 10 000 utilisateurs actifs mensuels pour 0 à 5 $/mois**, puis d'absorber la croissance sans réécriture.

### 4.1 Stack recommandée (Phase Lancement 0 €)
* **Frontend & PWA :** React + Vite déployé sur **Cloudflare Pages** (bande passante illimitée gratuite dans les limites raisonnables) ou **Vercel**.
* **API Backend :** Routes Express/Node modulaires compatibles Edge/Serverless (Render / Railway / Cloudflare Workers / Vercel Functions).
* **Base de données & Auth :** **Neon PostgreSQL Serverless** (plan gratuit 0.5 GB + scale-to-zero automatique) avec indexation spatiale simple (`lat/lng` + `geohash` indexé B-Tree avant d'activer PostGIS en phase croissance).
* **Cartographie 0 € :** Tuiles vectorielles gratuites **OpenFreeMap** + style local monochrome + **fichier GeoJSON/style local embarqué** (`/omni-local-style.json`) garantissant un globe exploitable même en cas de panne tierce.
* **Médias & Images :** Compression systématique côté navigateur en **WebP (< 60 Ko)** avant upload vers **Cloudflare R2** (10 Go gratuits + 0 $ de frais de sortie / egress).

### 4.2 Verrous de contrôle des coûts serveur
1. **Cache Géographique par Geohash :** les requêtes publiques de pins dans une zone ne frappent pas PostgreSQL à chaque mouvement de doigt : elles sont quantifiées par cellules Geohash (précision 5 ou 6) et mises en cache mémoire / CDN pendant 30 à 120 secondes.
2. **Dégradation gracieuse du temps réel :** la carte ne diffuse pas de WebSocket ouvert par défaut aux visiteurs passifs (coût RAM/connexions élevé). Les mises à jour utilisent du polling conditionnel (`ETag` / `If-None-Match`) uniquement lorsque l'écran est au premier plan.
3. **Quotas progressifs anti-bot :** limitation par IP sur la recherche anonyme sans compte ; requêtes étendues réservées aux sessions authentifiées.

---

## 5. Stratégie Mobile, Hors-Ligne & Réseau Local (Bluetooth / Wi-Fi Direct pour Ambulants)

Il est essentiel de distinguer honnêtement ce que le **Web (PWA)** sait faire aujourd'hui de ce qui exige une **application native**.

### 5.1 Phase 1 (Immédiat) : Progressive Web App (PWA) installable
* **Coût de distribution :** **0 €** (pas de commission de store, pas d'attente de validation Apple/Google, déploiement continu).
* **Ce qui marche réellement hors-ligne via Service Worker + IndexedDB :**
  * Lancement instantané de l'interface applicative même sans réseau.
  * Mise en cache locale des tuiles cartographiques de la ville (ex. Lomé) déjà parcourues et du dernier index des commerces consultés.
  * Mise en file d'attente hors-ligne (*Background Sync* ou retry à la reconnexion) pour les brouillons de produits d'un vendeur ou la journalisation d'un scan QR.

### 5.2 Réalité technique sur le Bluetooth et le Wi-Fi Direct en navigateur
* **Limite matérielle des navigateurs :** Une PWA **ne peut pas** transformer un téléphone en émetteur Bluetooth basse consommation (*BLE Advertiser*), ni établir un maillage *Wi-Fi Direct P2P* sans serveur central, ni suivre le GPS d'un vendeur ambulant lorsque l'écran est verrouillé ou que l'onglet est fermé (sur iOS Safari et Chrome Android).

### 5.3 Phase 2 (Dès validation de la traction terrain) : Wrapper natif **Capacitor.js**
Le même code React/TypeScript d'Omni est encapsulé via **Capacitor** (sans réécrire l'application en Swift/Kotlin) pour obtenir deux binaires natifs :
1. **Android en priorité absolue (marché cible Afrique de l'Ouest > 85 % Android) :**
   * Publication Play Store (**25 $ paiement unique à vie**) + distribution directe **APK signé** sur le site/WhatsApp pour éviter les contraintes du store au démarrage.
2. **iOS ensuite :**
   * App Store (**99 $/an**).

**Fonctionnalités natives débloquées par Capacitor :**
* **GPS arrière-plan basse consommation** pour que le vendeur ambulant (*Zémidjan, vendeur de jus, livreur, réparateur mobile*) reste visible à sa vraie position même téléphone en poche.
* **Proximité sans data ("Mode Marché / Zone Blanche") :**
  * Via plugin natif **Google Nearby Connections API** (Android : combine Bluetooth + BLE + Wi-Fi Direct automatiquement) et **CoreBluetooth** (iOS).
  * Un vendeur ambulant sans forfait internet peut diffuser une trame locale de quelques octets (`OmniID + Catégorie + Statut Ouvert`) à 30–80 mètres autour de lui.
  * Le téléphone d'un acheteur à proximité capte cette présence hors-ligne et peut même relayer l'état vers le serveur Omni dès qu'il retrouve du réseau (**Store-and-Forward opportuniste**).

---

## 6. Paiements & Modèle Économique Recommandé

### 6.1 Pourquoi l'architecture de paiement actuelle doit être ajustée
Dans le contexte du commerce informel et semi-formel en Afrique de l'Ouest :
* Les vendeurs refusent un outil qui **immobilise leur argent plusieurs jours** (ex. délai de règlement agrégateur FedaPay ou réserve de risque) ou qui ampute leurs marges déjà faibles.
* Le téléphone sert à **trouver, vérifier et sécuriser l'accord**, mais l'échange physique ou le transfert Mobile Money direct reste dominant.

**Recommandation Paiement V1 :**
1. **Paiement direct zéro-commission entre acheteur et vendeur (Cash ou transfert direct TMoney / Moov Flooz)** lors de la rencontre physique ou de la livraison.
2. **Omni est le tiers de confiance et de traçabilité :** l'acheteur scanne le QR Omni chez le vendeur -> cela débloque la **remise immédiate `S-19`** (fixée par le vendeur dans son offre pour attirer du trafic qualifié, ex. -3 % ou bonus produit) et valide la vente dans le système de réputation réel (`S-32`).
3. **Le Wallet Omni interne** ne sert qu'aux **achats de crédits/abonnements Pro côté vendeur** (rechargés facilement via TMoney/Flooz/carte), jamais à bloquer le chiffre d'affaires quotidien des commerçants.
4. **En Phase 2 seulement :** intégration directe des APIs marchandes opérateurs (**Yas TMoney Business API** / **Moov Money API**) avec option de séquestre payant uniquement pour les transactions à risque élevé (location immobilière, véhicules, électronique > 50 000 FCFA).

### 6.2 Le Modèle Économique durable à 3 moteurs

| Moteur de revenu | Cible | Offre & Pricing indicatif (Afrique de l'Ouest) | Logique de marge |
| :--- | :--- | :--- | :--- |
| **1. Micro-abonnements & Pass Pro Marchands** *(Cœur V1)* | Boutiques, restaurants, ambulants réguliers, agences | **Gratuit :** 1 lieu + offres basiques limitées.<br>**Pass Pro Hebdo / Mensuel** (ex. *500 FCFA / sem* ou *2 500–10 000 FCFA / mois* selon taille) : badge *Stock Temps Réel*, multi-succursales, vitrine réseaux sociaux centralisée, création de catalogue par photo/voix IA, mise en avant de quartier. | Revenu récurrent prévisible ; ticket accessible adapté au mobile money hebdomadaire. |
| **2. Crédits de Mise en Relation & Leads Qualifiés** *(V1.5)* | Immobilier, automobile, artisans à domicile, B2B | Accès gratuit pour l'acheteur. Le professionnel débloque ou booste ses leads vérifiés pour les catégories à panier élevé (commission ou forfait par contact/visite QR confirmée). | Captation de valeur proportionnelle au ticket moyen sans taxer le petit commerce. |
| **3. Data Intelligence B2B (« Demand & Stock Radar »)** *(Phase 2 — Haute marge)* | Distributeurs, grossistes, marques FMCG, banques, promoteurs immobiliers | Vente d'études et de tableaux de bord **strictement agrégés et anonymisés** : cartes thermiques des **recherches sans offre disponible par quartier**, vélocité de rupture de stock par zone géographique, zones de demande émergente. | Marge logicielle élevée (> 80 %) ; transforme les recherches non abouties en actif vendable aux fournisseurs. |

### 6.3 Garde-fous légaux et éthiques sur la monétisation des données
La valorisation des données d'intention de recherche représente un levier financier majeur pour Omni, mais elle doit être irréprochable :
* **Anonymisation irréversible et k-anonymat :** aucune donnée permettant de ré-identifier un acheteur ou un vendeur individuel (pas d'ID utilisateur, pas de position GPS exacte individuelle, agrégation minimale par maillage géographique de quartier et seuil minimal de $k$ requêtes).
* **Conformité réglementaire :** respect strict de la **Loi n° 2019-014 relative à la protection des données à caractère personnel au Togo** (déclaration auprès de l'IPDCP) et des standards UEMOA/CEDEAO, avec mention explicite et opt-out clair dans les Conditions d'Utilisation.

---

## 7. Feuille de route d'exécution (Prochaines étapes concrètes)

1. **Verrouiller le noyau V1 (En cours) :** globe 3D immédiat, onboarding/tutoriel monochrome épuré, responsivité stricte mobile & desktop, prévisualisation interactive des pins.
2. **Activer la capture de compte sans friction :** recherche ouverte en aperçu + déblocage des coordonnées/stock live/QR après connexion rapide (Email / WhatsApp OTP).
3. **Ajouter le regroupement "Immeuble / Marché" & "Multi-Succursales" :** un pin parent quand plusieurs marchands occupent la même zone, et liaison Parent -> Succursales.
4. **Déployer l'outil "Photo + Voix -> Offre" côté Vendeur :** réduire le temps de création d'une fiche de 3 minutes à 15 secondes pour accélérer l'onboarding terrain à Lomé.
5. **Packager Capacitor Android :** une fois 100 à 200 commerçants actifs validés en PWA, compiler la version Android native pour activer le suivi GPS arrière-plan des ambulants et le mode proximité Bluetooth/Wi-Fi Direct.
