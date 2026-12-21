# Intra-skill Plan — `NW-OMNI-V25` / Omni V2.5 Refonte & Durcissement

> **Founder HQ Plan ID:** `HQ-OMNI-2026-09-02`
> **Local Plan ID:** `NW-OMNI-V25-01`
> **Assigned gate:** `HEARTWOOD_CLOSED_BRANCHES_OPEN` (branche d'ensemble V2.5 rattachée à `S-01…S-32` & V2.5 Architecture Produit)
> **Local owner:** `nature-way` / Product & Engineering
> **Expected return:** Application refondue complète (logo 3D Eye-Pin original partout, globe 3D enrichi, recherche multimodale, actif partagé, Bulk V2, Code Omni anti-rejeu, Geofence fixe, RBAC console, 4e palier B2B, légal & sécurité) + preuves unitaires, lint, gardes et navigateur 390px/1440px.

## Resource Receipt

| Status | Exact path or explanation |
|---|---|
| Loaded | `.agents/skills/nature-way/templates/intra-skill-plan.md`, `docs/founder-hq/current-state.md` |
| Template instantiated | `.agents/skills/nature-way/templates/intra-skill-plan.md` |
| Referenced | `docs/nature-way/omni-intent-brief-v2-2026-09-23.md` (`S-01…S-32`), `scripts/check-dock-search.mjs`, `src/trunk/ui-v13.css` |

## Local gate plan

| Order | Workstream | Gate condition | Evidence required | Status | Re-plan trigger |
|---|---|---|---|---|---|
| 1 | Identité, Logo original & Légal | `/omni-logo-compact.png` utilisé partout ; copie légale sans mention périmée ; k-anonymat divulgué | `OmniLogo.tsx`, `offline.html`, `WelcomeV13.tsx`, `LegalSheetV13.tsx` | `ready` | Asset manquant ou contraste insuffisant |
| 2 | Cœur domaine pur V2.5 | Geofence Haversine, Actif Partagé dédup + tri, Code Omni anti-rejeu, k-anonymat Data Ledger | Tests unitaires Vitest verts | `ready` | Divergence contrat `omni-core-rules.ts` |
| 3 | Backend V2.5 + Sécurité OWASP | Routes multimodale/IA, Actif partagé/revendication, Express Lookup Code Omni, Data Ledger anonymisé, limite payload 2 Mo | Parité `http.ts` + `offline-demo-repository.ts` + `server/index.ts` | `ready` | Régression auth ou rate-limit |
| 4 | Globe 3D & Recherche Multimodale & Bulk V2 | Toggle 3D/2D + recentrage, sélection Photo/Vidéo/Vocal, Actif Partagé fiche/résultats, comparateur Bulk 1-tap Room + Code, correction `check:dock-search` | `TrunkMap.tsx`, `TrunkAppV13.tsx`, `check:dock-search` vert | `ready` | Conflit `desktop-layout-guard` ou `Skeleton.test` |
| 5 | Vendeur, Admin RBAC, APK & Promo 100% Responsive | Express Finder + Geofence Guard (`SellerV13`), 1-tap pings + dégradation (`SellerReplyV13`), onglets RBAC réels + palier `0→4` + Data Ledger (`AdminV13`), 4e offre B2B, étiquettes promo fluides 320px–1440px | Captures `playwright-cli` mobile + desktop sans débordement | `ready` | Échec `plans-compare.test` ou `no-emdash` |

## Dependency-aware task tree

| ID | Parent | Structural path / phase | Objective | Depends on | Owner | Status | Acceptance / proof | Risk/debt boundary | Re-plan trigger |
|---|---|---|---|---|---|---|---|---|---|
| W-01 | G-V25 | Identité & Légal | Restaurer `/omni-logo-compact.png` partout, animer Welcome, mettre à jour LegalSheet | — | Eng | `done` | Visuel identique au logo original, 0 tiret cadratin, IPDCP & k-anonymat | Tests `no-emdash`, `no-inline-colors` | Remplacement asset |
| W-02 | G-V25 | Domaine pur | Créer `src/domain/geofence.ts` & étendre `omni-core-rules.ts` | — | Eng | `done` | Tests unitaires geofence, shared assets, anti-replay, k-anonymat verts | Pure TypeScript, sans I/O | Changement règle métier |
| W-03 | G-V25 | Backend & API | Cap JSON 2 Mo + routes multimodale, shared-assets, rooms/lookup, admin/ledger + demo repo | W-02 | Eng | `done` | HTTP 200/400/401/409 + parité `offline-demo-repository.ts` | Ne pas casser Neon Postgres prod | Schéma DB existant |
| W-04 | G-V25 | Globe, Search & Bulk | Améliorer globe 3D, recherche multimodale, Bulk comparatif 1-tap Room, réconcilier `check:dock-search` | W-01, W-03 | Eng | `done` | `check:dock-search` 29/29 vert, Worker MapLibre OK | Respecter `Skeleton.test.tsx` (CSS avant `.skeleton{`) | Régression Playwright |
| W-05 | G-V25 | Vendeur, Admin, APK, Promo | Express Finder + Geofence, 1-tap ping, Admin RBAC tabs + tier 0→4 + ledger, APK + Entreprise B2B, promo wraps | W-01, W-03 | Eng | `done` | `npx vitest run` 173/173 (1364), `compile_applet`, `lint_applet`, navigateur 390/1440px | Respecter `plans-compare.test.tsx` (2+2 montages max) | Écart rendu mobile |

## Reconciliation log

| Date | Evidence or changed fact | Task changes | Decision | Owner | Next review |
|---|---|---|---|---|---|
| 2026-12-21 | Baseline inspectée : `vitest` 172/172 vert (1359 tests), `check:state` & `check:boundary` verts, `check:dock-search` en échec sur 10 règles préexistantes. | W-01..W-05 planifiés | `advance` | Eng | Après vérif navigateur |
| 2026-12-21 | Refonte V2.5 complète livrée & prouvée : 173 fichiers / 1364 tests passés, `check:state`/`check:boundary`/`check:dock-search` (29/29) verts, `tsc --noEmit` & `vite build` verts, captures `playwright-cli` 1440×900 & 390×844 vérifiées (promo wraps sans débordement, en-tête Plans & parité vendeur demo corrigés). | W-01..W-05 `done` | `close` | Eng | Branches suivantes |

## Handoff to Founder HQ

> **Local status:** `done`
> **Gate decision:** `close` (W-01…W-05 implémentés et vérifiés en tests unitaires, build et navigateur)
> **Next smallest action:** Ouvrir la prochaine branche fonctionnelle selon décision fondateur.
