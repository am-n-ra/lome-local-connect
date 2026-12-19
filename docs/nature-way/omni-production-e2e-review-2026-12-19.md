# Revue navigateur de la production Omni

**Date :** 2026-12-19  
**URL :** https://omni.sparkafrika.online/  
**Dépôt observé :** `am-n-ra/lome-local-connect`, branche `omni-v2-rebuild`  
**Session :** Domaine Produit, revue Type E  
**Périmètre :** navigateur Playwright, visiteur non authentifié, écran d’accueil, recherche, fiche d’un lieu public et largeurs 320, 375, 390, 768 et 1280 px.

Aucun compte n’a été créé. Aucun lieu n’a été revendiqué. Aucune demande de disponibilité, transaction, paiement ou action caméra n’a été déclenchée. La géolocalisation n’a pas été autorisée.

## Verdict

**Disponibilité technique : partiellement démontrée.** La route de production charge une vraie carte MapLibre et une carte publique de Lomé. Les lectures observées de `/api/v2/public/facilities`, `/api/v2/auth/get-session` et `/api/v2/notifications/push-key` répondent en HTTP 200. La console ne montre aucune erreur JavaScript.

**Heartbeat produit : non démontré.** Le cœur défini par le Seed V2 est un index vivant d’offres qui permet à un acheteur de trouver une offre, connaître sa disponibilité, déclencher une intention QR, puis tracer l’exécution et l’événement de stock. Ce parcours n’a pas été démontré en production. Une carte de lieux publics n’établit ni la présence d’une offre disponible, ni la réponse d’un vendeur, ni une transaction.

**Slice horizontale minimale : partielle, pas certifiée.** Le shell carte, les filtres, une fiche de lieu et le passage visiteur vers la création de compte sont intégrés. La matrice de Slice A du dépôt reste `in-progress`, avec décision de livraison `partial`. Cette revue ne clôt aucune ligne de la matrice. Le terme exact `heartbeat` n’apparaît pas dans la recherche GitHub du dépôt, donc je n’ai pas identifié de contrôle ou de contrat dédié à ce nom.

## Parcours observé

| Étape | Résultat en production |
|---|---|
| Ouvrir Omni | La page `Omni · Voir avant de bouger` charge une vraie carte MapLibre avec attribution OpenStreetMap et des lieux publics. |
| Géolocalisation | Le message affiché est « Localisation trop lente. La carte publique reste disponible pendant la nouvelle tentative. » La carte reste utilisable. La position exacte et son repli n’ont pas été testés, car aucune permission n’a été accordée. |
| Filtrer la carte | Le filtre `Commerces` devient actif. La carte reste visible. |
| Ouvrir un lieu | Un clic au centre de la carte ouvre la fiche « Le Wagon ». Elle est indiquée « Non revendiquée » et la fiche explique qu’elle n’a pas de gestionnaire et ne peut pas recevoir de transaction Omni. Les actions de revendication n’ont pas été utilisées. |
| Rechercher « pain » | Le bouton `Rechercher` ouvre immédiatement la feuille `Création de compte`. Aucun résultat de recherche n’est présenté avant cette étape. Après fermeture puis réouverture de la recherche, le texte « pain » est toujours dans le champ. La conservation visuelle du texte est démontrée, pas son rejeu après authentification. |
| Accéder au vendeur | Le sélecteur reste sur `Acheteur` dans cette session anonyme. Le menu propose la création de compte ou la connexion. Un parcours vendeur authentifié n’a pas été accessible. |
| Largeurs | À 320, 375, 768 et 1280 px, la largeur de défilement du document est égale à la largeur du viewport. Les éléments mesurés, rôle, bandeau d’installation, filtres et dock principal, ne se chevauchent pas. À 320 px, la feuille de création de compte tient dans le viewport de 320 × 844 px. Cela ne certifie pas toutes les feuilles, le clavier mobile, la caméra ou un appareil réel. |

Sur le rendu mobile à 390 px, les lieux apparaissent comme une forte densité de points noirs individuels, sans regroupement visuel visible. La carte donne une présence géographique, mais la hiérarchie entre lieux connus, offres actives et disponibilité reste difficile à lire sans entrer dans la recherche.

## Lecture des preuves existantes

