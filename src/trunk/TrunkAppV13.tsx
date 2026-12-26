import { FormEvent, type ReactNode, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Banknote, Bell, BellOff, Building2, Camera, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, Clock3,
  Compass, Download, Globe, History, Home, Inbox, LogOut, MapPin, Menu, Mic, PackageSearch, Plus, QrCode, RefreshCw, RotateCcw, ScanLine, Search, Share, ShieldCheck,
  SlidersHorizontal, Smartphone, Snowflake, Store,
  Star, Trash2, User, Wallet, WifiOff, X,
} from 'lucide-react';
import { authClient, getAuthToken } from '../auth';
import {
  cancelFacilityClaim, createFacilityClaimDraft, createSavedSearch, createWalletRecharge, deleteSavedSearch,
  claimFacilityByOsmRef, listClosedTransactions,
  getAccountCapabilities, getAvailabilityResponses, getBuyerAvailabilityRequests, getBuyerCreditSummary, getBulkPacks, getBuyerProStatus, getClaimStorageStatus, getFacilityDetail, setDeclaredPhone,
  cancelAvailabilityRequest,
  getSellerAvailabilityQueue, getSellerCatalogue, getWalletOverview, listPublicFacilities, listSavedSearches, requestAvailability, requestBulkAvailability, submitFacilityClaim, uploadFacilityEvidence,
  addFavorite, removeFavorite, listFavorites, activateBuyerPro, setBuyerProRenewalOptIn, renewBuyerPro, purchaseBulkPack,
  listOpenTransactions, getTransaction, getNotificationInbox, markNotificationSeen, getClaimRequest,
  listMyTeamInvites, acceptTeamInvite,
  searchPublicEntities, getPublicEntity, peekCachedEntity, peekCachedFacility, createOfferReport,
  listVisitQueue, claimVisit, submitVisitReport, reprogramVisit, uploadVisitEvidence,
  getWebPushKey, getWebPushStatus, subscribeWebPush, revokeWebPush,
  deleteAccount, runMultimodalSearch, getSharedAssetListings, submitSharedAssetReclaim,
} from './api';
import { parseFacilityIdFromQr, describePendingAction, pendingActionResume, sortProductsStockFirst, highlightSearchedProduct, offerCharacteristics, offerTrustLabel, trapDrawerFocus, walletBucketTotals, sheetDismissTarget, buyerRequestStatusLabel, type PendingAction } from './ui-helpers';
import { useSheetDrag } from './use-sheet-drag';
import { NAV_STATE_STORAGE_KEY, parseNavState, serializeNavState, type NavSurfaceState } from './nav-state';
import { backDestination, shouldInterceptBack, shouldSkipExternalRedirect } from './back-guard';
import { Skeleton, SkeletonDetail } from './Skeleton';
const TransactionRoom = lazy(() => import('./TransactionRoom').then((m) => ({ default: m.TransactionRoom })));
import { cartProductsFor, cartProductCount, clearFacilityCart, parseCarts, pruneCart, serializeCarts, toggleCartProduct, FACILITY_CARTS_STORAGE_KEY, type FacilityCarts } from './facility-cart';
import type {
  AvailabilityResponseStatus, AvailabilityResponsesResult, BulkPack, BuyerAvailabilityRequestSummary, BuyerCreditSummary, ClaimDraftResult, ClaimEvidenceItem, ClosedTransactionSummary, EvidenceKind,
  FacilityDetail, MultimodalMode, MyTeamInvite, NotificationSummary, OfferReportMotif, FieldVisit, OpenTransactionSummary, PublicEntity, PublicEntityDetail, PublicFacility, PublicProduct, SavedSearch, SearchChannel, SearchOptions, SellerAvailabilityRequest, SellerCatalogueResult, SharedAssetListingSummary, WalletOverviewResult, WalletRechargeResult,
} from './types';
import type { NotificationTarget } from './notification-center';
import { relativeAge, transactionStateLabel } from './transaction-time';
import { viewportMovedSignificantly, isUsableViewportBounds } from './viewport-bounds';
import { resolveTilePlace, type ResolvedTilePlace, type TileTapPoint } from './tile-place-resolve';
const TransactionReceiptV13 = lazy(() => import('./TransactionReceiptV13').then((m) => ({ default: m.TransactionReceiptV13 })));
import { compareQuotaFor, COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO, FREE_OFFER_LIMIT } from '../domain/invariants';
const NotificationCenterV13 = lazy(() => import('./NotificationCenterV13').then((m) => ({ default: m.NotificationCenterV13 })));
import { RecoveryCartRow, RecoverySearchRow, RecoveryTxnsRow } from './RecoveryV13';
import { sessionUserFromAuthResult, type SessionUser } from './auth-session';
import { detectInstallPlatform, installBannerActionFor, installStateFor, installStepsFor, isStandalone, shouldOfferInstall, shouldShowInstallBanner, type InstallStep } from './pwa-install';
import { createPushSubscription, pushSupportFor, type PushSupport } from './push-subscribe';
import { shouldAutoPromptPush, type PushTriggerAction } from './push-prompt';
import { useViewportInsets } from '../hooks/use-viewport-insets';
import { useOnlineStatus } from './useOnlineStatus';
import { formatCacheAge, loadCachedFacilities, loadCachedFavorites, loadCachedSearch, saveCachedFacilities, saveCachedFavorites, saveCachedSearch } from './offline-cache';
import { TrunkMap } from './TrunkMap';
const BuyerFlowV13 = lazy(() => import('./BuyerFlowV13').then((m) => ({ default: m.BuyerFlowV13 })));
const SellerV13 = lazy(() => import('./SellerV13').then((m) => ({ default: m.SellerV13 })));
const SellerReplyV13 = lazy(() => import('./SellerReplyV13').then((m) => ({ default: m.SellerReplyV13 })));
const SellerFreshnessV13 = lazy(() => import('./SellerFreshnessV13').then((m) => ({ default: m.SellerFreshnessV13 })));
const SellerVerificationV13 = lazy(() => import('./SellerVerificationV13').then((m) => ({ default: m.SellerVerificationV13 })));
const OperatorEntitySideV13 = lazy(() => import('./OperatorEntitySideV13').then((m) => ({ default: m.OperatorEntitySideV13 })));
const ProductCatalogueV13 = lazy(() => import('./ProductCatalogueV13').then((m) => ({ default: m.ProductCatalogueV13 })));
const StockEventLedgerV13 = lazy(() => import('./StockEventLedgerV13').then((m) => ({ default: m.StockEventLedgerV13 })));
const CompanyV13 = lazy(() => import('./CompanyV13').then((m) => ({ default: m.CompanyV13 })));
import { EntityMediaEmbed } from './EntityMediaEmbed';
import { ENTITY_ARCHETYPE_LABEL, formatOpeningHoursSummary, sanitizeExternalUrl } from '../domain/entity-media';
import type { LegalSectionId } from './LegalSheetV13';
const AuthSheetV13 = lazy(() => import('./AuthSheetV13').then((m) => ({ default: m.AuthSheetV13 })));
const AdminV13 = lazy(() => import('./AdminV13').then((m) => ({ default: m.AdminV13 })));
const PublicQrScannerSheet = lazy(() => import('../components/ui/PublicQrScannerSheet').then((m) => ({ default: m.PublicQrScannerSheet })));
const SellerQrScannerSheet = lazy(() => import('./SellerQrScannerSheet').then((m) => ({ default: m.SellerQrScannerSheet })));
const LegalSheetV13 = lazy(() => import('./LegalSheetV13').then((m) => ({ default: m.LegalSheetV13 })));
const DemoShowcaseSheet = lazy(() => import('./DemoShowcaseSheet').then((m) => ({ default: m.DemoShowcaseSheet })));
const OmniChristmasCanvas = lazy(() => import('../omni2027/OmniChristmasCanvas').then((m) => ({ default: m.OmniChristmasCanvas })));
import { FestiveHomeCard } from './FestiveHomeCard';
const WelcomeV13 = lazy(() => import('./WelcomeV13').then((m) => ({ default: m.WelcomeV13 })));
import { HowItWorksBody } from './HowItWorksV13';
import { MapSpotlightV13, MAP_SPOTLIGHT_STORAGE_KEY } from './MapSpotlightV13';
import { PlansCompareV13 } from './PlansCompareV13';
import { chipHintFor, chipStatusFor, chipsToSearchOptions, CONSTRAINT_GROUPS, emptyConstraints, activeConstraintCount, QUANTITY_DEFAULT, BUDGET_DEFAULT_LOCAL_MINOR, budgetFieldToMinor, RAYON_SCOPE_LABELS, summarizeActiveChips, type SearchConstraints } from './search-constraints';
import { MAP_FILTERS, filterFacilities, type MapFilter } from './map-filters';
import { parseEntityIdFromQr } from './entity-qr';
import { entityBenefitLabel } from './entity-benefits';
import { facilityFormLabel } from './facility-form';
import { RESULTS_SORTS, sortResults, type ResultsSortKey } from './results-sort';
import { worstFreshness, freshnessLabel } from './offer-freshness';
import { EXISTENCE_LEVELS, primaryOfferVisual } from './offer-existence';
import { priceDisplay } from './price-display';
import { compareFacilities } from './v13-compare';
import { OMNI_BASE_CURRENCY, OMNI_PLAN_PRICES_USD_MINOR, WALLET_RECHARGE_PRESETS_XOF, convertUsdMinorToLocal } from '../domain/pricing';
import { resolveUserCurrency, formatMoney, type ResolvedCurrency } from '../domain/currency';
import { planPriceLabel, localPlanPriceLabel, annualSellerProPriceLabel } from '../domain/plan-labels';
import { normalizeTogoPhone, phoneDeclarationLabel, whatsappDeclareLink } from '../domain/phone';
import { shouldRenderAdSlot } from '../domain/local-boost';
import { calibrateBulkCredits, evaluateInstantAvailabilityVerdict, HOLIDAY_SEARCH_PRESETS } from '../domain/omni-core-rules';
import { isNativeApp } from '../platform/capacitor-bridge';
import { OmniLogo } from './OmniLogo';
import { FestiveOmniLogo, SheetSnowStrip } from './FestiveDecor';
import { BoostShowcaseCard } from './BoostShowcaseCard';
import { FestiveSnowOverlay } from './FestiveSnowOverlay';
import { QrErrorBoundary } from './QrErrorBoundary';
const OrganizationV13 = lazy(() => import('./OrganizationV13').then((m) => ({ default: m.OrganizationV13 })));
import { ClaimOrgPicker } from './ClaimOrgPicker';
import { AdPreferencesProPlusCard } from './AdPreferencesProPlusCard';
import { WebSearchResultsSection } from './WebSearchResultsSection';
import { SellerPublicReviewsCard } from './SellerPublicReviewsCard';
import { RoleGuideBanner } from './RoleGuideBanner';
import './ui-v13.css';

type Sheet = 'none' | 'search' | 'results' | 'facility' | 'bulk' | 'compare' | 'menu' | 'account' | 'auth' | 'admin' | 'flow' | 'seller' | 'seller-reply' | 'seller-qr' | 'home' | 'wallet' | 'plans' | 'saved' | 'favorites' | 'claim' | 'qr' | 'products' | 'stockevent' | 'company' | 'entity' | 'tile-place' | 'receipt' | 'notifs' | 'recovery' | 'signal' | 'tour' | 'freshness' |   'op-side' | 'verification' | 'room' | 'install' | 'legal' | 'welcome' | 'how-it-works' | 'demo' | 'organizations';
type Role = 'buyer' | 'seller' | 'admin' | 'operator';
type MapState = 'loading' | 'ready' | 'error' | 'empty';

const CLAIM_KINDS: Array<[EvidenceKind, string]> = [
  ['identity', 'Identité du représentant'],
  ['company', 'Société / activité'],
  ['facility', 'Facilité et localisation'],
  ['product', 'Produit ou service'],
  ['location', 'Repère de localisation'],
  ['service', 'Preuve de service'],
];

// APK Android 1.0.1 — asset de la GitHub Release signée (voir android-1.0.1).
const APK_DOWNLOAD_URL =
  'https://github.com/am-n-ra/lome-local-connect/releases/download/android-1.0.1/omni-1.0.1.apk';
const APK_SHA256 = '4F710C3082BC98108BE95C378CA7CF9FEB8591E0C3295587C9DD937B2C195036';


function moneyOrQty(stockLoueOmni: number): string {
  return `${stockLoueOmni} dispo`;
}

function bulkLabel(status: string): string {
  if (status === 'available') return 'Disponible';
  if (status === 'partial') return 'Partielle';
  if (status === 'unavailable') return 'Indisponible';
  if (status === 'expired') return 'Expirée';
  if (status === 'error') return 'Erreur';
  return 'En attente';
}

function statusLabel(requestStatus: string): string {
  // NOTIF-REPLY — libellé unique (pur, testé) : un état de DEMANDE ne dit jamais
  // « Indisponible » (mot de RÉPONSE vendeur).
  return buyerRequestStatusLabel(requestStatus);
}

const LOME = [1.22, 6.13] as const;

const MENU_FAMILY_SHEETS = new Set<string>([
  'menu', 'account', 'home', 'wallet', 'plans', 'saved', 'auth', 'legal', 'demo', 'install', 'notifs', 'how-it-works', 'welcome', 'tour',
]);

// S-06 — libellés de l'échelle d'existence : source UNIQUE (`EXISTENCE_LEVELS`),
// alignée sur les mots verrouillés par le Seed et la maquette (Disponibilité vivante /
// Transactable). Aucune copie locale : le guide et la fiche lisent la même source.

/**
 * D-CON-5 — the buyer's constraints are the three explicit families from
 * `CONSTRAINT_GROUPS` (disponibilité / votre besoin / attributs d'offre).
 * Budget and quantity are **thresholds**, rendered as inputs, not chips.
 * The other roles keep their own scoped filters.
 */
const ROLE_CONSTRAINTS: Record<Role, string[]> = {
  buyer: [],
  seller: ['Ma compagnie', 'Vérifiée', 'À valider', 'Stock bas'],
  admin: ['Revendications', 'Créations', 'À valider', 'Preuves prêtes'],
  operator: ['Tournée du jour', 'À visiter', 'Vérifiés'],
};

const SEARCH_LABEL: Record<Role, [string, string]> = {
  buyer: ['Offres disponibles', 'Que voulez-vous trouver ou commander ?'],
  seller: ['Recherche vendeur', 'Trouvez vos compagnies & facilités'],
  admin: ['Recherche équipe', 'Trouvez un objet de revue'],
  operator: ['Recherche équipe', 'Trouvez un point de tournée'],
};

const SEARCH_PLACEHOLDER: Record<Role, string> = {
  buyer: 'Produit, service, propriété…',
  seller: 'Compagnie, facilité…',
  admin: 'Claim, création, facilité…',
  operator: 'Claim, création, facilité…',
};

/** R-E (S-11): the two levels of one index. Entity = find an offerer by identity. */
const ENTITY_SEARCH_PLACEHOLDER = 'Nom d’un commerce, d’une organisation ou d’une personne…';

function bulkKmBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const R = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const la1 = (a.latitude * Math.PI) / 180;
  const la2 = (b.latitude * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bulkBoundsCenter(bounds: [number, number, number, number] | null): { latitude: number; longitude: number } | null {
  if (!bounds) return null;
  return { latitude: (bounds[1] + bounds[3]) / 2, longitude: (bounds[0] + bounds[2]) / 2 };
}

// BRANCH-4 — clé de session (survit au départ vers le paiement externe et au retour) mémorisant
// la longueur d'historique d'Omni au moment du départ. Au retour, `history.length - cette valeur`
// donne exactement le nombre d'entrées externes à sauter (`history.go(-n)`) pour que le prochain
// geste retour de l'utilisateur ne le ramène pas sur FedaPay.
const EXT_REDIRECT_KEY = 'omni-ext-redirect-len';

function readSignupIntentSafe(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage?.getItem('omni-signup-intent') : null;
  } catch {
    return null;
  }
}

function readSignupSearchSafe(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const value = window.localStorage?.getItem('omni-signup-search');
    window.localStorage?.removeItem('omni-signup-search');
    return value && value.trim() !== '' ? value.trim() : null;
  } catch {
    return null;
  }
}

