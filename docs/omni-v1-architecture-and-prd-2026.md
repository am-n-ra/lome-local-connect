# Omni V1 : Architecture Produit, Flux Utilisateur, Hors-Ligne PWA & Modèle Économique (2026-2027)

> Une copie interactive de ce document est disponible dans les artefacts du workspace (`omni_v1_prd.md`).

**Statut :** Document de référence stratégique et technique  
**Horizon :** Mise en marché Lomé (Phase 1) → Extension Afrique de l'Ouest & Index Global (Phase 2+)  
**Principe directeur :** *Un moteur de recherche géolocalisé de l'offre physique réelle, conçu pour coûter ~0 €/mois au lancement, rester utile hors connexion une fois installé, et convertir naturellement chaque intention locale en transaction QR traçable.*

---

## 1. Pertinence stratégique en 2026-2027 à l'ère de l'IA

L'essor massif des assistants IA (LLMs, recherche conversationnelle, agents vocaux) pose une question légitime : **un moteur de recherche local sur carte a-t-il encore de la valeur ?**

**Réponse directe : Oui, mais uniquement s'il possède la donnée que les LLMs ne peuvent pas deviner.**

| Ce que les LLMs savent déjà (commoditisé) | Ce que les LLMs ignorent totalement (avantage défendable d'Omni) |
| :--- | :--- |
| Donner des idées de restaurants ou expliquer comment réparer un pneu. | Savoir si **ce vendeur précis à Tokoin ou Agbalépédogan** est **ouvert en ce moment même** et a encore **2 unités disponibles**. |
| Lister des annonces statiques expirées d'il y a 6 mois. | Référencer les **vendeurs ambulants, particuliers avec pièce unique et micro-commerces informels** absents du web et de Google Maps. |
| Générer du texte marketing. | Produire une **preuve de transaction physique traçable par QR** et une fiabilité empirique basée sur de vraies rencontres. |

En 2026-2027, l'IA rend la couche *interface* triviale mais rend **l'index temps réel du monde physique (Ground-Truth Hyperlocal Supply Graph)** infiniment plus précieux. Si Omni reste un simple annuaire figé, Google Maps et les LLMs l'écrasent. Si Omni devient le **registre vivant de la disponibilité locale vérifiée** (fixe, particulier et ambulant), il devient l'infrastructure sur laquelle même des agents IA devront s'appuyer.

---

## 2. Diagnostic de la slice verticale actuelle & refonte UX décidée

### 2.1 Ce qui est solide aujourd'hui
1. **Modèle de données structurant (`v2_*`) :** séparation claire entre *Entité*, *Point de vente / Facilité* et *Offre*, avec l'échelle d'existence `0 → 4` (*Découvrable → Interrogeable → Disponible → Transactable*).
2. **Double dimension d'état (`D-01`) :** séparation saine entre la **confiance** (*Non revendiquée* / *Vérifiée*) et l'**ouverture opérationnelle** (*Ouvert* / *Fermé* / *Temp. indisponible*).
3. **Preuve par QR et remise incitative (`S-19`) :** mécanisme puissant pour transformer un contact numérique en visite physique vérifiable.
4. **Globe 3D vectoriel monochrome immédiat :** aucune carte plate bleue au chargement, style pré-peint avant la frame 1 et repli local GeoJSON garanti.

### 2.2 Les 4 chantiers UX critiques adressés dans cette itération
1. **Vrai mode hors-ligne PWA (fini l'écran mort orange) :** lorsque l'application installée s'ouvre sans réseau, le Service Worker sert désormais le **vrai shell de l'application** (plus le style local du globe) et hydrate les **lieux publics, la dernière recherche et les favoris en cache local**. Un bandeau discret indique les données disponibles hors ligne et signale honnêtement ce qui exige le réseau.
2. **Authentification & Onboarding orientés conversion :**
   - `AuthSheetV13` explique clairement **pourquoi créer un compte** selon le contexte (recherche retenue, disponibilité directe, QR de remise).
   - `WelcomeV13` présente concrètement **ce qu'est Omni**, ses 3 cas d'usage réels (commerces, particuliers, ambulants), le mécanisme QR, et les bénéfices concrets des plans Pro (sans mur payant bloquant).
3. **Refonte du flux pré-transaction (`BuyerFlowV13`) :** quantité tactile `+ / -`, choix *Retrait / Livraison* et *Budget / Négociation* structurés, compte à rebours visible et bascule fluide vers la Room.
4. **Room de transaction conversationnelle unifiée (`TransactionRoom`) :** véritable espace de discussion responsive (en-tête compact, frise d'étape, carte résumé + itinéraire, vraies bulles de chat + réponses rapides, barre d'action contextuelle collante).
5. **Système de fiches unifié & responsive mobile/desktop :** échelle typographique agrandie et lisible, contrastes WCAG AA, espacements respirants, discipline monochrome stricte (`#0f0f0f`, `#ffffff`, `#f7f7f7`, `#2e8b6f` réservé aux signaux de confiance/stock/remise).

---

## 3. Périmètre Produit : V1 Marché vs. Vision Long Terme

### 3.1 Cœur V1 Marché
- Globe 3D → Quartier avec prévisualisation interactive (`Tout`, `Commerces`, `Particuliers`, `Ambulants`).
- Recherche ouverte en aperçu / Déblocage des coordonnées, stock live et QR sur compte.
- Prochaine tranche backend : regroupement **Immeubles & Marchés** (pin multi-occupants) et hiérarchie **Entreprise → Succursales**.
- Paiement direct P2P (Cash / TMoney / Flooz) + QR + Remise `S-19`.

### 3.2 Phase 1.5 / Phase 2 : Centralisation Média
- **Étape 1.5 (0 € vidéo) :** liens TikTok, YouTube Shorts, Reels, WhatsApp Business via oEmbed dans la fiche Pro.
- **Étape 2 :** lecteur vertical court hébergé sur CDN vidéo (Cloudflare Stream / R2) dans la bulle de pin.

---

## 4. Infrastructure Zero-to-One (~0 €/mois au lancement)
- **Frontend / PWA :** React + Vite sur Cloudflare Pages / Vercel.
- **API & DB :** Express/Node serverless + Neon PostgreSQL Serverless (scale-to-zero).
- **Cartographie :** OpenFreeMap + style local monochrome `/omni-local-style.json`.
- **Médias :** compression WebP côté client + Cloudflare R2 (10 Go gratuits, 0 $ egress).
- **Garde-fous anti-coût :** cache spatial par Geohash, polling conditionnel `ETag`, cache client persistant.

---

## 5. Stratégie Mobile, Hors-Ligne & Réseau Local
- **Phase 1 (Immédiat) :** PWA installable avec vrai mode hors-ligne (shell + globe local + lieux/recherches/favoris en cache).
- **Limite navigateur :** impossible d'émettre en BLE Advertiser / Wi-Fi Direct P2P ou de garder le GPS actif en arrière-plan depuis une PWA.
- **Phase 2 (Capacitor.js) :** Android en priorité (25 $ Play Store + APK direct), puis iOS (99 $/an) pour débloquer GPS arrière-plan ambulants et proximité sans data (*Google Nearby Connections* + relai *Store-and-Forward*).

---

## 6. Paiements & Modèle Économique
- **V1 Paiement :** Cash ou transfert direct TMoney / Moov Flooz (zéro délai de règlement) + QR de remise `S-19`. Wallet interne réservé aux Pass Pro marchands.
- **3 moteurs de revenu :** Pass Pro Marchands (Mobile Money hebdo/mensuel), Crédits/Leads qualifiés (immo/auto/artisans), Data Intelligence B2B agrégée/anonymisée (*k-anonymat*, Loi togolaise n° 2019-014).

---

## 7. Feuille de route
1. Vrai mode hors-ligne PWA + refonte Room conversationnelle + onboarding de conversion + fiches responsives.
2. Aperçu public / déblocage sur compte + pins Immeuble/Marché + multi-succursales.
3. Création d'offre vendeur **Photo + Voix -> Fiche structurée**.
4. Flux vidéo oEmbed TikTok/YouTube/Reels, puis wrapper **Capacitor Android**.