Le Seed V2 définit le trajet critique comme recherche ou exploration, offre, disponibilité actuelle, intention QR, verrouillage vendeur, paiement externe enregistré, exécution confirmée, avis et événement de stock. Son signal de succès demande un vendeur réel et un acheteur réel hors équipe. Les hypothèses H1 sur la fraîcheur de la disponibilité et H2 sur l’usage de la recherche à la place des appels restent donc ouvertes par cette revue.

La [matrice de Slice A](../omni-v1-slice-a-acceptance-matrix.md) exige notamment le rendu carte, la recherche authentifiée et restaurée, les résultats par viewport et les contrôles aux largeurs cibles. Elle reste `in-progress` et son verdict reste `partial`. Une [certification A–E du 2026-08-19](../omni-v1-a-e-certification-crosswalk.md) décrit une transaction complète en staging isolé, mais son statut général était `partial`; cette preuve historique ne certifie pas le parcours de la production actuelle.

La porte structurelle Nature Way reste celle de [l’état de référence](../founder-hq/current-state.md), `HEARTWOOD_CLOSED_BRANCHES_OPEN` au 2026-10-07. Cette revue n’est pas une décision de fermeture de porte.

## Scorecard lifecycle

| Élément | Constat |
|---|---|
| Étape actuelle | **Étape 3, démo/prototype**, avec une surface en production et une preuve d’usage partielle. |
| Preuves favorables | Carte et données publiques servies, fiche de lieu, frontière honnête pour un lieu non revendiqué, conservation visuelle de la requête, aucune erreur console, échantillon responsive sans débordement. |
| Contre-preuves et incertitudes | Recherche réelle bloquée par la création de compte dans cette session, aucune disponibilité vendeur observée, aucune réponse, transaction QR, exécution ou mise à jour de stock testée. H1 et H2 restent non testées. |
| Décision | **Rester à l’étape 3.** Ne pas déclarer la preuve de valeur client acquise à partir de cette revue. |
| Prochaine preuve | Avec un couple de comptes acheteur et vendeur de test autorisés, exécuter le trajet complet dans l’environnement prévu et vérifier la transaction ainsi que l’événement de stock. Privilégier le staging existant avant toute écriture en production. |
| Déclencheur de revue | Accès confirmé aux comptes et à l’environnement de test. |

## Plan local de revue

**Founder HQ Plan ID :** `HQ-OMNI-2026-09-02`  
**Local Plan ID :** `NW-LIFE-OMNI-PROD-HEARTBEAT-2026-12-19`  
**Gate :** preuve actuelle du heartbeat produit et de la Slice A.

### Resource Receipt

| État | Ressource |
|---|---|
| Loaded | `.agents/skills/nature-way-venture-lifecycle/SKILL.md` |
| Loaded | `.agents/skills/nature-way-venture-lifecycle/references/lifecycle-scorecard.md` |
| Loaded | `.agents/skills/nature-way-venture-lifecycle/references/intra-skill-execution-controller.md` |
| Template instantiated | `.agents/skills/nature-way-venture-lifecycle/templates/intra-skill-plan.md`, instancié dans ce plan et cette scorecard |
| Used | Skill navigateur `computer-use` pour l’inspection de l’application |
| Not loaded | Skill spécialiste `/nature-way`, non exposé comme skill invocable dans cette session; aucune modification de code ni fermeture de gate Nature Way n’a été tentée |

### Tâches et preuves

| ID | Travail | Statut | Preuve ou blocage |
|---|---|---|---|
| G-01 | Vérifier la disponibilité de la carte publique en production | Vérifié | Carte MapLibre visible, lectures API 200, zéro erreur console |
| T-01 | Parcourir les filtres et ouvrir une fiche publique | Vérifié | Filtre `Commerces`, fiche Le Wagon non revendiquée |
| T-02 | Observer la recherche anonyme et la conservation de la requête | Vérifié partiellement | Formulaire de création de compte, texte conservé après réouverture; recherche et rejeu authentifié non observés |
| T-03 | Mesurer le shell aux largeurs cibles | Vérifié partiellement | Sans débordement ni chevauchement pour les éléments mesurés; les autres surfaces restent hors périmètre |
| T-04 | Vérifier la disponibilité, la réponse vendeur et la transaction avec mise à jour du stock | Bloqué | Aucun compte de test autorisé dans la session; ne pas créer de données en production sans accord explicite |

**Résiduel :** la production est joignable, mais la preuve du cœur commercial reste ouverte. La prochaine session doit reprendre à T-04 avec un environnement et des identités de test explicitement autorisés.