export function TrunkAppV13() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  useViewportInsets(stageRef);
  const [facilities, setFacilities] = useState<PublicFacility[]>([]);
  /**
   * S-07 — la carte est filtrable : Tout / Commerces / Particuliers / Ambulants.
   * La maquette acceptée porte ce rail (`filterrail`) ; l'app ne l'avait pas.
   * Le filtre porte sur l'ENTITÉ (S-13 : un particulier EST une entité), pas sur
   * un attribut de produit — c'est ce qui rend découvrable « un particulier vend
   * son objet » sans exiger un filtre neuf/occasion.
   */
  const [mapFilter, setMapFilter] = useState<MapFilter>('tout');
  const [mapState, setMapState] = useState<MapState>('loading');
  const [error, setError] = useState('');
  const isOnline = useOnlineStatus();
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const prevOnlineRef = useRef(isOnline);
  const [query, setQuery] = useState('');
  const [searchedTerm, setSearchedTerm] = useState('');
  const searchedTermRef = useRef('');
  useEffect(() => { searchedTermRef.current = searchedTerm; }, [searchedTerm]);
  const [constraintsOpen, setConstraintsOpen] = useState(false);
  const [desktopFiltersOpen, setDesktopFiltersOpen] = useState(false);
  // D-CON-1/2 — switches + set thresholds, not a flat chip set.
  const [searchConstraints, setSearchConstraints] = useState<SearchConstraints>(emptyConstraints);
  const [budgetDraft, setBudgetDraft] = useState('');
  const [quantityDraft, setQuantityDraft] = useState('');
  // D-LOC-1 — currency comes from the user's localisation, never a constant.
  // The market row (`public.markets`) is **absent from the canonical v2 branch**
  // (measured 2026-09-26), so the locale is the only real signal available
  // today; the pilot fallback still applies when it is unknown (D-LOC-5).
  // When `markets` lands in v2, pass `{ market }` here — call sites unchanged.
  const userCurrency = useMemo(
    () => resolveUserCurrency({ locale: typeof navigator === 'undefined' ? null : navigator.language }),
    [],
  );
  const [results, setResults] = useState<PublicFacility[]>([]);
  // SEARCH-01 — buyer result ordering. 'best' = the server's own order.
  const [resultsSort, setResultsSort] = useState<ResultsSortKey>('best');
  // SEARCH-02 (D-03) — freshness is DERIVED from the offer's expiry window, not stored.
  // A 60 s tick keeps the age honest while a sheet stays open (same spirit as useFreshnessTimer).
  const [freshnessTick, setFreshnessTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setFreshnessTick(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);
  // Plus proche needs a real position — null until the buyer shares it (never invented).
  const [buyerPosition, setBuyerPosition] = useState<{ latitude: number; longitude: number } | null>(null);
  const [resultsLoading, setResultsLoading] = useState(false);
  // R-E (S-11): two levels of one index. 'offer' (default) or 'entity' (find an offerer by identity).
  const [searchLevel, setSearchLevel] = useState<'offer' | 'entity'>('offer');
  const [searchChannel, setSearchChannel] = useState<SearchChannel>('all');
  const [mediaHint, setMediaHint] = useState<string | null>(null);
  const mediaFileInputRef = useRef<HTMLInputElement | null>(null);
  const [mediaPickerMode, setMediaPickerMode] = useState<'image' | 'video' | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [sharedListings, setSharedListings] = useState<SharedAssetListingSummary[] | null>(null);
  const [sharedReclaimNote, setSharedReclaimNote] = useState('');
  const [sharedReclaimBusy, setSharedReclaimBusy] = useState(false);
  const [sharedReclaimMsg, setSharedReclaimMsg] = useState<string | null>(null);
  const [entityResults, setEntityResults] = useState<PublicEntity[]>([]);
  // S-11/SEARCH-04 : un nom peut désigner un LIEU connu mais non revendiqué (S-05), pas une
  // entité. Le niveau entité ne s'arrête pas à « introuvable » : il dit qu'un lieu existe et
  // renvoie au niveau offre, où ces lieux sont cherchables (E-6). `null` = rien trouvé.
  const [entityPlaceHint, setEntityPlaceHint] = useState<{ count: number; sample: string[] } | null>(null);
  const [entityLoading, setEntityLoading] = useState(false);
  const [selectedEntity, setSelectedEntity] = useState<PublicEntityDetail | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedFacility, setSelectedFacility] = useState<FacilityDetail | null>(null);
  const [carts, setCarts] = useState<FacilityCarts>(() => {
    try { return parseCarts(typeof window === 'undefined' ? null : window.sessionStorage.getItem(FACILITY_CARTS_STORAGE_KEY)); }
    catch { return {}; }
  });
  const [facilityLoading, setFacilityLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrScanKey, setQrScanKey] = useState(0);
  // S1b: enterprise QR targets the public entity page by default (branches & offers).
  const [qrTarget, setQrTarget] = useState<'facility' | 'entity'>('entity');
  const [qrGuide3dOpen, setQrGuide3dOpen] = useState(false);
  const [sheet, setSheet] = useState<Sheet>('none');
  const [leftContext, setLeftContext] = useState<'none' | 'results' | 'facility'>('none');
  // BRANCH-3 — garde retour (swipe gauche / bouton Android) : tant qu'une surface est
  // ouverte, une entrée sentinelle est empilée et un retour la consomme. Déclarés ici (et
  // non plus bas) car l'effet de retour d'un paiement EXTERNE (BRANCH-4) doit pouvoir
  // neutraliser la garde le temps du saut d'historique.
  const backGuardPushed = useRef(false);
  const ignoreNextPop = useRef(false);
  // BRANCH-4 — vrai pendant le saut d'historique qui ignore la page FedaPay au retour.
  // `skipPopsRef` compte les popstate à avaler ; `skipFinalizedRef` évite de finaliser deux
  // fois (une fois par compteur, une fois par le délai de repli).
  const skipActiveRef = useRef(false);
  const skipPopsRef = useRef(0);
  const skipFinalizedRef = useRef(false);
  // Couche « ajouter à l'écran d'accueil » : l'état est dit honnêtement (bouton Android
  // quand le prompt est capturé, guide sinon, rien si déjà installé).
  const deferredInstallRef = useRef<{ prompt: () => Promise<void> } | null>(null);
  const [installPlatform] = useState(() => detectInstallPlatform(typeof navigator !== 'undefined' ? navigator.userAgent : ''));
  const [installReady, setInstallReady] = useState<string | null>(null);
  // Bandeau proactif tant qu'Omni est ouvert dans un navigateur (refus mémorisé).
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => {
    try { return localStorage.getItem('omni-install-dismissed') === '1'; } catch { return false; }
  });
  const [installState, setInstallState] = useState(() => installStateFor(
    detectInstallPlatform(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
    typeof window !== 'undefined' ? (window.matchMedia?.('(display-mode: standalone)').matches ?? false) : false,
    false,
  ));
  const [role, setRole] = useState<Role>('buyer');
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);

  // GUIDE-1b (surface B) — spotlight de première fois sur la carte. Montré UNE fois
  // (mémoire locale), seulement au repos (carte nue, pas de feuille ouverte), et
  // JAMAIS un mur : « Passer » ferme et n'affiche plus jamais (S-31).
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [snowEnabled, setSnowEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('omni_snow_enabled');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const toggleSnow = useCallback(() => {
    setSnowEnabled((prev) => {
      const next = !prev;
      try { window.localStorage.setItem('omni_snow_enabled', next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  }, []);
  const spotlightCheckedRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const platform = detectInstallPlatform(navigator.userAgent);
    const standalone = isStandalone(
      window.matchMedia?.('(display-mode: standalone)').matches ?? false,
      (navigator as { standalone?: boolean }).standalone,
    );
    let deferred: { prompt: () => Promise<void> } | null = null;
    const sync = () => setInstallState(installStateFor(platform, standalone, Boolean(deferred)));
    const onPrompt = (event: Event) => { event.preventDefault(); deferred = event as unknown as { prompt: () => Promise<void> }; deferredInstallRef.current = deferred; sync(); };
    const onInstalled = () => { deferred = null; deferredInstallRef.current = null; setInstallState('installed'); };
    sync();
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const openInstall = useCallback(() => { setInstallReady(null); setSheet('install'); }, []);
  const dismissInstallBanner = useCallback(() => {
    setInstallBannerDismissed(true);
    try { localStorage.setItem('omni-install-dismissed', '1'); } catch { /* stockage indisponible */ }
  }, []);

  // GUIDE-1b (surface B) — spotlight de première fois sur la carte, affiché UNE seule fois
  // lorsque la carte est posée et qu'aucune feuille n'est ouverte ; marqué vu dès son
  // apparition pour ne plus réapparaître à tout moment au rafraîchissement.
  useEffect(() => {
    if (spotlightOpen && sheet !== 'none') {
      setSpotlightOpen(false);
    }
  }, [spotlightOpen, sheet]);

  useEffect(() => {
    if (spotlightCheckedRef.current || typeof window === 'undefined') return;
    if (sheet !== 'none' || mapState === 'loading') return;
    let seen = false;
    try { seen = localStorage.getItem(MAP_SPOTLIGHT_STORAGE_KEY) === '1'; } catch { /* stockage indisponible */ }
    spotlightCheckedRef.current = true;
    if (seen) return;
    try { localStorage.setItem(MAP_SPOTLIGHT_STORAGE_KEY, '1'); } catch { /* stockage indisponible */ }
    setSpotlightOpen(true);
  }, [sheet, mapState]);

  const closeSpotlight = useCallback(() => setSpotlightOpen(false), []);

  const runInstall = useCallback(async () => {
    const prompt = deferredInstallRef.current;
    if (!prompt) { setInstallReady('Ce navigateur ne propose pas de bouton : suivez le guide ci-dessous.'); return; }
    // Un `beforeinstallprompt` ne se déclenche qu'UNE fois : une fois consommé (accepté
    // ou écarté), on libère la référence plutôt que de garder un bouton mort. Si le
    // navigateur le re-propose, `onPrompt` le recapturera.
    deferredInstallRef.current = null;
    try {
      await prompt.prompt();
      setInstallReady('Si l’invite du navigateur n’apparaît pas, suivez le guide ci-dessous.');
    } catch {
      setInstallReady('L’installation a été interrompue. Réessayez quand vous voulez.');
    }
    setInstallState(installStateFor(installPlatform, false, false));
  }, [installPlatform]);

  const [accountRoles, setAccountRoles] = useState<string[]>([]);const [ownedFacilityIds, setOwnedFacilityIds] = useState<string[]>([]);const [phoneDeclared, setPhoneDeclared] = useState<string | null>(null);const [phoneDraft, setPhoneDraft] = useState('');const [phoneBusy, setPhoneBusy] = useState(false);const [phoneMsg, setPhoneMsg] = useState<string | null>(null);const [sellerCatalogue, setSellerCatalogue] = useState<SellerCatalogueResult | null>(null);const [sellerQueue, setSellerQueue] = useState<SellerAvailabilityRequest[]>([]);const [sellerWorkspaceState, setSellerWorkspaceState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');const [sellerAvailable, setSellerAvailable] = useState(false);const [adminTools, setAdminTools] = useState(false);const [operatorTools, setOperatorTools] = useState(false);const [reviewerTools, setReviewerTools] = useState(false);const [focusTarget, setFocusTarget] = useState<{ latitude: number; longitude: number; key: string } | null>(null);
  // Entrée vendeur directe dans le formulaire de création (depuis la fiche d'une
  // facilité « pas sur la carte »). Consommée une fois, pour ne pas rouvrir le
  // formulaire à chaque retour sur l'espace vendeur.
  const [sellerCreateIntent, setSellerCreateIntent] = useState(false);const [flowFacility, setFlowFacility] = useState<{ id: string; name: string; latitude?: number | null; longitude?: number | null } | null>(null);const [flowProduct, setFlowProduct] = useState<{ id: string; name: string; priceKind?: string | null; listedPriceMinor?: number | null } | null>(null);
  const [followTarget, setFollowTarget] = useState<{ latitude: number; longitude: number; key: string } | null>(null);
  const [routeTarget, setRouteTarget] = useState<import('./types').RouteTarget | null>(null);
  // RT-D1: the itinerary endpoint needs an identity when the routing provider is
  // billed (Mapbox). Fetched once per session and refreshed on sign-in below.
  const [authToken, setAuthToken] = useState<string | null>(null);
  // Web Push — consentement (jamais avant l'installation sur iOS). L'état est mesuré,
  // jamais supposé : support réel, permission navigateur, clé VAPID, abonnements actifs.
  const [pushSupport, setPushSupport] = useState<PushSupport>('unsupported');
  const [pushActive, setPushActive] = useState(0);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);

  const refreshPush = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const publicKeyResult = await getWebPushKey().catch(() => null);
    const publicKey = publicKeyResult?.ok ? publicKeyResult.data?.publicKey ?? null : null;
    const permission = typeof Notification !== 'undefined' ? Notification.permission : ('unsupported' as const);
    const support = pushSupportFor({
      hasServiceWorker: 'serviceWorker' in navigator,
      hasPushManager: typeof window.PushManager !== 'undefined',
      isIos: installPlatform === 'ios-safari',
      isInstalled: installState === 'installed',
      permission,
      vapidConfigured: Boolean(publicKey),
    });
    setPushSupport(support);
    if (authToken && support === 'supported') {
      const status = await getWebPushStatus({ token: authToken }).catch(() => null);
      setPushActive(status?.ok ? status.data?.active ?? 0 : 0);
    }
  }, [authToken, installPlatform, installState]);

  useEffect(() => { void refreshPush(); }, [refreshPush]);

  // BRANCHES-NOTIF-1 — demander la permission APRÈS l'action qui va l'utiliser, pas à froid.
  // Une seule fois par appareil (mémoire locale), et seulement si la plateforme peut livrer.
  const pushPromptedRef = useRef(false);
  useEffect(() => { try { pushPromptedRef.current = localStorage.getItem('omni-push-prompted') === '1'; } catch { /* stockage indisponible */ } }, []);

  const enablePush = useCallback(async () => {
    if (!authToken) return;
    setPushBusy(true); setPushMsg(null);
    try {
      const keyResult = await getWebPushKey();
      const publicKey = keyResult.ok ? keyResult.data?.publicKey ?? null : null;
      if (!publicKey) { setPushMsg('Les alertes ne sont pas encore disponibles.'); return; }
      const subscription = await createPushSubscription(publicKey, {
        registerServiceWorker: () => navigator.serviceWorker.ready,
        permission: () => Notification.requestPermission(),
      });
      if (!subscription) { setPushMsg('Vous avez refusé la permission : aucun appareil ne sera notifié. Vos transactions restent dans l’Inbox.'); await refreshPush(); return; }
      const result = await subscribeWebPush({ subscription, token: authToken });
      if (result.ok) { setPushMsg('Notifications activées sur cet appareil.'); await refreshPush(); }
      else setPushMsg('L’activation a échoué. Réessayez plus tard.');
    } catch {
      setPushMsg('Ce navigateur n’a pas pu s’abonner aux notifications.');
    } finally { setPushBusy(false); }
  }, [authToken, refreshPush]);

  const disablePush = useCallback(async () => {
    if (!authToken) return;
    setPushBusy(true); setPushMsg(null);
    try {
      const registration = await navigator.serviceWorker.ready.catch(() => null);
      const subscription = await registration?.pushManager.getSubscription().catch(() => null);
      if (subscription) {
        await revokeWebPush({ endpoint: subscription.endpoint, token: authToken });
        await subscription.unsubscribe().catch(() => undefined);
      }
      setPushMsg('Notifications désactivées sur cet appareil.');
      await refreshPush();
    } catch {
      setPushMsg('La désactivation a échoué. Réessayez plus tard.');
    } finally { setPushBusy(false); }
  }, [authToken, refreshPush]);

  // BRANCHES-NOTIF-1 — le prompt se déclenche sur un moment d'engagement (acheteur qui
  // attend une réponse, vendeur qui attend une demande). On ne le répète pas.
  const maybePromptPush = useCallback((action: PushTriggerAction) => {
    if (!authToken) return;
    if (!shouldAutoPromptPush({ action, support: pushSupport, alreadyPrompted: pushPromptedRef.current, pushActive })) return;
    pushPromptedRef.current = true;
    try { localStorage.setItem('omni-push-prompted', '1'); } catch { /* stockage indisponible */ }
    void enablePush();
  }, [authToken, pushSupport, pushActive, enablePush]);

  const [resultsFollowId, setResultsFollowId] = useState<string | null>(null);
  const resultsScrollFrame = useRef<number | null>(null);
  const resultsFollowKeyCounter = useRef(0);
const [bulkFacilities, setBulkFacilities] = useState<PublicFacility[] | null>(null);
const [bulkDetails, setBulkDetails] = useState<Record<string, FacilityDetail | null>>({});
const [bulkSelection, setBulkSelection] = useState<Record<string, boolean>>({});
const [bulkRayon, setBulkRayon] = useState<number | null>(null);
const [bulkCreditSummary, setBulkCreditSummary] = useState<BuyerCreditSummary | null>(null);
const [stockEventProductId, setStockEventProductId] = useState<string | null>(null);
const [selectedSellerFacilityId, setSelectedSellerFacilityId] = useState<string | null>(null);
const [pendingSearch, setPendingSearch] = useState('');
const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  // Heartwood — l'écran `auth` est PARTAGÉ connexion / création de compte. Sans ce
  // mode, l'écran n'offrait que « Se connecter » : un nouvel utilisateur n'avait aucun
  // chemin vers la création de compte (le bouton du menu promet pourtant « Créer un compte »).
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  // BRANCHES — quelle section légale ouvrir (Confidentialité / Conditions / Mentions).
  const [legalSection, setLegalSection] = useState<LegalSectionId>('confidentialite');
  const [bulkLoading, setBulkLoading] = useState(false);
  // D-C5 : la fiche multi-produits d'UNE facilité rend des vérifications manuelles
  // gratuites, pas un bulk. La sheet partage l'affichage des lignes, jamais le nom :
  // l'en-tête dit d'où vient ce qu'on voit.
  const [bulkOrigin, setBulkOrigin] = useState<'search' | 'fiche' | null>(null);
  const [myTeamInvites, setMyTeamInvites] = useState<MyTeamInvite[]>([]);
  const [myTeamInvitesState, setMyTeamInvitesState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [myTeamInvitesError, setMyTeamInvitesError] = useState('');
  const [myTeamInviteBusy, setMyTeamInviteBusy] = useState<string | null>(null);
  const [inviteToast, setInviteToast] = useState('');
  // BRANCHES — accueil après CRÉATION : on mémorise le prénom saisi pour l'afficher, et on
  // ne montre l'étape qu'au PREMIER compte créé (jamais à la connexion d'un compte existant).
  const [welcomeName, setWelcomeName] = useState<string | null>(null);
const [bulkSending, setBulkSending] = useState(false);
const [bulkResults, setBulkResults] = useState<Array<{ facilityId: string; facilityName: string; productId: string; productName: string; status: 'submitted' | 'available' | 'partial' | 'unavailable' | 'expired' | 'error'; quantityAvailable: number | null; observedAt: string | null }> | null>(null);
const [bulkErrors, setBulkErrors] = useState<string | null>(null);
const [compareResults, setCompareResults] = useState<PublicFacility[]>([]);
const [compareSort, setCompareSort] = useState<'match' | 'distance' | 'price' | 'remise'>('match');
const [favorites, setFavorites] = useState<import('./types').AccountFavorite[]>([]);
const [favoritesState, setFavoritesState] = useState<'idle' | 'loading' | 'error'>('idle');
const [favoritesError, setFavoritesError] = useState('');
const [favoriteFacilityIds, setFavoriteFacilityIds] = useState<Set<string>>(new Set());
const [buyerProStatus, setBuyerProStatus] = useState<import('./types').BuyerProStatus | null>(null);
const [buyerProState, setBuyerProState] = useState<'idle' | 'loading' | 'error'>('idle');
const [buyerProError, setBuyerProError] = useState('');
const [buyerProActivating, setBuyerProActivating] = useState(false);
const [compareBlocked, setCompareBlocked] = useState(0);
  const [revealKey, setRevealKey] = useState<string | null>(null);
  const [revealActive, setRevealActive] = useState(false);
  const [revealPending, setRevealPending] = useState(false);
  // Un tap pendant la cinématique de révélation : si l'acheteur ouvre déjà une fiche
  // alors que le style de carte est lent, la fin du vol ne doit pas le RENVOYER à la
  // grille de résultats (ce qui donnait l'impression que le clic « ne fait rien »).
  const openedDuringRevealRef = useRef(false);
  const [bounds, setBounds] = useState<[number, number, number, number] | null>(null);
  const [viewportLoading, setViewportLoading] = useState(false);
  const lastLoadedBoundsRef = useRef<[number, number, number, number] | null>(null);
  const viewportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // TF-8 recovery : dernière recherche commise — la requête ET son niveau (S-11), pour que
  // « Revenir à ma recherche » rouvre la BONNE surface (résultats d'offres ou d'entités).
  const lastSearchRef = useRef<{ query: string; level: 'offer' | 'entity' }>({ query: '', level: 'offer' });
  // GR-2 — miroir d'ÉTAT de la recherche commise, pour que l'effet de persistance se
  // rejoue quand on relance une recherche en restant sur `results` (une ref ne re-rend pas).
  const [searchCommitted, setSearchCommitted] = useState<{ query: string; level: 'offer' | 'entity' }>({ query: '', level: 'offer' });

  const bulkCost = useMemo(() => {
    const facilities = bulkFacilities ?? [];
    const center = bulkBoundsCenter(bounds);
    const targets = facilities.filter((facility) => {
      if (!bulkSelection[facility.id]) return false;
      if (bulkRayon !== null && center) {
        return bulkKmBetween(center, { latitude: facility.latitude, longitude: facility.longitude }) <= bulkRayon;
      }
      return true;
    });
    // D-C5 / R-4 : 1 crédit par BESOIN, quel que soit le nombre de fournisseurs.
    // Miroir exact du serveur (`createBulkAvailabilityRequest`) : l'ancien ceil(N/100)
    // sur-facturait au-delà de 100 et a été retiré des deux côtés (coût ET reste).
    const cost = targets.length === 0 ? 0 : 1;
    return {
      targets,
      count: targets.length,
      cost,
      remaining: (bulkCreditSummary?.creditsRemaining ?? 0) - cost,
    };
  }, [bulkFacilities, bulkSelection, bulkRayon, bounds, bulkCreditSummary]);

  // Espace Buyer — demandes
  const [buyerRequests, setBuyerRequests] = useState<BuyerAvailabilityRequestSummary[]>([]);
  const [buyerRequestsState, setBuyerRequestsState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [buyerRequestsError, setBuyerRequestsError] = useState('');
  const [openTxn, setOpenTxn] = useState<OpenTransactionSummary[]>([]);
  const [openTxnState, setOpenTxnState] = useState<'idle' | 'loading' | 'error'>('idle');
// S-26 / B18 : l'historique des closes (versions gelées) + le reçu.
  const [closedTxn, setClosedTxn] = useState<ClosedTransactionSummary[]>([]);
  const [closedTxnState, setClosedTxnState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [receiptTx, setReceiptTx] = useState<ClosedTransactionSummary | null>(null);
  const [roomTxn, setRoomTxn] = useState<{ transactionId: string; token: string; counterparty: string | null; actorRole: 'buyer' | 'seller'; lastEventAt?: string | null; returnTo: Sheet } | null>(null);
// MV1 X03 — le centre liste des événements, chacun avec sa cible.
  const [notifs, setNotifs] = useState<NotificationSummary[]>([]);
  const [notifsState, setNotifsState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [notifsError, setNotifsError] = useState('');
  const [pendingResumeRequestId, setPendingResumeRequestId] = useState<string | null>(null);
  const [homeFocus, setHomeFocus] = useState<'top' | 'historique'>('top');
  const [homeTab, setHomeTab] = useState<'active' | 'history' | 'recovery'>('active');
  const homeHistoriqueRef = useRef<HTMLDivElement | null>(null);
  // Wallet
  const [wallet, setWallet] = useState<WalletOverviewResult | null>(null);
  const [walletState, setWalletState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [walletError, setWalletError] = useState('');
  const [rechargeAmount, setRechargeAmount] = useState('1000');
  const [rechargeState, setRechargeState] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [rechargeError, setRechargeError] = useState('');
  const [rechargeResult, setRechargeResult] = useState<WalletRechargeResult | null>(null);
  // Packs crédits bulk (NW-13i)
  const [bulkPacks, setBulkPacks] = useState<BulkPack[]>([]);
  const [bulkPacksState, setBulkPacksState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [bulkPacksError, setBulkPacksError] = useState('');
  const [packBuyingId, setPackBuyingId] = useState<string | null>(null);
// Recherches enregistrées
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [savedState, setSavedState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [savedError, setSavedError] = useState('');
  const [savedDeletingId, setSavedDeletingId] = useState<string | null>(null);
// Claim
  const [claimResult, setClaimResult] = useState<ClaimDraftResult | null>(null);
  const [claimEvidence, setClaimEvidence] = useState<ClaimEvidenceItem[]>([]);
  const [claimStorage, setClaimStorage] = useState<boolean | null>(null);
  const [claimState, setClaimState] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [claimError, setClaimError] = useState('');
  const [claimUploadProgress, setClaimUploadProgress] = useState(0);
  const [claimUploadState, setClaimUploadState] = useState<'idle' | 'uploading' | 'error'>('idle');
  const [claimUploadError, setClaimUploadError] = useState('');
  const [claimSubmitState, setClaimSubmitState] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [claimSubmitError, setClaimSubmitError] = useState('');
  const [claimActionState, setClaimActionState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [claimActionError, setClaimActionError] = useState('');
// Tile-tap claim (DEC-V2-30): a tap on bare map resolves the OSM reference through one
// user-triggered reverse lookup, then joins the proven claim flow (draft → claim sheet).
  const [tileTap, setTileTap] = useState<TileTapPoint | null>(null);
  const [tileResolveState, setTileResolveState] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle');
  const [tileResolveError, setTileResolveError] = useState('');
  const [tileResolved, setTileResolved] = useState<ResolvedTilePlace | null>(null);
  const [tileName, setTileName] = useState('');
  const [tileClaimState, setTileClaimState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [tileClaimError, setTileClaimError] = useState('');
  // TF-5 — signaler une offre (maquette `signal`) : 3 motifs, texte optionnel.
  const [signalTarget, setSignalTarget] = useState<{ productId: string; productName: string } | null>(null);
  const [signalMotif, setSignalMotif] = useState<OfferReportMotif>('prix_trompeur');
  const [signalDetail, setSignalDetail] = useState('');
  const [signalState, setSignalState] = useState<'idle' | 'sending' | 'sent' | 'duplicate' | 'error'>('idle');
  const [signalError, setSignalError] = useState('');
  // TF-6 — ops terrain (maquette `op-queue/visit/report`) : tournée scopée zone,
  // prise, constat avec preuves bloquantes, transmission ou reprogrammation.
  const [visits, setVisits] = useState<FieldVisit[]>([]);
  const [tourState, setTourState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [tourError, setTourError] = useState('');
  const [selVisitId, setSelVisitId] = useState<string | null>(null);
  // TF-6 — op-side : le dossier dont on montre l'aperçu entité (lecture seule).
  const [opSideVisitId, setOpSideVisitId] = useState<string | null>(null);
  const [visitBusy, setVisitBusy] = useState<string | null>(null);
  const [visitToast, setVisitToast] = useState('');
  // BRANCHES-DELETE — suppression de compte : confirmation en deux temps + message honnête.
  const [deleteArm, setDeleteArm] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [findingLieu, setFindingLieu] = useState(true);
  const [findingActivite, setFindingActivite] = useState('');
  const [findingContact, setFindingContact] = useState(true);
  const [findingReserve, setFindingReserve] = useState('');
  const [findingPhotos, setFindingPhotos] = useState<string[]>([]);
  const [findingPhotoPreviews, setFindingPhotoPreviews] = useState<string[]>([]);
  const [findingUploading, setFindingUploading] = useState(false);
  const [findingPosition, setFindingPosition] = useState<{ latitude: number; longitude: number } | null>(null);
  const [findingLocating, setFindingLocating] = useState(false);
  const [reprogramReason, setReprogramReason] = useState('');
  const [tourFilter, setTourFilter] = useState<'all' | 'a_visiter' | 'en_cours' | 'transmis'>('all');
  const [tourSearch, setTourSearch] = useState('');
  const [desktop, setDesktop] = useState(() => (typeof window !== 'undefined' && (window.matchMedia?.('(min-width:1040px)').matches ?? false)));
  // Le rail gauche n'apparaît que pendant une session « parcours » (results/facility/bulk/compare/flow/claim/seller —
  // exactement la règle du tiroir gauche de la maquette : destination ≠ étape du parcours actuel.

  const journeySheets = useMemo<Set<Sheet>>(() => new Set(['results', 'facility', 'bulk', 'compare', 'flow', 'claim', 'tile-place', 'receipt', 'notifs', 'recovery', 'signal', 'tour', 'op-side', 'seller', 'seller-reply', 'freshness', 'verification', 'menu', 'account', 'home', 'wallet', 'plans', 'saved', 'favorites', 'auth', 'entity', 'room', 'install', 'welcome', 'how-it-works', 'legal', 'demo']), []);
  const isJourney = journeySheets.has(sheet);
  useEffect(() => {
    const mq = window.matchMedia?.('(min-width:1040px)');
    if (!mq) return;
    const apply = () => { setDesktop(mq.matches); document.body.classList.toggle('desktop', mq.matches); };
    apply();
    if (mq.addEventListener) mq.addEventListener('change', apply); else mq.addListener(apply);
    return () => { if (mq.removeEventListener) mq.removeEventListener('change', apply); else mq.removeListener(apply); };
  }, []);
  useEffect(() => { document.body.classList.toggle('desktop', desktop); }, [desktop]);

  // COR-7c: le panier par vendeur survit aux sheets et à un rechargement d'onglet,
  // et est oublié à la fermeture de la session (sessionStorage, pas localStorage).
  useEffect(() => {
    try { window.sessionStorage.setItem(FACILITY_CARTS_STORAGE_KEY, serializeCarts(carts)); } catch { /* storage indisponible */ }
  }, [carts]);

  const loadPublic = useCallback(async (bbox?: [number, number, number, number]) => {
    try {
      const result = await listPublicFacilities(bbox ?? undefined);
      if (result.ok && result.data) {
        setFacilities(result.data);
        setMapState(result.data.length ? 'ready' : 'empty');
        setError('');
        setUsingOfflineCache(false);
        setOfflineSavedAt(null);
        if (result.data.length) saveCachedFacilities(result.data);
        return;
      }
      const cached = loadCachedFacilities();
      if (cached && (!bbox || !isOnline)) {
        setFacilities(cached.data);
        setMapState('ready');
        setError('');
        setUsingOfflineCache(true);
        setOfflineSavedAt(cached.savedAt);
        return;
      }
      setMapState('error');
      setError(result.error?.message ?? 'La découverte publique est temporairement indisponible.');
    } catch {
      const cached = loadCachedFacilities();
      if (cached) {
        setFacilities(cached.data);
        setMapState('ready');
        setError('');
        setUsingOfflineCache(true);
        setOfflineSavedAt(cached.savedAt);
        return;
      }
      setMapState('error');
      setError('La découverte publique est temporairement indisponible.');
    }
  }, [isOnline]);

  useEffect(() => {
    let active = true;
    void loadPublic().catch(() => { if (active) { setMapState('error'); setError('La découverte publique est temporairement indisponible.'); } });
    return () => { active = false; };
  }, [loadPublic]);

  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (!wasOnline && isOnline) {
      void loadPublic(bounds ?? undefined);
    }
  }, [isOnline, bounds, loadPublic]);

  // Viewport-driven discovery: the map explores the corpus window by window. After the
  // initial world load, every settled viewport movement past the significance threshold
  // refetches that window (debounced: one moveend per gesture, not one request per frame).
  // Paused while search results own the pins — a pan must never clobber an explicit query.
  // Old pins stay visible until the new window arrives: no flash, no invented emptiness.
  useEffect(() => {
    if (!isUsableViewportBounds(bounds) || results.length > 0) return;
    if (lastLoadedBoundsRef.current && !viewportMovedSignificantly(lastLoadedBoundsRef.current, bounds)) return;
    if (viewportTimerRef.current) clearTimeout(viewportTimerRef.current);
    const target = bounds;
    viewportTimerRef.current = setTimeout(() => {
      viewportTimerRef.current = null;
      lastLoadedBoundsRef.current = target;
      setViewportLoading(true);
      void loadPublic(target)
        .catch(() => { setError('La découverte publique est temporairement indisponible.'); setMapState('error'); })
        .finally(() => { setViewportLoading(false); });
    }, 750);
    return () => {
      if (viewportTimerRef.current) { clearTimeout(viewportTimerRef.current); viewportTimerRef.current = null; }
    };
  }, [bounds, results.length, loadPublic]);

  // Espace Seller map-first (V-7a(: la donnée vendeur est levée une fois au niveau
  // de l'app — les pins détenus (owner) portent l'anneau Evergreen sur la carte
  // toujours visible,et les strips du workspace reflètent le découpage dédié.

  const loadSellerWorkspace = useCallback(async () => {
    if (sellerWorkspaceState === 'loading') return;
    setSellerWorkspaceState('loading');
    try {
      const token = await getAuthToken();
      if (!token) return;
      const [catalogueResult, queueResult] = await Promise.all([
        getSellerCatalogue({ token }),
        getSellerAvailabilityQueue({ token }).catch(() => null),
      ]);
      if (catalogueResult.ok && catalogueResult.data) setSellerCatalogue(catalogueResult.data);
      if (queueResult?.ok && queueResult.data) setSellerQueue(queueResult.data.requests);
      setSellerWorkspaceState('ready');
    } catch { setSellerWorkspaceState('error'); }
  }, [sellerWorkspaceState]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        // POINT 3 (2026-10-16) — sur mobile, un retour d'arrière-plan ou d'une
        // redirection externe (FedaPay) peut faire échouer le tout premier
        // `getSession()` de façon transitoire. Un échec ponctuel ne veut PAS dire
        // « déconnecté » : sans réessai, l'app redemandait la connexion à un
        // utilisateur dont le cookie de session est pourtant vivant. On réessaie
        // quelques fois avant de conclure — comme pour l'échange de jeton.
        let result = await authClient?.getSession?.();
        for (let attempt = 0; active && !sessionUserFromAuthResult(result) && attempt < 3; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
          result = await authClient?.getSession?.();
        }
      const user = sessionUserFromAuthResult(result);
      if (active && user) {
        setSessionUser(user);
        const token = await getAuthToken();
        if (token) {
          // Kept for the itinerary endpoint, which now needs an identity when the
          // routing provider is billed (RT-D1).
          setAuthToken(token);
          const caps = await getAccountCapabilities({ token });
          if (caps.ok && caps.data) {
            setAccountRoles(caps.data.roles ?? []);
            setOwnedFacilityIds(caps.data.ownedFacilityIds ?? []);
            setAdminTools(Boolean(caps.data.capabilities?.adminTools));
            setOperatorTools(Boolean(caps.data.capabilities?.operatorTools));
            setReviewerTools(Boolean(caps.data.capabilities?.reviewerWorkspace));
            setSellerAvailable(Boolean(caps.data.capabilities?.sellerWorkspace));
            setPhoneDeclared(caps.data.phoneDeclared ?? null);
            if (caps.data.capabilities?.sellerWorkspace) void loadSellerWorkspace();
          }
          void loadFavorites();
          void loadBuyerProStatus();
        }
      }
      } catch { /* session restore */ }
    })();
    return () => { active = false; };
  }, []);

  // Retour d’une recharge FedaPay (callback): on rouvre le Wallet et on ré-affiche le solde à jour.

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('wallet') !== 'recharge') return;
    const approved = params.get('status') === 'approved';
    const txnId = params.get('id');
    if (approved && txnId) {
      setRechargeState('success');
      setRechargeResult({ checkoutUrl: '', amountMinor: Number(params.get('amount') ?? '0'), currency: 'XOF' } as WalletRechargeResult);
    }
    setSheet('wallet');
    void (async () => {
      const token = await getAuthToken();
      if (!token) return;
      const result = await getWalletOverview({ token });
      if (result.ok && result.data) { setWallet(result.data); setWalletState('idle'); }
      const packs = await getBulkPacks({ token });
      if (packs.ok && packs.data) { setBulkPacks(packs.data); setBulkPacksState('idle'); }
      const summary = await getBuyerCreditSummary({ token });
      if (summary.ok && summary.data) setBulkCreditSummary(summary.data);
    })();
    window.history.replaceState(null, '', window.location.pathname);
    // BRANCH-4 — au retour du paiement externe, la page du fournisseur occupe une entrée
    // d'historique. On saute en arrière exactement les entrées ajoutées depuis le départ,
    // sinon le prochain geste retour (swipe gauche / bouton Android) ramènerait l'utilisateur
    // sur FedaPay — une boucle dont il ne sort qu'en annulant à nouveau.
    let skip = 0;
    try {
      const before = Number(window.sessionStorage.getItem(EXT_REDIRECT_KEY) ?? '0');
      skip = before > 0 ? window.history.length - before : 0;
      window.sessionStorage.removeItem(EXT_REDIRECT_KEY);
    } catch { skip = 0; }
    if (shouldSkipExternalRedirect(skip)) {
      skipActiveRef.current = true;
      skipPopsRef.current = skip;
      skipFinalizedRef.current = false;
      ignoreNextPop.current = false;
      window.history.go(-skip);
      // Repli si le navigateur ne livre pas autant de popstate que d'entrées sautées.
      window.setTimeout(() => finalizeSkipRef.current(), 600);
    }
  }, []);

  const runSearch = useCallback(async (raw: string, opts?: SearchOptions) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    lastSearchRef.current = { query: trimmed, level: 'offer' };
    setSearchCommitted({ query: trimmed, level: 'offer' });
    setSearchedTerm(trimmed);
    // Nouvelle recherche = nouvelle cinématique : l'acheteur n'a encore rien ouvert.
    openedDuringRevealRef.current = false;
    setResultsLoading(true);
    setSheet('none');
    try {
      const result = await listPublicFacilities(bounds ?? undefined, trimmed, opts);
      if (result.ok && result.data) {
        setResults(result.data);
        setFacilities(result.data);
        setUsingOfflineCache(false);
        setOfflineSavedAt(null);
        if (result.data.length) saveCachedSearch(trimmed, result.data);
        setResultsLoading(false);
        setRevealKey(`v13-${Date.now()}`);
        setRevealPending(true);
      } else {
        const cachedSearch = !isOnline ? loadCachedSearch() : null;
        if (cachedSearch && cachedSearch.data.results.length) {
          setResults(cachedSearch.data.results);
          setFacilities(cachedSearch.data.results);
          setUsingOfflineCache(true);
          setOfflineSavedAt(cachedSearch.savedAt);
          setError('');
          setResultsLoading(false);
          setSheet('results');
          return;
        }
        setResultsLoading(false);
        setError(result.error?.message ?? 'Recherche indisponible.');
        setSheet('results');
      }
    } catch (caught) {
      const cachedSearch = loadCachedSearch();
      if (cachedSearch && cachedSearch.data.results.length) {
        setResults(cachedSearch.data.results);
        setFacilities(cachedSearch.data.results);
        setUsingOfflineCache(true);
        setOfflineSavedAt(cachedSearch.savedAt);
        setError('');
        setResultsLoading(false);
        setSheet('results');
        return;
      }
      setResultsLoading(false);
      setError(caught instanceof Error ? caught.message : 'Recherche indisponible.');
      setSheet('results');
    }
  }, [bounds, isOnline]);

  const handleRevealStateChange = useCallback((active: boolean) => {
    setRevealActive(active);
    if (!active) setRevealPending(false);
    // La fin de la cinématique ne force les résultats QUE si l'acheteur n'a pas déjà
    // ouvert une fiche pendant le vol (sinon sa propre action est annulée sous ses yeux).
    if (!active && !openedDuringRevealRef.current && (sheet === 'none' || sheet === 'results')) setSheet('results');
  }, [sheet]);

  // BRANCH-1 — retirer une feuille mobile d'un geste (tirer sa poignée vers le bas).
  // Le geste produit le MÊME effet que le bouton de fermeture de la feuille (une seule table
  // de vérité, `sheetDismissTarget`), sinon deux sorties mèneraient à deux endroits.
  const handleSheetDismiss = useCallback((): boolean => {
    const target = sheetDismissTarget(sheet);
    if (!target) return false;
    if (target === 'facility') { setSheet('facility'); return true; }
    if (target === 'seller') { setSheet('seller'); return true; }
    if (target === 'home') { setSheet('home'); return true; }
    if (target === 'menu') { setSheet('menu'); return true; }
    setSelectedId(null);
    setSheet('none');
    return true;
  }, [sheet]);
  const sheetDrag = useSheetDrag(() => { handleSheetDismiss(); });

  // BRANCH-2 — mémoire de surface : à la réouverture d'Omni, revenir au MÊME endroit.
  // On persiste une surface (rôle + feuille + lieu + visite), jamais une donnée volatile.
  // `restoringRef` empêche l'effet de persistance d'écraser la sauvegarde pendant la
  // restauration initiale (sinon on écrirait `none` avant d'avoir relu).
  const restoringRef = useRef(true);
  useEffect(() => {
    if (restoringRef.current) return;
    try {
      const surface: NavSurfaceState = {
        role,
        sheet,
        selectedId,
        selVisitId,
        // GR-2 — la recherche en cours voyage avec la surface : au retour sur `results`,
        // on la REJOUE au lieu d'afficher une feuille vide.
        searchQuery: sheet === 'results' ? searchCommitted.query || undefined : undefined,
        searchLevel: searchCommitted.level,
        // GR-2 — la Room en cours voyage avec la surface : recharger au milieu d'une
        // transaction ne doit pas ramener sur la carte nue.
        roomTransactionId: sheet === 'room' ? roomTxn?.transactionId : undefined,
      };
      window.localStorage.setItem(NAV_STATE_STORAGE_KEY, serializeNavState(surface));
    } catch { /* stockage indisponible */ }
  }, [role, sheet, selectedId, selVisitId, searchCommitted, roomTxn]);

  // BRANCH-2 — restaurer la surface au premier montage (avant que la persistance n'écrive).
  useEffect(() => {
    let restored: NavSurfaceState | null = null;
    try { restored = parseNavState(window.localStorage.getItem(NAV_STATE_STORAGE_KEY)); } catch { restored = null; }
    if (restored) {
      const validRoles = ['buyer', 'seller', 'admin', 'operator'];
      setRole(validRoles.includes(restored.role) ? (restored.role as Role) : 'buyer');
      if (restored.selVisitId) setSelVisitId(restored.selVisitId);
      if (restored.selectedId) {
        void handlePinSelect({ id: restored.selectedId });
      } else if (restored.sheet === 'room' && restored.roomTransactionId) {
        // GR-2 — la Room se rouvre sur SA transaction : le rôle est RELU cote serveur
        // (`getTransaction` renvoie `actorRole`), jamais suppose : un vendeur reprend sa vente.
        void resumeTransaction({ transactionId: restored.roomTransactionId });
      } else if (restored.sheet === 'results' && restored.searchQuery) {
        // GR-2 — on REJOUE la recherche : la feuille se rouvre avec ses vrais résultats,
        // jamais vide. (Le niveau S-11 est respecté : entité ou offre.)
        setSearchLevel(restored.searchLevel === 'entity' ? 'entity' : 'offer');
        if (restored.searchLevel === 'entity') void runEntitySearch(restored.searchQuery);
        else void runSearch(restored.searchQuery, currentSearchOptions());
      } else if (restored.sheet !== 'none') {
        setSheet(restored.sheet as Sheet);
      }
    }
    restoringRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // BRANCH-3 — le geste « retour » (swipe gauche / bouton Android) ne ferme pas Omni :
  // tant qu'une surface est ouverte, une entrée sentinelle est empilée ; un retour la
  // consomme et ferme la surface du dessus (même table de vérité que le bouton fermer).
  const surfaceOpen = shouldInterceptBack(sheet, role, selectedId !== null);

  // Empile la sentinelle dès qu'une surface s'ouvre ; la retire si la surface est fermée
  // par un MOYEN NON-NAVIGATEUR (bouton, X, sélection) — `ignoreNextPop` évite que ce
  // `back()` de nettoyage soit relu comme une intention de l'utilisateur. Pendant un saut
  // d'historique BRANCH-4, on ne touche pas à la pile (sinon on perturberait le `go(-n)`).
  useEffect(() => {
    if (skipActiveRef.current) return;
    if (surfaceOpen && !backGuardPushed.current) {
      window.history.pushState({ omniBackGuard: true }, '', window.location.pathname);
      backGuardPushed.current = true;
    } else if (!surfaceOpen && backGuardPushed.current) {
      backGuardPushed.current = false;
      if (window.history.state?.omniBackGuard) { ignoreNextPop.current = true; window.history.back(); }
    }
  }, [surfaceOpen]);

  // BRANCH-4 — départ vers le paiement externe (FedaPay) : on note la longueur d'historique
  // d'Omni AVANT de quitter. Au retour, `history.length - cette valeur` donne le nombre exact
  // d'entrées externes à sauter pour que le prochain geste retour ne rameène pas sur FedaPay.
  const goToCheckout = useCallback((url: string) => {
    try { window.sessionStorage.setItem(EXT_REDIRECT_KEY, String(window.history.length)); } catch { /* stockage indisponible */ }
    window.location.assign(url);
  }, []);

  // BRANCH-4 — fin du saut d'historique : on rétablit la garde retour et on ré-empile une
  // sentinelle pour que le prochain geste ferme la feuille ouverte (jamais ne quitte Omni).
  const finalizeSkipRef = useRef(() => {});
  finalizeSkipRef.current = () => {
    if (skipFinalizedRef.current) return;
    skipFinalizedRef.current = true;
    skipActiveRef.current = false;
    skipPopsRef.current = 0;
    if (surfaceOpen && !backGuardPushed.current) {
      window.history.pushState({ omniBackGuard: true }, '', window.location.pathname);
      backGuardPushed.current = true;
    }
  };

  useEffect(() => {
    const onPop = () => {
      // BRANCH-4 — pendant le saut qui ignore la page FedaPay, on avale exactement les
      // popstate intermédiaires ; ils ne sont pas des intentions de l'utilisateur.
      if (skipActiveRef.current) {
        ignoreNextPop.current = false;
        skipPopsRef.current -= 1;
        if (skipPopsRef.current <= 0) finalizeSkipRef.current();
        return;
      }
      if (ignoreNextPop.current) { ignoreNextPop.current = false; return; }
      const outcome = backDestination(sheet, role, selectedId !== null);
      if (outcome.exit) { backGuardPushed.current = false; return; }
      if (outcome.clearSelection) setSelectedId(null);
      setRole(outcome.role as Role);
      setSheet(outcome.sheet as Sheet);
      if (outcome.stillOpen) {
        window.history.pushState({ omniBackGuard: true }, '', window.location.pathname);
        backGuardPushed.current = true;
      } else {
        backGuardPushed.current = false;
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, role, selectedId]);

  const handleResultsScroll = useCallback(() => {
    if (resultsScrollFrame.current !== null) return;
    resultsScrollFrame.current = window.requestAnimationFrame(() => {
      resultsScrollFrame.current = null;
      const grid = document.getElementById('hgrid');
      if (!grid || revealActive) return;
      const cards = Array.from(grid.querySelectorAll<HTMLElement>('[data-fid]'));
      if (!cards.length) return;
      const isHorizontal = grid.scrollWidth > grid.clientWidth + 4 && window.innerWidth < 1040;
      let best: HTMLElement | null = null;
      let bestGap = Infinity;
      if (isHorizontal) {
        const gridRect = grid.getBoundingClientRect();
        const centerX = gridRect.left + gridRect.width * 0.5;
        for (const card of cards) {
          const cardRect = card.getBoundingClientRect();
          const gap = Math.abs(cardRect.left + cardRect.width * 0.5 - centerX);
          if (gap < bestGap) { bestGap = gap; best = card; }
        }
      } else {
        const sheetEl = grid.closest('.sheet') ?? grid;
        const rect = sheetEl.getBoundingClientRect();
        const centerY = rect.top + rect.height * 0.42;
        for (const card of cards) {
          const cardRect = card.getBoundingClientRect();
          const gap = Math.abs(cardRect.top + cardRect.height * 0.5 - centerY);
          if (gap < bestGap) { bestGap = gap; best = card; }
        }
      }
      if (!best) return;
      const fid = best.dataset.fid ?? null;
      if (fid && resultsFollowId !== fid) {
        setResultsFollowId(fid);
        const facility = results.find((f) => f.id === fid);
        if (facility) {
          resultsFollowKeyCounter.current = resultsFollowKeyCounter.current + 1;
          setFollowTarget({ latitude: facility.latitude, longitude: facility.longitude, key: `follow-${fid}-${resultsFollowKeyCounter.current}` });
        }
      }
    });
  }, [revealActive, results, resultsFollowId]);

  useEffect(() => () => {
    if (resultsScrollFrame.current !== null) window.cancelAnimationFrame(resultsScrollFrame.current);
  }, []);

  // Garantie d'affichage : les résultats s'ouvrent au plus tard 5,5 s après la recherche,
  // même si le style de carte n'est jamais prêt (la cinématique est un bonus, jamais un blocage).
  useEffect(() => {
    if (!revealPending) return;
    const t = window.setTimeout(() => {
      setRevealPending(false);
      setRevealActive(false);
      if (!openedDuringRevealRef.current) setSheet(sheet === 'none' ? 'results' : sheet);
    }, 5500);
    return () => window.clearTimeout(t);
  }, [revealPending, sheet]);

  const handlePinSelect = useCallback(async (facility: Pick<PublicFacility, 'id'>) => {
    // Un choix EXPLICITE de l'acheteur prend la main sur toute cinématique en cours :
    // on note qu'il a ouvert une fiche pendant la révélation pour que sa fin ne le
    // ramène pas aux résultats (bug « le clic ne fait rien » sur poste lent).
    openedDuringRevealRef.current = true;
    const cachedDetail = peekCachedFacility(facility.id);
    setSelectedId(facility.id);
    setSelectedFacility(cachedDetail ?? null);
    // Défilement contextuel bidirectionnel (v1.3 §4.4): un tap marker pendant
    // une session résultats fait aussi défiler la grille vers la carte correspondante.

    const grid = document.getElementById('hgrid');
    grid?.querySelector<HTMLElement>(`[data-fid="${facility.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth', inline: 'nearest' });
    setSharedListings(null);
    setSharedReclaimNote('');
    setSharedReclaimMsg(null);
    setFacilityLoading(!cachedDetail);
    setSheet('facility');
    try {
      const detail = await getFacilityDetail(facility.id);
      const resolved = detail.ok && detail.data ? detail.data : cachedDetail ?? null;
      setSelectedFacility(resolved);
      if (resolved) {
        setCarts((current) => {
          const cleaned = pruneCart(current, facility.id, resolved.products.map((p) => p.id));
          const matchedId = highlightSearchedProduct(resolved.products, searchedTermRef.current);
          if (matchedId && cartProductsFor(cleaned, facility.id).length === 0) {
            return toggleCartProduct(cleaned, facility.id, matchedId);
          }
          return cleaned;
        });
        void getSharedAssetListings(facility.id)
          .then((res) => { if (res.ok && res.data && res.data.listings.length > 0) setSharedListings(res.data.listings); })
          .catch(() => { /* best effort */ });
      }
    } catch {
      if (!cachedDetail) setSelectedFacility(null);
    } finally {
      setFacilityLoading(false);
    }
  }, []);

  const handleQrDetected = useCallback(async (facilityId: string) => {
    if (!parseFacilityIdFromQr(facilityId)) { setQrError('QR non reconnu. Visez le QR public d’une facilité.'); return; }
    const found = facilities.find((item) => item.id === facilityId) ?? null;
    if (found) { setSheet('qr'); await handlePinSelect(found); return; }
    const result = await listPublicFacilities(undefined, undefined, { category: '' });
    const detail = (result.ok ? (result.data ?? []) : []).find((item) => item.id === facilityId) ?? null;
    if (!detail) { setQrError('Facilité introuvable dans cette zone : QR inconnu.'); setSheet('qr'); return; }
    setSheet('qr'); await handlePinSelect(detail);
  }, [facilities, handlePinSelect]);

  // Heartwood : une action gardée doit dire QUI elle est, pour être REPRISE après connexion.
  // Sans `resume`, l'acheteur retombait sur le menu et devait tout recommencer.
  const requireAuth = useCallback(async (resume?: PendingAction): Promise<string | null> => {
    try {
      const token = await getAuthToken();
      if (token) return token;
      // POINT 3 (2026-10-16) : ne JAMAIS redemander la connexion à quelqu'un dont la
      // session est ouverte. `sessionUser` est la vérité du client : si elle existe, un
      // token momentanément indisponible est un incident transitoire, pas une déconnexion.
      // Avant ce garde, taper « Mes demandes » / l'historique rouvrait l'écran d'auth à
      // répétition sur un utilisateur pourtant connecté.
      if (sessionUser) return null;
      if (resume) setPendingAction(resume); setAuthMode('signin'); setSheet('auth'); return null;
    } catch { if (sessionUser) return null; if (resume) setPendingAction(resume); setAuthMode('signin'); setSheet('auth'); return null; }
  }, [sessionUser]);

  const gateRequest = useCallback((action: PendingAction): boolean => {
    if (sessionUser) return true;
    setPendingAction(action);
    setAuthMode('signin');
    setSheet('auth');
    return false;
  }, [sessionUser]);

  const openBulk = useCallback(async () => {
    setSheet('bulk');
    setBulkOrigin('search');
    setBulkSending(false);
    setBulkResults(null);
    setBulkErrors(null);
    setBulkRayon(null);
    setBulkFacilities(results.length > 0 ? results : null);
    if (results.length === 0) { setBulkErrors('Aucune facilité en résultat. Lancez d\'abord une recherche.'); return; }
    setBulkLoading(true);
    const token = await requireAuth({ kind: 'bulk', returnTo: 'bulk' });
    if (!token) { setBulkLoading(false); return; }
    try {
      setBulkSelection(Object.fromEntries(results.map((facility) => [facility.id, true])));
      if (token) {
        const summary = await getBuyerCreditSummary({ token });
        if (summary.ok && summary.data) setBulkCreditSummary(summary.data);
      }
      await Promise.all(results.map(async (facility) => {
        const detail = bulkDetails[facility.id] ?? (await getFacilityDetail(facility.id)).data ?? null;
        setBulkDetails((current) => ({ ...current, [facility.id]: detail }));
      }));
    } catch { /* per-facility detail errors handled per row */ }
    setBulkLoading(false);
  }, [results, bulkDetails]);

  const sendBulk = useCallback(async () => {
    const token = await requireAuth();
    if (!token || bulkSending) return;
    if (bulkCost.count === 0) { setBulkErrors('Sélectionnez au moins une facilité pour le bulk.'); return; }
    if (bulkCost.count < 2) { setBulkErrors('Un bulk compare un besoin chez au moins 2 facilités. Une seule passe en vérification manuelle gratuite.'); return; }
    const productRef = bulkCost.targets
      .map((facility) => bulkDetails[facility.id]?.products)
      .filter((products): products is NonNullable<typeof products> => Boolean(products && products.length > 0))
      .flat()
      .sort((a, b) => (b.stockLoueOmni ?? 0) - (a.stockLoueOmni ?? 0))[0];
    if (!productRef) { setBulkErrors('Aucun produit de référence publié dans les facilités sélectionnées.'); return; }
    setBulkSending(true); setBulkErrors(null);
    try {
      const result = await requestBulkAvailability({
        productId: productRef.id,
        facilityIds: bulkCost.targets.map((facility) => facility.id),
        quantity: 1,
        budgetMode: 'unlimited',
        budgetMinor: null,
        deliveryMode: 'retrait',
        note: null,
        token,
        idempotencyKey: 'bulk-' + token.slice(0, 8) + '-' + crypto.randomUUID(),
      });
      if (!result.ok || !result.data) {
        setBulkErrors(result.error?.message ?? 'La demande bulk a échoué.');
        setBulkSending(false);
        return;
      }
      const requestId = result.data.requestId;
      type BulkRowStatus = 'submitted' | 'available' | 'partial' | 'unavailable' | 'expired' | 'error';
      const rows: Array<{ facilityId: string; facilityName: string; productId: string; productName: string; status: BulkRowStatus; quantityAvailable: number | null; observedAt: string | null }> = (bulkFacilities ?? []).filter((facility) => bulkCost.targets.some((t) => t.id === facility.id)).map((facility) => ({
        facilityId: facility.id, facilityName: facility.name, productId: productRef.id, productName: productRef.name, status: 'submitted', quantityAvailable: null, observedAt: null,
      }));
      for (let attempt = 0; attempt < 4; attempt++) {
        await new Promise((resolve) => window.setTimeout(resolve, 3000));
        const res = await getAvailabilityResponses({ requestId, token });
        if (res.ok && res.data && res.data.responses.length > 0) {
          const byFacility = new Map(res.data.responses.map((r) => [r.facilityId, r]));
          for (const row of rows) {
            const r = byFacility.get(row.facilityId);
            if (r) {
              row.status = r.status === 'available' ? 'available' : r.status === 'partial' ? 'partial' : r.status === 'unavailable' ? 'unavailable' : 'expired';
              row.quantityAvailable = r.quantityAvailable ?? null;
              row.observedAt = r.observedAt ?? null;
            }
          }
        }
      }
      setBulkResults(rows);
    } catch {
      setBulkErrors('La demande bulk a échoué sur le réseau.');
    } finally {
      setBulkSending(false);
      const summary = await getBuyerCreditSummary({ token });
      if (summary.ok && summary.data) setBulkCreditSummary(summary.data);
    }
  }, [bulkCost, bulkFacilities, bulkDetails, bulkSending]);

  const openCompare = useCallback(async () => {
    setSheet('compare');
    const facilities = compareResults.length > 0 ? compareResults : results;
    setCompareResults(facilities);
    if (facilities.length === 0) return;
    const token = await requireAuth({ kind: 'compare', returnTo: 'compare' });
    if (!token) return;
    if (!buyerProStatus) {
      const status = await getBuyerProStatus({ token });
      if (status.ok && status.data) setBuyerProStatus(status.data);
    }
    const quota = compareQuotaFor(buyerProStatus?.plan);
    if (facilities.length > quota) {
      setCompareResults(facilities.slice(0, quota));
      setCompareBlocked(facilities.length - quota);
    } else {
      setCompareBlocked(0);
    }
    await Promise.all(facilities.slice(0, quota).map(async (facility) => {
      const detail = bulkDetails[facility.id] ?? (await getFacilityDetail(facility.id)).data ?? null;
      setBulkDetails((current) => ({ ...current, [facility.id]: detail }));
    }));
  }, [compareResults, results, bulkDetails, buyerProStatus]);

  const openHome = useCallback(async (focus: 'top' | 'historique' = 'top') => {
    // « Mon espace » est l'espace ACHETEUR. Un vendeur qui arrive ici (reprise, reçu,
    // geste de fermeture) doit voir SON espace, pas les demandes d'un acheteur.
    if (role === 'seller') { setSheet('seller'); if (sessionUser) void loadSellerWorkspace(); return; }
    const token = await requireAuth({ kind: 'home', returnTo: 'home' });
    if (!token) {
      // POINT 3 (2026-10-16) — si la session est ouverte mais que le jeton reste
      // indisponible, on n'ouvre PAS l'écran d'auth (ce serait la boucle) et on ne
      // laisse pas non plus un tap mort : on ouvre l'espace avec un état d'erreur
      // honnête, que « Réessayer » recharge.
      if (sessionUser) { setHomeFocus(focus); setHomeTab(focus === 'historique' ? 'history' : 'active'); setSheet('home'); setBuyerRequestsState('error'); setBuyerRequestsError('Vos demandes ne peuvent pas être chargées pour le moment. Réessayez.'); }
      return;
    }
    setHomeFocus(focus);
    setHomeTab(focus === 'historique' ? 'history' : 'active');
    setSheet('home'); setBuyerRequestsState('loading'); setBuyerRequestsError('');
    setOpenTxnState('loading');
    void listOpenTransactions({ token }).then((res) => {
      if (res.ok && res.data) { setOpenTxn(res.data.transactions ?? []); setOpenTxnState('idle'); }
      else setOpenTxnState('error');
    }).catch(() => setOpenTxnState('error'));
    setClosedTxnState('loading');
    void listClosedTransactions({ token }).then((res) => {
      if (res.ok && res.data) { setClosedTxn(res.data.transactions ?? []); setClosedTxnState('idle'); }
      else setClosedTxnState('error');
    }).catch(() => setClosedTxnState('error'));
    try {
      const result = await getBuyerAvailabilityRequests({ token });
      if (result.ok && result.data) {
        setBuyerRequests(result.data.requests ?? []);
        setBuyerRequestsState('idle');
      } else {
        setBuyerRequestsState('error');
        setBuyerRequestsError(result.error?.message ?? 'Vos demandes ne peuvent pas être chargées pour le moment.');
      }
    } catch (caught) {
      setBuyerRequestsState('error');
      setBuyerRequestsError(caught instanceof Error ? caught.message : 'Vos demandes ne peuvent pas être chargées pour le moment.');
    }
  }, [requireAuth, role, sessionUser, loadSellerWorkspace]);

  // X3 — ouvrir la Room dédiée d'une transaction (S-27) : suivi + chat complet + actions.
  // Réutilise le token de session et la ligne de liste ; aucune lecture neuve.
  const openRoom = useCallback(async (transaction: { transactionId: string; facilityName?: string | null; productName?: string | null; actorRole: 'buyer' | 'seller'; lastEventAt?: string | null }) => {
    // GR-2 (suite) — la Room RETIENT sa transaction si la session n'est pas prete : sans
    // cela, un rechargement a froid renvoyait sur l'accueil et la transaction etait perdue
    // (meme classe que AUTH-RESUME). La cible de reprise est la Room, jamais `home`.
    const token = await requireAuth({ kind: 'room', returnTo: 'room', transactionId: transaction.transactionId });
    if (!token) return;
    setRoomTxn({
      transactionId: transaction.transactionId,
      token,
      counterparty: transaction.facilityName ?? transaction.productName ?? null,
      actorRole: transaction.actorRole,
      lastEventAt: transaction.lastEventAt ?? null,
      returnTo: transaction.actorRole === 'seller' ? 'seller' : 'home',
    });
    setSheet('room');
  }, [requireAuth]);

  // FF-2 — reprendre une transaction en cours. POINT 3 (2026-10-16) : la reprise ouvre
  // désormais la ROOM, seule surface transactionnelle, au lieu du suivi court du flux
  // (qui ne portait que 4 messages et dupliquait la Room). Le rôle est LU dans le
  // snapshot (acheteur OU vendeur), jamais supposé — un vendeur reprend sa vente.
  const resumeTransaction = useCallback(async (transaction: { transactionId: string; facilityName?: string | null; productName?: string | null; lastEventAt?: string | null }) => {
    const token = await requireAuth({ kind: 'room', returnTo: 'room', transactionId: transaction.transactionId });
    if (!token) return;
    const result = await getTransaction({ transactionId: transaction.transactionId, token });
    if (!result.ok || !result.data) {
      setBuyerRequestsError(result.error?.message ?? 'Cette transaction ne peut pas être reprise pour le moment.');
      return;
    }
    await openRoom({
      transactionId: transaction.transactionId,
      facilityName: result.data.sellerFacilityName ?? transaction.facilityName ?? null,
      productName: transaction.productName ?? null,
      actorRole: result.data.actorRole,
      lastEventAt: transaction.lastEventAt ?? null,
    });
  }, [requireAuth, openRoom]);

  // BRANCHES — « Historique des transactions » ouvre Mon espace déjà positionné sur la
  // section « Terminées » (le titre ne ment pas sur la destination), au lieu de répéter
  // exactement la même vue que « Mes demandes ».
  useEffect(() => {
    if (sheet !== 'home' || homeFocus !== 'historique') return;
    const id = window.setTimeout(() => homeHistoriqueRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
    return () => window.clearTimeout(id);
  }, [sheet, homeFocus, closedTxnState]);

  // BRANCHES — reprendre une DEMANDE DE DISPONIBILITÉ : « Revoir » depuis Mes demandes
  // rouvre le suivi de cette demande (attente de réponse ou résultat), jamais la fiche de
  // l'entité. Même lecture que le flux (getAvailabilityResponses via BuyerFlowV13).
  const resumeAvailabilityRequest = useCallback((request: { requestId: string; facilityId: string; facilityName: string; productId: string; productName: string }) => {
    setFlowFacility({ id: request.facilityId, name: request.facilityName });
    setFlowProduct({ id: request.productId, name: request.productName });
    setPendingResumeRequestId(request.requestId);
    setSheet('flow');
  }, []);

  // POINT 1 (2026-10-16) : ouvrir le SUIVI d'une demande de disponibilité à partir de son
  // identifiant, sans supposer qui est l'utilisateur. Extrait du traitement du deep-link
  // pour servir AUSSI la reprise après connexion — une seule définition, il ne peut pas
  // diverger. L'acheteur retrouve sa demande ; sinon (c'est le vendeur) sa file l'attend.
  const openRequestTracking = useCallback(async (requestId: string) => {
    const token = await getAuthToken();
    if (!token) { void openNotifs(); return; }
    const list = await getBuyerAvailabilityRequests({ token });
    const request = list.ok ? list.data?.requests?.find((r) => r.id === requestId) : null;
    if (request) {
      resumeAvailabilityRequest({ requestId: request.id, facilityId: request.facilityId, facilityName: request.facilityName, productId: request.productId, productName: request.productName });
      return;
    }
    setRole('seller'); setSheet('seller'); void loadSellerWorkspace();
  }, [resumeAvailabilityRequest, loadSellerWorkspace]);

  // TF-8 recovery (maquette `recovery`) : après une panne, rien n'est perdu —
  // panier (session), dernière recherche commise, transactions reprenables.
  // Lecture seule d'états existants : aucune persistance neuve, aucun appel neuf
  // sauf le rafraîchissement des transactions (même appel que l'accueil).
  const openRecovery = useCallback(async () => {
    const token = await requireAuth({ kind: 'recovery', returnTo: 'recovery' });
    if (!token) return;
    setSheet('recovery');
    setOpenTxnState('loading');
    try {
      const res = await listOpenTransactions({ token });
      if (res.ok && res.data) { setOpenTxn(res.data.transactions ?? []); setOpenTxnState('idle'); }
      else setOpenTxnState('error');
    } catch {
      setOpenTxnState('error');
    }
  }, [requireAuth]);

  const openNotifs = useCallback(async () => {
    const token = await requireAuth({ kind: 'notifs', returnTo: 'notifs' });
    if (!token) return;
    setSheet('notifs'); setNotifsState('loading'); setNotifsError('');
    try {
      const result = await getNotificationInbox({ token });
      if (result.ok && result.data) { setNotifs(result.data.notifications ?? []); setNotifsState('idle'); }
      else { setNotifsState('error'); setNotifsError(result.error?.message ?? 'Vos notifications ne peuvent pas être chargées pour le moment.'); }
    } catch (caught) {
      setNotifsState('error');
      setNotifsError(caught instanceof Error ? caught.message : 'Vos notifications ne peuvent pas être chargées pour le moment.');
    }
  }, [requireAuth]);

  // Partager Omni (menu + welcome) : URL + nom, zéro PII. `navigator.share`
  // quand dispo (mobile), sinon presse-papiers, sinon le lien affiché à copier.
  // Renvoie le message à afficher, ou null quand le partage système prend le relais.
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const shareOmni = useCallback(async (): Promise<string | null> => {
    const url = window.location.origin;
    const text = 'Omni, voir avant de bouger : trouvez où quelque chose existe près de vous.';
    try {
      const nav = window.navigator as Navigator & { share?: (data: { title: string; text: string; url: string }) => Promise<void> };
      if (typeof nav.share === 'function') {
        await nav.share({ title: 'Omni', text, url });
        return null;
      }
    } catch {
      /* refus/annulation : on bascule presse-papiers ci-dessous */
    }
    try {
      await window.navigator.clipboard.writeText(url);
      return 'Lien copié ! Partagez-le autour de vous.';
    } catch {
      return `Copiez ce lien : ${url}`;
    }
  }, []);

  // Tap d’une notification Web Push (?notifs=1) : ouvrir la feuille de l'ÉVÉNEMENT
  // (NR-8), jamais recharger l’app sur la carte ni atterrir sur une Inbox générique.
  // `txn` → la Room de cette transaction ; `request` → le suivi de la demande.
  // Sans ces paramètres, on retombe sur le centre de notifications.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('notifs') !== '1') return;
    const txn = params.get('txn');
    const requestId = params.get('request');
    const searchQuery = params.get('search');
    window.history.replaceState(null, '', window.location.pathname);
    // POINT 1 (2026-10-16) : si la session n'est pas encore là, on RETIENT la cible au
    // lieu de la perdre. Avant ce garde, les paramètres étaient effacés puis `sessionUser`
    // était nul → l'utilisateur se connectait et retombait sur une surface générique,
    // jamais sur la transaction qui l'avait alerté. Le geste est repris après connexion.
    if (!sessionUser) {
      if (txn) setPendingAction({ kind: 'room', returnTo: 'room', transactionId: txn });
      else if (requestId) setPendingAction({ kind: 'request', returnTo: 'request', requestId });
      else if (searchQuery) setPendingAction({ kind: 'search', returnTo: 'search', query: searchQuery, level: 'offer' });
      else setPendingAction({ kind: 'notifs', returnTo: 'notifs' });
      return;
    }
    if (txn) {
      // L'événement porteur d'une transaction est destiné au VENDEUR (intention) comme
      // à l'acheteur (tour de transaction). On ouvre la Room avec le rôle actif : le
      // vendeur y valide, l'acheteur y suit — la Room est symétrique (S-27).
      void openRoom({ transactionId: txn, actorRole: role === 'seller' ? 'seller' : 'buyer' });
      return;
    }
    if (requestId) {
      void openRequestTracking(requestId);
      return;
    }
    if (searchQuery) {
      // NR-10 — l'alerte ouvre la recherche de la requête enregistrée : l'acheteur voit
      // l'offre qui correspond, jamais un écran vide.
      setQuery(searchQuery);
      void runSearch(searchQuery, currentSearchOptions());
      return;
    }
    void openNotifs();
  }, [sessionUser, openNotifs, openRoom, openRequestTracking, role, loadSellerWorkspace]);

  const openNotification = useCallback(async (notification: NotificationSummary, target: NotificationTarget) => {
    // POINT 1 (2026-10-16) — même règle que le deep-link : si la session n'est pas
    // encore là, on RETIENT la cible (Room / suivi de demande / file vendeur) au lieu
    // de l'échouer. La reprise rejoue le geste exact après connexion.
    const resume: PendingAction | undefined = target.kind === 'room' || target.kind === 'flow'
      ? { kind: 'room', returnTo: 'room', transactionId: target.transactionId }
      : target.kind === 'availability-response'
        ? { kind: 'request', returnTo: 'request', requestId: target.requestId }
        : target.kind === 'seller-queue'
          ? { kind: 'seller-entry', returnTo: 'seller-entry' }
          : target.kind === 'search'
            ? { kind: 'search', returnTo: 'search', query: target.query, level: target.level }
            : undefined;
    const token = await requireAuth(resume);
    if (!token) return;
    // Retour visuel immédiat : la ligne passe en « lue » AU TAP, le serveur rattrape
    // en tâche de fond (best-effort). Naviguer n'attend plus l'aller-retour réseau.
    setNotifs((current) => current.map((item) => item.id === notification.id && item.seenAt === null ? { ...item, seenAt: new Date().toISOString() } : item));
    void markNotificationSeen({ notificationId: notification.id, token }).catch(() => { /* best-effort */ });
    try {
      if (target.kind === 'flow') {
        await resumeTransaction({ transactionId: target.transactionId });
      } else if (target.kind === 'room') {
        // NR-4 / S-27 — l'intention d'achat ouvre la Room de cette transaction.
        // Le rôle est déduit du fait : l'événement ne va qu'au VENDEUR (le producteur
        // cible `seller_account_id`), donc on ouvre la Room en tant que vendeur et on
        // bascule l'espace vendeur — sinon la Room s'ouvrirait avec le mauvais rôle.
        setRole('seller');
        await openRoom({ transactionId: target.transactionId, actorRole: 'seller' });
      } else if (target.kind === 'availability-response') {
        // BRANCHES-NOTIF-1 : la réponse du vendeur rouvre le SUIVI de la demande
        // (même lecture que le flux : getAvailabilityResponses via BuyerFlowV13).
        const list = await getBuyerAvailabilityRequests({ token });
        const request = list.ok ? list.data?.requests?.find((r) => r.id === target.requestId) : null;
        if (!request) { setNotifsError('Cette demande n’est plus disponible pour ce compte.'); return; }
        resumeAvailabilityRequest({ requestId: request.id, facilityId: request.facilityId, facilityName: request.facilityName, productId: request.productId, productName: request.productName });
      } else if (target.kind === 'claim-request') {
        const request = await getClaimRequest({ requestId: target.requestId, token });
        if (!request.ok || !request.data) { setNotifsError('Cette demande n’est plus disponible pour ce compte.'); return; }
        const detail = await getFacilityDetail(request.data.facilityId);
        if (!detail.ok || !detail.data) { setNotifsError('Cette facilité n’est plus disponible.'); return; }
        setSelectedFacility(detail.data); setSelectedId(detail.data.id); setSheet('facility');
      } else if (target.kind === 'seller') {
        setSheet('seller');
      } else if (target.kind === 'seller-queue') {
        // BRANCHES-NOTIF-1 : une nouvelle demande ouvre l'espace VENDEUR (sa file
        // « Demandes en attente » y vit). Le rôle bascule pour que l'espace soit le bon.
        setRole('seller'); setSheet('seller'); if (sessionUser) void loadSellerWorkspace();
      } else if (target.kind === 'review') {
        setSheet('admin');
      } else if (target.kind === 'search') {
        // NR-10 — l'alerte ouvre la RECHERCHE : l'acheteur voit l'offre qui correspond.
        // On relance SA requête (celle qu'il avait enregistrée), pas un écran vide.
        setQuery(target.query);
        void runSearch(target.query, currentSearchOptions());
      } else if (target.kind === 'role-upgrade') {
        setSheet('account');
      }
    } catch {
      setNotifsError('Cette notification ne peut pas être ouverte pour le moment.');
    }
  }, [requireAuth, resumeTransaction, resumeAvailabilityRequest, sessionUser, loadSellerWorkspace, openRoom]);

  // FF-4 — annulation d'une demande de dispo (Phase A uniquement). Sans effet monétaire ;
  // refusée par le serveur si une intention est déjà engagée (le verrou est pris).
  const cancelBuyerRequest = useCallback(async (requestId: string) => {
    const token = await requireAuth();
    if (!token) return;
    setBuyerRequestsError('');
    const result = await cancelAvailabilityRequest({ requestId, token });
    if (!result.ok) {
      setBuyerRequestsError(result.error?.message ?? "Cette demande ne peut pas être annulée.");
      return;
    }
    setBuyerRequests((current) => current.map((request) => (request.id === requestId ? { ...request, requestStatus: 'cancelled' } : request)));
  }, [requireAuth]);

  // Démarre un flux d'achat NEUF (pas une reprise) : on purge tout id de reprise résiduel.
  const startFlow = useCallback((facility: { id: string; name: string; latitude?: number | null; longitude?: number | null }, product: { id: string; name: string; priceKind?: string | null; listedPriceMinor?: number | null }) => {
    setPendingResumeRequestId(null);
    setFlowFacility(facility);
    setFlowProduct(product);
    setSheet('flow');
  }, []);

  const refreshCreditSummary = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return;
    const summary = await getBuyerCreditSummary({ token });
    if (summary.ok && summary.data) setBulkCreditSummary(summary.data);
  }, [requireAuth]);

  const loadMyTeamInvites = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return;
    setMyTeamInvitesState('loading'); setMyTeamInvitesError('');
    try {
      const result = await listMyTeamInvites({ token });
      if (result.ok && result.data) {
        setMyTeamInvites(result.data.invites ?? []);
        setMyTeamInvitesState('idle');
      } else {
        setMyTeamInvites([]);
        setMyTeamInvitesState('error');
        setMyTeamInvitesError(result.error?.message ?? 'Vos invitations d’équipe ne peuvent pas être chargées.');
      }
    } catch (caught) {
      setMyTeamInvites([]);
      setMyTeamInvitesState('error');
      setMyTeamInvitesError(caught instanceof Error ? caught.message : 'Vos invitations d’équipe ne peuvent pas être chargées.');
    }
  }, [requireAuth]);

  const acceptOneTeamInvite = useCallback(async (inviteId: string) => {
    const token = await requireAuth();
    if (!token) return;
    setMyTeamInviteBusy(inviteId);
    setInviteToast('');
    try {
      const result = await acceptTeamInvite({ token, inviteId });
      if (result.ok && result.data) {
        setMyTeamInvites((prev) => prev.filter((i) => i.id !== inviteId));
        setInviteToast('Invitation acceptée. Vous rejoignez l’équipe.');
      } else {
        setInviteToast(result.error?.message ?? 'Impossible d’accepter l’invitation.');
      }
    } catch (caught) {
      setInviteToast(caught instanceof Error ? caught.message : 'Impossible d’accepter l’invitation.');
    } finally {
      setMyTeamInviteBusy(null);
    }
  }, [requireAuth]);

  // BRANCHES-DELETE — suppression de compte (Option A). Détache les lieux (non revendiqués),
  // dépublie les offres, anonymise, puis ferme la session. Refusé si une transaction est ouverte.
  const performAccountDeletion = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return;
    setDeleteBusy(true);
    setDeleteMsg('');
    try {
      const result = await deleteAccount({ token, reason: deleteReason.trim() || null });
      if (result.ok && result.data) {
        setDeleteMsg(`Compte supprimé. ${result.data.facilitiesDetached} lieu(x) redeviennent « Non revendiquée ».`);
        // L'identité auth Neon est supprimée en dernier (best-effort) : le serveur a déjà
        // détaché et anonymisé. Si l'endpoint n'est pas disponible, la session est tout de
        // même invalidée côté Omni (deleted_at) et signOut() ferme le cookie.
        const client = authClient as unknown as { deleteUser?: () => Promise<unknown> } | null;
        await client?.deleteUser?.().catch(() => undefined);
        await authClient?.signOut?.().catch(() => undefined);
        setSessionUser(null);
        setAdminTools(false);
        setSellerAvailable(false);
        setAccountRoles([]);
        setRole('buyer');
        setSheet('none');
        setDeleteArm(false);
        setDeleteReason('');
      } else if (result.error?.code === 'ACCOUNT_DELETION_BLOCKED') {
        setDeleteMsg(result.error.message);
      } else {
        setDeleteMsg(result.error?.message ?? 'Suppression impossible pour le moment.');
      }
    } catch (caught) {
      setDeleteMsg(caught instanceof Error ? caught.message : 'Suppression impossible pour le moment.');
    } finally {
      setDeleteBusy(false);
    }
  }, [requireAuth, deleteReason]);

  // S3-a — déclaration d'un numéro Togo. DÉCLARÉ, jamais « vérifié » (S3-0 = A + B).
  const declarePhone = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return;
    const trimmed = phoneDraft.trim();
    if (trimmed !== '' && normalizeTogoPhone(trimmed) === null) {
      setPhoneMsg('Numéro invalide : attendu +228 puis 8 chiffres.');
      return;
    }
    setPhoneBusy(true);
    setPhoneMsg(null);
    try {
      const result = await setDeclaredPhone({ token, phone: trimmed === '' ? null : trimmed });
      if (result.ok && result.data) {
        setPhoneDeclared(result.data.phoneDeclared);
        setPhoneMsg(result.data.phoneDeclared ? 'Numéro déclaré enregistré : non confirmé.' : 'Numéro retiré.');
        setPhoneDraft('');
      } else {
        setPhoneMsg(result.error?.message ?? 'Impossible d’enregistrer le numéro.');
      }
    } catch (caught) {
      setPhoneMsg(caught instanceof Error ? caught.message : 'Impossible d’enregistrer le numéro.');
    } finally {
      setPhoneBusy(false);
    }
  }, [requireAuth, phoneDraft]);

  const accountOpenedRef = useRef(false);
  useEffect(() => {
    if (sheet !== 'account') { accountOpenedRef.current = false; return; }
    if (accountOpenedRef.current) return;
    accountOpenedRef.current = true;
    void loadMyTeamInvites();
  }, [sheet, loadMyTeamInvites]);

  const loadPacks = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return;
    setBulkPacksState('loading'); setBulkPacksError('');
    try {
      const result = await getBulkPacks({ token });
      if (result.ok && result.data) { setBulkPacks(result.data); setBulkPacksState('idle'); }
      else { setBulkPacksState('error'); setBulkPacksError(result.error?.message ?? 'Les packs ne peuvent pas être chargés pour le moment.'); }
    } catch (caught) {
      setBulkPacksState('error');
      setBulkPacksError(caught instanceof Error ? caught.message : 'Les packs ne peuvent pas être chargés pour le moment.');
    }
  }, [requireAuth]);

  const purchasePack = useCallback(async (pack: BulkPack) => {
    const token = await requireAuth();
    if (!token) return;
    if (packBuyingId) return;
    setPackBuyingId(pack.id);
    setBulkPacksError('');
    try {
      const result = await purchaseBulkPack({
        token, packId: pack.id,
        callbackUrl: `${window.location.origin}/?wallet=recharge`,
        customer: { email: sessionUser?.email ?? null, firstName: sessionUser?.name ?? null },
        idempotencyKey: `bulk-pack:${pack.id}:${crypto.randomUUID()}`,
      });
      if (result.ok && result.data) {
        // Direction continuée vers FedaPay (paiement Mobile Money au checkout).
        goToCheckout(result.data.checkoutUrl);
      } else {
        setBulkPacksState('error');
        setBulkPacksError(result.error?.message ?? 'L’achat du pack n’a pas pu être préparé.');
        setPackBuyingId(null);
      }
    } catch (caught) {
      setBulkPacksState('error');
      setBulkPacksError(caught instanceof Error ? caught.message : 'L’achat du pack n’a pas pu être préparé.');
      setPackBuyingId(null);
    }
  }, [requireAuth, sessionUser, packBuyingId]);

  const openWallet = useCallback(async () => {
    const token = await requireAuth({ kind: 'wallet', returnTo: 'wallet' });
    if (!token) return;
    setSheet('wallet'); setWalletState('loading'); setWalletError(''); setRechargeState('idle'); setRechargeResult(null);
    try {
      const result = await getWalletOverview({ token });
      if (result.ok && result.data) {
        setWallet(result.data);
        setWalletState('idle');
      } else {
        setWalletState('error');
        setWalletError(result.error?.message ?? 'Le portefeuille ne peut pas être chargé pour le moment.');
      }
    } catch (caught) {
      setWalletState('error');
      setWalletError(caught instanceof Error ? caught.message : 'Le portefeuille ne peut pas être chargé pour le moment.');
    }
    void loadPacks();
    void refreshCreditSummary();
  }, [requireAuth, loadPacks, refreshCreditSummary]);

  const openSaved = useCallback(async () => {
    const token = await requireAuth({ kind: 'saved', returnTo: 'saved' });
    if (!token) return;
    setSheet('saved'); setSavedState('loading'); setSavedError('');
    try {
      const result = await listSavedSearches({ token });
      if (result.ok && result.data) {
        setSavedSearches(result.data.searches ?? []);
        setSavedState('idle');
      } else {
        setSavedState('error');
        setSavedError(result.error?.message ?? 'Vos recherches ne peuvent pas être chargées pour le moment.');
      }
    } catch (caught) {
      setSavedState('error');
      setSavedError(caught instanceof Error ? caught.message : 'Vos recherches ne peuvent pas être chargées pour le moment.');
    }
  }, [requireAuth]);

  const loadFavorites = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return false;
    setFavoritesState('loading'); setFavoritesError('');
    try {
      const result = await listFavorites({ token });
      if (result.ok && result.data) {
        const list = result.data.favorites ?? [];
        setFavorites(list);
        setFavoriteFacilityIds(new Set(list.map((item) => item.facilityId)));
        saveCachedFavorites(list);
        setFavoritesState('idle');
        return true;
      }
      const cachedFavs = !isOnline ? loadCachedFavorites() : null;
      if (cachedFavs) {
        setFavorites(cachedFavs.data);
        setFavoriteFacilityIds(new Set(cachedFavs.data.map((item) => item.facilityId)));
        setFavoritesState('idle');
        return true;
      }
      setFavoritesState('error');
      setFavoritesError(result.error?.message ?? 'Vos favoris ne peuvent pas être chargés pour le moment.');
      return false;
    } catch (caught) {
      const cachedFavs = loadCachedFavorites();
      if (cachedFavs) {
        setFavorites(cachedFavs.data);
        setFavoriteFacilityIds(new Set(cachedFavs.data.map((item) => item.facilityId)));
        setFavoritesState('idle');
        return true;
      }
      setFavoritesState('error');
      setFavoritesError(caught instanceof Error ? caught.message : 'Vos favoris ne peuvent pas être chargés pour le moment.');
      return false;
    }
  }, [requireAuth, isOnline]);

  const openFavorites = useCallback(async () => {
    setSheet('favorites');
    await loadFavorites();
  }, [loadFavorites]);

  const toggleFavorite = useCallback(async (facilityId: string) => {
    const token = await requireAuth();
    if (!token) return;
    const isStarred = favoriteFacilityIds.has(facilityId);
    // Retour visuel immédiat : l'étoile se remplit/vide AU TAP, le backend rattrape.
    // Si l'appel échoue, on revient à l'état réel — jamais de favori fantôme.
    const setStar = (starred: boolean) => setFavoriteFacilityIds((current) => {
      const next = new Set(current);
      if (starred) next.add(facilityId); else next.delete(facilityId);
      return next;
    });
    setStar(!isStarred);
    try {
      const result = isStarred
        ? await removeFavorite({ token, facilityId })
        : await addFavorite({ token, facilityId });
      if (result.ok && isStarred) {
        setFavorites((current) => current.filter((item) => item.facilityId !== facilityId));
      } else if (!result.ok) {
        setStar(isStarred);
      }
    } catch {
      setStar(isStarred);
    }
  }, [requireAuth, favoriteFacilityIds]);

  const loadBuyerProStatus = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return false;
    setBuyerProState('loading'); setBuyerProError('');
    try {
      const result = await getBuyerProStatus({ token });
      if (result.ok && result.data) {
        setBuyerProStatus(result.data);
        setBuyerProState('idle');
        return true;
      }
      setBuyerProState('error');
      setBuyerProError(result.error?.message ?? 'Votre plan Acheteur Pro ne peut pas être chargé pour le moment.');
      return false;
    } catch (caught) {
      setBuyerProState('error');
      setBuyerProError(caught instanceof Error ? caught.message : 'Votre plan Acheteur Pro ne peut pas être chargé pour le moment.');
      return false;
    }
  }, [requireAuth]);

  // Heartwood — un compte créé ou connecté depuis l'écran `auth` adopte sa session
  // EXACTEMENT comme l'onboarding : rôles, capacités, favoris, plan Acheteur Pro. Sans
  // ce chemin, un nouvel inscrit restait sans capacités chargées (le menu ne reflétait
  // pas le compte fraîchement créé).
  const adoptSession = useCallback(async (user: SessionUser) => {
    setSessionUser(user);
    // Best-effort : la session est adoptée même si le chargement des capacités échoue
    // (une panne d'API ne doit JAMAIS faire passer une création de compte réussie pour
    // un échec, ni bloquer la navigation).
    try {
      const token = await getAuthToken();
      if (!token) return;
      setAuthToken(token);
      const caps = await getAccountCapabilities({ token });
      if (caps.ok && caps.data) {
        setAccountRoles(caps.data.roles ?? []);
        setOwnedFacilityIds(caps.data.ownedFacilityIds ?? []);
        setAdminTools(Boolean(caps.data.capabilities?.adminTools));
        setOperatorTools(Boolean(caps.data.capabilities?.operatorTools));
        setReviewerTools(Boolean(caps.data.capabilities?.reviewerWorkspace));
        setSellerAvailable(Boolean(caps.data.capabilities?.sellerWorkspace));
        setPhoneDeclared(caps.data.phoneDeclared ?? null);
        if (caps.data.capabilities?.sellerWorkspace) void loadSellerWorkspace();
      }
      void loadFavorites();
      void loadBuyerProStatus();
    } catch {
      /* capacités indisponibles : le compte existe, l'app reste utilisable */
    }
  }, [loadSellerWorkspace, loadFavorites, loadBuyerProStatus]);

  const activateBuyerProUI = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return;
    setBuyerProActivating(true); setBuyerProError('');
    try {
      const result = await activateBuyerPro({ token, idempotencyKey: 'buyer-pro-' + crypto.randomUUID() });
      if (result.ok && result.data) {
        await loadBuyerProStatus();
        setBuyerProActivating(false);
      } else {
        setBuyerProError(result.error?.message ?? 'La souscription Acheteur Pro n’a pas pu être confirmée.');
        setBuyerProActivating(false);
      }
    } catch (caught) {
      setBuyerProError(caught instanceof Error ? caught.message : 'La souscription Acheteur Pro n’a pas pu être confirmée.');
      setBuyerProActivating(false);
    }
  }, [requireAuth, loadBuyerProStatus]);

  const toggleBuyerProRenewal = useCallback(async () => {
    if (!buyerProStatus) return;
    const token = await requireAuth();
    if (!token) return;
    setBuyerProError('');
    const previous = buyerProStatus.renewalOptIn;
    const next = !previous;
    // Retour visuel immédiat : le bouton bascule AU TAP ; si l'appel échoue, on revient.
    setBuyerProStatus((current) => current ? { ...current, renewalOptIn: next } : current);
    try {
      const result = await setBuyerProRenewalOptIn({ token, optIn: next });
      if (result.ok && result.data) {
        setBuyerProStatus((current) => current ? { ...current, renewalOptIn: result.data!.renewalOptIn } : current);
      } else {
        setBuyerProStatus((current) => current ? { ...current, renewalOptIn: previous } : current);
        setBuyerProError(result.error?.message ?? 'Le renouvellement automatique n’a pas pu être mis à jour.');
      }
    } catch (caught) {
      setBuyerProStatus((current) => current ? { ...current, renewalOptIn: previous } : current);
      setBuyerProError(caught instanceof Error ? caught.message : 'Le renouvellement automatique n’a pas pu être mis à jour.');
    }
  }, [requireAuth, buyerProStatus]);

  const renewBuyerProUI = useCallback(async () => {
    const token = await requireAuth();
    if (!token) return;
    setBuyerProError('');
    try {
      const result = await renewBuyerPro({ token });
      if (result.ok && result.data) {
        await loadBuyerProStatus();
      } else {
        setBuyerProError(result.error?.message ?? 'Le renouvellement Acheteur Pro n’a pas pu être effectué.');
      }
    } catch (caught) {
      setBuyerProError(caught instanceof Error ? caught.message : 'Le renouvellement Acheteur Pro n’a pas pu être effectué.');
    }
  }, [requireAuth, loadBuyerProStatus]);

  const saveCurrentSearch = useCallback(async (markNoMatch = false) => {
    const q = query.trim() || (results.length ? 'résultats courants' : '');
    if (!q) { setError('Lancez d’abord une recherche à enregistrer.'); return; }
    const token = await requireAuth();
    if (!token) return;
    const constraints: Record<string, unknown> = {};
    if (bounds) constraints.rayonKm = Math.round((bounds[3] - bounds[1]) / 2);
    // MV1 X04 — un vide constaté se marque dans la sauvegarde (write-only :
    // la relance ne rejoue que le texte, jamais ce marqueur).
    if (markNoMatch) constraints.no_match = 'true';
    try {
      const result = await createSavedSearch({ token, query: q, constraints });
      if (result.ok) { setSavedState('idle'); void openSaved(); }
      else setSavedError(result.error?.message ?? 'Cette recherche n’a pas pu être enregistrée.');
    } catch (caught) {
      setSavedError(caught instanceof Error ? caught.message : 'Cette recherche n’a pas pu être enregistrée.');
    }
  }, [query, results.length, bounds, requireAuth, openSaved]);

  // TF-5 — signaler une offre : ouvre la sheet `signal`, envoie en 3 taps.
  const openSignal = useCallback((productId: string, productName: string) => {
    setSignalTarget({ productId, productName });
    setSignalMotif('prix_trompeur');
    setSignalDetail('');
    setSignalState('idle');
    setSignalError('');
    setSheet('signal');
  }, []);

  const sendSignal = useCallback(async () => {
    if (!signalTarget || signalState === 'sending') return;
    const token = await requireAuth();
    if (!token) return;
    setSignalState('sending'); setSignalError('');
    try {
      const result = await createOfferReport({ token, productId: signalTarget.productId, motif: signalMotif, detail: signalDetail.trim() === '' ? null : signalDetail.trim() });
      if (result.ok && result.data) {
        setSignalState(result.data.duplicate ? 'duplicate' : 'sent');
      } else {
        setSignalState('error');
        setSignalError(result.error?.message ?? 'Ce signalement n’a pas pu être envoyé.');
      }
    } catch (caught) {
      setSignalState('error');
      setSignalError(caught instanceof Error ? caught.message : 'Ce signalement n’a pas pu être envoyé.');
    }
  }, [signalTarget, signalState, signalMotif, signalDetail, requireAuth]);

  // TF-6 — tournée : charge la file scopée zone, prend, constate, transmet.
  const openTour = useCallback(async () => {
    const token = await requireAuth({ kind: 'tour', returnTo: 'tour' });
    if (!token) return;
    setSheet('tour'); setTourState('loading'); setTourError(''); setVisitToast('');
    try {
      const result = await listVisitQueue({ token });
      if (result.ok && result.data && result.data.authorized) {
        setVisits(result.data.visits ?? []);
        setTourState('idle');
      } else {
        setTourState('error');
        setTourError(result.error?.message ?? 'La tournée ne peut pas être chargée pour le moment.');
      }
    } catch (caught) {
      setTourState('error');
      setTourError(caught instanceof Error ? caught.message : 'La tournée ne peut pas être chargée pour le moment.');
    }
  }, [requireAuth]);

  // Heartwood : reprend l'action mémorisée AVANT la connexion. Une intention d'achat exige
  // l'onboarding complet ; les autres actions gardées (comparer, dispo groupée) reprennent
  // immédiatement quand une session réelle existe déjà.
  // `authenticated` est passé par l'appelant : la session vient d'être créée, l'état
  // `sessionUser` ne serait pas encore reflété dans cette closure (piège de staleness).
  const resumePendingAction = useCallback(async (authenticated: boolean) => {
    const action = pendingAction;
    setPendingAction(null);
    if (!action) { setSheet('none'); return; }
    if (!authenticated) { setSheet('auth'); return; }
    const resume = pendingActionResume(action);
    switch (resume.sheet) {
      case 'flow':
        setSheet('facility');
        startFlow({ id: resume.facilityId, name: resume.facilityName }, { id: resume.productId, name: resume.productName });
        return;
      case 'compare': await openCompare(); return;
      case 'bulk': await openBulk(); return;
      case 'home': await openHome(); return;
      case 'wallet': await openWallet(); return;
      case 'saved': await openSaved(); return;
      case 'tour': await openTour(); return;
      case 'notifs': await openNotifs(); return;
      case 'recovery': await openRecovery(); return;
      case 'facility':
        // Rouvre la fiche du vendeur : le panier multi-produits (sessionStorage) est intact,
        // l'acheteur retrouve sa sélection et peut relancer la demande de disponibilité.
        await handlePinSelect({ id: resume.facilityId });
        return;
      case 'room':
        // POINT 1 : la notification portait une transaction ; on rouvre SA Room après
        // connexion. GR-2 (suite) : `resumeTransaction` RELIT le rôle côté serveur
        // (`getTransaction` renvoie `actorRole`) au lieu de le déduire du rôle actif :
        // un vendeur qui reprend sa vente n'est plus supposé acheteur.
        await resumeTransaction({ transactionId: resume.transactionId });
        return;
      case 'request':
        // POINT 1 : la notification portait une demande de disponibilité ; on rouvre son suivi.
        await openRequestTracking(resume.requestId);
        return;
      case 'search':
        // BRANCH-4 — relance la requête retenue (D-05 : elle survit à l'authentification).
        if (resume.query && resume.query.trim()) {
          setQuery(resume.query);
          if (resume.level === 'entity') void runEntitySearch(resume.query);
          else void runSearch(resume.query, currentSearchOptions());
          return;
        }
        setSheet('search');
        return;
      case 'seller':
        // POINT 1 : le tap d'une notification de file vendeur doit ouvrir l'espace
        // vendeur AVEC ses données chargées (sinon la file paraîtrait vide).
        setRole('seller'); setSheet('seller'); void loadSellerWorkspace(); return;
      default: setSheet('none');
    }
    // `runEntitySearch`/`currentSearchOptions` sont déclarés plus bas : on ne les met pas dans
    // les deps (TDZ) — le callback est recréé quand `pendingAction` change, donc la closure
    // capturée au moment où la recherche est retenue est la bonne.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAction, startFlow, openCompare, openBulk, openHome, openWallet, openSaved, openTour, openNotifs, openRecovery, handlePinSelect, runSearch]);

  const openDossier = useCallback((visit: FieldVisit) => {
    setSelVisitId(visit.id);
    setFindingLieu(true);
    setFindingActivite('');
    setFindingContact(true);
    setFindingReserve('');
    setFindingPhotos([]);
    setFindingPhotoPreviews((prev) => { prev.forEach((u) => URL.revokeObjectURL(u)); return []; });
    setFindingPosition(null);
    setReprogramReason('');
    setVisitToast('');
  }, []);

  const claimDossier = useCallback(async (visitId: string) => {
    const token = await requireAuth();
    if (!token) return;
    setVisitBusy(visitId); setVisitToast('');
    try {
      const result = await claimVisit({ visitId, token });
      if (result.ok && result.data) {
        setVisitToast(result.data.alreadyMine ? 'Dossier déjà pris.' : 'Dossier pris. À vous de constater.');
        void openTour();
      } else {
        setVisitToast(result.error?.message ?? 'Ce dossier ne peut pas être pris.');
      }
    } catch (caught) {
      setVisitToast(caught instanceof Error ? caught.message : 'Ce dossier ne peut pas être pris.');
    } finally {
      setVisitBusy(null);
    }
  }, [requireAuth, openTour]);

  const locateForFinding = useCallback(() => {
    if (!('geolocation' in navigator)) { setVisitToast('Géolocalisation indisponible sur cet appareil.'); return; }
    setFindingLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setFindingPosition({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        setFindingLocating(false);
      },
      () => { setVisitToast('Position indisponible. Autorisez la localisation pour constater.'); setFindingLocating(false); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }, []);

  const uploadFindingPhotos = useCallback(async (visitId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    const token = await requireAuth();
    if (!token) return;
    setFindingUploading(true); setVisitToast('');
    try {
      const picked = Array.from(files).slice(0, 4 - findingPhotos.length);
      for (const file of picked) {
        const previewUrl = URL.createObjectURL(file);
        const uploaded = await uploadVisitEvidence({ visitId, file, token });
        setFindingPhotos((current) => (current.length >= 4 ? current : [...current, uploaded.objectKey.replace('private://omni/', '')]));
        setFindingPhotoPreviews((current) => (current.length >= 4 ? current : [...current, previewUrl]));
      }
    } catch (caught) {
      setVisitToast(caught instanceof Error ? caught.message : 'Ces photos n’ont pas pu être envoyées.');
    } finally {
      setFindingUploading(false);
    }
  }, [requireAuth, findingPhotos.length]);

  const transmitConstat = useCallback(async (visitId: string) => {
    const token = await requireAuth();
    if (!token) return;
    if (findingPhotos.length < 1) { setVisitToast('Ajoutez au moins une photo du lieu avant de transmettre.'); return; }
    if (!findingPosition) { setVisitToast('Relevez la position avant de transmettre.'); return; }
    if (findingActivite.trim().length < 1) { setVisitToast('Décrivez l’activité visible avant de transmettre.'); return; }
    setVisitBusy(visitId); setVisitToast('');
    try {
      const result = await submitVisitReport({ visitId, lieuOk: findingLieu, activite: findingActivite.trim(), contactOk: findingContact, reserve: findingReserve.trim() === '' ? null : findingReserve.trim(), photoRefs: findingPhotos, latitude: findingPosition.latitude, longitude: findingPosition.longitude, token });
      if (result.ok) {
        setVisitToast('Constat transmis à l’admin.');
        setSelVisitId(null);
        void openTour();
      } else {
        setVisitToast(result.error?.message ?? 'Ce constat n’a pas pu être transmis.');
      }
    } catch (caught) {
      setVisitToast(caught instanceof Error ? caught.message : 'Ce constat n’a pas pu être transmis.');
    } finally {
      setVisitBusy(null);
    }
  }, [requireAuth, openTour, findingPhotos, findingPosition, findingLieu, findingActivite, findingContact, findingReserve]);

  const reprogramDossier = useCallback(async (visitId: string) => {
    const token = await requireAuth();
    if (!token) return;
    if (reprogramReason.trim().length < 3) { setVisitToast('Motivez la reprogrammation (3 lettres minimum).'); return; }
    setVisitBusy(visitId); setVisitToast('');
    try {
      const result = await reprogramVisit({ visitId, reason: reprogramReason.trim(), token });
      if (result.ok) {
        setVisitToast('Visite à reprogrammer.');
        setSelVisitId(null);
        void openTour();
      } else {
        setVisitToast(result.error?.message ?? 'Cette visite ne peut pas être reprogrammée.');
      }
    } catch (caught) {
      setVisitToast(caught instanceof Error ? caught.message : 'Cette visite ne peut pas être reprogrammée.');
    } finally {
      setVisitBusy(null);
    }
  }, [requireAuth, openTour, reprogramReason]);

  const removeSavedSearch = useCallback(async (search: SavedSearch) => {
    const token = await requireAuth();
    if (!token) return;
    setSavedDeletingId(search.id);
    setSavedError('');
    try {
      const result = await deleteSavedSearch({ token, searchId: search.id });
      if (result.ok) {
        setSavedSearches((current) => current.filter((item) => item.id !== search.id));
        setSavedDeletingId(null);
      } else {
        setSavedError(result.error?.message ?? 'Cette recherche n’a pas pu être supprimée.');
        setSavedDeletingId(null);
      }
    } catch (caught) {
      setSavedError(caught instanceof Error ? caught.message : 'Cette recherche n’a pas pu être supprimée.');
      setSavedDeletingId(null);
    }
  }, [requireAuth]);

  const startRecharge = useCallback(async () => {
    const amountFrancs = Number.parseInt(rechargeAmount.trim(), 10);
    if (!Number.isInteger(amountFrancs) || amountFrancs < 1) {
      setRechargeState('error');
      setRechargeError('Saisissez un montant entier d’au moins 1 FCFA.');
      return;
    }
    const amountMinor = amountFrancs * 100;
    const token = await requireAuth();
    if (!token) return;
    setRechargeState('loading'); setRechargeError(''); setRechargeResult(null);
    try {
      const result = await createWalletRecharge({
        token, amountMinor, currency: 'XOF',
        callbackUrl: `${window.location.origin}/?wallet=recharge`,
        customer: { email: sessionUser?.email ?? null, firstName: sessionUser?.name ?? null },
        idempotencyKey: `wallet-recharge:${crypto.randomUUID()}`,
      });
      if (result.ok && result.data) { setRechargeResult(result.data); setRechargeState('success'); }
      else { setRechargeState('error'); setRechargeError(result.error?.message ?? 'La recharge du portefeuille n’a pas pu être préparée.'); }
    } catch (caught) {
      setRechargeState('error');
      setRechargeError(caught instanceof Error ? caught.message : 'La recharge du portefeuille n’a pas pu être préparée.');
    }
  }, [requireAuth, rechargeAmount, sessionUser]);

  const startClaim = useCallback(async (facility: PublicFacility) => {
    // Même classe AUTH-RESUME : sans session, on perdait la facilité visée. On la
    // mémorise pour rouvrir sa fiche (d'où le parcours de revendication repart).
    const token = await requireAuth({ kind: 'facility', returnTo: 'facility', facilityId: facility.id, facilityName: facility.name });
    if (!token) return;
    setClaimState('loading'); setClaimError(''); setClaimResult(null); setClaimEvidence([]); setClaimUploadState('idle'); setClaimSubmitState('idle'); setClaimActionState('idle');
    try {
      const [draft, storage] = await Promise.all([
        createFacilityClaimDraft({ facilityId: facility.id, token }),
        getClaimStorageStatus({ facilityId: facility.id, token }).catch(() => null),
      ]);
      if (!draft.ok || !draft.data) { setClaimState('error'); setClaimError(draft.error?.message ?? 'Cette facilité ne peut pas commencer une revendication.'); return; }
      setClaimResult(draft.data);
      setClaimStorage(storage?.ok === true ? Boolean(storage.data?.available) : null);
      setClaimState('success');
      setSheet('claim');
    } catch (caught) {
      setClaimState('error');
      setClaimError(caught instanceof Error ? caught.message : 'Cette facilité ne peut pas commencer une revendication.');
    }
  }, [requireAuth]);

  // BRANCHES-IDENTITY — la création a été refusée parce qu'elle recouvrait un lieu existant :
  // on ouvre la fiche de ce lieu pour engager la REVENDICATION (voie légitime), sans repasser
  // par la carte ni demander à l'utilisateur de le retrouver lui-même.
  const openExistingForClaim = useCallback(async (facilityId: string) => {
    const detail = await getFacilityDetail(facilityId).catch(() => null);
    if (detail?.ok && detail.data) {
      setSelectedFacility(detail.data);
      setSelectedId(detail.data.id);
      void startClaim(detail.data);
    }
  }, [startClaim]);

  const handleTileTap = useCallback(async (tap: TileTapPoint) => {
    setTileTap(tap); setTileResolved(null); setTileName('');
    setTileClaimState('idle'); setTileClaimError('');
    setTileResolveState('loading'); setTileResolveError('');
    setSheet('tile-place');
    const resolved = await resolveTilePlace(tap);
    if (!resolved.ok) { setTileResolveState('error'); setTileResolveError(resolved.error); return; }
    setTileResolved(resolved.data);
    setTileName(resolved.data.name ?? tap.hintName ?? '');
    setTileResolveState('ready');
  }, []);

  const claimTilePlace = useCallback(async () => {
    if (!tileResolved) return;
    const name = tileName.trim();
    if (name.length < 1 || name.length > 180) {
      setTileClaimState('error');
      setTileClaimError('Nommez ce lieu (1 à 180 caractères).');
      return;
    }
    const token = await requireAuth();
    if (!token) return;
    setTileClaimState('loading'); setTileClaimError('');
    try {
      const draft = await claimFacilityByOsmRef({
        token, osmType: tileResolved.osmType, osmId: tileResolved.osmId, name,
        category: tileResolved.category, address: tileResolved.address,
        latitude: tileResolved.latitude, longitude: tileResolved.longitude,
      });
      if (!draft.ok || !draft.data) {
        setTileClaimState('error');
        setTileClaimError(draft.error?.message ?? 'Ce lieu ne peut pas être revendiqué.');
        return;
      }
      const storage = await getClaimStorageStatus({ facilityId: draft.data.facilityId, token }).catch(() => null);
      const detail = await getFacilityDetail(draft.data.facilityId).catch(() => null);
      setClaimResult(draft.data);
      setClaimStorage(storage?.ok === true ? Boolean(storage.data?.available) : null);
      setClaimEvidence([]); setClaimUploadState('idle'); setClaimSubmitState('idle'); setClaimActionState('idle'); setClaimState('success');
      if (detail?.ok && detail.data) { setSelectedFacility(detail.data); setSelectedId(detail.data.id); }
      setSheet('claim');
      // The claimed place is new to the map: reload the window so its pin appears.
      if (isUsableViewportBounds(bounds)) void loadPublic(bounds).catch(() => undefined);
    } catch (caught) {
      setTileClaimState('error');
      setTileClaimError(caught instanceof Error ? caught.message : 'Ce lieu ne peut pas être revendiqué.');
    }
  }, [tileResolved, tileName, requireAuth, bounds, loadPublic]);

  const uploadClaimEvidence = useCallback(async (kind: EvidenceKind, file: File) => {
    if (!claimResult || claimResult.state === 'submitted') return;
    setClaimUploadState('uploading'); setClaimUploadProgress(0); setClaimUploadError('');
    try {
      const token = await requireAuth();
      if (!token) return;
      const evidence = await uploadFacilityEvidence({ requestId: claimResult.requestId, evidenceKind: kind, file, token, onProgress: setClaimUploadProgress });
      setClaimEvidence((current) => [...current, evidence]);
      setClaimUploadState('idle');
    } catch (caught) {
      setClaimUploadState('error');
      setClaimUploadError(caught instanceof Error ? caught.message : 'L’upload n’a pas pu être préparé.');
    }
  }, [claimResult, requireAuth]);

  const submitClaimEvidence = useCallback(async () => {
    if (!claimResult || claimEvidence.length === 0 || claimResult.state === 'submitted') return;
    const token = await requireAuth();
    if (!token) return;
    setClaimSubmitState('loading'); setClaimSubmitError('');
    try {
      const result = await submitFacilityClaim({ requestId: claimResult.requestId, version: claimResult.version, evidence: claimEvidence, token });
      if (result.ok && result.data) { setClaimResult(result.data); setClaimSubmitState('success'); }
      else { setClaimSubmitState('error'); setClaimSubmitError(result.error?.message ?? 'La soumission n’a pas pu être enregistrée.'); }
    } catch (caught) {
      setClaimSubmitState('error');
      setClaimSubmitError(caught instanceof Error ? caught.message : 'La soumission n’a pas pu être enregistrée.');
    }
  }, [claimResult, claimEvidence, requireAuth]);

  const cancelClaimDraft = useCallback(async () => {
    if (!claimResult) return;
    const token = await requireAuth();
    if (!token) return;
    setClaimActionState('loading'); setClaimActionError('');
    try {
      const result = await cancelFacilityClaim({ requestId: claimResult.requestId, version: claimResult.version, token });
      if (result.ok) {
        setSelectedFacility((current) => current ? { ...current, trust: 'unclaimed' } : current);
        setClaimResult(null); setClaimEvidence([]); setClaimState('idle'); setClaimStorage(null);
        setClaimActionState('idle'); setClaimUploadState('idle'); setClaimSubmitState('idle');
        setSheet('facility');
      } else {
        setClaimActionState('error');
        setClaimActionError(result.error?.message ?? 'Ce brouillon ne peut pas être annulé depuis cette session.');
      }
    } catch (caught) {
      setClaimActionState('error');
      setClaimActionError(caught instanceof Error ? caught.message : 'Ce brouillon ne peut pas être annulé depuis cette session.');
    }
  }, [claimResult, requireAuth]);

  const rolesRef = useRef<HTMLDivElement | null>(null);
  const rolesIndRef = useRef<HTMLSpanElement | null>(null);

  const groupInvites = myTeamInvites.filter((i) => i.status === 'pending');

  // Le rôle Opérateur (terrain) est disponible si la capacité serveur `operatorTools`
  // l'est, OU si le compte détient une AUTRE capacité d'équipe (`adminTools` /
  // `reviewerWorkspace`). Avant la tranche précédente, `operator` était dérivé de
  // `adminTools` seul — un opérateur PUR n'y avait donc pas accès. On garde la
  // capacité réelle comme source de vérité ET on rétablit l'accès pour un membre
  // d'équipe qui n'a pas encore le rôle `operator` en base (le switch ne doit pas
  // « disparaître » ; chaque action reste gardée par sa vraie capacité).
  const showOperator = operatorTools || adminTools || reviewerTools;

  const eligibleRoles = useMemo<Role[]>(() => {
    const base: Role[] = ['buyer'];
    if (sessionUser) base.push('seller');
    // admin et opérateur sont deux capacités DISTINCTES (serveur : `adminTools` vs
    // `operatorTools`). Les dériver toutes deux de `adminTools` privait un opérateur
    // PUR (sans rôle admin) de son propre espace, et donnait « Console » à l'opérateur.
    if (adminTools) base.push('admin');
    if (showOperator) base.push('operator');
    return base;
  }, [sessionUser, adminTools, showOperator]);

  // BRANCH-2 — une surface restaurée ne doit jamais montrer un rôle que le compte n'a pas.
  // Si l'état restauré portait un rôle devenu indisponible, on retombe sur Acheteur.
  useEffect(() => {
    if (sessionUser && !eligibleRoles.includes(role)) { setRole('buyer'); setSheet('none'); }
  }, [sessionUser, eligibleRoles, role]);

  // Espace de rôle — la maquette garde un tableau par rôle pour le rolepill
  // glissant (.roleswitch avec .ind indicateur inset), pas la liste « on/off » seule.
  // Source de vérité = eligibleRoles (rôles serveur réels, ex. adminTools); l'ordre
  // suit la maquette: buyer → seller → admin → operator. Le rôle courant est toujours inclus.
  const switchRoles = useMemo<Role[]>(() => {
    const ordered: Role[] = ['buyer', 'seller', 'admin', 'operator'];
    const roles = ordered.filter((r) => eligibleRoles.includes(r));
    if (!roles.includes(role)) return [role, ...roles.filter((r) => r !== role)];
    return roles;
  }, [role, eligibleRoles]);

  // L'indicateur glissant (.ind) suit le rôle actif — la maquette le mesure
  // après render (`positionIndicator(0)`), à chaque bascule.
  useEffect(() => {
    const wrap = rolesRef.current;
    const ind = rolesIndRef.current;
    if (!wrap || !ind) return;
    const on = wrap.querySelector('button.on');
    if (!on) { ind.style.opacity = '0'; return; }
    const wrapRect = wrap.getBoundingClientRect();
    const onRect = on.getBoundingClientRect();
    ind.style.opacity = '1';
    ind.style.width = `${onRect.width}px`;
    ind.style.transform = `translateX(${onRect.left - wrapRect.left}px)`;
  }, [role, switchRoles]);

  const dockGo = useCallback((target: Sheet, homeLike: boolean) => {
    if (target === 'none') { setSheet('none'); return; }
    if (target === 'search') { setSheet(sheet === 'search' ? 'none' : 'search'); return; }
    if (target === 'results') { setRevealKey(`v13-${Date.now()}`); return; }
    if (target === 'qr') { setQrTarget('entity'); setSheet('qr'); return; }
    if (!homeLike) setSelectedId(null);
    setSheet(target);
  }, [sheet]);

  type DockItem = { icon: string; label: string; target: Sheet | 'back'; center: boolean; active: boolean };

  // SEARCH-01 — result ordering. "Plus proche" needs a real position: we ask the
  // browser, and on denial the list simply stays in server order (never invented).
  const requestBuyerPosition = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (position) => setBuyerPosition({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => undefined,
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300_000 },
    );
  }, []);
  const chooseResultsSort = useCallback((key: ResultsSortKey) => {
    setResultsSort(key);
    if (key === 'near' && !buyerPosition) requestBuyerPosition();
  }, [buyerPosition, requestBuyerPosition]);
  const orderedResults = useMemo(
    () => sortResults(results, resultsSort, buyerPosition),
    [results, resultsSort, buyerPosition],
  );

  // Dock contextuel — miroir réact de la fonction `dockFor()` de la maquette V1.3:
  // jamais d'icônes fixes; 5 cas (transaction, destination, menu, équipe, seller, défaut.
  // FF-1: plus de cible 'cancel' trompeuse — dans un flux verrouillé, l'action sort
  // vers la carte SANS annuler la transaction (elle se reprend depuis « En cours »).
  const dockItems = useMemo<DockItem[]>(() => {
    const team = role === 'admin' || role === 'operator';
    const isOperator = role === 'operator';
    const currentSheet: Sheet = sheet;
    const homeLike = sheet === 'none' || sheet === 'search' || sheet === 'qr' || sheet === 'menu' || (desktop && sheet === 'results') || (isOperator && sheet === 'tour');
    if (sheet === 'flow' || sheet === 'claim') return [
      { icon: 'back', label: 'Quitter', target: 'none', center: false, active: false },
      { icon: 'qr', label: 'QR', target: 'qr', center: true, active: false },
      { icon: 'menu', label: 'Menu', target: 'menu', center: false, active: false },
    ];
    // DOCK-05 — an explicit `Retour` on every non-home screen, not only the "destination"
    // sheets: the account family (Compte, Wallet, Plans, Recherches sauvegardées) keeps a
    // back arrow like the maquette's `backItem`. Resting screens (map, search, menu, buyer
    // home, onboarding) get none — a back arrow there would point nowhere. The locked
    // transaction flow never offers a live back at all (its own dock below, FF-1 `Quitter`).
    const destination = sheet !== 'none' && sheet !== 'search' && sheet !== 'qr' && sheet !== 'seller-qr' && sheet !== 'menu' && sheet !== 'home' && sheet !== 'auth' && !homeLike;
    if (destination) return [
      { icon: 'back', label: 'Retour', target: 'back', center: false, active: false },
      isOperator
        ? { icon: 'pin', label: 'Tournée', target: 'tour', center: true, active: currentSheet === 'tour' }
        : { icon: team ? 'check' : (role === 'seller' ? 'box' : 'search'), label: team ? 'À valider' : (role === 'seller' ? 'Stock' : 'Recherche'), target: team ? 'admin' : (role === 'seller' ? 'seller' : 'search'), center: true, active: role !== 'buyer' },
      { icon: 'menu', label: 'Menu', target: 'menu', center: false, active: false },
    ];
    if (sheet === 'menu') return [
      { icon: 'search', label: 'Recherche', target: 'search', center: false, active: false },
      { icon: 'home', label: 'Carte', target: 'none', center: true, active: false },
    ];
    // Contextual Back morphing: when Search or QR is open, the active dock icon
    // itself morphs into Back so the user can always return in one tap.
    const searchSlot: DockItem = sheet === 'search'
      ? { icon: 'back', label: 'Retour', target: 'back', center: false, active: true }
      : { icon: 'search', label: 'Recherche', target: 'search', center: false, active: false };
    const qrSlot: DockItem = sheet === 'qr'
      ? { icon: 'back', label: 'Retour', target: 'back', center: true, active: true }
      : { icon: 'qr', label: 'Scanner une entreprise', target: 'qr', center: true, active: false };
    // DOCK-02 — l'opérateur terrain a son propre dock (Tournée), distinct de l'admin.
    if (isOperator) return [
      searchSlot,
      { icon: 'pin', label: 'Tournée', target: 'tour', center: true, active: currentSheet === 'tour' },
      { icon: 'menu', label: 'Menu', target: 'menu', center: false, active: false },
    ];
    if (team) return [
      searchSlot,
      { icon: 'check', label: 'À valider', target: 'admin', center: true, active: currentSheet === 'admin' },
      { icon: 'menu', label: 'Menu', target: 'menu', center: false, active: false },
    ];
    // DOCK-04 — le dock vendeur suit la maquette : Mon espace / Scanner QR transaction / Menu.
    if (role === 'seller') return [
      { icon: 'shop', label: 'Mon espace', target: 'seller', center: false, active: currentSheet === 'seller' },
      currentSheet === 'seller-qr'
        ? { icon: 'back', label: 'Retour', target: 'seller', center: true, active: true }
        : { icon: 'qr', label: 'Scanner le code de transaction', target: 'seller-qr', center: true, active: false },
      { icon: 'menu', label: 'Menu', target: 'menu', center: false, active: false },
    ];
    return [
      searchSlot,
      qrSlot,
      { icon: 'menu', label: 'Menu', target: 'menu', center: false, active: false },
    ];
  }, [role, sheet, desktop]);

  const dockIcon = (icon: string, size = 18): ReactNode => {
    switch (icon) {
      case 'back': return <ArrowLeft size={size} />;
      case 'qr': return <QrCode size={size} />;
      case 'menu': return <Menu size={size} />;
      case 'home': return <Home size={size} />;
      case 'check': return <CheckCircle2 size={size} />;
      case 'box': return <PackageSearch size={size} />;
      case 'shop': return <Store size={size} />;
      case 'pin': return <MapPin size={size} />;
      default: return <Search size={size} />;
    }
  };

  const handleDock = useCallback((target: Sheet | 'back') => {
    if (target === 'back') {
      if (sheet === 'search') { setSheet(results.length ? 'results' : 'none'); return; }
      if (sheet === 'qr') { setQrError(null); setSheet('none'); return; }
      if (sheet === 'bulk' || sheet === 'compare') { setSheet('results'); return; }
      if (sheet === 'entity') { setSheet('results'); return; }
      if (sheet === 'facility') { setSheet(results.length ? 'results' : 'none'); return; }
      if (sheet === 'flow' || sheet === 'claim') { setSheet('facility'); return; }
      if (sheet === 'tile-place') { setSheet('none'); return; }
      if (sheet === 'receipt') { setSheet('home'); return; }
      if (sheet === 'notifs') { setSheet('menu'); return; }
      if (sheet === 'recovery') { setSheet('home'); return; }
      if (sheet === 'account' || sheet === 'wallet' || sheet === 'plans' || sheet === 'saved' || sheet === 'auth' || sheet === 'install' || sheet === 'legal' || sheet === 'demo' || sheet === 'organizations') { setSheet('menu'); return; }
      if (sheet === 'products' || sheet === 'stockevent' || sheet === 'company' || sheet === 'seller-reply' || sheet === 'freshness' || sheet === 'verification') { setSheet('seller'); return; }
      if (sheet === 'op-side') { setOpSideVisitId(null); setSheet('tour'); return; }
      setSheet('none');
      return;
    }
    if (target === 'none') { setSelectedId(null); setSheet('none'); return; }
    if (target === 'tour') { void openTour(); return; }
    dockGo(target, sheet === 'none' || sheet === 'search' || sheet === 'qr' || sheet === 'menu' || (desktop && sheet === 'results'));
  }, [sheet, dockGo, results, openTour]);

  const handleDockMorph = useCallback((btn: HTMLButtonElement | null) => {
    if (!btn) return;
    btn.style.transition = 'none';
    btn.style.transform = 'scale(.8)';
    requestAnimationFrame(() => { btn.style.transition = ''; btn.style.transform = ''; });
  }, []);

  const handleSearchInput = (value: string) => {
    setQuery(value);
    setConstraintsOpen(value.trim().length > 0);
    if (!value.trim()) setSearchConstraints(emptyConstraints());
  };

  const toggleConstraint = useCallback((label: string) => {
    if (chipStatusFor(label) === 'soon') return;
    setSearchConstraints((current) => {
      const next = new Set(current.switches);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return { ...current, switches: next };
    });
  }, []);

  /** D-CON-1 — budget is a set threshold in the user's currency, not a frozen chip. */
  const setBudgetThreshold = useCallback((raw: string) => {
    setBudgetDraft(raw.replace(/[^\d]/g, ''));
    setSearchConstraints((current) => ({ ...current, budgetMaxMinor: budgetFieldToMinor(raw) }));
  }, []);

  /** D-CON-2 — quantity threshold, default 1. */
  const setQuantityThreshold = useCallback((raw: string) => {
    const digits = raw.replace(/[^\d]/g, '');
    setQuantityDraft(digits);
    setSearchConstraints((current) => ({ ...current, quantiteMin: digits === '' ? null : Math.max(1, Number(digits)) }));
  }, []);

  /** Search options from the real constraint object — thresholds travel with their currency. */
  const currentSearchOptions = useCallback(
    () => ({
      ...chipsToSearchOptions(searchConstraints.switches, {
        budgetMaxMinor: searchConstraints.budgetMaxMinor,
        quantiteMin: searchConstraints.quantiteMin,
        budgetCurrency: userCurrency.currency,
        budgetRatePerUsdMinor: userCurrency.ratePerUsdMinor,
      }),
      channel: searchChannel,
    }),
    [searchConstraints, userCurrency, searchChannel],
  );

  const handleSubmitSearch = (event: FormEvent) => {
    event.preventDefault();
    setDesktopFiltersOpen(false);
    const trimmed = query.trim();
    if (!trimmed) return;
    // BRANCH-4 — D-05 : chercher est une DEMANDE Omni, elle exige un compte. On retient la
    // requête (et son niveau), on ouvre l'authentification, et on relance APRÈS connexion —
    // la requête survit à l'authentification (D-05 : « query preserved through auth »).
    // Consulter la carte et taper un pin reste libre (aucune connexion demandée).
    if (!sessionUser) {
      setPendingAction({ kind: 'search', returnTo: 'search', query: trimmed, level: searchLevel });
      setAuthMode('signup');
      setSheet('auth');
      return;
    }
    // R-E (S-11): the level decides what is searched — an offerer's identity, or an offer.
    if (searchLevel === 'entity') { void runEntitySearch(trimmed); return; }
    void runSearch(trimmed, currentSearchOptions());
  };

  const triggerMultimodalSearch = useCallback(async (mode: MultimodalMode, rawQuery: string, mediaName?: string) => {
    const cleaned = rawQuery.trim() || mediaName?.replace(/\.[^.]+$/, '') || 'produit';
    setQuery(cleaned);
    setSearchLevel('offer');
    openedDuringRevealRef.current = false;
    setResultsLoading(true);
    setSheet('none');
    try {
      const opts = currentSearchOptions();
      const res = await runMultimodalSearch({
        mode,
        query: cleaned,
        mediaName: mediaName ?? null,
        quantity: opts.quantiteMin ?? null,
        budgetMaxMinor: opts.budgetMaxMinor ?? null,
      });
      if (res.ok && res.data) {
        const list = res.data.facilities;
        lastSearchRef.current = { query: res.data.resolvedQuery, level: 'offer' };
        setSearchCommitted({ query: res.data.resolvedQuery, level: 'offer' });
        setSearchedTerm(res.data.resolvedQuery);
        setMediaHint(res.data.summary);
        setResults(list);
        setFacilities(list);
        setResultsLoading(false);
        setRevealKey(`v13-mm-${Date.now()}`);
        setRevealPending(true);
        return;
      }
      setMediaHint('Recherche multimodale lancée en mode texte.');
      await runSearch(cleaned, opts);
    } catch {
      setMediaHint('Recherche multimodale lancée en mode texte.');
      await runSearch(cleaned, currentSearchOptions());
    }
  }, [currentSearchOptions, runSearch]);

  const handleMediaFilePicked = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    const mode = mediaPickerMode ?? (file?.type.startsWith('video/') ? 'video' : 'image');
    setMediaPickerMode(null);
    if (!file) return;
    void triggerMultimodalSearch(mode, query.trim() || file.name.replace(/\.[^.]+$/, ''), file.name);
  }, [mediaPickerMode, query, triggerMultimodalSearch]);

  const handleVoiceCapture = useCallback(() => {
    if (typeof window === 'undefined') return;
    const SpeechRec = (window as unknown as { SpeechRecognition?: new () => { lang: string; interimResults: boolean; maxAlternatives: number; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; onend: () => void; start: () => void }; webkitSpeechRecognition?: new () => { lang: string; interimResults: boolean; maxAlternatives: number; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; onend: () => void; start: () => void } }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => { lang: string; interimResults: boolean; maxAlternatives: number; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; onend: () => void; start: () => void } }).webkitSpeechRecognition;
    if (!SpeechRec) {
      if (query.trim()) {
        void triggerMultimodalSearch('audio', query.trim());
      } else {
        setMediaHint('Dictez ou saisissez votre besoin ci-dessus puis lancez la recherche vocale.');
      }
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = 'fr-FR';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setVoiceListening(true);
      setMediaHint('Écoute vocale active : parlez maintenant…');
      rec.onresult = (evt) => {
        const spoken = evt.results?.[0]?.[0]?.transcript?.trim() ?? '';
        setVoiceListening(false);
        if (spoken) void triggerMultimodalSearch('audio', spoken);
        else setMediaHint('Aucune parole détectée. Réessayez.');
      };
      rec.onerror = () => {
        setVoiceListening(false);
        setMediaHint('Micro indisponible sur cet appareil. Saisissez votre demande ci-dessus.');
      };
      rec.onend = () => setVoiceListening(false);
      rec.start();
    } catch {
      setVoiceListening(false);
      setMediaHint('Micro indisponible. Saisissez votre demande ci-dessus.');
    }
  }, [query, triggerMultimodalSearch]);

  /** R-E (S-11) — level ENTITY: find an offerer by identity, then open its public page.
   *  SEARCH-04 : si aucune entité ne correspond, un LIEU connu (non revendiqué) peut exister
   *  pour ce nom (S-05). On le dit, et on renvoie au niveau offre — jamais « introuvable » sec. */
  const runEntitySearch = useCallback(async (raw: string, channelOverride?: SearchChannel) => {
    const trimmed = raw.trim();
    const activeChannel = channelOverride ?? searchChannel;
    if (trimmed) { lastSearchRef.current = { query: trimmed, level: 'entity' }; setSearchCommitted({ query: trimmed, level: 'entity' }); }
    setEntityLoading(true);
    setEntityPlaceHint(null);
    setSheet('results');
    try {
      const result = await searchPublicEntities(raw, activeChannel);
      if (result.ok) {
        const entities = result.data ?? [];
        setEntityResults(entities);
        setError('');
        if (entities.length === 0 && raw.trim()) {
          // The entities level found nothing — ask the OFFER level whether a known place
          // carries the name. Read-only, same public corpus (E-1: two levels, one index).
          const places = await listPublicFacilities(undefined, raw.trim(), { category: '', channel: activeChannel });
          if (places.ok && places.data && places.data.length > 0) {
            setEntityPlaceHint({ count: places.data.length, sample: places.data.slice(0, 3).map((f) => f.name) });
          }
        }
      } else {
        setEntityResults([]);
        setError(result.error?.message ?? 'La recherche d’entité a échoué.');
      }
    } catch {
      setEntityResults([]);
      setError('Réseau indisponible. Réessayez.');
    } finally {
      setEntityLoading(false);
    }
  }, [searchChannel]);

  /** R-E (S-11) — the entity's public page (identity + its published offers). Opens optimistically from cache. */
  const openEntity = useCallback(async (id: string) => {
    const cached = peekCachedEntity(id);
    if (cached) {
      setSelectedEntity(cached);
      setSheet('entity');
      setEntityLoading(false);
    } else {
      setEntityLoading(true);
    }
    try {
      const result = await getPublicEntity(id);
      if (result.ok && result.data) { setSelectedEntity(result.data); setSheet('entity'); }
      else if (!cached) setError(result.error?.message ?? 'La page de cette entité est indisponible.');
    } catch {
      if (!cached) setError('Réseau indisponible. Réessayez.');
    } finally {
      setEntityLoading(false);
    }
  }, []);

  /** R-E (S-11): from an offer's place, reach its offerer in one tap. */
  const openEntityOfFacility = useCallback((facility: PublicFacility) => {
    if (!facility.entityId) return;
    void openEntity(facility.entityId);
  }, [openEntity]);

  // S-21 — QR PUBLIC d'entité (`<origin>/?entity=<uuid>`) : le vendeur l'affiche en boutique,
  // un client le scanne avec l'appareil photo NATIF (pas le scanner in-app) et tombe sur cette
  // URL. Sans ce handler, il atterrissait sur la carte vide : le QR n'était résolu que par le
  // scanner in-app, jamais par le lien qu'il encode. La page entité est publique (aucune auth),
  // donc ce deep-link fonctionne sans compte. Déclaré APRÈS `openEntity` (pas de TDZ).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const entityId = params.get('entity');
    if (!entityId || !parseEntityIdFromQr(entityId)) return;
    window.history.replaceState(null, '', window.location.pathname);
    void openEntity(entityId);
  }, [openEntity]);

  // S1b (S-21) — le QR public d'entité : scan in-store → page de l'entité (ses offres, son avantage).
  const handleEntityQrDetected = useCallback(async (entityId: string) => {
    if (!parseEntityIdFromQr(entityId)) { setQrError('QR non reconnu. Visez le QR public d’une entité.'); return; }
    setQrError(null);
    setSheet('none');
    await openEntity(entityId);
  }, [openEntity]);

  // Pins contextuels: les pins hors-contexte s'estompent quand un sheet
  // parcours (résultats, sélection, itinéraire) est ouvert — la maquette dim mode.
  const dimMode = useMemo(() => {
    if (sheet === 'results') return { mode: { kind: 'results' as const, ids: results.map((f) => f.id) }, active: true };
    if (sheet === 'facility' && selectedId) return { mode: { kind: 'selection' as const, selectedId }, active: true };
    return null;
  }, [sheet, results, selectedId]);

  // COR-7b: produit réellement recherché mis en avant dans la fiche facilité
  // (badge + tri en tête), le reste gardant l'ordre « en stock d'abord ».
  const facProductSel = useMemo(
    () => (selectedFacility ? cartProductsFor(carts, selectedFacility.id) : []),
    [carts, selectedFacility],
  );

  // Une fiche facilité n'est pas un poste d'achat pour tout le monde : le vendeur qui
  // touche son propre lieu gère, il ne « commande » pas (Seed : le lieu dit *où*, l'entité
  // dit *à qui*). On masque les gestes d'ACHETEUR (demande de dispo, itinéraire, signaler)
  // sur son propre lieu et on lui donne le geste de GESTION. L'admin garde sa fiche de revue.
  const isOwnFacility = !!selectedFacility && ownedFacilityIds.includes(selectedFacility.id);
  const buyerControlsVisible = role === 'buyer' && !isOwnFacility;
  const highlightedProductId = useMemo(
    () => (selectedFacility ? highlightSearchedProduct(selectedFacility.products, searchedTerm) : null),
    [selectedFacility, searchedTerm],
  );
  const rankedFacilityProducts = useMemo(() => {
    const sorted = sortProductsStockFirst(selectedFacility?.products ?? []);
    if (!highlightedProductId) return sorted;
    return [...sorted].sort((a2, b2) => Number(b2.id === highlightedProductId) - Number(a2.id === highlightedProductId));
  }, [selectedFacility, highlightedProductId]);
  /* S-07 — la carte est filtrée à la source : ce que le rail montre est ce que la carte dessine.
   * Régression réelle (2026-10-07) : `visibleFacilities` dérivait de `orderedResults` (les
   * RÉSULTATS de recherche) et ignorait `facilities` (la DÉCOUVERTE du viewport). Au repos,
   * `results` est vide → la carte ne recevait AUCUN pin alors que 250 lieux étaient chargés ;
   * après une recherche, elle n'affichait que les 3 résultats. La découverte n'atteignait
   * jamais le `SOURCE` MapLibre. Règle : recherche active ⇒ résultats ; sinon ⇒ découverte. */
  const visibleFacilities = useMemo(
    () => filterFacilities(results.length > 0 ? orderedResults : facilities, mapFilter),
    [results.length, orderedResults, facilities, mapFilter],
  );

  useEffect(() => {
    if (sheet === 'results') {
      setLeftContext('results');
    } else if (sheet === 'facility') {
      setLeftContext('facility');
    } else if (sheet === 'none' || sheet === 'search' || sheet === 'seller' || sheet === 'admin' || sheet === 'op-side') {
      setLeftContext('none');
    }
  }, [sheet]);

  const showMenuOnRight =
    MENU_FAMILY_SHEETS.has(sheet) &&
    ((leftContext === 'results' && results.length > 0) || (leftContext === 'facility' && Boolean(selectedFacility)));

  return (
    <div className="omni-v13-stage" data-role={role} data-map-state={mapState} data-sheet={sheet} data-left-occupied={showMenuOnRight ? 'true' : 'false'} ref={stageRef} onPointerDown={sheetDrag.onPointerDown} onPointerMove={sheetDrag.onPointerMove} onPointerUp={sheetDrag.onPointerUp} onPointerCancel={sheetDrag.onPointerUp}>
      <section className="mapbase" aria-label="Carte Omni">
        <Suspense fallback={<div role="status">Chargement de la carte…</div>}>
          <TrunkMap
            facilities={visibleFacilities}
            selectedId={selectedId}
            onSelect={handlePinSelect}
            onBoundsChange={setBounds}
            onTileTap={handleTileTap}
            onRevealStateChange={handleRevealStateChange}
            revealKey={revealKey}
            focusTarget={focusTarget}
            followTarget={followTarget}
            routeTarget={routeTarget}
            onRouteClose={() => setRouteTarget(null)}
            authToken={authToken}
            ownedFacilityIds={ownedFacilityIds.length ? ownedFacilityIds : null}
            dimMode={dimMode}
          />
        </Suspense>
        {role === 'buyer' && sheet === 'none' && (
          <div className="filterrail" role="group" aria-label="Filtrer la carte" data-spot="filterrail">
            {MAP_FILTERS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`fchip${mapFilter === option.id ? ' on' : ''}${option.soon ? ' soon' : ''}`}
                aria-pressed={option.soon ? undefined : mapFilter === option.id}
                aria-disabled={option.soon || undefined}
                disabled={option.soon}
                title={option.soon ? option.soonReason : `Filtre ${option.label}`}
                onClick={() => { if (!option.soon) setMapFilter(option.id); }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </section>
      <FestiveSnowOverlay enabled={snowEnabled} paused={sheet === 'welcome' || sheet === 'demo' || sheet === 'auth' || sheet === 'room' || sheet === 'admin'} />
      {role === 'buyer' && (sheet === 'none' || (desktop && sheet === 'search')) && !spotlightOpen && (
        <FestiveHomeCard desktop={desktop} onOpenVideo={() => setSheet('demo')} />
      )}
      {mapState === 'error' && <div className="map-legend" role="alert"><span>{error}</span></div>}
      {mapState === 'empty' && <div className="map-legend" role="status"><span>Aucun lieu dans cette vue.</span></div>}
      {mapState === 'ready' && mapFilter !== 'tout' && visibleFacilities.length === 0 && (
        /* S-05 : ne jamais laisser un vide illisible. Un filtre qui ne trouve rien doit le dire,
           et rappeler que le fond de carte `unclaimed` n'est ni un commerce ni un particulier. */
        <div className="map-legend" role="status">
          <span>{`Aucun ${MAP_FILTERS.find((f) => f.id === mapFilter)?.label.toLowerCase() ?? ''} dans cette zone. Élargissez ou revenez à « Tout ».`}</span>
        </div>
      )}
      <div className="topstack">
      <div className="rolepill" role="tablist" aria-label="Changer de rôle" data-spot="rolepill">
        <div className="roleswitch" ref={rolesRef}>
          <span className="ind" ref={rolesIndRef} />
          {(switchRoles.length ? switchRoles : ['buyer'] as Role[]).map((r: Role) => (
            <button key={r} type="button" role="tab" aria-selected={role === r} className={role === r ? 'on' : ''} onClick={() => { setRole(r); setSheet(r === 'buyer' ? 'none' : r === 'seller' ? 'seller' : 'menu'); if (r === 'seller' && sessionUser) void loadSellerWorkspace(); }}>{r === 'buyer' ? 'Acheteur' : r === 'seller' ? 'Vendeur' : r === 'admin' ? 'Admin' : 'Opérateur'}</button>
          ))}
        </div>
      </div>
      {(!isOnline || usingOfflineCache) && (
        <div className="offline-strip" role="status" aria-live="polite">
          <WifiOff size={14} aria-hidden="true" />
          <div className="offline-strip-copy">
            <b>{!isOnline ? 'Mode hors ligne' : 'Données en cache'}</b>
            <small>
              {facilities.length > 0 ? `${facilities.length} lieux affichés · ` : ''}
              {formatCacheAge(offlineSavedAt)}
              {' · Stock, chat et QR nécessitent du réseau.'}
            </small>
          </div>
          {isOnline && (
            <button className="offline-strip-btn" type="button" onClick={() => void loadPublic(bounds ?? undefined)}>
              <RefreshCw size={12} aria-hidden="true" />
              Actualiser
            </button>
          )}
        </div>
      )}
      {shouldShowInstallBanner(installState, installBannerDismissed) && !spotlightOpen && (() => {
        const installAction = installBannerActionFor(installPlatform, installState, APK_DOWNLOAD_URL);
        return (
          <div className="installbanner" role="region" aria-label={installAction.title} data-install-mode={installAction.mode}>
            <span className="ib-icon" aria-hidden="true"><Download size={16} /></span>
            <div className="ib-body">
              <b>{installAction.title}</b>
              <small>{installAction.subtitle}</small>
            </div>
            {installAction.mode === 'android-apk' && installAction.href ? (
              <a className="btn ok sm no-decor" href={installAction.href}>{installAction.buttonLabel}</a>
            ) : (
              <button
                className="btn ok sm"
                type="button"
                onClick={() => {
                  if (installAction.mode === 'desktop-pwa' || installState === 'installable') {
                    void runInstall();
                  } else {
                    openInstall();
                  }
                }}
              >
                {installAction.buttonLabel}
              </button>
            )}
            <button className="ib-x" type="button" aria-label="Ne plus proposer" onClick={dismissInstallBanner}><X size={14} /></button>
          </div>
        );
      })()}
      </div>
      {/* DOCK-DUP — no key here. A role-dependent key (`key={role}`) made React leak the
          previous dock node on every role/sheet change, stacking identical `.navpill`
          siblings (2 then 3, same rect, duplicate a11y landmarks). A stable dock just
          reconciles its buttons (`key={item.icon}`); measured 1 node across all paths. */}
      <div className="navpill" role="navigation" aria-label="Actions principales" data-spot="dock">
        {dockItems.map((item, idx) => (
          <button
            key={item.icon === 'back' ? `back-${idx}` : `${item.center ? 'c' : 's'}-${item.icon}`}
            type="button"
            ref={(btn: HTMLButtonElement | null) => { handleDockMorph(btn); }}
            className={`
              ${item.center ? 'center' : ''}${item.active ? ' active' : ''}
            `}
            onClick={() => handleDock(item.target as Sheet | 'back')}
          >
            <span className="icon-in">{dockIcon(item.icon)}</span>
            <span className="sr-only">{item.label}</span>
          </button>
        ))}
      </div>
      <div className="dockmask" aria-hidden="true" />
      {spotlightOpen && <MapSpotlightV13 stage={stageRef.current} onDone={closeSpotlight} />}
      {(sheet === 'search' || desktop) && (

        <form className="sheet h-low festive-sheet" data-sheet="search" onSubmit={handleSubmitSearch}>
          <SheetSnowStrip />
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">{SEARCH_LABEL[role][0]}</div><h1>{SEARCH_LABEL[role][1]}</h1></div>
            {/* SEARCH-03 — lien « Recherches sauvegardées » dans l'en-tête de la recherche (maquette L466). */}
            {role === 'buyer' && (
              <button type="button" className="linkbtn" aria-label="Recherches sauvegardées" onClick={() => void openSaved()}>Recherches sauvegardées</button>
            )}
          </div>
          <div className="searchdock">
            {activeConstraintCount(searchConstraints) > 0 && (
              <p className="tiny muted mb-4 tabular" role="status">{activeConstraintCount(searchConstraints)} contrainte{activeConstraintCount(searchConstraints) > 1 ? 's' : ''} active{activeConstraintCount(searchConstraints) > 1 ? 's' : ''}</p>
            )}
            <input ref={mediaFileInputRef} className="cat-file-input" type="file" accept={mediaPickerMode === 'video' ? 'video/*' : 'image/*,video/*'} onChange={handleMediaFilePicked} aria-hidden="true" tabIndex={-1} />
            <div className={`fld${resultsLoading ? ' busy' : ''}`}>
              <svg width="16" height="16" aria-hidden="true"><use href="#iSearch" /></svg>
              <input value={query} onChange={(event) => { setMediaHint(null); handleSearchInput(event.target.value); }} placeholder={role === 'buyer' && searchLevel === 'entity' ? ENTITY_SEARCH_PLACEHOLDER : SEARCH_PLACEHOLDER[role]} aria-label="Recherche" />
              {role === 'buyer' && (
                <>
                  <button
                    className="search-media-btn"
                    type="button"
                    aria-label="Recherche par photo ou vidéo"
                    title="Photo ou vidéo"
                    onClick={() => { setMediaPickerMode('image'); mediaFileInputRef.current?.click(); }}
                  >
                    <Camera size={15} />
                  </button>
                  <button
                    className={`search-media-btn${voiceListening ? ' active' : ''}`}
                    type="button"
                    aria-label="Recherche vocale"
                    title="Dicter un besoin"
                    onClick={handleVoiceCapture}
                  >
                    <Mic size={15} />
                  </button>
                </>
              )}
              <button className="btn ghost sm search-submit-btn" type="submit" aria-label="Rechercher"><ArrowRight size={15} /></button>
            </div>
          </div>
          {desktop && !(role === 'buyer' && searchLevel === 'entity') && (
            <div className="desktop-filter-bar-actions">
              <button
                type="button"
                className={`desktop-filters-toggle${desktopFiltersOpen || activeConstraintCount(searchConstraints) > 0 ? ' active' : ''}`}
                aria-expanded={desktopFiltersOpen}
                aria-controls="omni-constraints-panel"
                onClick={() => setDesktopFiltersOpen((open) => !open)}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                <span>Filtres</span>
                {activeConstraintCount(searchConstraints) > 0 && (
                  <span className="desktop-filters-count tabular">{activeConstraintCount(searchConstraints)}</span>
                )}
                {desktopFiltersOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
              </button>
              {(() => {
                const applied = summarizeActiveChips(searchConstraints, (minor) => formatMoney(minor, userCurrency.currency));
                if (applied.length === 0) return null;
                return (
                  <div className="desktop-active-summary" role="status" aria-label="Filtres actifs">
                    {applied.slice(0, 3).map((label) => (
                      <span key={label} className="desktop-active-chip">{label}</span>
                    ))}
                    {applied.length > 3 && <span className="desktop-active-chip muted">+{applied.length - 3}</span>}
                  </div>
                );
              })()}
            </div>
          )}
          {role === 'buyer' && (
            <div className="chips mt-6" role="group" aria-label="Canal de recherche">
              {([
                ['all', 'Tout'],
                ['physical', 'Sur place'],
                ['digital', 'Sites & en ligne'],
                ['service', 'Services'],
              ] as Array<[SearchChannel, string]>).map(([ch, lbl]) => (
                <button
                  key={ch}
                  type="button"
                  className={`chip${searchChannel === ch ? ' active' : ''}`}
                  aria-pressed={searchChannel === ch}
                  onClick={() => {
                    setSearchChannel(ch);
                    if (sessionUser && query.trim()) {
                      if (searchLevel === 'entity') void runEntitySearch(query.trim(), ch);
                      else void runSearch(query.trim(), { ...currentSearchOptions(), channel: ch });
                    }
                  }}
                >
                  <span className="dot" />{lbl}
                </button>
              ))}
            </div>
          )}
          {!desktop && role === 'buyer' && searchLevel !== 'entity' && (
            <div className="holiday-presets-row" role="group" aria-label="Recherches rapides">
              <span className="gold-pill-badge">Idées</span>
              {HOLIDAY_SEARCH_PRESETS.map((preset) => (
                <button
                  key={preset.query}
                  type="button"
                  className="sortchip"
                  onClick={() => {
                    setQuery(preset.query);
                    setSearchLevel('offer');
                    if (!sessionUser) {
                      setPendingAction({ kind: 'search', returnTo: 'search', query: preset.query, level: 'offer' });
                      setAuthMode('signup');
                      setSheet('auth');
                      return;
                    }
                    void runSearch(preset.query, currentSearchOptions());
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
          {((desktop ? desktopFiltersOpen : constraintsOpen)) && !(role === 'buyer' && searchLevel === 'entity') && (
            <div id="omni-constraints-panel" className={`constraint-zone${desktop ? ' desktop-popover' : ''}`}>
              {desktop && (
                <div className="desktop-popover-head">
                  <div>
                    <b className="desktop-popover-title">Affiner votre recherche</b>
                    <span className="tiny muted block">Choisissez vos critères avant de lancer.</span>
                  </div>
                  <button
                    type="button"
                    className="sheet-close"
                    aria-label="Fermer les filtres"
                    onClick={() => setDesktopFiltersOpen(false)}
                  >
                    <X size={15} />
                  </button>
                </div>
              )}
              {role === 'buyer' ? (
                <>
                  {/* D-CON-5 — three explicit families. A switch is checked; a threshold is set. */}
                  {CONSTRAINT_GROUPS.map((group) => (
                    <div key={group.id}>
                      <div className="eyebrow">{group.label}</div>
                      {group.id === 'besoin' ? (
                        <div className="chips search-chips-center">
                          <label className="chip search-chip-label">
                            <span className="dot" />
                            Budget max
                            <input
                              value={budgetDraft}
                              onChange={(event) => setBudgetThreshold(event.target.value)}
                              inputMode="numeric"
                              placeholder={String(BUDGET_DEFAULT_LOCAL_MINOR)}
                              aria-label={`Budget maximum en ${userCurrency.symbol}`}
                              className="search-chip-input w-72"
                            />
                            <small>{userCurrency.symbol}</small>
                          </label>
                          <label className="chip search-chip-label">
                            <span className="dot" />
                            Au moins
                            <input
                              value={quantityDraft}
                              onChange={(event) => setQuantityThreshold(event.target.value)}
                              inputMode="numeric"
                              placeholder={String(QUANTITY_DEFAULT)}
                              aria-label="Quantité minimale"
                              className="search-chip-input w-44"
                            />
                          </label>
                        </div>
                      ) : (
                        <div className="chips">
                          {group.chips.map((chip) => {
                            const soon = chip.status === 'soon';
                            return (
                              <span key={chip.label} className={`chip${searchConstraints.switches.has(chip.label) ? ' active' : ''}${soon ? ' soon' : ''}`} onClick={() => { if (!soon) toggleConstraint(chip.label); }} role="button" tabIndex={soon ? -1 : 0} aria-disabled={soon} title={soon ? (chip.hint ?? 'Bientôt') : undefined}><span className="dot" />{chip.label}{soon ? <small className="ml-3">bientôt</small> : null}</span>
                            );
                          })}
                        </div>
                      )}
                      {group.hint && <p className="tiny muted mt-2">{group.hint}</p>}
                    </div>
                  ))}
                  {/* D-CON-4 — a single distance control: the scopes. No duplicate chip. */}
                  <div className="eyebrow">Portée de recherche</div>
                  <div className="chips">
                    {RAYON_SCOPE_LABELS.map((scope: string) => (
                      <span key={scope} className={`chip${searchConstraints.switches.has(scope) ? ' active' : ''}`} onClick={() => toggleConstraint(scope)} role="button" tabIndex={0}><span className="dot" />{scope}</span>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="eyebrow">Filtres actifs</div>
                  <div className="chips">
                    {(ROLE_CONSTRAINTS[role] ?? []).map((c: string) => {
                      const soon = chipStatusFor(c) === 'soon';
                      return (
                        <span key={c} className={`chip${searchConstraints.switches.has(c) ? ' active' : ''}${soon ? ' soon' : ''}`} onClick={() => { if (!soon) toggleConstraint(c); }} role="button" tabIndex={soon ? -1 : 0} aria-disabled={soon} title={soon ? (chipHintFor(c) ?? 'Bientôt') : undefined}><span className="dot" />{c}{soon ? <small className="ml-3">bientôt</small> : null}</span>
                      );
                    })}
                  </div>
                </>
              )}
              {(() => {
                const applied = summarizeActiveChips(searchConstraints, (minor) => formatMoney(minor, userCurrency.currency));
                if (applied.length === 0) return null;
                return <p className="tiny muted mt-4" role="status">Appliqué : {applied.join(' · ')}</p>;
              })()}
              {desktop && (
                <div className="desktop-popover-foot">
                  <button
                    type="button"
                    className="btn ghost sm btn-auto"
                    disabled={activeConstraintCount(searchConstraints) === 0}
                    onClick={() => {
                      setSearchConstraints(emptyConstraints());
                      setBudgetDraft('');
                      setQuantityDraft('');
                    }}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    <span>Réinitialiser</span>
                  </button>
                  <button
                    type="button"
                    className="btn sm btn-auto"
                    onClick={() => {
                      setDesktopFiltersOpen(false);
                      if (query.trim()) {
                        if (!sessionUser) {
                          setPendingAction({ kind: 'search', returnTo: 'search', query: query.trim(), level: searchLevel });
                          setAuthMode('signup');
                          setSheet('auth');
                          return;
                        }
                        void runSearch(query.trim(), currentSearchOptions());
                      }
                    }}
                  >
                    <span>{query.trim() ? 'Appliquer & chercher' : 'Terminer'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
          {mediaHint && <p className="tiny muted search-media-banner" role="status">{mediaHint}</p>}
        </form>
      )}
      {(sheet === 'results' || (desktop && showMenuOnRight && leftContext === 'results')) && (
        <section className="sheet h-auto" data-sheet="results" role="region" aria-label="Résultats">
          <div className="handle" />
          {searchLevel === 'entity' && (
            <>
              <div className="sheet-head">
                <div><div className="eyebrow">Vendeurs inscrits</div><h1>Entités trouvées</h1></div>
                <span className="status gray">{entityResults.length}</span>
              </div>
              <p className="lead mt-4">Recherche par nom de commerce ou de vendeur.</p>
              {entityLoading && <Skeleton variant="pitem" count={3} />}
              {!entityLoading && entityResults.length === 0 && (entityPlaceHint ? (
                <div className="cardbox">
                  <p className="sub">Aucun vendeur inscrit ne porte ce nom, mais <b>{entityPlaceHint.count} {entityPlaceHint.count > 1 ? 'lieux connus correspondent' : 'lieu connu correspond'}</b> : {entityPlaceHint.sample.join(', ')}{entityPlaceHint.count > entityPlaceHint.sample.length ? '…' : ''}.</p>
                  <p className="tiny muted">Ces lieux sont visibles sur la carte mais n’ont pas encore été revendiqués.</p>
                  <button className="btn sm mt-9" type="button" onClick={() => { setSearchLevel('offer'); void runSearch(query, currentSearchOptions()); }}>Voir ces lieux sur la carte</button>
                  <button className="btn ghost sm mt-6" type="button" onClick={() => { setSearchLevel('offer'); setSheet('search'); }}>Nouvelle recherche</button>
                </div>
              ) : (
                <div className="cardbox">
                  <p className="sub">Aucun commerce ni vendeur inscrit ne correspond à ce nom.</p>
                  <p className="tiny muted">Essayez de rechercher un produit ou un service directement.</p>
                  <button className="btn ghost sm mt-9" type="button" onClick={() => { setSearchLevel('offer'); setSheet('search'); }}>Chercher un produit ou lieu</button>
                </div>
              ))}
              <div className="hgrid">
                {entityResults.map((entity) => (
                  <button key={entity.id} type="button" className="hcard" onClick={() => void openEntity(entity.id)}>
                    <div className={`thumb${entity.trust === 'confirmed' ? '' : ' unclaimed'}`}>
                      {entity.trust === 'confirmed' && <span className="vmark">✓</span>}
                    </div>
                    <div className="body">
                      <b>{entity.name}</b>
                      <small>{entity.kind === 'individu' ? 'Personne seule' : 'Commerce / organisation'} · {entity.offerCount} offre{entity.offerCount > 1 ? 's' : ''}</small>
                      {entity.address && <small>{entity.address}</small>}
                    </div>
                  </button>
                ))}
              </div>
              <WebSearchResultsSection
                query={searchCommitted.query || query}
                onClaimWebEntity={() => setSheet('organizations')}
              />
            </>
          )}
          {searchLevel !== 'entity' && (<>
          <div className="sheet-head">
            <div><div className="eyebrow">Résultats près de vous</div><h1>Facilités proches</h1></div>
            <span className="status gray">{results.length}</span>
          </div>
          {role === 'buyer' && (
            <div className="sortbar mt-8">
              <button type="button" className="sortchip active" onClick={() => setSearchLevel('offer')}>Offres &amp; lieux</button>
              <button type="button" className="sortchip" onClick={() => { setSearchLevel('entity'); if (query.trim()) void runEntitySearch(query.trim()); }}>Vendeurs &amp; sites</button>
              {(['all', 'physical', 'digital', 'service'] as SearchChannel[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  className={`sortchip${searchChannel === ch ? ' active' : ''}`}
                  onClick={() => {
                    setSearchChannel(ch);
                    if (sessionUser && query.trim()) void runSearch(query.trim(), { ...currentSearchOptions(), channel: ch });
                  }}
                >
                  {ch === 'all' ? 'Tout' : ch === 'physical' ? 'Sur place' : ch === 'digital' ? 'En ligne' : 'Services'}
                </button>
              ))}
            </div>
          )}
          {resultsLoading && <Skeleton variant="hcard" count={3} />}
          {error && !resultsLoading && <p className="sub" role="alert">{error}</p>}
          {!resultsLoading && !error && results.length === 0 && (
            <div className="cardbox">
              <p className="sub">Aucune fourniture ne correspond à ces contraintes ici. Essayez d'élargir la distance ou le budget.</p>
              <button className="btn ghost sm mt-9" onClick={() => setSheet('search')}>Élargir les contraintes</button>
              <button className="btn ghost sm mt-6" onClick={() => void saveCurrentSearch(true)}>Sauvegarder cette recherche</button>
            </div>
          )}
          {/* SEARCH-01 — le tri des résultats (absent avant). « Plus proche » demande
              la position ; sans position, l'ordre serveur est conservé (jamais inventé). */}
          {!resultsLoading && !error && results.length > 1 && (
            <div className="sortbar mt-8">
              {RESULTS_SORTS.map((option) => (
                <button key={option.key} type="button" className={`sortchip${resultsSort === option.key ? ' active' : ''}`} onClick={() => chooseResultsSort(option.key)}>{option.label}</button>
              ))}
            </div>
          )}
          <div className="hgrid" id="hgrid" onScroll={handleResultsScroll}>
            {orderedResults.map((facility) => {
              const facilityCardPrice = typeof facility.minPriceMinor === 'number'
                ? priceDisplay({
                    prixOriginal: facility.minPriceOriginalMinor ?? facility.minPriceMinor,
                    prixReduit: facility.minPriceMinor,
                    currency: facility.priceCurrency ?? null,
                  })
                : null;
              const verdict = evaluateInstantAvailabilityVerdict({
                availabilityState: facility.availabilityState ?? null,
                signalOrigin: facility.plan === 'pro_active' ? 'live_stock_ledger' : 'declared_catalogue',
                availableStock: facility.productCount > 0 ? Math.max(1, searchConstraints.quantiteMin ?? 1) : 0,
                requestedQty: searchConstraints.quantiteMin ?? 1,
                expiresAt: facility.availabilityExpiresAt ?? null,
                sellerProActive: facility.plan === 'pro_active',
                nowMs: freshnessTick,
              });
              const hasHolidayPromo = (facility.maxDiscountPercent ?? 0) >= 15;
              return (
              <button
                key={facility.id}
                data-fid={facility.id}
                type="button"
                className={`hcard${resultsFollowId === facility.id ? ' focused' : ''}`}
                onMouseEnter={() => {
                  if (resultsFollowId !== facility.id) {
                    setResultsFollowId(facility.id);
                    resultsFollowKeyCounter.current = resultsFollowKeyCounter.current + 1;
                    setFollowTarget({ latitude: facility.latitude, longitude: facility.longitude, key: `hover-${facility.id}-${resultsFollowKeyCounter.current}` });
                  }
                }}
                onFocus={() => {
                  if (resultsFollowId !== facility.id) {
                    setResultsFollowId(facility.id);
                    resultsFollowKeyCounter.current = resultsFollowKeyCounter.current + 1;
                    setFollowTarget({ latitude: facility.latitude, longitude: facility.longitude, key: `focus-${facility.id}-${resultsFollowKeyCounter.current}` });
                  }
                }}
                onClick={() => void handlePinSelect(facility)}
              >
                <div className={`thumb${facility.trust === 'unconfirmed' ? ' unclaimed' : ''}`}>
                  {facility.trust === 'confirmed' && <span className="vmark" aria-label="Vérifié">✓</span>}
                </div>
                <div className="body">
                  <b>{facility.name}</b>
                  <small>{facility.category} · {facility.productCount} produit{facility.productCount > 1 ? 's' : ''}</small>
                  {facilityCardPrice && (
                    <span className="pr price-row">
                      <span>dès {facilityCardPrice.price}</span>
                      {facilityCardPrice.original && <span className="old">{facilityCardPrice.original}</span>}
                      {facilityCardPrice.promo && <span className={`promo${hasHolidayPromo ? ' holiday' : ''}`}>{facilityCardPrice.promo}</span>}
                    </span>
                  )}
                  <span className="inline-row-gap mt-4">
                    <span className={`status ${verdict.status === 'verified_instant' ? 'ok' : verdict.status === 'unavailable' ? 'gray' : 'warn'}`}>{verdict.shortLabel}</span>
                    {facility.websiteUrl && <span className="status ink"><Globe size={10} /> Site</span>}
                    {facility.facilityType === 'digital' && !facility.websiteUrl && <span className="status gray">En ligne</span>}
                    {facility.sponsored && <span className="status gold">Sponsorisé</span>}
                  </span>
                </div>
              </button>
              );
            })}
          </div>
          <WebSearchResultsSection
            query={searchCommitted.query || query}
            onClaimWebEntity={() => setSheet('organizations')}
          />
          {/* SEARCH-02 (D-03) — la barre de fraîcheur de la maquette (results L537), dérivée
              de la fenêtre d'expiration des offres : vivante / vieillissante / non confirmée.
              Elle dit ce qui est vrai — jamais un faux « vérifiée » (règle R-F). */}
          {!resultsLoading && !error && (() => {
            const fresh = worstFreshness(orderedResults.map((f) => ({ availabilityState: f.availabilityState, availabilityExpiresAt: f.availabilityExpiresAt ?? null })), freshnessTick);
            return (
              <div className={`freshbar${fresh.level === 'expired' ? ' expired' : fresh.level === 'stale' ? ' stale' : ''}`} role="status">
                <span className="fdot" />{freshnessLabel(fresh, freshnessTick)}
              </div>
            );
          })()}
          {!resultsLoading && !error && results.length > 0 && (
            <div className="avail-honest-box confirm" role="note">
              <div className="avail-honest-head">
                <b className="tiny">Vérification exacte avant déplacement</b>
                <span className="ai-ready-pill">Suivi Pro compatible IA</span>
              </div>
              <p className="avail-honest-copy">Une réponse ancienne ne garantit pas la quantité exacte à la seconde près. Lancez une confirmation directe (ou groupée) pour vérifier la disponibilité et verrouiller votre échange via Omni.</p>
            </div>
          )}
          {shouldRenderAdSlot({ surface: 'results', isProSubscriber: buyerProStatus?.plan === 'pro_active', isOnline }) && (
            <BoostShowcaseCard creative={null} />
          )}
          <div className="btnrow mt-10">
            <button className="btn ghost sm" type="button" disabled={results.length < 2} title={results.length < 2 ? 'Sélectionnez au moins 2 résultats' : undefined} onClick={() => void openCompare()}>Comparer</button>
            <button className="btn sm" type="button" disabled={results.length === 0} title={results.length === 0 ? 'Aucun résultat à comparer' : undefined} onClick={() => void openBulk()}>Dispo groupée</button>
          </div>
          </>)}
        </section>
      )}
      {sheet === 'bulk' && (
        <section className="sheet h-mid" data-sheet="bulk" role="region" aria-label="Disponibilité groupée">
          <div className="handle" />
          <div className="sheet-head">
            {bulkOrigin === 'fiche' && bulkResults
              ? <div><div className="eyebrow">Demandes manuelles</div><h1>Plusieurs produits, une facilité</h1></div>
              : <div><div className="eyebrow">Demande bulk</div><h1>Un besoin, plusieurs facilités</h1></div>}
          </div>
          {bulkOrigin === 'fiche' && bulkResults && (
            <p className="tiny muted">Gratuit : chaque produit fait l'objet d'une vérification manuelle auprès de cette facilité.</p>
          )}
          <p className="tiny muted">Sélectionnez au moins 2 facilités : coût fixe de <b>1 crédit par besoin</b> (jusqu’à 100 entités interrogées). La demande auprès d'une seule facilité reste gratuite.</p>
          {!bulkLoading && !bulkResults && bulkCost.count > 0 && (() => {
            const calib = calibrateBulkCredits((bulkFacilities ?? []).length, bulkCost.count);
            return (
              <div className="bulk-calib-bar" role="status">
                <span>Portée calibrée : <b>{calib.entitiesTargeted}</b> entité{calib.entitiesTargeted > 1 ? 's' : ''}</span>
                <span className="status ok">{calib.creditsRequired.toFixed(2).replace('.', ',')} crédit (1 = 100 max)</span>
              </div>
            );
          })()}
          {!bulkLoading && !bulkResults && bulkCreditSummary && (
            <div className={`cardbox mt-8 ${bulkCost.cost > (bulkCreditSummary?.creditsRemaining ?? 0) ? 'dash' : ''}`}>
              <div className="inline-row-between">
                <div>
                  <b className="tabular">{bulkCost.count} commerce{bulkCost.count > 1 ? 's' : ''} sélectionné{bulkCost.count > 1 ? 's' : ''}</b><br />
                  <span className="tiny muted tabular">Coût estimé : <b>{bulkCost.cost} crédit{bulkCost.cost > 1 ? 's' : ''} groupé{bulkCost.cost > 1 ? 's' : ''}</b></span>
                </div>
                <span className="status ok tabular">Solde : {bulkCreditSummary?.creditsRemaining ?? 0} · après envoi : {bulkCost.remaining}</span>
              </div>
              {bulkCost.remaining < 0 && (
                <p className="sub mt-6" role="alert">
                  Solde insuffisant : il manque {-bulkCost.remaining} crédit{-bulkCost.remaining > 1 ? 's' : ''}.{' '}
                  <button type="button" className="textbtn text-link-btn" onClick={() => void openWallet()}>Ajoutez un pack de crédits</button> pour lancer votre demande groupée.
                </p>
              )}
            </div>
          )}
          {!bulkLoading && !bulkResults && bulkFacilities && (
            <div className="sortbar mt-8">
              {([null, 5, 10, 25, 50] as const).map((rayon) => (
                <button key={String(rayon)} type="button" className={`sortchip${bulkRayon === rayon ? ' active' : ''}`} onClick={() => setBulkRayon(rayon)}>
                  {rayon === null ? 'Toutes' : `≤ ${rayon} km`}
                </button>
              ))}
            </div>
          )}
          {!bulkLoading && !bulkResults && bulkFacilities && (
            <div className="inline-row-between mt-6">
              <span className="tiny muted">Rayon mesuré depuis le centre de la carte.</span>
              <span>
                <button type="button" className="textbtn" onClick={() => setBulkSelection(Object.fromEntries((bulkFacilities ?? []).map((facility) => [facility.id, true])))}>Tout cocher</button>
                <button type="button" className="textbtn ml-8" onClick={() => setBulkSelection({})}>Aucune</button>
              </span>
            </div>
          )}
          {bulkLoading && <Skeleton variant="pitem" count={4} />}
          {bulkErrors && !bulkLoading && !bulkSending && !bulkResults && <p className="sub" role="alert">{bulkErrors}</p>}
          {!bulkLoading && !bulkResults && (
            <div className="plist" id="bulkList">
              {(bulkFacilities ?? []).map((facility) => {
                const detail = bulkDetails[facility.id];
                const products = detail?.products ?? [];
                const selected = bulkSelection[facility.id] ?? false;
                return (
                  <button key={facility.id} type="button" className={`pitem${selected ? ' sel' : ''}`} aria-pressed={selected} onClick={() => setBulkSelection((current) => ({ ...current, [facility.id]: !current[facility.id] }))}>
                    <span className={`chk${selected ? ' on' : ''}`} aria-hidden="true">{selected ? '✓' : ''}</span>
                    <span className="flex-1">
                      <b>{facility.name}</b><br /><span className="tiny muted tabular">{facility.category} · {facility.plan} · {facility.productCount} produits</span>
                      {products.filter((p) => p.stockLoueOmni > 0).length > 0 && <span className="tiny muted block mt-2 tabular">ex. {products.filter((p) => p.stockLoueOmni > 0)[0].name} · {moneyOrQty(products.filter((p) => p.stockLoueOmni > 0)[0].stockLoueOmni)} dispo</span>}
                      {products.length === 0 && <span className="status gray mt-4">Aucun produit référencé</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {!bulkLoading && !bulkResults && (
            <button className="btn ok mt-10" type="button" disabled={bulkSending || bulkCost.count === 0 || (bulkCost.remaining < 0 && bulkCost.cost > 0)} onClick={() => void sendBulk()}>
              {bulkSending ? 'Envoi en cours…' : bulkCost.count === 0 ? 'Sélectionnez au moins un commerce' : `Envoyer la demande groupée (${bulkCost.count} lieux · ${bulkCost.cost} crédit${bulkCost.cost > 1 ? 's' : ''})`}
            </button>
          )}
          {!bulkLoading && bulkResults && (
            <>
              <div className="compare-scroll">
                <table className="compare-table" aria-label="Comparatif live Bulk">
                  <thead>
                    <tr>
                      <th>Commerce</th>
                      <th>Stock</th>
                      <th>Statut</th>
                      <th>Suite</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bulkResults.map((row) => {
                      const canAct = row.status === 'available' || row.status === 'partial' || row.status === 'submitted';
                      return (
                        <tr key={row.facilityId}>
                          <td>
                            <b>{row.facilityName}</b>
                            <span className="tiny muted block">{row.productName} · Avantage Omni inclus</span>
                          </td>
                          <td className="tabular">{row.quantityAvailable !== null ? `${row.quantityAvailable} dispo` : 'En attente'}</td>
                          <td>
                            <span className={`status ${row.status === 'available' ? 'ok' : row.status === 'partial' ? 'ink' : row.status === 'unavailable' || row.status === 'expired' ? 'dash' : 'gray'}`}>{bulkLabel(row.status)}</span>
                            {row.observedAt && <span className="tiny muted block tabular">{new Date(row.observedAt).toLocaleTimeString('fr-FR')}</span>}
                          </td>
                          <td>
                            <button
                              className="btn ok sm btn-xs-auto"
                              type="button"
                              disabled={!canAct || bulkSending}
                              onClick={() => startFlow({ id: row.facilityId, name: row.facilityName }, { id: row.productId, name: row.productName })}
                            >
                              Room + Code
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="freshbar"><span className="fdot" />Stock vérifié à l’instant : reflète la quantité réservable via Omni, jamais une promesse vague</div>
              <div className="btnrow">
                <button className="btn ghost sm" type="button" onClick={() => { setBulkResults(null);}}>Choisir d’autres lieux</button>
                <button className="btn ok sm" type="button" disabled={bulkSending || bulkResults.every((r) => r.status !== 'available' && r.status !== 'partial')} onClick={() => { const pick = bulkResults.find((r) => r.status === 'available' || r.status === 'partial'); if (pick) { startFlow({ id: pick.facilityId, name: pick.facilityName }, { id: pick.productId, name: pick.productName }); } }}>Poursuivre vers l’achat</button>
              </div>
            </>
          )}
        </section>
      )}
      {sheet === 'compare' && (
        <section className="sheet h-mid" data-sheet="compare" role="region" aria-label="Comparer">
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Comparateur</div><h1>Commerces à comparer</h1></div>
          </div>
          <div className="sortbar">
            {([['match', 'Meilleur match'], ['distance', 'Plus proche'], ['price', 'Prix le plus bas'], ['remise', 'Meilleur écart']] as const).map(([key, label]) => (
              <button key={key} type="button" className={`sortchip${compareSort === key ? ' active' : ''}`} onClick={() => setCompareSort(key)}>{label}</button>
            ))}
          </div>
          {compareBlocked > 0 && (
            <div className="cardbox mt-8">
              <div className="inline-row-between">
                <p className="sub flex-1"><b>Acheteur Pro</b> · vous ne voyez que {compareQuotaFor(buyerProStatus?.plan)} de {compareBlocked + compareQuotaFor(buyerProStatus?.plan)} établissements. Passez Pro pour comparer jusqu’à {COMPARE_QUOTA_PRO}.</p>
                <button className="btn sm btn-xs-auto shrink-0" onClick={() => { setSheet('plans'); }}>Passer Pro</button>
              </div>
            </div>
          )}
          <div className="seller-list-stack mt-8">
            {[...compareResults].sort((a2,b2) => compareFacilities(a2,b2,compareSort, bulkDetails)).map((facility) => {
              const detail = bulkDetails[facility.id];
              const product = detail?.products?.find((p) => p.stockLoueOmni > 0) ?? detail?.products?.[0];
              // An offer price carries its OWN currency, not the viewer's market (D-LOC-3).
              const cheapest = detail?.products?.length ? detail.products.reduce((a, b) => (b.prixReduit < a.prixReduit ? b : a)) : null;
              const cheapestPd = cheapest ? priceDisplay(cheapest) : null;
              return (
                <button key={facility.id} type="button" className="cardbox card-btn" onClick={() => { if (facility.trust !== 'unclaimed' && product) { startFlow({ id: facility.id, name: facility.name, latitude: facility.latitude, longitude: facility.longitude }, { id: product.id, name: product.name, priceKind: product.priceKind ?? null, listedPriceMinor: product.prixReduit ?? null }); } else { setSheet('facility'); void handlePinSelect(facility); } }}>
                  <div className="inline-row-between">
                    <div className="flex-1"><b>{facility.name}</b><br /><span className="tiny muted">{facility.category} · {facility.plan}</span></div>
                    {cheapestPd ? <span className="status ok price-row tabular">dès {cheapestPd.price}{cheapestPd.original && <span className="old">{cheapestPd.original}</span>}</span> : <span className="status gray">Indisponible</span>}
                  </div>
                  {product && <p className="tiny muted mt-4 tabular">{product.name} · {moneyOrQty(product.stockLoueOmni)}</p>}
                </button>
              );
            })}
          </div>
          <button className="btn ok mt-10" type="button" onClick={() => { const pick = [...compareResults].find((f) => f.trust && f.trust !== 'unclaimed'); if (pick) { const product = bulkDetails[pick.id]?.products?.find((p) => p.stockLoueOmni > 0) ?? bulkDetails[pick.id]?.products?.[0]; if (product) { startFlow({ id: pick.id, name: pick.name, latitude: pick.latitude, longitude: pick.longitude }, { id: product.id, name: product.name }); } } }}>Choisir & acheter</button>
        </section>
      )}
      {sheet === 'qr' && (
        <section className="sheet h-mid festive-sheet" data-sheet="qr" role="dialog" aria-modal="true" aria-label="Scanner un QR">
          <SheetSnowStrip />
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Accès direct à une entité</div><h1>{qrTarget === 'entity' ? 'QR de l’entreprise' : 'QR du lieu sur la carte'}</h1></div>
            <button type="button" className="sheet-close" onClick={() => setSheet('none')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {qrError && <p className="sheet-alert" role="alert">{qrError}</p>}
          <QrErrorBoundary onClose={() => setSheet('none')} title="Scanner QR de l’entreprise">
            <Suspense fallback={<SkeletonDetail />}>
              <PublicQrScannerSheet key={`${qrTarget}-${qrScanKey}`} target={qrTarget} onDetected={(id: string) => void (qrTarget === 'entity' ? handleEntityQrDetected(id) : handleQrDetected(id))} onClose={() => setSheet('none')} />
            </Suspense>
          </QrErrorBoundary>
          <div className="qr-dual-explainer mt-10">
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setQrGuide3dOpen((open) => !open)}
              aria-expanded={qrGuide3dOpen}
            >
              <QrCode size={14} aria-hidden="true" />
              <span>{qrGuide3dOpen ? 'Masquer la vue 3D des 2 QR' : 'Différence : QR d’entreprise vs QR de transaction'}</span>
            </button>
            {qrGuide3dOpen && (
              <div className="qr-3d-stage mt-8">
                <Suspense fallback={<div className="festive-home-loading" role="status">Vue 3D…</div>}>
                  <OmniChristmasCanvas preset="dual_qr" festiveLevel="subtle" />
                </Suspense>
              </div>
            )}
          </div>
        </section>
      )}
      {(sheet === 'facility' || (desktop && showMenuOnRight && leftContext === 'facility')) && (
        <section className="sheet h-full" data-sheet="facility" role="region" aria-label="Facilité">
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Lieu vérifiable</div><h1>{selectedFacility?.name ?? 'Lieu inconnu'}</h1></div>
            {selectedFacility && (
              <button type="button" className={`iconbtn fav-icon-btn${favoriteFacilityIds.has(selectedFacility.id) ? ' on' : ''}`} aria-label={favoriteFacilityIds.has(selectedFacility.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'} title={favoriteFacilityIds.has(selectedFacility.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'} onClick={() => void toggleFavorite(selectedFacility.id)}>
                <Star size={20} fill={favoriteFacilityIds.has(selectedFacility.id) ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>
          {facilityLoading && <SkeletonDetail rows={4} />}
          {!facilityLoading && selectedFacility && (
            <div>
              <div className={`fhero${selectedFacility.trust === 'unclaimed' ? ' unclaimed' : ''}`}><span className="tag">{selectedFacility.category}</span></div>
              <div className="facility-badges-row">
                {selectedFacility.trust === 'confirmed' && <span className="status ok">Confirmée</span>}
                {selectedFacility.trust === 'unconfirmed' && <span className="status warn">À confirmer</span>}
                {selectedFacility.trust === 'unclaimed' && <span className="status gray">Non revendiquée</span>}
                <span className="status ok">Ouvert</span>
              </div>
              {selectedFacility.trust === 'unclaimed' && (
                <div className="cardbox mt-8 unclaimed-calm-card">
                  <div className="eyebrow">Fiche publique non revendiquée</div>
                  <p className="sub mt-4">Ce lieu est localisé sur la carte, sans offre ni stock confirmés par son propriétaire.</p>
                  <button className="btn mt-10" type="button" disabled={claimState === 'loading'} onClick={() => void startClaim(selectedFacility!)}>{claimState === 'loading' ? 'Ouverture du brouillon…' : 'Revendiquer ce lieu'}</button>
                </div>
              )}
              {claimState === 'success' && claimResult && (
                <div className="cardbox mt-8" role="status">
                  <p className="sub"><CheckCircle2 size={15} /> Brouillon ouvert. La preuve et la revue Omni restent nécessaires.</p>
                  <button className="btn mt-8" type="button" onClick={() => setSheet('claim')}>Ouvrir le parcours de preuve</button>
                </div>
              )}
              {selectedFacility.trust !== 'unclaimed' && (
                <>
                  {selectedFacility.entityId && (
                    <button className="btn ghost sm mt-6" type="button" onClick={() => openEntityOfFacility(selectedFacility)}>Voir la page de l’entité</button>
                  )}
                  {highlightedProductId && (() => {
                    const spotProduct = rankedFacilityProducts.find((p) => p.id === highlightedProductId);
                    if (!spotProduct) return null;
                    const pd = priceDisplay(spotProduct);
                    const spotCarac = offerCharacteristics(spotProduct);
                    const spotTrust = offerTrustLabel({ integrity: spotProduct.integrity, reputation: spotProduct.reputation });
                    const facVerdict = evaluateInstantAvailabilityVerdict({
                      availabilityState: selectedFacility.availabilityState ?? null,
                      signalOrigin: selectedFacility.plan === 'pro_active' ? 'live_stock_ledger' : 'declared_catalogue',
                      availableStock: Math.max(0, spotProduct.stockLoueOmni),
                      requestedQty: searchConstraints.quantiteMin ?? 1,
                      expiresAt: selectedFacility.availabilityExpiresAt ?? null,
                      sellerProActive: selectedFacility.plan === 'pro_active',
                      nowMs: freshnessTick,
                    });
                    return (
                      <div className="fac-spotlight-card mt-8">
                        <div className="inline-row-between">
                          <span className="status ink">Produit recherché · « {searchedTerm} »</span>
                          <span className={`status ${facVerdict.status === 'verified_instant' ? 'ok' : 'warn'}`}>
                            {spotProduct.stockLoueOmni > 0 ? facVerdict.shortLabel : 'À valider'}
                          </span>
                        </div>
                        <div className="fac-spotlight-row mt-6">
                          {primaryOfferVisual(spotProduct.media) && (
                            <img className="fac-spotlight-thumb" src={primaryOfferVisual(spotProduct.media)!} alt={spotProduct.name} loading="lazy" />
                          )}
                          <div className="fac-spotlight-info">
                            <b>{spotProduct.name}</b>
                            <span className="pr price-row mt-2">
                              <span>{pd.price}</span>
                              {pd.original && <span className="old">{pd.original}</span>}
                              {pd.promo && <span className="promo">{pd.promo}</span>}
                            </span>
                            {spotCarac.length > 0 && (
                              <span className="tiny muted block mt-2">{spotCarac.map((c) => c.value).join(' · ')}</span>
                            )}
                            <span className={`trust block mt-2${spotTrust.ok ? ' ok' : ''}${spotTrust.muted ? ' muted' : ''}`}>
                              {spotTrust.text}
                            </span>
                          </div>
                        </div>
                        {buyerControlsVisible && (
                          <div className="btnrow mt-8">
                            <button
                              className="btn ok"
                              type="button"
                              onClick={() => startFlow(
                                { id: selectedFacility.id, name: selectedFacility.name, latitude: selectedFacility.latitude, longitude: selectedFacility.longitude },
                                { id: spotProduct.id, name: spotProduct.name, priceKind: spotProduct.priceKind ?? null, listedPriceMinor: spotProduct.prixReduit ?? null },
                              )}
                            >
                              Vérifier en direct
                            </button>
                            <button
                              className="btn ghost sm btn-auto"
                              type="button"
                              onClick={() => openSignal(spotProduct.id, spotProduct.name)}
                            >
                              Signaler
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  <details className="fac-accordion mt-8" open={!highlightedProductId}>
                    <summary>Détails du lieu, avantages &amp; niveau de confiance</summary>
                    <div className="fac-accordion-body">
                      <div className="cardbox mt-6">
                        <div className="kv"><span>Localisation</span><b>{selectedFacility.address ?? 'Non renseignée'}</b></div>
                        {facilityFormLabel(selectedFacility) && (
                          <div className="kv"><span>Forme</span><b>{facilityFormLabel(selectedFacility)}</b></div>
                        )}
                        {buyerControlsVisible && selectedFacility.latitude != null && selectedFacility.longitude != null && (
                          <div className="mt-6">
                            <button
                              className="btn ghost sm"
                              type="button"
                              disabled
                              aria-disabled="true"
                            >
                              Itinéraire vers ce vendeur
                            </button>
                            <p className="tiny muted mt-4">
                              Requis : votre intention d’achat. Utilisez « Demander la disponibilité » pour débloquer l’itinéraire.
                            </p>
                          </div>
                        )}
                      </div>
                      {(() => {
                        const facVerdict = evaluateInstantAvailabilityVerdict({
                          availabilityState: selectedFacility.availabilityState ?? null,
                          signalOrigin: selectedFacility.plan === 'pro_active' ? 'live_stock_ledger' : 'declared_catalogue',
                          availableStock: selectedFacility.products.reduce((acc, item) => acc + Math.max(0, item.stockLoueOmni), 0),
                          requestedQty: searchConstraints.quantiteMin ?? 1,
                          expiresAt: selectedFacility.availabilityExpiresAt ?? null,
                          sellerProActive: selectedFacility.plan === 'pro_active',
                          nowMs: freshnessTick,
                        });
                        return (
                          <div className={`avail-honest-box mt-6 ${facVerdict.status === 'verified_instant' ? 'live' : 'confirm'}`}>
                            <div className="avail-honest-head">
                              <span className={`status ${facVerdict.status === 'verified_instant' ? 'ok' : 'warn'}`}>{facVerdict.shortLabel}</span>
                              {facVerdict.aiAutomationReady && <span className="ai-ready-pill">Pro · Automatisation prête</span>}
                            </div>
                            <p className="avail-honest-copy">{facVerdict.detail}</p>
                          </div>
                        );
                      })()}
                      {(() => {
                        const facBenefit = entityBenefitLabel(selectedFacility.products);
                        if (!facBenefit) return null;
                        return (
                          <div className="editorial-banner mt-6" data-testid="facility-benefit">
                            <div className="editorial-banner-head">
                              <span className="editorial-banner-title">Offres vérifiées sur ce lieu</span>
                              <span className="gold-pill-badge">{facBenefit}</span>
                            </div>
                            <p className="tiny muted">Sélectionnez un article ci-dessous pour vérifier le stock réel en retrait ou en livraison.</p>
                          </div>
                        );
                      })()}
                      {(sharedListings && sharedListings.length > 0 || selectedFacility.products.some((p) => p.uniquenessKind === 'piece_unique')) && (
                        <div className="shared-asset-card mt-6">
                          <div className="inline-row-between">
                            <div>
                              <div className="eyebrow">Actif partagé · Multi-annonceurs</div>
                              <b className="tiny">1 bien physique · offres classées par preuve</b>
                            </div>
                            <span className="status ok">Anti-doublon actif</span>
                          </div>
                          {(sharedListings ?? []).map((item) => (
                            <div key={item.id} className="shared-asset-row">
                              <div>
                                <b>{item.sellerName}</b>
                                <span className="tiny muted block">{item.roleLabel}{item.mandateInfo ? ` · ${item.mandateInfo}` : ''}</span>
                              </div>
                              <span className={`status ${item.role === 'owner_verified' ? 'ok' : item.role === 'mandated_agent' ? 'ink' : 'gray'}`}>
                                {item.role === 'owner_verified' ? 'Prioritaire ✓' : item.role === 'mandated_agent' ? 'Mandaté' : 'Non confirmé'}
                              </span>
                            </div>
                          ))}
                          <div className="mt-8">
                            <div className="inline-field-row">
                              <input className="fld" value={sharedReclaimNote} onChange={(e) => setSharedReclaimNote(e.target.value)} placeholder="Preuve titre / carte grise (propriétaire)" aria-label="Justificatif de propriété" />
                              <button
                                className="btn ghost sm btn-auto"
                                type="button"
                                disabled={sharedReclaimBusy}
                                onClick={() => {
                                  if (!selectedFacility) return;
                                  setSharedReclaimBusy(true);
                                  setSharedReclaimMsg(null);
                                  void (async () => {
                                    try {
                                      const token = await getAuthToken();
                                      if (!token) {
                                        setSharedReclaimMsg('Connectez-vous pour revendiquer la propriété de ce bien.');
                                        return;
                                      }
                                      const assetKey = sharedListings?.[0]?.assetKey ?? selectedFacility.id;
                                      const res = await submitSharedAssetReclaim({
                                        token,
                                        facilityId: selectedFacility.id,
                                        assetKey,
                                        justification: sharedReclaimNote.trim() || 'Demande de priorité propriétaire',
                                      });
                                      if (res.ok && res.data) {
                                        setSharedReclaimMsg('Revendication prioritaire transmise à l’équipe vérification.');
                                        setSharedReclaimNote('');
                                      } else {
                                        setSharedReclaimMsg(res.error?.message ?? 'Envoi impossible pour le moment.');
                                      }
                                    } finally {
                                      setSharedReclaimBusy(false);
                                    }
                                  })();
                                }}
                              >
                                {sharedReclaimBusy ? 'Envoi…' : 'Revendiquer ce bien'}
                              </button>
                            </div>
                            {sharedReclaimMsg && <p className="sheet-notice" role="status">{sharedReclaimMsg}</p>}
                          </div>
                        </div>
                      )}
                      {typeof selectedFacility.existenceLevel === 'number' && (
                        <div className="mt-6">
                          <span className="exlevel">Niveau {selectedFacility.existenceLevel} · {EXISTENCE_LEVELS[selectedFacility.existenceLevel]?.label}</span>
                          <div className="stepline" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <i key={i} className={i <= selectedFacility.existenceLevel! ? 'on' : ''} />)}</div>
                          <div className="steplabels"><span>0 {EXISTENCE_LEVELS[0]?.label}</span><span>4 {EXISTENCE_LEVELS[4]?.label}</span></div>
                        </div>
                      )}
                    </div>
                  </details>
                </>
              )}
              {isOwnFacility && (
                <div className="cardbox">
                  <p className="sub">Ce lieu vous appartient. Retrouvez vos offres, vos quantités et vos demandes en cours dans votre espace vendeur.</p>
                  <button className="btn mt-8 w-full" type="button" onClick={() => { setRole('seller'); setSheet('seller'); if (sessionUser) void loadSellerWorkspace(); }}>Gérer ce lieu dans mon espace</button>
                </div>
              )}
              {role === 'admin' && adminTools && (
                <div className="cardbox mt-8">
                  <p className="sub">En mode équipe, ce point s’ouvre en dossier de contrôle et jamais en parcours d’achat.</p>
                  <button className="btn mt-8 w-full" type="button" onClick={() => setSheet('admin')}>Ouvrir la console de contrôle</button>
                </div>
              )}
              {role === 'operator' && (
                <div className="cardbox mt-8">
                  <p className="sub">{adminTools ? 'Votre tournée rassemble les constats terrain et la vue entité ; les décisions de revue et de rôles restent dans la console.' : 'Votre tournée rassemble les constats terrain et la vue entité, en toute autonomie.'}</p>
                  <div className="btnrow mt-8">
                    <button className="btn" type="button" onClick={() => void openTour()}>Ouvrir ma tournée</button>
                    {adminTools && <button className="btn ghost" type="button" onClick={() => setSheet('admin')}>Console de contrôle</button>}
                  </div>
                </div>
              )}
              {claimState === 'error' && <p className="sheet-alert" role="alert">{claimError}</p>}
              {selectedFacility.products.length === 0 && selectedFacility.trust !== 'unclaimed' && (
                <div className="cardbox mt-8">
                  <p className="sub">Aucune offre publiée ici pour l’instant.</p>
                  <p className="tiny muted">Dès que l’entité publiera ses articles disponibles, ils apparaîtront immédiatement dans les recherches.</p>
                </div>
              )}
              {selectedFacility.trust !== 'unclaimed' && selectedFacility.products.length > 0 && <div className="label mt-8">{highlightedProductId ? 'Autres offres de ce lieu' : (buyerControlsVisible ? 'Sélectionnez les articles à vérifier ensemble ici' : 'Offres publiées par ce lieu')}</div>}
              {rankedFacilityProducts.map((product) => {
                const on = buyerControlsVisible && facProductSel.includes(product.id);
                const highlighted = product.id === highlightedProductId;
                const carac = offerCharacteristics(product);
                const trust = offerTrustLabel({ integrity: product.integrity, reputation: product.reputation });
                const pd = priceDisplay(product);
                return (
                  <div className={`pitem${on ? ' sel' : ''}${highlighted ? ' searched searched-pitem' : ''} ${buyerControlsVisible ? 'cursor-pointer' : 'cursor-default'}`} key={product.id} role={buyerControlsVisible ? 'button' : undefined} tabIndex={buyerControlsVisible ? 0 : undefined} onClick={buyerControlsVisible ? () => setCarts((current) => toggleCartProduct(current, selectedFacility.id, product.id)) : undefined}>
                    {buyerControlsVisible && <span className={`chk${on ? ' on' : ''}`} aria-hidden="true">{on ? '✓' : ''}</span>}
                    {primaryOfferVisual(product.media)
                      ? <img className="pthumb" src={primaryOfferVisual(product.media)!} alt="" loading="lazy" />
                      : <span className="pthumb" />}
                    <span><b>{product.name}</b>{highlighted && <span className="status ink ml-6">Recherché</span>}<small>{product.stockLoueOmni > 0 ? 'En stock' : 'À valider'}</small>{carac.length > 0 && <small>{carac.map((c) => c.value).join(' · ')}</small>}
                      <span className={`trust${trust.ok ? ' ok' : ''}${trust.muted ? ' muted' : ''}`}>{trust.text}{trust.missing.length > 0 && <span className="miss"> · {trust.missing.join(', ')}</span>}</span>
                    </span>
                    <span className="pr price-row">
                      <span>{pd.price}</span>
                      {pd.original && <span className="old">{pd.original}</span>}
                      {pd.promo && <span className={`promo${product.pourcentageReduction >= 15 ? ' holiday' : ''}`}>{pd.promo}</span>}
                    </span>
                    {buyerControlsVisible && (
                      <div className="pitem-foot">
                        <span className="tiny muted">{on ? 'Sélectionné' : 'Appuyez pour sélectionner'}</span>
                        <button className="btn ghost sm btn-auto" type="button" title="Signaler un problème sur cette offre" onClick={(e) => { e.stopPropagation(); openSignal(product.id, product.name); }}>Signaler</button>
                      </div>
                    )}
                  </div>
                );
              })}
              {buyerControlsVisible && selectedFacility.products.length > 0 && selectedFacility.trust !== 'unclaimed' && (
                <div className="selbar">
                  <button className="btn ok" type="button" disabled={facProductSel.length === 0} onClick={() => {
                    const picked = selectedFacility.products.filter((p) => facProductSel.includes(p.id));
                    if (picked.length === 0) return;
                    if (picked.length === 1) {
                      startFlow({ id: selectedFacility.id, name: selectedFacility.name, latitude: selectedFacility.latitude, longitude: selectedFacility.longitude }, { id: picked[0].id, name: picked[0].name, priceKind: picked[0].priceKind ?? null, listedPriceMinor: picked[0].prixReduit ?? null });
                    } else {
                      void (async () => {
                        const token = await requireAuth({ kind: 'facility', returnTo: 'facility', facilityId: selectedFacility.id, facilityName: selectedFacility.name });
                        if (!token) return;
                        setBulkResults(null); setBulkErrors(null); setSheet('bulk');
                        setBulkOrigin('fiche');
                        const rows = await Promise.all(picked.map(async (product) => {
                          const res = await requestAvailability({ productId: product.id, facilityId: selectedFacility.id, quantity: 1, budgetMode: 'unlimited', budgetMinor: null, deliveryMode: 'retrait', note: null, token, idempotencyKey: 'fac-' + selectedFacility.id + '-' + product.id + '-' + crypto.randomUUID() });
                          return { facilityId: selectedFacility.id, facilityName: selectedFacility.name, productId: product.id, productName: product.name, status: (res.ok && res.data ? 'submitted' : 'error') as 'submitted' | 'error', quantityAvailable: null, observedAt: null };
                        }));
                        setBulkResults(rows);
                        setCarts((current) => clearFacilityCart(current, selectedFacility.id));
                      })();
                    }
                  }}>Demander la disponibilité (<span id="selCount">{facProductSel.length}</span>)</button>
                  {facProductSel.length > 0 && (
                    <button className="btn ghost sm mt-7" type="button" onClick={() => setCarts((current) => clearFacilityCart(current, selectedFacility.id))}>Vider la sélection</button>
                  )}
                  <p className="tiny muted text-center mt-6">{facProductSel.length === 0 ? 'Touchez un article ci-dessus pour vérifier son stock.' : 'Contact, itinéraire et preuve QR débloqués dès confirmation.'}</p>
                </div>
              )}
              {buyerControlsVisible && selectedFacility.latitude != null && selectedFacility.longitude != null && (
                <div className="cardbox mt-8">
                  <div className="kv"><span>Position</span><b className="tabular">{selectedFacility.latitude.toFixed(4)}, {selectedFacility.longitude.toFixed(4)}</b></div>
                  <p className="tiny muted mt-4">L’itinéraire et le contact direct s’ouvrent dès confirmation du vendeur.</p>
                </div>
              )}
              <SellerPublicReviewsCard facilityId={selectedFacility.id} />
            </div>
          )}
        </section>
      )}
      {sheet === 'entity' && selectedEntity && (
        <section className="sheet h-full" data-sheet="entity" role="region" aria-label="Entité">
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={30} />
              <div>
                <div className="eyebrow">Fiche vendeur</div>
                <h1>{selectedEntity.name}</h1>
              </div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet('results')} aria-label="Fermer"><X size={15} /></button>
          </div>

          <div className="entity-hero-card">
            {sanitizeExternalUrl(selectedEntity.coverUrl) && (
              <img className="entity-cover-img" src={sanitizeExternalUrl(selectedEntity.coverUrl)!} alt={`Couverture de ${selectedEntity.name}`} loading="lazy" />
            )}
            <div className="entity-hero-top">
              <span className={selectedEntity.trust === 'confirmed' ? 'status ok' : 'status gray'}>
                {selectedEntity.trust === 'confirmed' ? 'Confirmée' : selectedEntity.trust === 'unconfirmed' ? 'À confirmer' : 'Non revendiquée'}
              </span>
              <span className="entity-kind-tag">
                {selectedEntity.archetype
                  ? ENTITY_ARCHETYPE_LABEL[selectedEntity.archetype]
                  : selectedEntity.kind === 'individu' ? 'Particulier' : 'Commerce / organisation'}
              </span>
            </div>
            {sanitizeExternalUrl(selectedEntity.logoUrl) && (
              <div className="inline-row-gap">
                <img className="entity-logo-avatar" src={sanitizeExternalUrl(selectedEntity.logoUrl)!} alt="" loading="lazy" />
                <div>
                  <b>{selectedEntity.name}</b>
                  {selectedEntity.category && <span className="tiny muted block">{selectedEntity.category}</span>}
                </div>
              </div>
            )}
            {selectedEntity.bio && (
              <p className="tiny">{selectedEntity.bio}</p>
            )}
            <div className="entity-hero-meta">
              {selectedEntity.category && (
                <span><Store size={13} /> {selectedEntity.category}</span>
              )}
              {selectedEntity.address && (
                <span><MapPin size={13} /> {selectedEntity.address}</span>
              )}
              {selectedEntity.openingHours && (
                <span><Clock3 size={13} /> {formatOpeningHoursSummary(selectedEntity.openingHours)}</span>
              )}
              <span><PackageSearch size={13} /> {selectedEntity.offerCount} offre{selectedEntity.offerCount > 1 ? 's' : ''} publiée{selectedEntity.offerCount > 1 ? 's' : ''}</span>
            </div>
            {selectedEntity.openingHours?.note && (
              <p className="tiny muted">{selectedEntity.openingHours.note}</p>
            )}
            {selectedEntity.socialLinks && Object.values(selectedEntity.socialLinks).some((v) => sanitizeExternalUrl(v)) && (
              <div className="chips">
                {(['website', 'instagram', 'facebook', 'tiktok', 'youtube', 'linkedin'] as const).map((k) => {
                  const safe = sanitizeExternalUrl(selectedEntity.socialLinks?.[k]);
                  if (!safe) return null;
                  return (
                    <a key={k} className="chip" href={safe} target="_blank" rel="noopener noreferrer">
                      <Globe size={12} /> {k === 'website' ? 'Site' : k === 'linkedin' ? 'LinkedIn' : k}
                    </a>
                  );
                })}
              </div>
            )}
            <p className="entity-privacy-note">Le contact direct et l’itinéraire s’affichent dès confirmation de votre commande.</p>
          </div>

          {selectedEntity.branches && selectedEntity.branches.length > 1 && (
            <div className="entity-branches-box">
              <div className="menu-section-label">Branches &amp; points de cette entité ({selectedEntity.branches.length})</div>
              {selectedEntity.branches.map((branch) => (
                <button
                  key={branch.id}
                  type="button"
                  className="kv card-btn"
                  onClick={() => { setSheet('facility'); setSelectedId(branch.id); void handlePinSelect({ id: branch.id }); }}
                >
                  <span>
                    <b>{branch.name}</b>
                    {branch.address ? <span className="tiny muted block">{branch.address}</span> : null}
                  </span>
                  <span className={`status ${branch.operationalState === 'ouvert' ? 'ok' : 'gray'}`}>
                    {branch.operationalState === 'ouvert' ? 'Ouvert' : branch.operationalState === 'temporairement_indisponible' ? 'En pause' : 'Fermé'}
                  </span>
                </button>
              ))}
            </div>
          )}

          {selectedEntity.media && selectedEntity.media.length > 0 && (
            <EntityMediaEmbed items={selectedEntity.media} />
          )}

          {(() => {
            const benefit = entityBenefitLabel(selectedEntity.offers);
            if (!benefit) return null;
            return (
              <div className="editorial-banner holiday" data-testid="entity-benefit">
                <div className="editorial-banner-head">
                  <span className="editorial-banner-title">Vos avantages Omni ici</span>
                  <span className="holiday-pill-badge">{benefit}</span>
                </div>
                <p className="tiny muted">Lancez une vérification directe pour confirmer la disponibilité et sécuriser votre échange par QR, en retrait ou en livraison.</p>
              </div>
            );
          })()}

          {selectedEntity.offers.length === 0 ? (
            <div className="list-card-modern mt-10">
              <p className="sub">Cette entité n’a pas encore d’offre publiée.</p>
            </div>
          ) : (
            <div className="entity-offers-section">
              <div className="menu-section-label">Offres disponibles ({selectedEntity.offers.length})</div>
              <div className="offer-list-modern">
                {selectedEntity.offers.map((offer) => {
                  const carac = offerCharacteristics(offer);
                  const pd = priceDisplay(offer);
                  const inStock = offer.stockLoueOmni > 0;
                  const holidayPromo = offer.pourcentageReduction >= 15;
                  return (
                    <button
                      type="button"
                      className="offer-card-modern"
                      key={offer.id}
                      onClick={() => { setSheet('facility'); setSelectedId(offer.facilityId); void handlePinSelect({ id: offer.facilityId }); }}
                    >
                      {primaryOfferVisual(offer.media)
                        ? <img className="pthumb" src={primaryOfferVisual(offer.media)!} alt="" loading="lazy" />
                        : <span className="offer-card-thumb placeholder" aria-hidden="true"><PackageSearch size={18} /></span>}
                      <span className="offer-card-body">
                        <span className="offer-card-title">{offer.name}</span>
                        <span className="offer-card-badges">
                          <span className={`status ${inStock ? 'ok' : 'gray'}`}>{inStock ? 'En stock' : 'À valider'}</span>
                          {carac.length > 0 && <span className="offer-card-spec">{carac.map((c) => c.value).join(' · ')}</span>}
                        </span>
                      </span>
                      <span className="offer-card-price">
                        <strong>{pd.price}</strong>
                        {pd.original && <span className="offer-card-old">{pd.original}</span>}
                        {pd.promo && <span className={`offer-card-promo${holidayPromo ? ' holiday' : ''}`}>{pd.promo}</span>}
                      </span>
                      <ChevronRight size={15} className="offer-card-chevron" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
      {sheet === 'seller' && (
        <Suspense fallback={<SkeletonDetail />}>
          <SellerV13 onClose={() => setSheet('menu')} onProducts={() => setSheet('products')} onCompany={() => setSheet('company')} onReply={() => setSheet('seller-reply')} onFreshness={() => setSheet('freshness')} onVerification={() => setSheet('verification')} onScan={() => setSheet('seller-qr')} onMap={() => { setSelectedId(null); setSheet('none'); }} onClaim={(facility) => { void startClaim(facility); }} onClaimExisting={(facilityId) => void openExistingForClaim(facilityId)} onOpenTransaction={(transaction) => void openRoom(transaction)} startInCreate={sellerCreateIntent} onConsumeCreateIntent={() => setSellerCreateIntent(false)} catalogue={sellerCatalogue} queue={sellerQueue} publicFacilities={facilities} ownedIds={ownedFacilityIds} selectedFacilityId={selectedSellerFacilityId} onSelectFacility={setSelectedSellerFacilityId} onEngagement={maybePromptPush} onRefresh={loadSellerWorkspace} />
        </Suspense>
      )}
      {sheet === 'seller-reply' && (
        <Suspense fallback={<SkeletonDetail />}>
          <SellerReplyV13 onClose={() => setSheet('seller')} />
        </Suspense>
      )}
      {sheet === 'freshness' && (
        <Suspense fallback={<SkeletonDetail />}>
          <SellerFreshnessV13 onClose={() => setSheet('seller')} selectedFacilityId={selectedSellerFacilityId} />
        </Suspense>
      )}
      {sheet === 'verification' && (
        <Suspense fallback={<SkeletonDetail />}>
          <SellerVerificationV13 onClose={() => setSheet('seller')} selectedFacilityId={selectedSellerFacilityId} />
        </Suspense>
      )}
      {sheet === 'op-side' && opSideVisitId !== null && (
        <Suspense fallback={<SkeletonDetail />}>
          <OperatorEntitySideV13 visitId={opSideVisitId} onBack={() => { setOpSideVisitId(null); setSheet('tour'); }} />
        </Suspense>
      )}
      {sheet === 'seller-qr' && (
        <QrErrorBoundary onClose={() => setSheet('seller')} title="Scanner QR transaction">
          <Suspense fallback={<SkeletonDetail />}>
            <SellerQrScannerSheet onClose={() => setSheet('seller')} onVerified={(accepted: boolean) => { if (accepted) maybePromptPush('seller-qr'); }} onScanned={(transactionId: string) => { void openRoom({ transactionId, actorRole: 'seller' }); }} />
          </Suspense>
        </QrErrorBoundary>
      )}
      {sheet === 'products' && (
        <Suspense fallback={<SkeletonDetail />}>
          <ProductCatalogueV13 onClose={() => setSheet('seller')} onStockEvent={(id) => { setStockEventProductId(id); setSheet('stockevent'); }} onEngagement={maybePromptPush} selectedFacilityId={selectedSellerFacilityId} />
        </Suspense>
      )}
      {sheet === 'stockevent' && stockEventProductId && (
        <Suspense fallback={<SkeletonDetail />}>
          <StockEventLedgerV13 productId={stockEventProductId} onClose={() => setSheet('products')} />
        </Suspense>
      )}
      {sheet === 'company' && (
        <Suspense fallback={<SkeletonDetail />}>
          <CompanyV13 onClose={() => setSheet('seller')} onProducts={() => setSheet('products')} catalogue={sellerCatalogue} onRefresh={loadSellerWorkspace} />
        </Suspense>
      )}
      {sheet === 'flow' && flowFacility && flowProduct && (
        <Suspense fallback={<SkeletonDetail />}>
          <BuyerFlowV13 facility={flowFacility} product={flowProduct} onClose={() => { setPendingResumeRequestId(null); setSheet('facility'); }} resumeRequestId={pendingResumeRequestId} onEngagement={maybePromptPush} onGate={gateRequest} onRoom={(transactionId: string) => { void openRoom({ transactionId, actorRole: 'buyer' }); }} walletBalanceMinor={wallet?.balanceMinor ?? null} />
        </Suspense>
      )}
      {sheet === 'admin' && adminTools && (
        <Suspense fallback={<SkeletonDetail />}>
          <AdminV13 onClose={() => setSheet('menu')} onFocusFacility={(latitude: number, longitude: number, key: string) => { setFocusTarget({ latitude, longitude, key }); setSheet('none'); }} />
        </Suspense>
      )}
      {sheet === 'menu' && (
        <section className="sheet h-mid" data-sheet="menu" key={role} role="dialog" aria-modal="false" aria-label="Espace" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={30} />
              <div>
                <div className="eyebrow">Menu · {role === 'admin' ? 'Admin' : role === 'operator' ? 'Opérateur' : role === 'seller' ? 'Vendeur' : 'Acheteur'}</div>
                <h1>Tout Omni, depuis ici</h1>
              </div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet(showMenuOnRight ? leftContext : 'none')} aria-label="Fermer"><X size={15} /></button>
          </div>

          <div className="menu-sections">
            <div className="editorial-banner">
              <div className="editorial-banner-head">
                <span className="editorial-banner-title">Omni · En ligne &amp; autour de vous</span>
                <span className="gold-pill-badge">Index réel</span>
              </div>
              <p className="tiny muted">Arrêtez de contacter dix vendeurs : trouvez ce qui est disponible, au bon prix et à la bonne distance maintenant.</p>
            </div>

            {!sessionUser && (
              <button className="btn" type="button" onClick={() => { setAuthMode('signup'); setSheet('auth'); }}>
                <User size={16} /> Créer un compte / se connecter
              </button>
            )}

            {sessionUser && role === 'buyer' && (
              <div className="menu-section">
                <div className="menu-section-label">Mon activité acheteur</div>
                <div className="menugrid">
                  <button className="menuitem" type="button" onClick={() => void openHome()}><span className="mi"><Home size={15} /></span><span><b>Mon activité</b><small>demandes, reprises sans annuler &amp; reçus</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => void openFavorites()}><span className="mi"><Star size={15} /></span><span><b>Favoris</b><small>lieux et vendeurs enregistrés</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => void openSaved()}><span className="mi"><Compass size={15} /></span><span><b>Recherches sauvegardées</b><small>surveiller un produit ou prix</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => void openNotifs()}><span className="mi"><Bell size={15} /></span><span><b>Notifications</b><small>réponses et mises à jour</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => void openWallet()}><span className="mi"><Wallet size={15} /></span><span><b>Portefeuille &amp; Plans</b><small>crédits bulk, abonnement Pro, recharges</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => setSheet('account')}><span className="mi"><User size={15} /></span><span><b>Mon compte</b><small>identité, téléphone et réglages</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                </div>
              </div>
            )}

            {sessionUser && role === 'seller' && (
              <div className="menu-section">
                <div className="menu-section-label">Activité vendeur</div>
                <div className="menugrid">
                  <button className="menuitem" type="button" onClick={() => { setSheet('seller'); if (sessionUser) void loadSellerWorkspace(); }}><span className="mi"><Home size={15} /></span><span><b>Mon espace</b><small>demandes, ventes et tableau de bord</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => setSheet('products')}><span className="mi"><PackageSearch size={15} /></span><span><b>Mes offres</b><small>catalogue & prix</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => setSheet('seller-reply')}><span className="mi"><Inbox size={15} /></span><span><b>Demandes entrantes</b><small>répondre aux acheteurs</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => setSheet('freshness')}><span className="mi"><Clock3 size={15} /></span><span><b>Fraîcheur de la dispo</b><small>4 h frais · 24 h expiré</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => setSheet('verification')}><span className="mi"><ShieldCheck size={15} /></span><span><b>Vérification</b><small>paliers 0 à 4 et badge</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => setSheet('company')}><span className="mi"><Building2 size={15} /></span><span><b>Fiche de l’entité</b><small>nom, adresse, QR public</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => setSheet('organizations')}><span className="mi"><Building2 size={15} /></span><span><b>Organisations & succursales</b><small>{activeOrgId ? 'espace entreprise actif' : 'équipes, branches et portefeuille dédié'}</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => void openWallet()}><span className="mi"><Wallet size={15} /></span><span><b>Portefeuille & Plans</b><small>crédits bulk, abonnement Pro, recharges</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                  <button className="menuitem" type="button" onClick={() => void openNotifs()}><span className="mi"><Bell size={15} /></span><span><b>Notifications</b><small>réponses, vérifications, tours</small></span><ChevronRight size={14} className="menu-chev" aria-hidden="true" /></button>
                </div>
              </div>
            )}

            {sessionUser && role === 'admin' && (
              <div className="menu-section">
                <div className="menu-section-label">Espace équipe</div>
                <div className="menugrid">
                  <button className="menuitem" type="button" onClick={() => setSheet('admin')}>
                    <span className="mi"><ShieldCheck size={15} /></span>
                    <span><b>Console</b><small>revue, vérification, rôles et audit</small></span>
                    <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                  </button>
                  <button className="menuitem" type="button" onClick={() => void openNotifs()}>
                    <span className="mi"><Bell size={15} /></span>
                    <span><b>Notifications</b><small>dossiers à examiner</small></span>
                    <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {sessionUser && role === 'operator' && (
              <div className="menu-section">
                <div className="menu-section-label">Terrain</div>
                <div className="menugrid">
                  <button className="menuitem" type="button" onClick={() => void openTour()}>
                    <span className="mi"><MapPin size={15} /></span>
                    <span><b>Ma tournée</b><small>dossiers de constat et aperçu entité</small></span>
                    <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                  </button>
                  <button className="menuitem" type="button" onClick={() => void openNotifs()}>
                    <span className="mi"><Bell size={15} /></span>
                    <span><b>Notifications</b><small>missions assignées</small></span>
                    <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {/* MENU-02 — compte et aide partagés */}
            {sessionUser && role !== 'buyer' && (
              <div className="menu-section">
                <div className="menu-section-label">Compte & paiements</div>
                <div className="menugrid">
                  {role !== 'seller' && (
                    <button className="menuitem" type="button" onClick={() => void openWallet()}>
                      <span className="mi"><Wallet size={15} /></span>
                      <span><b>Solde & Plans</b><small>crédits bulk, abonnement Pro, recharges</small></span>
                      <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                    </button>
                  )}
                  <button className="menuitem" type="button" onClick={() => setSheet('account')}>
                    <span className="mi"><User size={15} /></span>
                    <span><b>{role === 'seller' ? 'Compte vendeur' : 'Mon compte'}</b><small>{role === 'seller' ? 'entités, équipe et réglages' : 'profil, téléphone et alertes'}</small></span>
                    <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            <div className="menu-section">
              <div className="menu-section-label">Parcours & aide</div>
              <div className="menugrid">
                <button className="menuitem" type="button" onClick={() => setSheet('welcome')}>
                  <span className="mi"><RotateCcw size={15} /></span>
                  <span><b>Repasser le guide d’onboarding</b><small>film 3D, plans et prise en main</small></span>
                  <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                </button>
                <button className="menuitem" type="button" onClick={() => setSheet('how-it-works')}>
                  <span className="mi"><Compass size={15} /></span>
                  <span><b>Comment ça marche</b><small>les 3 temps et les niveaux de confiance</small></span>
                  <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                </button>
                <button className="menuitem" type="button" onClick={() => { setRole('buyer'); setSheet('none'); setSpotlightOpen(true); }}>
                  <span className="mi"><MapPin size={15} /></span>
                  <span><b>Visite guidée de la carte</b><small>filtres, recherche et raccourcis</small></span>
                  <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="menu-section">
              <div className="menu-section-label">Application</div>
              <div className="menugrid">
                {(shouldOfferInstall(installState) || !isNativeApp()) && (
                  <button className="menuitem" type="button" onClick={openInstall}>
                    <span className="mi"><Smartphone size={15} /></span>
                    <span><b>{shouldOfferInstall(installState) ? 'Mettre Omni sur mon écran' : 'Omni sur téléphone'}</b><small>{installPlatform === 'ios-safari' ? 'ajouter sur iPhone / iPad' : 'ouvrir en un geste depuis l’accueil'}</small></span>
                    <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                  </button>
                )}
                <button className="menuitem" type="button" onClick={toggleSnow} aria-pressed={snowEnabled}>
                  <span className="mi"><Snowflake size={15} /></span>
                  <span><b>Neige 3D interactive</b><small>{snowEnabled ? 'blocs 3D activés · bougez le pointeur' : 'masquée · touchez pour réafficher'}</small></span>
                  <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                </button>
                <button className="menuitem" type="button" onClick={() => { setLegalSection('confidentialite'); setSheet('legal'); }}>
                  <span className="mi"><ShieldCheck size={15} /></span>
                  <span><b>Informations légales</b><small>confidentialité, conditions et vos droits</small></span>
                  <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                </button>
                {sessionUser && (
                  <button className="menuitem" type="button" onClick={async () => { const message = await shareOmni(); setShareNotice(message); }}>
                    <span className="mi"><Share size={15} /></span>
                    <span><b>Partager Omni</b><small>inviter un proche ou un vendeur</small></span>
                    <ChevronRight size={14} className="menu-chev" aria-hidden="true" />
                  </button>
                )}
              </div>
              {shareNotice && <p className="tiny muted mt-6" role="status">{shareNotice}</p>}
            </div>

            {sessionUser && (
              <button className="btn ghost menu-logout-btn" type="button" onClick={async () => { await authClient?.signOut?.().catch(() => undefined); setSessionUser(null); setAdminTools(false); setSellerAvailable(false); setAccountRoles([]); setRole('buyer'); setSheet('none'); }}>
                <LogOut size={15} /> Se déconnecter
              </button>
            )}
          </div>
        </section>
      )}
      {sheet === 'account' && sessionUser && (
        <section className="sheet h-mid" data-sheet="account" role="dialog" aria-modal="false" aria-label="Compte" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={28} />
              <div><div className="eyebrow">Compte</div><h1>Votre profil Omni</h1></div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          <div className="cardbox">
            <div className="kv"><span>Identité</span><b>{sessionUser.name ?? sessionUser.email}</b></div>
            <div className="kv"><span>Rôles</span><b>{eligibleRoles.join(' · ')}</b></div>
            <div className="kv"><span>Facilité affiliée</span><b>{sellerAvailable ? 'Accès vendeur' : 'Aucune'}</b></div>
            <div className="kv"><span>Compte</span><b>{sessionUser.email}</b></div>
          </div>
          <div className="cardbox mt-8">
            <div className="kv"><span>Numéro de téléphone</span><b className="tabular">{phoneDeclared ?? 'Aucun'}</b></div>
            {phoneDeclared && <p className="tiny muted mt-4">Statut : {phoneDeclarationLabel()} · contact que vous avez déclaré.</p>}
            <div className="label mt-6">Déclarer un numéro Togo</div>
            <input className="field tabular" inputMode="tel" autoComplete="tel" placeholder="+228 90 12 34 56" value={phoneDraft} onChange={(e) => setPhoneDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void declarePhone(); }} />
            <div className="inline-row-gap mt-6">
              <button className="btn ghost sm btn-xs-auto" type="button" disabled={phoneBusy || phoneDraft.trim() === ''} onClick={() => void declarePhone()}>{phoneBusy ? '…' : phoneDeclared ? 'Remplacer' : 'Déclarer'}</button>
              {phoneDeclared && <button className="btn ghost sm btn-xs-auto" type="button" disabled={phoneBusy} onClick={() => { setPhoneDraft(''); void setDeclaredPhone({ token: authToken ?? '', phone: null }).then((r) => { if (r.ok) { setPhoneDeclared(null); setPhoneMsg('Numéro retiré.'); } }); }}>Retirer</button>}
              <a className="btn ghost sm btn-xs-auto no-decor" href={whatsappDeclareLink(phoneDraft.trim() || phoneDeclared, sessionUser.email)} target="_blank" rel="noopener noreferrer">Confirmer sur WhatsApp</a>
            </div>
            {phoneMsg && <p className="tiny muted mt-6" role="status">{phoneMsg}</p>}
          </div>
          {groupInvites.length > 0 && (
            <div className="cardbox mt-8">
              <div className="kv"><span>Invitations d’équipe</span><b className="tabular">{groupInvites.length} en attente</b></div>
              {groupInvites.map((invite) => (
                <div key={invite.id} className="inline-row-between mt-6">
                  <div>
                    <b>{invite.teamName}</b>
                    <br />
                    <span className="tiny muted">Invité comme {invite.roleInTeam === 'lead' ? 'responsable' : 'membre'}</span>
                  </div>
                  <button className="btn sm btn-auto" type="button" disabled={myTeamInviteBusy === invite.id} onClick={() => void acceptOneTeamInvite(invite.id)}>{myTeamInviteBusy === invite.id ? '…' : 'Accepter'}</button>
                </div>
              ))}
            </div>
          )}
          {inviteToast !== '' && <p className="sheet-notice" role="status">{inviteToast}</p>}
          {myTeamInvitesState === 'loading' && groupInvites.length === 0 && (
            <Skeleton variant="kv" count={2} />
          )}
          <div className="cardbox mt-8">
            <div className="kv"><span>Solde disponible</span><b className="tabular">{walletState === 'idle' && wallet ? formatMoney(wallet.balanceMinor ?? 0, wallet.currency ?? userCurrency.currency) : 'N/D'}</b></div>
            <div className="btnrow mt-6">
              <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => setSheet('wallet')}>Recharger mon solde</button>
              <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => void openHome('historique')}>Historique des transactions</button>
            </div>
          </div>
          <div className="cardbox mt-8">
            <div className="kv"><span>Notifications</span><b className="tabular">{pushActive > 0 ? `activées · ${pushActive} appareil${pushActive > 1 ? 's' : ''}` : 'désactivées'}</b></div>
            {pushSupport === 'supported' && (
              pushActive > 0
                ? <button className="btn ghost sm btn-xs-auto mt-6" type="button" disabled={pushBusy} onClick={() => void disablePush()}>{pushBusy ? '…' : 'Désactiver cet appareil'}</button>
                : <button className="btn ok sm btn-xs-auto mt-6" type="button" disabled={pushBusy} onClick={() => void enablePush()}>{pushBusy ? '…' : 'Activer les notifications'}</button>
            )}
            {pushSupport === 'needs-install' && (
              <button className="btn ghost sm btn-xs-auto mt-6" type="button" onClick={openInstall}>Voir le guide d’installation</button>
            )}
            {pushSupport === 'permission-denied' && (
              <p className="tiny muted mt-4">La permission a été refusée dans ce navigateur. Réactivez-la dans les réglages du site pour recevoir les alertes. L’Inbox garde tout de toute façon.</p>
            )}
            {pushSupport === 'not-configured' && (
              <p className="tiny muted mt-4">Les alertes ne sont pas encore activées. Vos notifications restent dans l’Inbox.</p>
            )}
            {pushSupport === 'unsupported' && (
              <p className="tiny muted mt-4">Ce navigateur ne prend pas en charge les notifications. L’Inbox garde tout.</p>
            )}
            {pushSupport === 'supported' && pushActive === 0 && (
              <p className="tiny muted mt-4">Recevez l’alerte quand c’est votre tour d’agir sur une transaction.</p>
            )}
            {pushMsg && <p className="tiny muted mt-6" role="status">{pushMsg}</p>}
          </div>
          <div className="cardbox mt-8">
            <div className="kv">
              <span>Plan</span>
              <b className={buyerProStatus?.plan === 'pro_active' ? 'status ok' : undefined}>
                {buyerProStatus?.plan === 'pro_active'
                  ? 'Acheteur Pro'
                  : sellerAvailable
                    ? 'Vendeur Gratuit'
                    : 'Découverte (Gratuit)'}
              </b>
            </div>
            <div className="inline-row-gap mt-6">
              <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => setSheet('plans')}>Voir les plans</button>
              <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => setSheet('welcome')}>Revoir la visite 3D</button>
            </div>
          </div>
          <div className="cardbox mt-8">
            <div className="kv"><span>Vos données</span><b>Confidentialité & droits</b></div>
            <div className="inline-row-gap mt-6">
              <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => { setLegalSection('confidentialite'); setSheet('legal'); }}>Confidentialité</button>
              <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => { setLegalSection('conditions'); setSheet('legal'); }}>Conditions</button>
            </div>
            <div className="kv mt-8"><span>Supprimer mon compte</span></div>
            <p className="tiny muted mt-4">
              Vos lieux redeviennent « Non revendiquée » et vos offres sont dépubliées. Vos transactions passées sont conservées (obligation légale) mais votre identité est effacée. Impossible tant qu’une transaction est en cours.
            </p>
            {!deleteArm ? (
              <button className="btn ghost sm btn-xs-auto mt-6" type="button" onClick={() => { setDeleteArm(true); setDeleteMsg(''); }}>Supprimer mon compte</button>
            ) : (
              <>
                <input className="input input-full mt-6" placeholder="Motif (facultatif)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} aria-label="Motif de suppression (facultatif)" />
                <div className="inline-row-gap mt-6">
                  <button className="btn sm btn-xs-auto" type="button" disabled={deleteBusy} onClick={() => void performAccountDeletion()}>{deleteBusy ? 'Suppression…' : 'Confirmer la suppression'}</button>
                  <button className="btn ghost sm btn-xs-auto" type="button" disabled={deleteBusy} onClick={() => { setDeleteArm(false); setDeleteReason(''); setDeleteMsg(''); }}>Renoncer</button>
                </div>
              </>
            )}
            {deleteMsg && <p className="tiny mt-6" role="status">{deleteMsg}</p>}
          </div>
          <button className="btn ghost mt-10 w-full" type="button" onClick={() => { void authClient.signOut(); setSessionUser(null); setSheet('search'); }}><LogOut size={15} /> Déconnexion</button>
        </section>
      )}
      {sheet === 'install' && (
        <section className="sheet h-mid" data-sheet="install" role="dialog" aria-modal="false" aria-label="Ajouter Omni à l’écran d’accueil" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={28} />
              <div><div className="eyebrow">Application Omni</div><h1>Installer sur votre appareil</h1></div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          <div className="cardbox">
            <p className="sub m-0">
              Installez Omni pour l’ouvrir en plein écran, sans la barre du navigateur.
              {installPlatform === 'ios-safari'
                ? ' Sur iPhone et iPad, c’est aussi la seule façon de recevoir les notifications de vos transactions.'
                : ' C’est aussi le prérequis pour recevoir les notifications de vos transactions.'}
            </p>
          </div>
          {installPlatform === 'android' && (
            <div className="cardbox mt-8">
              <div className="inline-row-between">
                <div>
                  <div className="eyebrow">Recommandé sur Android</div>
                  <b>Télécharger l’application Omni</b>
                </div>
                <span className="status ok">APK 1.0.1</span>
              </div>
              <p className="tiny muted mt-4">
                Version signée téléchargée directement depuis la release officielle.
              </p>
              <div className="btnrow mt-8">
                <a className="btn ok sm no-decor" href={APK_DOWNLOAD_URL}><Download size={14} /> Télécharger l’APK</a>
              </div>
            </div>
          )}
          {installState === 'installable' && (
            <button className="btn ok mt-10 w-full" type="button" onClick={() => void runInstall()}><Download size={15} /> {installPlatform === 'desktop' ? 'Installer Omni (PWA PC)' : 'Installer Omni'}</button>
          )}
          {installReady && <p className="sheet-notice" role="status">{installReady}</p>}
          <div className="cardbox mt-8">
            <div className="label">{installPlatform === 'ios-safari' ? 'Sur iPhone / iPad (Safari)' : installPlatform === 'android' ? 'Sur Android (Chrome)' : 'Sur ordinateur'}</div>
            {installStepsFor(installPlatform).map((step: InstallStep, index: number) => {
              const Icon = step.icon === 'share' ? Share : step.icon === 'add' ? Plus : step.icon === 'confirm' ? CheckCircle2 : Menu;
              return (
                <div key={step.title} className={`install-step-row ${index === 0 ? 'mt-6' : 'mt-10'}`}>
                  <span className="mi mi-badge" aria-hidden="true"><Icon size={14} /></span>
                  <div>
                    <b>{index + 1}. {step.title}</b>
                    <br />
                    <span className="tiny muted">{step.body}</span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="cardbox mt-8">
            <div className="inline-row-between">
              <div>
                <div className="eyebrow">Toujours à portée de main</div>
                <b>Gardez Omni sur votre téléphone</b>
              </div>
              <span className="status ok">Gratuit</span>
            </div>
            <p className="tiny muted mt-4">
              Ouvrez Omni en un geste comme une vraie app, recevez vos réponses plus vite et retrouvez vos preuves QR même sans réseau.
            </p>
            <div className="btnrow mt-8">
              <button className="btn ok sm" type="button" onClick={() => void runInstall()}><Download size={14} /> Ajouter maintenant</button>
              <button className="btn ghost sm" type="button" onClick={() => { setLegalSection('confidentialite'); setSheet('legal'); }}>Confidentialité</button>
            </div>
          </div>
          {installPlatform === 'android' && (
            <>
              <p className="tiny muted mt-8">
                Android affiche parfois un avertissement de sécurité pour les applications
                installées depuis un navigateur. Il vient du système, pas d’Omni, et ne change
                rien à votre sécurité. Vous pouvez aussi continuer à utiliser Omni dans le navigateur.
              </p>
              <div className="cardbox mt-8">
                <div className="label">Application Android (APK)</div>
                <p className="tiny muted mt-4">
                  Version 1.0.1 signée, téléchargée directement depuis la release officielle.
                  SHA-256 : <span style={{ wordBreak: 'break-all' }}>{APK_SHA256}</span>
                </p>
                <div className="btnrow mt-8">
                  <a className="btn ok sm" style={{ textDecoration: 'none' }} href={APK_DOWNLOAD_URL}><Download size={14} /> Télécharger l’APK Omni 1.0.1</a>
                </div>
              </div>
            </>
          )}
          <p className="tiny muted mt-8">
            Une fois installée, ouvrez Omni depuis l’icône : vous pourrez alors activer les notifications
            depuis vos réglages. Rien ne vous est imposé : l’Inbox garde tout, même sans notification.
          </p>
        </section>
      )}
      {sheet === 'home' && (
        <section className="sheet h-mid" data-sheet="home" role="dialog" aria-modal="false" aria-label="Mon activité" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={28} />
              <div><div className="eyebrow">Espace acheteur</div><h1>Mon activité Omni</h1></div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {(openTxn.length > 0 || buyerRequests.some((r) => r.requestStatus === 'submitted' || r.requestStatus === 'responding') || Object.keys(carts).length > 0) && (
            <div className="resume-card" role="region" aria-label="Reprendre sans annuler">
              <div className="resume-card-head">
                <b className="tiny">Continuité garantie</b>
                <span className="gold-pill-badge">Reprendre sans annuler</span>
              </div>
              <p className="tiny muted">Vos demandes, sélections et transactions avec Code Omni restent intactes ici en cas de coupure ou de pause.</p>
              <div className="btnrow">
                <button className="btn sm" type="button" onClick={() => { if (openTxn.length > 0) { void resumeTransaction(openTxn[0]); } else { void openRecovery(); } }}>
                  <History size={14} /> Reprendre où j’en étais
                </button>
              </div>
            </div>
          )}
          <div className="workspace-tabs tabs-3" role="tablist" aria-label="Sections activité acheteur">
            <button type="button" role="tab" aria-selected={homeTab === 'active'} className={`workspace-tab${homeTab === 'active' ? ' active' : ''}`} onClick={() => setHomeTab('active')}>
              En cours ({buyerRequests.length + openTxn.length})
            </button>
            <button type="button" role="tab" aria-selected={homeTab === 'history'} className={`workspace-tab${homeTab === 'history' ? ' active' : ''}`} onClick={() => setHomeTab('history')}>
              Historique ({closedTxn.length})
            </button>
            <button type="button" role="tab" aria-selected={homeTab === 'recovery'} className={`workspace-tab${homeTab === 'recovery' ? ' active' : ''}`} onClick={() => setHomeTab('recovery')}>
              Panier &amp; Reprise
            </button>
          </div>
          {buyerRequestsState === 'loading' && <Skeleton variant="kv" count={3} />}
          {buyerRequestsState === 'error' && (
            <div role="alert" className="mt-8">
              <p className="sub">{buyerRequestsError}</p>
              <button className="btn ghost sm btn-xs-auto" onClick={() => void openHome()}><RefreshCw size={14} /> Réessayer</button>
            </div>
          )}
          {homeTab === 'active' && (
            <>
              {buyerRequestsState === 'idle' && (
                <div className="stat mt-8">
                  <div className="tile"><small>Demandes</small><strong className="tabular">{buyerRequests.length}</strong></div>
                  <div className="tile ok"><small>En attente</small><strong className="tabular">{buyerRequests.filter((r) => r.requestStatus === 'submitted' || r.requestStatus === 'responding').length}</strong></div>
                </div>
              )}
              {buyerRequestsState === 'idle' && buyerRequests.length === 0 && openTxn.length === 0 && (
                <p className="sub mt-8">Aucune demande en cours. Lancez une recherche, puis demandez la disponibilité à la quantité souhaitée.</p>
              )}
              {buyerRequests.map((request) => {
                const cancellable = request.requestStatus === 'submitted' || request.requestStatus === 'responding';
                return (
                <div key={request.id} className="cardbox w-full mt-6">
                  <button type="button" className="plain-btn" onClick={() => resumeAvailabilityRequest({ requestId: request.id, facilityId: request.facilityId, facilityName: request.facilityName, productId: request.productId, productName: request.productName })}>
                    <div className="inline-row-between">
                      <div><b>{request.productName}</b><br /><span className="tiny muted tabular">{request.facilityName} · {request.requestedQuantity} unité{request.requestedQuantity === 1 ? '' : 's'}</span></div>
                      <span className="status gray">{statusLabel(request.requestStatus)}</span>
                    </div>
                    <div className="inline-row-gap mt-4">
                      <span className="chip chip-compact">{request.deliveryMode === 'livraison' ? 'Livraison' : 'Retrait'}</span>
                      {request.budgetMinor !== null && <span className="chip chip-compact tabular">≤ {formatMoney(request.budgetMinor, 'XOF')}</span>}
                    </div>
                    {request.note && <p className="tiny muted mt-4">{request.note}</p>}
                    <span className="tiny muted tabular">{request.responseCount} réponse{request.responseCount === 1 ? '' : 's'} · {new Date(request.createdAt).toLocaleDateString('fr-FR')}</span>
                    <span className="tiny muted bold-block mt-4">Reprendre le suivi ›</span>
                  </button>
                  <div className="btnrow mt-6">
                    <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => { setSelectedId(request.facilityId); setSheet('facility'); void handlePinSelect({ id: request.facilityId, name: request.facilityName, category: request.facilityCategory, address: null, latitude: request.latitude, longitude: request.longitude, trust: 'unclaimed', plan: 'free', productCount: 0 } as PublicFacility); }}>Voir le vendeur</button>
                    {cancellable && (
                      <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => void cancelBuyerRequest(request.id)}>Annuler la demande</button>
                    )}
                  </div>
                </div>
                );
              })}
              <div className="eyebrow mt-14">Transactions en cours</div>
              {openTxnState === 'loading' && <Skeleton variant="kv" count={2} />}
              {openTxnState === 'error' && (
                <div role="alert"><p className="tiny muted mt-6">Vos transactions ne peuvent pas être chargées pour le moment.</p></div>
              )}
              {openTxnState === 'idle' && openTxn.length === 0 && (
                <p className="sub mt-6">Aucune transaction en cours. Une fois lancée avec un Code/QR Omni, votre commande ne s’annule plus par accident : elle se reprend ici.</p>
              )}
              {openTxn.map((transaction) => (
                <div key={transaction.transactionId} className="mt-6">
                  <button type="button" className="cardbox card-btn" onClick={() => void resumeTransaction(transaction)}>
                    <div className="inline-row-between">
                      <div><b>{transaction.productName ?? 'Transaction'}</b><br /><span className="tiny muted tabular">{transaction.facilityName ?? 'N/D'} · {transaction.quantity} unité{transaction.quantity === 1 ? '' : 's'}</span></div>
                      <span className="status ok">{transactionStateLabel(transaction.state)}</span>
                    </div>
                    <span className="tiny muted mt-4 block">Reprendre dans la Room · {relativeAge(transaction.lastEventAt)}</span>
                  </button>
                </div>
              ))}
            </>
          )}
          {homeTab === 'history' && (
            <>
              <div className="eyebrow mt-12" ref={homeHistoriqueRef}>Historique &amp; reçus</div>
              {closedTxnState === 'loading' && <Skeleton variant="kv" count={3} />}
              {closedTxnState === 'error' && (
                <div role="alert"><p className="tiny muted mt-6">Votre historique ne peut pas être chargé pour le moment.</p></div>
              )}
              {closedTxnState === 'idle' && closedTxn.length === 0 && (
                <p className="sub mt-6">Aucune transaction terminée. Vos achats validés et tentatives expirées apparaîtront ici.</p>
              )}
              {closedTxn.map((transaction) => {
                const expired = transaction.state === 'expired';
                return (
                <div key={transaction.transactionId} className="mt-6">
                  <button type="button" className="cardbox card-btn" onClick={() => { if (expired) { void openRoom(transaction); return; } setReceiptTx(transaction); setSheet('receipt'); }}>
                    <div className="inline-row-between">
                      <div><b>{transaction.productName ?? 'Transaction'}</b><br /><span className="tiny muted tabular">{transaction.facilityName ?? 'N/D'} · {transaction.quantity} unité{transaction.quantity === 1 ? '' : 's'}</span></div>
                      <span className={`status ${expired ? 'gray' : 'ok'}`}>{expired ? 'Expirée' : 'Clôturée'}</span>
                    </div>
                    <span className="tiny muted mt-4 block">{expired ? 'Aucun débit · ' : 'Reçu · '}{relativeAge(transaction.lastEventAt)}</span>
                  </button>
                  <button className="btn ghost sm mt-4" type="button" onClick={() => void openRoom(transaction)}>Ouvrir le suivi</button>
                </div>
                );
              })}
            </>
          )}
          {homeTab === 'recovery' && (
            <>
              <RecoveryCartRow carts={carts} facilities={facilities} onOpenFacility={(facility) => void handlePinSelect(facility)} />
              <RecoverySearchRow
                lastQuery={lastSearchRef.current.query}
                lastLevel={lastSearchRef.current.level}
                onResume={(resumeQuery, level) => {
                  setQuery(resumeQuery);
                  if (level === 'entity') { setSearchLevel('entity'); void runEntitySearch(resumeQuery); }
                  else { setSearchLevel('offer'); void runSearch(resumeQuery, currentSearchOptions()); }
                }}
              />
              <RecoveryTxnsRow transactions={openTxn} state={openTxnState} onResume={(transaction) => void resumeTransaction(transaction)} />
              <button className="menuitem mt-8" type="button" onClick={() => void openRecovery()}><span className="mi"><History size={15} /></span><span><b>Vue reprise complète</b><small>panier, recherche et transactions en cours</small></span></button>
            </>
          )}
          <div className="btnrow mt-10">
            <button className="btn ghost" type="button" onClick={() => void openWallet()}><Wallet size={15} /> Portefeuille</button>
            <button className="btn ghost" type="button" onClick={() => setSheet('plans')}>Plans</button>
          </div>
        </section>
      )}
      {sheet === 'wallet' && (
        <section className="sheet h-mid" data-sheet="wallet" role="dialog" aria-modal="false" aria-label="Portefeuille Omni" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={28} />
              <div><div className="eyebrow">Solde & crédits</div><h1>Portefeuille Omni</h1></div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {walletState === 'loading' && <Skeleton variant="kv" count={3} />}
          {walletState === 'error' && (
            <div role="alert">
              <p className="sub">{walletError}</p>
              <button className="btn ghost sm btn-xs-auto" onClick={() => void openWallet()}><RefreshCw size={14} /> Réessayer</button>
            </div>
          )}
          {walletState === 'idle' && wallet && (
            <>
              <div className="wallet-hero-card">
                <p className="wallet-hero-label">Solde disponible</p>
                <div className="wallet-hero-row">
                  <strong className="fs-26 tabular">{formatMoney(wallet.balanceMinor, wallet.currency)}</strong>
                  <span className="wallet-currency-pill">{wallet.currency}</span>
                </div>
              </div>
              <div className="stat">
                <div className="tile"><small>Recherches enregistrées</small><strong className="tabular">{savedSearches.length}</strong></div>
                <div className="tile ok"><small>Bonus vendeur</small><strong className="tabular">20 $</strong></div>
              </div>
{(wallet.entries?.length ?? 0) > 0 && (
                <div className="stat mt-8">
                  <div className="tile"><small>Crédits récents</small><strong className="tabular">{formatMoney(walletBucketTotals(wallet.entries).creditMinor, wallet.currency)}</strong></div>
                  <div className="tile"><small>Services engagés récents</small><strong className="tabular">{formatMoney(walletBucketTotals(wallet.entries).spendMinor, wallet.currency)}</strong></div>
                </div>
              )}
              <div className="cardbox mt-8">
                <div className="eyebrow">Recharger mon solde</div>
                <p className="tiny muted">Ajoutez des crédits Omni pour les services et demandes groupées. Confirmation automatique par Mobile Money.</p>
                <div className="wallet-recharge-grid">
                  {WALLET_RECHARGE_PRESETS_XOF.map((preset) => {
                    const francs = String(Math.round(preset.amountMinor / 100));
                    return (
                      <button
                        key={preset.amountMinor}
                        type="button"
                        disabled={rechargeState === 'success'}
                        className={`wallet-pack-card${rechargeAmount === francs ? ' on' : ''}`}
                        onClick={() => setRechargeAmount(francs)}
                      >
                        <b>{preset.label}</b>
                        <small>{preset.hint}</small>
                      </button>
                    );
                  })}
                </div>
                <label className="label" htmlFor="v13-recharge">Montant en FCFA</label>
                <input id="v13-recharge" className="field tabular" type="number" min="1" step="1" inputMode="numeric" disabled={rechargeState === 'success'} value={rechargeAmount} onChange={(event) => setRechargeAmount(event.target.value)} />
                {rechargeError && <p className="sheet-alert" role="alert">{rechargeError}</p>}
                {rechargeState === 'success' && rechargeResult ? (
                  <div className="cardbox mt-8">
                    <p className="sub tabular" role="status">Recharge créée · {formatMoney(rechargeResult.amountMinor, rechargeResult.currency)} en attente de confirmation.</p>
                    <button className="btn mt-8" type="button" onClick={() => { goToCheckout(rechargeResult.checkoutUrl); }}>Continuer le paiement <ArrowRight size={15} /></button>
                    <button className="btn ghost sm mt-8" type="button" onClick={() => { setRechargeState('idle'); setRechargeResult(null); setRechargeAmount('1000'); }}>Nouvelle recharge</button>
                  </div>
                ) : (
                  <button className="btn mt-10" type="button" disabled={rechargeState === 'loading'} onClick={() => void startRecharge()}>{rechargeState === 'loading' ? 'Préparation…' : 'Préparer la recharge'}</button>
                )}
              </div>
              {(wallet.facilities?.length ?? 0) > 0 && (
                <div className="cardbox mt-8">
                  <div className="eyebrow">Plans par facilité</div>
                  {wallet.facilities.map((facility) => (
                    <div className="kv gap-8" key={facility.facilityId}>
                      <span>
                        {facility.facilityName}
                        {facility.plan !== 'free' && (
                          <span className="tiny muted block">
                            {facility.renewalOptIn ? '· renouvellement auto ON' : ''}
                          </span>
                        )}
                      </span>
                      <b className="tabular">{facility.plan === 'pro_active' ? `Pro actif${facility.daysLeft > 0 ? ` · ${facility.daysLeft} j` : ''}` : facility.plan === 'pro_expired' ? 'Pro expiré' : `Gratuit · ${FREE_OFFER_LIMIT} offres max`}</b>
                    </div>
                  ))}
                </div>
              )}
              <div className="cardbox mt-8">
                <div className="eyebrow">Acheteur Pro</div>
                {buyerProState === 'loading' && <Skeleton variant="kv" count={2} />}
                {buyerProState === 'error' && <p className="sub" role="alert">{buyerProError}</p>}
                {buyerProStatus?.plan === 'pro_active' && (
                  <div className="inline-row-between mt-4">
                    <span><b>Acheteur Pro actif</b>{buyerProStatus.daysLeft > 0 ? <span className="tiny muted tabular"> · {buyerProStatus.daysLeft} j restants</span> : null}</span>
                    <span className="status ok tabular">Comparateur {COMPARE_QUOTA_PRO}</span>
                  </div>
                )}
                {buyerProStatus?.plan === 'pro_expired' && (
                  <div className="inline-row-between mt-4">
                    <span><b>Acheteur Pro expiré</b></span>
                    <button className="btn ghost sm btn-xs-auto" onClick={() => void renewBuyerProUI()} disabled={!buyerProStatus.sufficientFunds}>Renouveler ({localPlanPriceLabel('buyerPro', userCurrency)})</button>
                  </div>
                )}
                {!buyerProStatus || buyerProStatus.plan === 'free' ? (
                  <div className="inline-row-between mt-4">
                    <span className="tabular">Découverte · comparateur {COMPARE_QUOTA_FREE} établissements</span>
                    <button className="btn ghost sm btn-xs-auto" onClick={() => { setSheet('plans'); }}>Passer Pro</button>
                  </div>
                ) : null}
                {buyerProStatus?.renewalOptIn && buyerProStatus.plan !== 'free' && !buyerProStatus.sufficientFunds && (
                  <p className="sheet-alert" role="alert">Solde insuffisant pour le renouvellement auto ({localPlanPriceLabel('buyerPro', userCurrency)}).</p>
                )}
              </div>
              <div className="cardbox mt-8">
                <div className="eyebrow">Packs de demandes groupées</div>
                <p className="tiny muted">Interrogez plusieurs commerces en une seule requête pour gagner du temps pendant vos achats. Payables par Mobile Money.</p>
                {bulkCreditSummary && (
                  <p className="sub mt-4 tabular">Solde actuel : <b>{bulkCreditSummary.creditsRemaining} crédit{bulkCreditSummary.creditsRemaining > 1 ? 's' : ''}</b> {bulkCreditSummary.plan === 'pro' ? '· plan Pro' : '· plan Découverte (3/mois)'}</p>
                )}
                {bulkPacksState === 'loading' && <Skeleton variant="kv" count={3} />}
                {bulkPacksState === 'error' && <p className="sub" role="alert">{bulkPacksError}</p>}
                {bulkPacksState === 'idle' && (bulkPacks?.length ?? 0) > 0 && (
                  <div className="seller-list-stack">
                    {bulkPacks.map((pack) => (
                      <div className="kv gap-8" key={pack.id}>
                        <span><b className="tabular">{pack.credits} crédit{pack.credits > 1 ? 's' : ''}</b><span className="tiny muted block">pack de demandes groupées</span></span>
                        <button className="btn sm btn-xs-auto tabular" type="button" disabled={packBuyingId !== null} onClick={() => void purchasePack(pack)}>{packBuyingId === pack.id ? 'Préparation…' : `Acheter ${formatMoney(pack.priceMinor, pack.billingCurrency)}`}</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {(wallet.entries?.length ?? 0) > 0 && (
                <div className="cardbox mt-8">
                  <div className="eyebrow">Dernières écritures</div>
                  {wallet.entries.slice(0, 5).map((entry) => (
                    <div className="kv" key={entry.id}>
                      <span>{entry.kind.replaceAll('_', ' ')}</span>
                      <b className="tabular">{entry.amountMinor > 0 ? '+' : ''}{formatMoney(entry.amountMinor, wallet.currency)}</b>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}
      {sheet === 'plans' && (
        <section className="sheet h-mid" data-sheet="plans" role="dialog" aria-modal="false" aria-label="Plans" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={28} />
              <div>
                <div className="eyebrow">Plans & tarifs</div>
                <h1>{role === 'seller' ? 'Plans Vendeur' : role === 'admin' || role === 'operator' ? 'Accès équipe' : 'Plans Acheteur'}</h1>
              </div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {(role === 'buyer') ? (
            <>
              <div className="plans-hero-grid">
                <div className="plan-summary-card">
                  <div className="plan-summary-top">
                    <b>Découverte</b>
                    {(buyerProStatus?.plan === 'free' || !buyerProStatus) && <span className="status gray">Actuel</span>}
                  </div>
                  <div className="plan-summary-price">Gratuit</div>
                  <p className="plan-summary-desc">Recherche, favoris et {COMPARE_QUOTA_FREE} comparaisons simultanées.</p>
                </div>
                <div className="plan-summary-card pro">
                  <div className="plan-summary-top">
                    <b>Acheteur Pro</b>
                    {buyerProStatus?.plan === 'pro_active' && <span className="status ok">Actif</span>}
                  </div>
                  <div className="plan-summary-price tabular">{planPriceLabel('buyerPro', userCurrency)}</div>
                  <p className="plan-summary-desc">Comparateur {COMPARE_QUOTA_PRO}, 100 Bulk et 0 pub.</p>
                  {(buyerProStatus?.plan === 'free' || !buyerProStatus) && (
                    <button className="btn plan-cta-light" type="button" disabled={buyerProActivating} onClick={() => void activateBuyerProUI()}>
                      {buyerProActivating ? 'Activation…' : 'Passer Pro'}
                    </button>
                  )}
                </div>
              </div>
              {buyerProState === 'loading' && <Skeleton variant="kv" count={2} />}
              {buyerProState === 'error' && <p className="sheet-alert" role="alert">{buyerProError}</p>}
              {buyerProStatus?.plan === 'pro_active' && (
                <div className="cardbox mt-10">
                  <div className="inline-row-between">
                    <span className="sub m-0 tabular"><CheckCircle2 size={14} /> Actif{buyerProStatus.daysLeft > 0 ? ` · ${buyerProStatus.daysLeft} j restants` : ''}</span>
                    <button type="button" className={`btn ${buyerProStatus.renewalOptIn ? 'ok' : 'ghost'} sm btn-xs-auto`} onClick={() => void toggleBuyerProRenewal()}>
                      Renouvellement {buyerProStatus.renewalOptIn ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  {buyerProStatus.renewalOptIn && !buyerProStatus.sufficientFunds && (
                    <p className="sheet-alert" role="alert">Solde insuffisant pour le prochain renouvellement ({localPlanPriceLabel('buyerPro', userCurrency)}).</p>
                  )}
                </div>
              )}
              {buyerProStatus?.plan === 'pro_expired' && (
                <div className="cardbox mt-10">
                  <p className="sub">Pro expiré.{buyerProStatus.renewalOptIn && buyerProStatus.sufficientFunds ? ' Renouvellement disponible.' : ''}</p>
                  <button className="btn mt-6" type="button" onClick={() => void renewBuyerProUI()} disabled={!buyerProStatus.sufficientFunds}>Renouveler Acheteur Pro ({localPlanPriceLabel('buyerPro', userCurrency)})</button>
                </div>
              )}
              {buyerProError && <p className="sheet-alert" role="alert">{buyerProError}</p>}
              <PlansCompareV13 role="buyer" currency={userCurrency} />
              <AdPreferencesProPlusCard />
              <div className="cardbox mt-10">
                <div className="inline-row-between">
                  <div>
                    <div className="eyebrow">Offre Entreprise & Flottes</div>
                    <b>Omni B2B & Intégration directe</b>
                  </div>
                  <span className="status ok">Sur devis</span>
                </div>
                <p className="tiny muted mt-4">
                  Portée Bulk étendue jusqu’à 10 000 entités, multi-succursales avec caissiers délégués, connecteur temps réel pour vos outils métiers et support prioritaire.
                </p>
                <div className="btnrow mt-8">
                  <button className="btn ghost sm" type="button" onClick={() => setSheet('account')}>Contacter l’équipe B2B</button>
                </div>
              </div>
            </>
          ) : role === 'seller' ? (
            <>
              <div className="plans-hero-grid">
                <div className="plan-summary-card">
                  <div className="plan-summary-top">
                    <b>Gratuit</b>
                    <span className="status gray">Actuel</span>
                  </div>
                  <div className="plan-summary-price tabular">0 F</div>
                  <p className="plan-summary-desc">Jusqu’à {FREE_OFFER_LIMIT} offres publiées et réponses live.</p>
                </div>
                <div className="plan-summary-card pro">
                  <div className="plan-summary-top">
                    <b>Vendeur Pro</b>
                    <span className="gold-pill-badge">IA prête</span>
                  </div>
                  <div className="plan-summary-price tabular">{planPriceLabel('sellerPro', userCurrency)}</div>
                  <p className="plan-summary-desc">Ou {annualSellerProPriceLabel(userCurrency)} (2 mois offerts). Offres illimitées, dispo auto, analytics et campagnes.</p>
                  <button className="btn plan-cta-light" type="button" onClick={() => void openWallet()}>Activer Pro</button>
                </div>
              </div>
              <PlansCompareV13 role="seller" currency={userCurrency} />
              <div className="cardbox mt-10">
                <div className="inline-row-between">
                  <div>
                    <div className="eyebrow">Offre Entreprise & Réseaux</div>
                    <b>Multi-boutiques & Gérants délégués</b>
                  </div>
                  <span className="status ok">B2B</span>
                </div>
                <p className="tiny muted mt-4">
                  Gestion centralisée de succursales, rotation de gérants et caissiers avec Codes Omni traçables, et connecteur temps réel vers vos stocks internes.
                </p>
                <div className="btnrow mt-8">
                  <button className="btn ghost sm" type="button" onClick={() => setSheet('company')}>Configurer mon réseau</button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="cardbox">
                <div className="inline-row-between">
                  <div><b>Équipe · acheteur</b><br /><span className="tiny muted">Le comparatif acheteur, tel que le voit un acheteur. Accès revue complet.</span></div>
                  <span className="status gray">Interne</span>
                </div>
              </div>
              <PlansCompareV13 role="buyer" currency={userCurrency} />
              <div className="cardbox mt-10">
                <div className="inline-row-between">
                  <div><b>Équipe · vendeur</b><br /><span className="tiny muted">Le comparatif vendeur, tel que le voit un vendeur.</span></div>
                  <span className="status gray">Interne</span>
                </div>
              </div>
              <PlansCompareV13 role="seller" currency={userCurrency} />
            </>
          )}
        </section>
      )}
      {sheet === 'saved' && (
        <section className="sheet h-mid" data-sheet="saved" role="dialog" aria-modal="false" aria-label="Recherches enregistrées" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow tabular">Alertes · {savedSearches.length}</div><h1>Recherches enregistrées</h1></div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {savedState === 'loading' && <Skeleton variant="kv" count={3} />}
          {savedState === 'error' && (
            <div role="alert">
              <p className="sub">{savedError}</p>
              <button className="btn ghost sm btn-xs-auto" onClick={() => void openSaved()}><RefreshCw size={14} /> Réessayer</button>
            </div>
          )}
          {savedState === 'idle' && savedSearches.length === 0 && (
            <div className="list-card-modern">
              <p className="tiny muted">Aucune alerte enregistrée. Lancez une recherche puis sauvegardez-la pour être prévenu des nouveautés.</p>
            </div>
          )}
          <div className="list-stack-modern">
            {savedSearches.map((search) => (
              <div className="list-card-modern" key={search.id}>
                <div className="inline-row-between">
                  <div className="flex-1">
                    <b className="fs-13 block">{search.query}</b>
                    <span className="tiny muted">{search.active ? 'Alerte active' : 'Alerte en pause'}</span>
                  </div>
                  <span className={`status ${search.active ? 'ok' : 'gray'}`}>{search.active ? <Bell size={11} /> : <BellOff size={11} />} {search.active ? 'Active' : 'Inactive'}</span>
                </div>
                <div className="btnrow mt-8">
                  <button className="btn ok sm" type="button" onClick={() => { setQuery(search.query); void runSearch(search.query); }}>Relancer</button>
                  <button className="btn ghost sm" type="button" aria-busy={savedDeletingId === search.id} disabled={savedDeletingId === search.id} onClick={() => void removeSavedSearch(search)}><Trash2 size={13} /> {savedDeletingId === search.id ? 'Suppression…' : 'Supprimer'}</button>
                </div>
              </div>
            ))}
          </div>
          <button className="btn ghost sm btn-auto mt-10" type="button" onClick={() => void saveCurrentSearch()}>+ Enregistrer la recherche courante</button>
        </section>
      )}
      {sheet === 'favorites' && (
        <section className="sheet h-mid" data-sheet="favorites" role="dialog" aria-modal="false" aria-label="Favoris" onKeyDown={trapDrawerFocus}>
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow tabular">Favoris · {favorites.length}</div><h1>Vos lieux enregistrés</h1></div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {favoritesState === 'loading' && <Skeleton variant="pitem" count={3} />}
          {favoritesState === 'error' && (
            <div role="alert">
              <p className="sub">{favoritesError}</p>
              <button className="btn ghost sm btn-xs-auto" onClick={() => void loadFavorites()}><RefreshCw size={14} /> Réessayer</button>
            </div>
          )}
          {favoritesState === 'idle' && favorites.length === 0 && (
            <div className="list-card-modern">
              <p className="tiny muted">Aucun favori pour le moment. Touchez l’étoile sur une fiche pour retrouver le lieu ici.</p>
            </div>
          )}
          <div className="list-stack-modern">
            {favorites.map((favorite) => (
              <div className="list-card-modern" key={favorite.id}>
                <div className="inline-row-between">
                  <div className="flex-1">
                    <b className="fs-13 block">{favorite.facilityName}</b>
                    <span className="tiny muted">{favorite.facilityCategory ?? 'Établissement'}</span>
                  </div>
                  <button className="btn ghost sm btn-xs-auto" type="button" aria-label="Retirer des favoris" onClick={() => void toggleFavorite(favorite.facilityId)}><Star size={13} fill="currentColor" /> Retirer</button>
                </div>
                <div className="btnrow mt-8">
                  <button className="btn ok sm" type="button" onClick={() => { setSheet('facility'); void handlePinSelect({ id: favorite.facilityId, name: favorite.facilityName } as PublicFacility); }}>Ouvrir la fiche</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {sheet === 'tile-place' && tileTap && (
        <section className="sheet h-mid" data-sheet="tile-place" role="region" aria-label="Lieu sur la carte">
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Lieu sur la carte</div><h1>{tileName.trim() || tileTap.hintName || 'Lieu sans nom'}</h1></div>
            <button type="button" className="sheet-close" onClick={() => setSheet('none')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {tileResolveState === 'loading' && <SkeletonDetail rows={3} />}
          {tileResolveState === 'error' && (
            <div className="cardbox" role="alert">
              <p className="sub">{tileResolveError}</p>
              <button className="btn ghost sm" type="button" onClick={() => void handleTileTap(tileTap)}>Réessayer</button>
            </div>
          )}
          {tileResolveState === 'ready' && tileResolved && (
            <div>
              <div className="cardbox">
                <div className="kv"><span>Niveau</span><b>Niv. 0 · Non revendiquée</b></div>
                <div className="kv"><span>Position</span><b>point de la carte · {tileResolved.latitude.toFixed(4)}, {tileResolved.longitude.toFixed(4)}</b></div>
                <div className="kv"><span>Géré par</span><b>aucune entité</b></div>
                {tileResolved.category && <div className="kv"><span>Catégorie</span><b>{tileResolved.category}</b></div>}
                {tileResolved.address && <div className="kv"><span>Adresse</span><b>{tileResolved.address}</b></div>}
              </div>
              <div className="cardbox mt-8">
                <div className="kv"><span>Ce qu’Omni ne peut pas dire</span><b>Prix, horaires, stock</b></div>
                <p className="sub">Ce lieu n’est pas encore revendiqué : il n’y a donc rien à interroger pour le moment. Ces informations apparaîtront dès qu’un responsable le confirmera.</p>
              </div>
              <label className="tiny muted block mt-8">Nom du lieu</label>
              <input className="input input-full" type="text" value={tileName} maxLength={180} onChange={(event) => setTileName(event.currentTarget.value)} placeholder="Nommez ce lieu" aria-label="Nom du lieu" />
              {tileClaimError && <p className="sheet-alert" role="alert">{tileClaimError}</p>}
              <button className="btn mt-10" type="button" disabled={tileClaimState === 'loading' || tileName.trim().length < 1} onClick={() => void claimTilePlace()}>{tileClaimState === 'loading' ? 'Revendication…' : 'Revendiquer ce lieu'} <ArrowRight size={15} /></button>
              <div className="cardbox mt-8">
                <div className="kv"><span>Revendiquer</span><b>Preuve + arbitrage opérateur</b></div>
                <div className="kv"><span>Créer</span><b>Immédiat · badge « Non vérifié »</b></div>
              </div>
              <div className="btnrow mt-8">
                <button className="btn ghost" type="button" onClick={() => { setSellerCreateIntent(true); setSheet('seller'); }}>Créer (pas ce lieu)</button>
              </div>
              <p className="tiny muted text-center mt-8">Revendiquer un lieu réel ≠ créer : la preuve de contrôle empêche l’usurpation. Rien n’est certifié au clic.</p>
            </div>
          )}
        </section>
      )}
      {sheet === 'receipt' && receiptTx && (
        <Suspense fallback={<SkeletonDetail />}>
          <TransactionReceiptV13 summary={receiptTx} onClose={() => setSheet('home')} />
        </Suspense>
      )}
      {sheet === 'room' && roomTxn && (
        <Suspense fallback={<SkeletonDetail />}>
          <TransactionRoom
            transactionId={roomTxn.transactionId}
            token={roomTxn.token}
            actorRole={roomTxn.actorRole}
            counterparty={roomTxn.counterparty}
            lastEventAt={roomTxn.lastEventAt}
            onClose={() => { const back = roomTxn.returnTo; if (back === 'home') { void openHome(); } else { setSheet(back); void loadSellerWorkspace?.(); } }}
            onRoute={(longitude: number, latitude: number, name: string) => { setRouteTarget({ longitude, latitude, name }); setSheet('none'); }}
          />
        </Suspense>
      )}
      {sheet === 'notifs' && (
        <Suspense fallback={<SkeletonDetail />}>
          <NotificationCenterV13 notifications={notifs} state={notifsState} error={notifsError} onOpen={(notification, target) => void openNotification(notification, target)} onClose={() => setSheet('menu')} />
        </Suspense>
      )}
      {sheet === 'recovery' && (
        <section className="sheet h-mid" data-sheet="recovery" role="region" aria-label="Reprendre">
          <div className="handle" />
          <div className="sheet-head">
            <div className="menu-head-brand">
              <OmniLogo size={28} />
              <div><div className="eyebrow">Reprise immédiate</div><h1>Reprendre sans rien perdre</h1></div>
            </div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          <p className="sub">Une transaction lancée sur Omni ne s’annule pas de force : retrouvez ici votre sélection, votre dernière recherche et vos échanges prêts à reprendre.</p>
          <RecoveryCartRow carts={carts} facilities={facilities} onOpenFacility={(facility) => void handlePinSelect(facility)} />
          <RecoverySearchRow
            lastQuery={lastSearchRef.current.query}
            lastLevel={lastSearchRef.current.level}
            onResume={(query, level) => {
              setQuery(query);
              if (level === 'entity') { setSearchLevel('entity'); void runEntitySearch(query); }
              else { setSearchLevel('offer'); void runSearch(query, currentSearchOptions()); }
            }}
          />
          <RecoveryTxnsRow transactions={openTxn} state={openTxnState} onResume={(transaction) => void resumeTransaction(transaction)} />
        </section>
      )}
      {sheet === 'signal' && signalTarget && (
        <section className="sheet h-mid" data-sheet="signal" role="region" aria-label="Signaler une offre">
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Signalement d’offre</div><h1>Signaler « {signalTarget.productName} »</h1></div>
            <button type="button" className="sheet-close" onClick={() => setSheet('facility')} aria-label="Fermer"><X size={15} /></button>
          </div>
          {(signalState === 'idle' || signalState === 'sending' || signalState === 'error') && (
            <>
              <div className="chiprow mt-9">
                {([['prix_trompeur', 'Prix trompeur'], ['visuel_non_conforme', 'Visuel ne correspond pas'], ['indisponible', 'Indisponible en réalité']] as Array<[OfferReportMotif, string]>).map(([motif, label]) => (
                  <span key={motif} className={`chip${signalMotif === motif ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => setSignalMotif(motif)}><span className="dot" />{label}</span>
                ))}
              </div>
              <div className="fld mt-9">
                <input value={signalDetail} onChange={(event) => setSignalDetail(event.target.value)} placeholder="Précisez (optionnel)…" aria-label="Précision optionnelle" maxLength={500} />
              </div>
              {signalState === 'error' && <p className="sheet-alert" role="alert">{signalError}</p>}
              <button className="btn mt-10" type="button" disabled={signalState === 'sending'} onClick={() => void sendSignal()}>{signalState === 'sending' ? 'Envoi…' : 'Envoyer le signalement'}</button>
              <p className="tiny muted mt-8">Votre signalement part à l’équipe pour contrôle terrain. Le vendeur n’est pas informé à ce stade.</p>
            </>
          )}
          {signalState === 'sent' && (
            <div className="cardbox">
              <p className="sub">Signalement envoyé à l’opérateur.</p>
              <button className="btn ghost sm mt-9" onClick={() => setSheet('facility')}>Retour à l’offre</button>
            </div>
          )}
          {signalState === 'duplicate' && (
            <div className="cardbox">
              <p className="sub">Vous avez déjà signalé cette offre. L’équipe l’a en contrôle.</p>
              <button className="btn ghost sm mt-9" onClick={() => setSheet('facility')}>Retour à l’offre</button>
            </div>
          )}
        </section>
      )}
      {sheet === 'tour' && (
        <section className="sheet h-mid" data-sheet="tour" role="region" aria-label="Tournée du jour">
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Terrain · Lomé</div><h1>Ma tournée du jour</h1></div>
            <button type="button" className="sheet-close" onClick={() => { setSelVisitId(null); setSheet('menu'); }} aria-label="Fermer"><X size={15} /></button>
          </div>
          <RoleGuideBanner role="operator" />
          {tourState === 'loading' && <Skeleton variant="pitem" count={4} />}
          {tourState === 'error' && (
            <div role="alert">
              <p className="sub">{tourError}</p>
              <button className="btn ghost sm btn-xs-auto" onClick={() => void openTour()}><RefreshCw size={14} /> Réessayer</button>
            </div>
          )}
          {visitToast !== '' && <p className="sheet-notice" role="status">{visitToast}</p>}
          {tourState === 'idle' && selVisitId === null && (
            <>
              <div className="admin-filter-row mt-6">
                <div className="fld flex-1-fld">
                  <Search size={14} aria-hidden="true" />
                  <input
                    value={tourSearch}
                    onChange={(e) => setTourSearch(e.target.value)}
                    placeholder="Rechercher un lieu ou une zone…"
                    aria-label="Filtrer les visites terrain"
                  />
                </div>
                <div className="chips mt-6" role="group" aria-label="Statut de visite">
                  {([
                    ['all', 'Tout'],
                    ['a_visiter', 'À visiter'],
                    ['en_cours', 'En cours'],
                    ['transmis', 'Transmis'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`chip${tourFilter === key ? ' active' : ''}`}
                      aria-pressed={tourFilter === key}
                      onClick={() => setTourFilter(key)}
                    >
                      <span className="dot" />{label}
                    </button>
                  ))}
                </div>
              </div>
              {(() => {
                const q = tourSearch.trim().toLowerCase();
                const visibleVisits = visits.filter((v) => {
                  if (tourFilter !== 'all' && v.state !== tourFilter) return false;
                  if (!q) return true;
                  return (v.subjectName ?? '').toLowerCase().includes(q) || (v.zone ?? '').toLowerCase().includes(q);
                });
                if (visibleVisits.length === 0) {
                  return <p className="sub mt-8">Aucun dossier à afficher pour ce filtre.</p>;
                }
                return visibleVisits.map((visit) => (
                  <div className="cardbox mt-8" key={visit.id}>
                    <div className="inline-row-between">
                      <div>
                        <b>{visit.subjectName || (visit.subjectType === 'offer_report' ? 'Signalement' : visit.subjectType === 'claim' ? 'Revendication' : 'Vérification')}</b>
                        <br />
                        <span className="tiny muted">{visit.subjectType === 'offer_report' ? 'Signalement' : visit.subjectType === 'claim' ? 'Revendication' : 'Vérification'}{visit.zone ? ` · ${visit.zone}` : ''}</span>
                      </div>
                      <span className="status ink">{visit.state === 'a_visiter' ? 'À visiter' : visit.state === 'en_cours' ? (visit.mine ? 'À constater' : 'Pris') : visit.state === 'transmis' ? 'Transmis' : 'Reprogrammé'}</span>
                    </div>
                    <div className="btnrow mt-6">
                      {(visit.state === 'a_visiter' || (visit.state === 'en_cours' && visit.mine)) && (
                        <button className="btn sm" type="button" disabled={visitBusy === visit.id} onClick={() => { openDossier(visit); }}>{visit.state === 'a_visiter' ? 'Prendre' : 'Constater'}</button>
                      )}
                    </div>
                  </div>
                ));
              })()}
            </>
          )}
          {tourState === 'idle' && selVisitId !== null && (() => {
            const visit = visits.find((item) => item.id === selVisitId);
            if (!visit) return <p className="sub">Dossier introuvable. Rechargez la tournée.</p>;
            return (
              <>
                <div className="cardbox">
                  <div className="eyebrow">Dossier · {visit.subjectType === 'offer_report' ? 'Signalement' : visit.subjectType === 'claim' ? 'Revendication' : 'Vérification'}</div>
                  <div className="kv"><span>Objet</span><b>{visit.subjectName || 'N/D'}</b></div>
                  <div className="kv"><span>Zone</span><b>{visit.zone ?? 'N/D'}</b></div>
                  <div className="kv"><span>État</span><b>{visit.state === 'a_visiter' ? 'À visiter' : visit.state === 'en_cours' ? 'En cours' : visit.state === 'transmis' ? 'Transmis' : 'Reprogrammé'}</b></div>
                </div>
                <button className="btn ghost sm btn-auto mt-10" type="button" onClick={() => { setOpSideVisitId(visit.id); setSheet('op-side'); }}>Voir ce que voit l'entité</button>
                {visit.state === 'a_visiter' && (
                  <button className="btn mt-10" type="button" disabled={visitBusy === visit.id} onClick={() => void claimDossier(visit.id)}>{visitBusy === visit.id ? 'Prise…' : 'Prendre ce dossier'}</button>
                )}
                {visit.state === 'en_cours' && visit.mine && (
                  <>
                    <div className="eyebrow mt-11">Preuves de terrain (obligatoires)</div>
                    <div className="inline-row-gap mt-6">
                      <label className="btn ghost sm btn-auto tabular">
                        {findingUploading ? 'Envoi…' : `Photo du lieu (${findingPhotos.length}/4)`}
                        <input type="file" accept="image/*" capture="environment" multiple hidden disabled={findingUploading || findingPhotos.length >= 4} onChange={(e) => void uploadFindingPhotos(visit.id, e.target.files)} />
                      </label>
                      <button className="btn ghost sm btn-auto" type="button" disabled={findingLocating} onClick={() => locateForFinding()}>{findingPosition ? 'Position relevée ✓' : findingLocating ? 'Localisation…' : 'Relever la position'}</button>
                    </div>
                    {findingPhotoPreviews.length > 0 && (
                      <div className="tour-photo-strip mt-6">
                        {findingPhotoPreviews.map((url, idx) => (
                          <img key={`${url}-${idx}`} src={url} alt={`Photo terrain ${idx + 1}`} className="tour-photo-thumb" />
                        ))}
                      </div>
                    )}
                    <div className="eyebrow mt-11">Ce que j’ai constaté</div>
                    <div className="chiprow mt-6">
                      <span className={`chip${findingLieu ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => setFindingLieu(true)}><span className="dot" />Lieu conforme</span>
                      <span className={`chip${!findingLieu ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => setFindingLieu(false)}><span className="dot" />Lieu non conforme</span>
                    </div>
                    <div className="fld mt-9">
                      <input value={findingActivite} onChange={(event) => setFindingActivite(event.target.value)} placeholder="Activité visible…" aria-label="Activité visible" maxLength={500} />
                    </div>
                    <div className="chiprow mt-6">
                      <span className={`chip${findingContact ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => setFindingContact(true)}><span className="dot" />Contact joignable</span>
                      <span className={`chip${!findingContact ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => setFindingContact(false)}><span className="dot" />Injoignable</span>
                    </div>
                    <div className="fld mt-9">
                      <input value={findingReserve} onChange={(event) => setFindingReserve(event.target.value)} placeholder="Réserve (optionnel)…" aria-label="Réserve optionnelle" maxLength={500} />
                    </div>
                    <div className="tour-sticky-bar mt-10">
                      <button className="btn ok" type="button" disabled={visitBusy === visit.id || findingUploading} onClick={() => void transmitConstat(visit.id)}>{visitBusy === visit.id ? 'Transmission…' : 'Transmettre à l’admin'}</button>
                    </div>
                    <div className="fld mt-9">
                      <input value={reprogramReason} onChange={(event) => setReprogramReason(event.target.value)} placeholder="Motif de reprogrammation…" aria-label="Motif de reprogrammation" maxLength={1000} />
                    </div>
                    <button className="btn ghost sm mt-6" type="button" disabled={visitBusy === visit.id} onClick={() => void reprogramDossier(visit.id)}>Reprogrammer</button>
                    <p className="tiny muted mt-8">Vous constatez et transmettez la preuve. L’admin décide du badge final.</p>
                  </>
                )}
                {visit.state === 'en_cours' && !visit.mine && (
                  <p className="sub">Dossier pris par un autre membre de l’équipe.</p>
                )}
                {(visit.state === 'transmis' || visit.state === 'reprogramme') && (
                  <p className="sub">{visit.state === 'transmis' ? 'Dossier transmis. La décision revient à l’équipe de revue.' : 'Dossier reprogrammé. Il reviendra en tournée.'}</p>
                )}
                <button className="btn ghost sm mt-10" onClick={() => setSelVisitId(null)}>Retour à la tournée</button>
              </>
            );
          })()}
        </section>
      )}
      {sheet === 'claim' && claimResult && (
        <section className="sheet h-mid" data-sheet="claim" role="region" aria-label="Revendiquer">
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Revendication officielle</div><h1>Vérifier ce lieu</h1></div>
            <button type="button" className="sheet-close" onClick={() => setSheet('facility')} aria-label="Fermer"><X size={15} /></button>
          </div>
          <p className="tiny muted tabular">{selectedFacility?.name ?? 'Lieu sélectionné'} · brouillon v{claimResult.version}</p>
          <p className="sub">Rassemblez vos preuves de représentant, d’activité et de présence sur place. La confirmation intervient après contrôle de notre équipe.</p>
          <ClaimOrgPicker facilityId={selectedFacility?.id ?? null} />
          <div className="plist">
            {CLAIM_KINDS.map(([kind, label]) => {
              const count = claimEvidence.filter((item) => item.evidenceKind === kind).length;
              return (
                <div className="pitem" key={kind}>
                  <span className="chk">{count ? <CheckCircle2 size={12} /> : ''}</span>
                  <span><b>{label}</b><small className="tabular">{count ? `${count} fichier privé ajouté${count === 1 ? '' : 's'}` : 'JPEG, PNG, WebP ou PDF · 10 Mo maximum'}</small></span>
                  <label className="btn ghost sm btn-xs-auto">
                    <span>{claimUploadState === 'uploading' ? `${claimUploadProgress}%` : claimStorage === true ? 'Ajouter' : 'Bloqué'}</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" disabled={claimStorage !== true || claimUploadState === 'uploading' || claimResult.state === 'submitted'} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void uploadClaimEvidence(kind, file); }} />
                  </label>
                </div>
              );
            })}
          </div>
          <div className="cardbox">
            <div className="kv"><span>Statut</span><b>{claimResult.state}</b></div>
            <div className="kv"><span>Preuves</span><b className="tabular">{claimEvidence.length}</b></div>
          </div>
          {claimUploadError && <p className="sheet-alert" role="alert">{claimUploadError}</p>}
          {claimSubmitError && <p className="sheet-alert" role="alert">{claimSubmitError}</p>}
          {claimActionError && <p className="sheet-alert" role="alert">{claimActionError}</p>}
          {claimSubmitState === 'success' && claimResult.state === 'submitted' ? (
            <div className="cardbox" role="status">
              <p className="sub"><CheckCircle2 size={15} /> Claim soumis. La file reviewer Omni vérifiera les preuves avant toute évolution du statut.</p>
            </div>
          ) : (
            <button className="btn mt-10" type="button" disabled={claimStorage !== true || claimEvidence.length === 0 || claimUploadState === 'uploading' || claimSubmitState === 'loading'} onClick={() => void submitClaimEvidence()}>{claimSubmitState === 'loading' ? 'Vérification et soumission…' : claimEvidence.length === 0 ? 'Ajoutez une preuve pour continuer' : 'Soumettre à la revue Omni'} <ArrowRight size={15} /></button>
          )}
          <div className="btnrow mt-8">
            <button className="btn ghost" type="button" disabled={claimActionState === 'loading' || claimResult.state === 'submitted'} onClick={() => void cancelClaimDraft()}>{claimActionState === 'loading' ? 'Annulation…' : 'Annuler ce brouillon'}</button>
            <button className="btn ghost" type="button" onClick={() => setSheet('facility')}>Continuer plus tard</button>
          </div>
          <p className="tiny muted text-center mt-8"><ShieldCheck size={12} /> Un claim ne devient certifié qu’après preuves privées, revue de l’équipe et historique auditable.</p>
        </section>
      )}
      {sheet === 'organizations' && (
        <Suspense fallback={<SkeletonDetail />}>
          <OrganizationV13
            onClose={() => setSheet('menu')}
            activeOrgId={activeOrgId}
            onSelectWorkspace={setActiveOrgId}
          />
        </Suspense>
      )}
      {sheet === 'legal' && (
        <Suspense fallback={<SkeletonDetail />}>
          <LegalSheetV13 initialSection={legalSection} onClose={() => setSheet('menu')} />
        </Suspense>
      )}
      {sheet === 'demo' && (
        <Suspense fallback={<section className="sheet h-mid demo-sheet" data-sheet="demo" aria-busy="true"><div className="handle" /><SkeletonDetail /></section>}>
          <DemoShowcaseSheet initialTrack="storyboard3d" onClose={() => setSheet('menu')} />
        </Suspense>
      )}
      {sheet === 'welcome' && (
        <Suspense fallback={<SkeletonDetail />}>
          <WelcomeV13
            firstName={welcomeName}
            onChooseRole={(next) => {
              if (next === 'seller') {
                setRole('seller');
                if (sessionUser) void loadSellerWorkspace();
              } else {
                setRole('buyer');
              }
            }}
            onTrySearch={(query) => { void runSearch(query); }}
            onOpenPlans={() => setSheet('plans')}
            onOpenDemo={() => setSheet('demo')}
            onShare={() => shareOmni()}
            onExplore={() => setSheet('none')}
            onPublish={() => { setRole('seller'); setSheet('seller'); if (sessionUser) void loadSellerWorkspace(); }}
            onClose={() => setSheet('menu')}
          />
        </Suspense>
      )}
      {sheet === 'how-it-works' && (
        <section className="sheet h-mid howitworks-sheet festive-sheet" data-sheet="how-it-works" role="dialog" aria-modal="false" aria-label="Comment ça marche" onKeyDown={trapDrawerFocus}>
          <SheetSnowStrip />
          <div className="handle" />
          <div className="sheet-head">
            <div><div className="eyebrow">Aide</div><h1>Comment ça marche</h1></div>
            <button type="button" className="sheet-close" onClick={() => setSheet('menu')} aria-label="Fermer"><X size={15} /></button>
          </div>
          <HowItWorksBody />
          <button
            className="btn ghost mt-12"
            type="button"
            onClick={() => { setRole('buyer'); setSheet('none'); setSpotlightOpen(true); }}
          >
            Lancer la visite rapide sur le globe
          </button>
          <p className="guide-note mt-8">Rien n’est imposé : la carte reste disponible, et vous pouvez revoir ce guide depuis le menu à tout moment.</p>
        </section>
      )}
      {sheet === 'auth' && (
        <Suspense fallback={<SkeletonDetail />}>
          <AuthSheetV13
            initialMode={authMode}
          contextHint={
            pendingAction?.kind === 'search' && pendingAction.query
              ? `Votre recherche « ${pendingAction.query} » est enregistrée et s'affichera juste après.`
              : pendingAction?.kind === 'intent'
                ? `Votre demande pour « ${pendingAction.productName} » chez ${pendingAction.facilityName} vous attend.`
                : pendingAction?.kind === 'room'
                  ? 'Votre conversation de transaction s’ouvrira juste après la connexion.'
                  : pendingAction?.kind === 'facility'
                    ? `La fiche de ${pendingAction.facilityName} restera ouverte après la connexion.`
                    : null
          }
          onAuthenticated={async (user, created) => {
            await adoptSession(user);
            // RT-D1: unlock a gated itinerary right after signing in.
            if (pendingAction) {
              // Heartwood : l'utilisateur connecté reprend son action en cours, sans onboarding.
              await resumePendingAction(true);
            } else if (created) {
              setWelcomeName(typeof user.name === 'string' && user.name.trim() !== '' ? user.name.trim() : null);
              const chosenIntent = readSignupIntentSafe();
              const chosenSearch = readSignupSearchSafe();
              if (chosenIntent === 'seller') {
                setRole('seller');
                void loadSellerWorkspace();
              }
              if (chosenSearch) {
                void runSearch(chosenSearch);
              } else {
                setSheet('welcome');
              }
            } else {
              setSheet('menu');
            }
          }}
          onClose={() => setSheet('none')}
          onOpenLegal={(section) => { setLegalSection(section); setSheet('legal'); }}
          />
        </Suspense>
      )}

      {mapState === 'loading' && <div className="map-legend" role="status"><span>Chargement…</span></div>}
      {viewportLoading && mapState !== 'loading' && <div className="map-legend" role="status"><span>Mise à jour de la vue…</span></div>}
    </div>
  );
}
