import { useCallback, useEffect, useState } from 'react';
import { LocateFixed, RefreshCw, ScanLine, X } from 'lucide-react';
import { getAuthToken } from '../auth';
import { createSellerProductDraft, createSellerFacility, createFacilityAdCampaign, declareSellerFacilityPosition, getFacilityAnalytics, getFacilityBonusStatus, getFacilityRenewalStatus, getSellerCatalogue, getSellerAvailabilityQueue, getSellerSlots, listClosedTransactions, listFacilityAdCampaigns, listTransactions, lookupOmniCodeRoom, purchaseSellerSlot, refreshProductAvailability, renewFacilityPro, setFacilityRenewalOptIn, setProductAutoAvailability, setSellerFacilityOperationalState, unlockFacilityBonus, updateSellerFacilityContact, updateSellerPaymentMethods } from './api';
import { buildSellerWorkspace, sellerRouteLabels } from './seller-workspace';
import { isSinglePiece } from './offer-uniqueness';
import { Skeleton, SkeletonDetail } from './Skeleton';
import type { AdCampaignListResult, ExpressRoomLookupResult, FacilityBonusStatus, FacilityOperationalState, FacilityRenewalStatus, FacilityType, PublicFacility, SellerAdCampaign, SellerAvailabilityRequest, SellerCatalogueResult, SellerFacilityAnalytics, SellerSlotStandingResult, OpenTransactionSummary, ClosedTransactionSummary, OfferPositionKind, OfferUniquenessKind, OfferHandoverKind, OfferPriceKind, OfferConditionKind, OfferOwnerKind } from './types';
import { relativeAge, transactionStateLabel } from './transaction-time';
import { formatMoney, formatUsdSticker, resolveUserCurrency } from '../domain/currency';
import { annualSellerProPriceLabel } from '../domain/plan-labels';
import { SELLER_BONUS_USD_MINOR } from '../domain/pricing';
import { CONFIRMED_SALES_THRESHOLD, INDIVIDUAL_CONFIRMED_SALES_THRESHOLD } from '../domain/invariants';
import { AVAILABILITY_SILENCE_WARNING_MIN, DUAL_INDEX_DEFINITION, findExistingEntityNameMatches, OMNI_DISCOUNT_MODEL_SELLER, QR_ROLE_DEFINITIONS } from '../domain/omni-core-rules';
import { localizeApiError } from './api-errors';
import { evaluateShopGeofence, type GeofenceEvaluation } from '../domain/geofence';
import { priceDisplay } from './price-display';
import { RoleGuideBanner } from './RoleGuideBanner';

const SELLER_AVAILABILITY_LABELS: Record<string, string> = { en_stock: 'En stock', verifie: 'Vérifié', a_valider: 'À valider', bientot: 'Bientôt' };
const availabilityLabel = (state: string): string => SELLER_AVAILABILITY_LABELS[state] ?? state;

type SellerV13Props = {
  onClose: () => void;
  onProducts?: () => void;
  onCompany?: () => void;
  onReply?: () => void;
  onFreshness?: () => void;
  onVerification?: () => void;
  onRefresh?: () => void;
  onScan?: () => void;
  onMap?: () => void;
  /** Entrée vendeur : ouvre le brouillon de revendication sur une facilité publique. */
  onClaim?: (facility: PublicFacility) => void;
  /** BRANCHES-IDENTITY : la création recouvre un lieu existant → ouvrir sa fiche pour revendiquer. */
  onClaimExisting?: (facilityId: string) => void;
  /** X3 (S-27) — ouvrir la Room d'une transaction vendeur (liste + chat + paiement + remise). */
  onOpenTransaction?: (transaction: { transactionId: string; counterparty: string | null; actorRole: 'buyer' | 'seller'; lastEventAt?: string | null }) => void;
  /** Entrée directe dans le formulaire de création (ex. depuis « la facilité n'est pas sur la carte »). */
  startInCreate?: boolean;
  /** Signale que l'intention de création a été consommée (le formulaire est ouvert). */
  onConsumeCreateIntent?: () => void;
  catalogue?: SellerCatalogueResult | null;
  queue?: SellerAvailabilityRequest[];
  publicFacilities?: PublicFacility[];
  ownedIds?: string[];
  selectedFacilityId?: string | null;
  onSelectFacility?: (facilityId: string) => void;
  /** BRANCHES-NOTIF-1 — signalé APRÈS une action vendeur qui va utiliser les
   *  notifications (offre publiée → attend une demande acheteur). Jamais avant. */
  onEngagement?: (action: 'seller-offer') => void;
};

// D-H/UM-6 : l'UI ne doit jamais recopier « 20 USD » en dur — elle derive de la source
// canonique. Une seule verite, du catalogue jusqu'au libelle.
const BONUS_LABEL = formatUsdSticker(SELLER_BONUS_USD_MINOR);

export function SellerV13({ onClose, onProducts, onCompany, onReply, onFreshness, onVerification, onRefresh, onScan, onMap, onClaim, onClaimExisting, onOpenTransaction, startInCreate = false, onConsumeCreateIntent, catalogue: propsCatalogue, queue: propsQueue = [], publicFacilities = [], ownedIds = [], selectedFacilityId: propsSelectedFacilityId, onSelectFacility, onEngagement }: SellerV13Props) {
  const [error, setError] = useState('');
  const [sellerTab, setSellerTab] = useState<'today' | 'catalogue' | 'trust' | 'growth'>('today');
  const [localSelectedFacilityId, setLocalSelectedFacilityId] = useState<string | null>(propsSelectedFacilityId ?? null);
  useEffect(() => {
    if (propsSelectedFacilityId !== undefined) setLocalSelectedFacilityId(propsSelectedFacilityId);
  }, [propsSelectedFacilityId]);
  const selectFacility = useCallback((id: string) => {
    setLocalSelectedFacilityId(id);
    onSelectFacility?.(id);
  }, [onSelectFacility]);
  const [showCreateForm, setShowCreateForm] = useState(startInCreate);
  const [busy, setBusy] = useState(false);
  const [catalogue, setCatalogue] = useState<SellerCatalogueResult | null>(null);
  const [queue, setQueue] = useState<SellerAvailabilityRequest[]>([]);
  const [toast, setToast] = useState('');
  const [toogleBusy, setToogleBusy] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  // BRANCHES-SLOT (D-J) — solde d'emplacements du compte + achat d'un emplacement payant.
  const [slots, setSlots] = useState<SellerSlotStandingResult | null>(null);
  const [slotBusy, setSlotBusy] = useState(false);
  const [slotError, setSlotError] = useState('');
  // BRANCHES-IDENTITY — la création recouvrirait un lieu existant : on nomme le lieu et on
  // propose la revendication au lieu d'un refus sec.
  const [shadow, setShadow] = useState<{ id: string; name: string; message: string } | null>(null);
  const [facilityType, setFacilityType] = useState<FacilityType>('fixe');
  const [ownerKind, setOwnerKind] = useState<OfferOwnerKind>('organisation');
  const [facilityName, setFacilityName] = useState('');
  const [facilityCategory, setFacilityCategory] = useState('');
  const [facilityAddress, setFacilityAddress] = useState('');
  const [facilityLat, setFacilityLat] = useState('');
  const [facilityLng, setFacilityLng] = useState('');
  const [facilityRayon, setFacilityRayon] = useState('5');
  const [facilityPhone, setFacilityPhone] = useState('');
  const [facilityWhatsapp, setFacilityWhatsapp] = useState('');
  // S-01 — publier une offre : nom, prix, quantité + les 5 caractéristiques déclarables.
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState('');
  const [offerName, setOfferName] = useState('');
  const [offerDescription, setOfferDescription] = useState('');
  const [offerUnit, setOfferUnit] = useState('unit');
  const [offerPrice, setOfferPrice] = useState('');
  const [offerDiscount, setOfferDiscount] = useState('10');
  const [offerQty, setOfferQty] = useState('1');
  const [offerPosition, setOfferPosition] = useState<OfferPositionKind>('fixe');
  const [offerUniqueness, setOfferUniqueness] = useState<OfferUniquenessKind>('renouvelable');
  const offerUnique = isSinglePiece(offerUniqueness);
  const [offerHandover, setOfferHandover] = useState<OfferHandoverKind>('retrait');
  const [offerPriceKind, setOfferPriceKind] = useState<OfferPriceKind>('fixe');
  const [offerCondition, setOfferCondition] = useState<OfferConditionKind>('neuf');
  // X3 (S-27) — transactions vendeur : lectures membre-scopées partagées avec l'acheteur.
  const [sellerTxn, setSellerTxn] = useState<{ open: OpenTransactionSummary[]; closed: ClosedTransactionSummary[] }>({ open: [], closed: [] });
  const [sellerTxnState, setSellerTxnState] = useState<'idle' | 'loading' | 'error'>('idle');

  const load = useCallback(async () => {
    setError('');
    setBusy(true);
    try {
      const token = await getAuthToken();
      if (!token) { setError('Connectez-vous pour gérer votre commerce.'); return; }
      const [catalogueResult, queueResult] = await Promise.all([
        getSellerCatalogue({ token }),
        getSellerAvailabilityQueue({ token }).catch(() => null),
      ]);
      if (!catalogueResult.ok || !catalogueResult.data) { setError(catalogueResult.error?.message ?? 'Espace vendeur non ouvert.'); return; }
      setCatalogue(catalogueResult.data);
      if (queueResult?.ok && queueResult.data) setQueue(queueResult.data.requests);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Espace vendeur indisponible.');
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { if (!propsCatalogue && !catalogue) void load(); }, [load, propsCatalogue, catalogue]);

  // BRANCHES-SLOT — le solde d'emplacements décide si créer est possible (D-J : 1 gratuit, puis payant).
  const loadSlots = useCallback(async () => {
    try {
      const token = await getAuthToken();
      if (!token) return;
      const result = await getSellerSlots({ token });
      if (result.ok && result.data) setSlots(result.data);
    } catch { /* best-effort : l'absence de solde n'empêche pas l'affichage du reste */ }
  }, []);
  useEffect(() => { void loadSlots(); }, [loadSlots]);

  // X3 — charge les transactions DU VENDEUR (même lecture membre-scopée que l'acheteur,
  // `actorRole='seller'` renvoyé par le serveur). Aucune requête neuve.
  const loadSellerTransactions = useCallback(async () => {
    setSellerTxnState('loading');
    try {
      const token = await getAuthToken();
      if (!token) { setSellerTxnState('idle'); return; }
      const [openRes, closedRes] = await Promise.all([
        listTransactions({ token }).catch(() => null),
        listClosedTransactions({ token }).catch(() => null),
      ]);
      setSellerTxn({
        open: openRes?.ok && openRes.data ? (openRes.data.transactions ?? []) : [],
        closed: closedRes?.ok && closedRes.data ? (closedRes.data.transactions ?? []) : [],
      });
      setSellerTxnState('idle');
    } catch { setSellerTxnState('error'); }
  }, []);

  // L'intention de création ne vaut que pour la montée qui l'a reçue : on la
  // consomme aussitôt, sinon le formulaire se rouvrirait à chaque retour sur
  // l'espace vendeur.
  useEffect(() => { if (startInCreate) onConsumeCreateIntent?.(); }, [startInCreate, onConsumeCreateIntent]);

  const locateMe = useCallback(() => {
    if (!('geolocation' in navigator)) { setCreateError('Géolocalisation indisponible. Saisissez les coordonnées manuellement.'); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setFacilityLat(position.coords.latitude.toFixed(6));
        setFacilityLng(position.coords.longitude.toFixed(6));
        setCreateError('');
      },
      () => setCreateError('Géolocalisation refusée. Saisissez les coordonnées manuellement.'),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }, []);

  const submitCreate = useCallback(async () => {
    setCreateError('');
    setShadow(null);
    if (!facilityName.trim()) { setCreateError('Le nom de la facilité est requis.'); return; }
    if (facilityType !== 'digital' && (!facilityLat.trim() || !facilityLng.trim())) { setCreateError('Saisissez vos coordonnées (ou « Me localiser »).'); return; }
    const latitude = facilityLat.trim() ? Number(facilityLat) : null;
    const longitude = facilityLng.trim() ? Number(facilityLng) : null;
    if (latitude !== null && (Number.isNaN(latitude) || latitude < -90 || latitude > 90)) { setCreateError('Latitude invalide (entre -90 et 90).'); return; }
    if (longitude !== null && (Number.isNaN(longitude) || longitude < -180 || longitude > 180)) { setCreateError('Longitude invalide (entre -180 et 180).'); return; }
    const rayonKm = facilityType === 'mobile' ? Number(facilityRayon) : null;
    if (rayonKm !== null && (Number.isNaN(rayonKm) || rayonKm <= 0 || rayonKm > 500)) { setCreateError('Rayon invalide (entre 1 et 500 km).'); return; }
    const token = await getAuthToken();
    if (!token) { setCreateError('Connectez-vous pour créer une facilité.'); return; }
    setCreateBusy(true);
    try {
      const idempotencyKey = crypto.randomUUID();
      const result = await createSellerFacility({ token, name: facilityName.trim(), facilityType, ownerKind, category: facilityCategory.trim() || null, description: null, address: facilityAddress.trim() || null, latitude, longitude, rayonKm, contactPhone: facilityPhone.trim() || null, contactWhatsapp: facilityWhatsapp.trim() || null, idempotencyKey });
      if (result.ok && result.data) {
        setToast('Facilité créée. Complétez le parcours de preuve pour être trouvé.');
        setShowCreateForm(false);
        setFacilityName('');
        setFacilityCategory('');
        setFacilityAddress('');
        setFacilityLat('');
        setFacilityLng('');
        setFacilityRayon('5');
        setFacilityPhone('');
        setFacilityWhatsapp('');
        void loadSlots();
        if (onRefresh) onRefresh(); else void load();
      } else if (result.error?.code === 'FACILITY_SHADOWED' && result.error.existingFacilityId) {
        // BRANCHES-IDENTITY — on ne refuse pas sèchement : on nomme le lieu existant et on
        // route vers la REVENDICATION (c'est la voie légitime pour prendre un lieu déjà sur la carte).
        setShadow({ id: result.error.existingFacilityId, name: result.error.existingFacilityName ?? facilityName.trim(), message: result.error.message });
      } else if (result.error?.code === 'SLOT_REQUIRED') {
        setCreateError(result.error.message);
        void loadSlots();
      } else {
        setCreateError(result.error?.message ?? 'Création non enregistrée.');
      }
    } catch { setCreateError('Création non enregistrée.'); }
    finally { setCreateBusy(false); }
  }, [facilityName, facilityType, facilityCategory, facilityAddress, facilityLat, facilityLng, facilityRayon, facilityPhone, facilityWhatsapp, ownerKind, onRefresh, load, loadSlots]);

  // BRANCHES-SLOT — acheter un emplacement payant (débit wallet, D-J). Idempotent.
  const buySlot = useCallback(async () => {
    setSlotError(''); setSlotBusy(true);
    try {
      const token = await getAuthToken();
      if (!token) { setSlotError('Connectez-vous pour acheter un emplacement.'); return; }
      const result = await purchaseSellerSlot({ token, idempotencyKey: crypto.randomUUID() });
      if (result.ok) { setToast('Emplacement ajouté. Vous pouvez créer une autre facilité.'); void loadSlots(); }
      else setSlotError(result.error?.message ?? 'Achat non enregistré.');
    } catch { setSlotError('Achat non enregistré.'); }
    finally { setSlotBusy(false); }
  }, [loadSlots]);

  const lang = sellerRouteLabels();
  const effectiveCatalogue = propsCatalogue ?? catalogue;
  const sellerFacilities = effectiveCatalogue?.facilities ?? [];
  const effectiveQueue = queue.length > 0 ? queue : propsQueue;
  const ws = buildSellerWorkspace({
    facilities: sellerFacilities,
    products: effectiveCatalogue?.products ?? [],
    ownedIds,
    publicFacilities,
    selFacilityId: localSelectedFacilityId,
    // NOTIF-REPLY — « Demandes » compte uniquement les demandes EN ATTENTE.
    pendingRequests: effectiveQueue.filter((r) => r.responseStatus === null).length,
  });

  // S-01 — « tout est offre » : créer un brouillon, vérifier l'aperçu, puis publier.
  const submitOffer = useCallback(async () => {
    setOfferError('');
    const facilityId = ws.selFacilityId;
    if (!facilityId) { setOfferError('Sélectionnez un lieu ou une branche.'); return; }
    const price = Math.round(Number(offerPrice) * 100);
    const discount = Math.round(Number(offerDiscount));
    const qty = Math.round(Number(offerQty));
    const desc = offerDescription.trim();
    if (offerUnique && qty !== 0 && qty !== 1) { setOfferError('Une pièce unique est présente (1) ou retirée (0).'); return; }
    if (!offerName.trim()) { setOfferError("Le nom de l'offre est requis."); return; }
    if (!Number.isInteger(price) || price <= 0) { setOfferError('Prix de référence invalide (supérieur à 0).'); return; }
    if (!Number.isInteger(discount) || discount < 1 || discount > 100) { setOfferError("La remise Omni doit être entre 1 et 100 % (100 % = Don gratuit)."); return; }
    if (!Number.isInteger(qty) || qty < 0) { setOfferError('Quantité invalide.'); return; }
    if (offerCondition === 'occasion' && desc.length < 10) { setOfferError("Précisez l'état de cet article d'occasion (10 caractères minimum)."); return; }
    if (offerPosition === 'immaterielle' && offerHandover === 'retrait') { setOfferError("Une offre immatérielle ne peut pas être retirée sur place. Choisissez « Immatériel » ou « Livraison »."); return; }
    const token = await getAuthToken();
    if (!token) { setOfferError(localizeApiError({ code: 'AUTH_REQUIRED' })); return; }
    const facilityCurrency = sellerFacilities.find((f) => f.id === facilityId)?.currency
      ?? resolveUserCurrency({ locale: typeof navigator === 'undefined' ? null : navigator.language }).currency;
    setOfferBusy(true);
    try {
      const result = await createSellerProductDraft({
        token, facilityId, name: offerName.trim(), description: desc || null, unit: offerUnit.trim() || 'unit',
        prixOriginal: price, currency: facilityCurrency, pourcentageReduction: discount, stockLoueOmni: qty,
        idempotencyKey: crypto.randomUUID(),
        positionKind: offerPosition, uniquenessKind: offerUniqueness, handoverKind: offerHandover, priceKind: offerPriceKind, conditionKind: offerCondition,
      });
      if (result.ok && result.data) {
        setToast('Brouillon créé. Ajoutez une photo, vérifiez l’aperçu puis publiez depuis le catalogue.');
        // BRANCHES-NOTIF-1 — le vendeur est en mode vente : il veut être joignable
        // pour la demande qui suivra sa publication.
        onEngagement?.('seller-offer');
        setShowOfferForm(false);
        setOfferName('');
        setOfferDescription('');
        setOfferPrice('');
        setOfferDiscount('10');
        setOfferQty('1');
        if (onRefresh) onRefresh(); else void load();
      } else {
        setOfferError(localizeApiError(result.error, { fr: 'Offre non enregistrée. Vérifiez les champs.', en: 'Offer not saved. Please check your fields.' }));
      }
    } catch { setOfferError(localizeApiError({ code: 'INTERNAL_RECOVERABLE' })); }
    finally { setOfferBusy(false); }
  }, [ws.selFacilityId, sellerFacilities, offerName, offerDescription, offerUnit, offerPrice, offerDiscount, offerQty, offerUnique, offerPosition, offerUniqueness, offerHandover, offerPriceKind, offerCondition, onRefresh, load, onEngagement]);

  const activeFacility = sellerFacilities.find((f) => f.id === ws.selFacilityId) ?? null;
  const trustRequiredCount = activeFacility?.entityKind === 'individu'
    ? INDIVIDUAL_CONFIRMED_SALES_THRESHOLD
    : CONFIRMED_SALES_THRESHOLD;
  // Retour visuel immédiat du ON/OFF : la pastille bascule AU TAP, le backend rattrape.
  // `null` = pas de geste en cours → l'état vient de la donnée réelle.
  const [opStateOverride, setOpStateOverride] = useState<FacilityOperationalState | null>(null);
  useEffect(() => { setOpStateOverride(null); }, [ws.selFacilityId]);
  const opState: FacilityOperationalState = opStateOverride ?? activeFacility?.operationalState ?? 'ouvert';

  const toggleOpState = useCallback(async (next: FacilityOperationalState) => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) return;
    const previous = opStateOverride ?? activeFacility?.operationalState ?? 'ouvert';
    setOpStateOverride(next); setToogleBusy(true); setError('');
    try {
      const result = await setSellerFacilityOperationalState({ token, facilityId: ws.selFacilityId, state: next });
      if (result.ok && result.data) {
        const msg = next === 'ouvert'
          ? 'Votre activité est ouverte.'
          : next === 'temporairement_indisponible'
            ? 'Pause enregistrée : votre lieu est temporairement indisponible.'
            : 'Votre activité est fermée : masquée dans la recherche.';
        setToast(msg);
        if (onRefresh) onRefresh(); else void load();
      } else {
        setOpStateOverride(previous);
        setError(result.error?.message ?? 'Changement d’état non enregistré.');
      }
    } catch { setOpStateOverride(previous); setError('Changement d’état non enregistré.'); }
    finally { setToogleBusy(false); }
  }, [ws.selFacilityId, opStateOverride, activeFacility, onRefresh, load]);

  const [geofenceStatus, setGeofenceStatus] = useState<GeofenceEvaluation | null>(null);
  const [geofenceDismissed, setGeofenceDismissed] = useState(false);
  const [geofenceBusy, setGeofenceBusy] = useState(false);
  const checkGeofence = useCallback(() => {
    if (!activeFacility || activeFacility.facilityType !== 'fixe') return;
    const publicMatch = publicFacilities.find((f) => f.id === activeFacility.id);
    if (!publicMatch || !navigator.geolocation) {
      setToast('Coordonnées ou GPS navigateur indisponibles pour ce contrôle.');
      return;
    }
    setGeofenceBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeofenceBusy(false);
        const res = evaluateShopGeofence({
          facilityName: activeFacility.name,
          facilityType: activeFacility.facilityType,
          operationalState: opState,
          shopLat: publicMatch.latitude,
          shopLng: publicMatch.longitude,
          userLat: pos.coords.latitude,
          userLng: pos.coords.longitude,
        });
        setGeofenceStatus(res);
        setGeofenceDismissed(false);
      },
      () => { setGeofenceBusy(false); },
      { enableHighAccuracy: false, timeout: 6000 },
    );
  }, [activeFacility, publicFacilities, opState]);

  const [expressCode, setExpressCode] = useState('');
  const [expressBusy, setExpressBusy] = useState(false);
  const [expressErr, setExpressErr] = useState('');
  const [expressFound, setExpressFound] = useState<ExpressRoomLookupResult | null>(null);

  const runExpressLookup = useCallback(async (consume: boolean) => {
    const trimmed = expressCode.trim();
    if (!trimmed) { setExpressErr('Saisissez un Code Omni (ex. OMN-XXXX-XXXX).'); return; }
    const token = await getAuthToken();
    if (!token) { setExpressErr('Connectez-vous pour retrouver un Code Omni.'); return; }
    setExpressBusy(true); setExpressErr('');
    try {
      const res = await lookupOmniCodeRoom({ token, code: trimmed, consume });
      if (res.ok && res.data) {
        setExpressFound(res.data);
        if (consume) setToast(`Code ${res.data.normalizedCode} validé et verrouillé (usage unique).`);
      } else {
        setExpressFound(null);
        setExpressErr(res.error?.message ?? 'Code Omni introuvable ou déjà consommé.');
      }
    } catch {
      setExpressErr('Vérification impossible pour le moment.');
    } finally {
      setExpressBusy(false);
    }
  }, [expressCode]);

  const [bonusStatus, setBonusStatus] = useState<FacilityBonusStatus | null>(null);
  const [bonusBusy, setBonusBusy] = useState(false);

  const loadBonus = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) { setBonusStatus(null); return; }
    try {
      const result = await getFacilityBonusStatus({ token, facilityId: ws.selFacilityId });
      if (result.ok && result.data) setBonusStatus(result.data);
    } catch { /* bonus status is best-effort */ }
  }, [ws.selFacilityId]);

  const [analytics, setAnalytics] = useState<SellerFacilityAnalytics | null>(null);
  const loadAnalytics = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) { setAnalytics(null); return; }
    try {
      const result = await getFacilityAnalytics({ token, facilityId: ws.selFacilityId });
      if (result.ok && result.data) setAnalytics(result.data);
    } catch { /* analytics is best-effort */ }
  }, [ws.selFacilityId]);
  useEffect(() => { void loadAnalytics(); }, [loadAnalytics]);

  const [adCampaigns, setAdCampaigns] = useState<SellerAdCampaign[] | null>(null);
  const [adBudgetRemaining, setAdBudgetRemaining] = useState<number | null>(null);
  const [adName, setAdName] = useState('');
  const [adBudget, setAdBudget] = useState('');
  const [adBusy, setAdBusy] = useState(false);
  const loadAdCampaigns = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) { setAdCampaigns(null); setAdBudgetRemaining(null); return; }
    try {
      const result = await listFacilityAdCampaigns({ token, facilityId: ws.selFacilityId });
      if (result.ok && result.data) {
        setAdCampaigns(result.data.campaigns);
        setAdBudgetRemaining(result.data.budgetRemainingMinor);
      }
    } catch { /* campaigns are best-effort */ }
  }, [ws.selFacilityId]);
  useEffect(() => { void loadAdCampaigns(); }, [loadAdCampaigns]);

  const createCampaign = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId || !adName.trim() || adBudget.trim() === '') return;
    setAdBusy(true); setError('');
    const budgetMinor = Math.round(Number(adBudget) * 100);
    const startsAt = new Date().toISOString();
    const endsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const result = await createFacilityAdCampaign({ token, facilityId: ws.selFacilityId, name: adName.trim(), budgetMinor, startsAt, endsAt, idempotencyKey: `ad-campaign:${ws.selFacilityId}:${Date.now()}` });
    setAdBusy(false);
    if (result.ok && result.data) {
      setAdName(''); setAdBudget('');
      await loadAdCampaigns();
    } else {
      setError(result.error?.message ?? 'Impossible de créer la campagne sponsorisée.');
    }
  }, [ws.selFacilityId, adName, adBudget, loadAdCampaigns]);

  useEffect(() => { void loadBonus(); }, [loadBonus]);

  const claimBonus = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) return;
    setBonusBusy(true); setError('');
    try {
      const result = await unlockFacilityBonus({ token, facilityId: ws.selFacilityId });
      if (result.ok && result.data) {
        setToast(`Bonus confiance ${BONUS_LABEL} crédité dans votre portefeuille.`);
        setBonusStatus((cur) => cur ? { ...cur, status: 'granted', bonusUnlockedAt: new Date().toISOString() } : cur);
      } else {
        setError(result.error?.message ?? 'Le bonus ne peut pas encore être débloqué.');
      }
    } catch { setError('Le bonus ne peut pas être débloqué.'); }
    finally { setBonusBusy(false); }
  }, [ws.selFacilityId]);

  const [contactPhoneDraft, setContactPhoneDraft] = useState('');
  const [contactWhatsappDraft, setContactWhatsappDraft] = useState('');
  const [contactEditOpen, setContactEditOpen] = useState(false);
  const [contactBusy, setContactBusy] = useState(false);
  const [paymentCash, setPaymentCash] = useState(false);
  const [paymentMobile, setPaymentMobile] = useState(false);
  useEffect(() => {
    if (!contactEditOpen && activeFacility) {
      setContactPhoneDraft(activeFacility.contactPhone ?? '');
      setContactWhatsappDraft(activeFacility.contactWhatsapp ?? '');
      const declared = activeFacility.paymentMethods ?? [];
      setPaymentCash(declared.includes('cash'));
      setPaymentMobile(declared.includes('mobile_money'));
    }
  }, [activeFacility, contactEditOpen]);
  const saveContact = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) return;
    setContactBusy(true); setError('');
    try {
      const methods = (() => {
        const list: string[] = [];
        if (paymentCash) list.push('cash');
        if (paymentMobile) list.push('mobile_money');
        // Aucun coché = non déclaré (null), pas « aucun moyen accepté » : on ne ment pas.
        return list.length === 0 ? null : list;
      })();
      const result = await updateSellerFacilityContact({ token, facilityId: ws.selFacilityId, contactPhone: contactPhoneDraft.trim() || null, contactWhatsapp: contactWhatsappDraft.trim() || null });
      const methodsResult = await updateSellerPaymentMethods({ token, facilityId: ws.selFacilityId, methods });
      if (result.ok && result.data && methodsResult.ok) {
        setContactEditOpen(false);
        setToast('Contact et moyens de paiement enregistrés.');
        if (onRefresh) onRefresh(); else void load();
      } else {
        setError(result.error?.message ?? methodsResult.error?.message ?? 'Contact non enregistré.');
      }
    } catch { setError('Contact non enregistré.'); }
    finally { setContactBusy(false); }
  }, [ws.selFacilityId, contactPhoneDraft, contactWhatsappDraft, paymentCash, paymentMobile, onRefresh, load]);

  // BRANCHES-MOBILE-POSITION — « Je suis ici ». One manual gesture: an ambulant (mobile) moves,
  // a fixed place corrects its point. The declaration is timestamped but never called verified.
  const [positionBusy, setPositionBusy] = useState(false);
  const declarePosition = useCallback(() => {
    const facilityId = ws.selFacilityId;
    if (!facilityId) return;
    if (!navigator.geolocation) { setError('Position indisponible sur cet appareil.'); return; }
    setPositionBusy(true); setError('');
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const token = await getAuthToken();
          if (!token) { setError('Connectez-vous pour déclarer votre position.'); return; }
          const result = await declareSellerFacilityPosition({ token, facilityId, latitude: position.coords.latitude, longitude: position.coords.longitude });
          if (result.ok && result.data) {
            setToast(result.data.facilityType === 'mobile' ? 'Position mise à jour. Les acheteurs vous trouvent ici.' : 'Position corrigée.');
            if (onRefresh) onRefresh(); else void load();
          } else {
            setError(result.error?.message === 'OUT_OF_ZONE' ? 'Position hors de la zone pilote (Lomé).' : result.error?.message ?? 'Position non enregistrée.');
          }
        } catch { setError('Position non enregistrée.'); }
        finally { setPositionBusy(false); }
      },
      () => { setPositionBusy(false); setError('Géolocalisation refusée.'); },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }, [ws.selFacilityId, onRefresh, load]);

  // TRUNK-X2 : automatisation (Pro) — offres de la facilité sélectionnée.
  const facilityProducts = (propsCatalogue ?? catalogue)?.products?.filter((p) => p.facilityId === ws.selFacilityId) ?? [];
  const autoEligible = facilityProducts.some((p) => p.availabilityProEligible);
  const [autoBusyId, setAutoBusyId] = useState<string | null>(null);
  // Retour visuel immédiat du badge Auto ON/OFF : bascule AU TAP, revert si l'appel échoue.
  const [autoOverride, setAutoOverride] = useState<Record<string, boolean>>({});
  useEffect(() => { setAutoOverride({}); }, [ws.selFacilityId]);
  const toggleAuto = useCallback(async (productId: string, enabled: boolean) => {
    const token = await getAuthToken();
    if (!token) return;
    // Retour visuel immédiat : badge + libellé basculent AU TAP ; revert si l'appel échoue.
    setAutoOverride((cur) => ({ ...cur, [productId]: enabled }));
    setAutoBusyId(productId); setError('');
    try {
      const result = await setProductAutoAvailability({ token, productId, enabled });
      if (result.ok && result.data) {
        setToast(enabled ? 'Disponibilité automatique activée. Le badge suit votre stock alloué.' : 'Disponibilité automatique désactivée.');
        if (onRefresh) onRefresh(); else void load();
      } else {
        setAutoOverride((cur) => { const next = { ...cur }; delete next[productId]; return next; });
        setError(result.error?.message ?? 'Impossible de changer la disponibilité automatique.');
      }
    } catch {
      setAutoOverride((cur) => { const next = { ...cur }; delete next[productId]; return next; });
      setError('Impossible de changer la disponibilité automatique.');
    }
    finally { setAutoBusyId(null); }
  }, [onRefresh, load]);
  const refreshAuto = useCallback(async (productId: string) => {
    const token = await getAuthToken();
    if (!token) return;
    setAutoBusyId(productId); setError('');
    try {
      const result = await refreshProductAvailability({ token, productId });
      if (result.ok && result.data) {
        setToast(result.data.changed ? 'Disponibilité mise à jour depuis votre stock.' : 'Déjà à jour.');
        if (onRefresh) onRefresh(); else void load();
      } else {
        setError(result.error?.message ?? 'Mise à jour impossible (Pro + auto requis).');
      }
    } catch { setError('Mise à jour impossible (Pro + auto requis).'); }
    finally { setAutoBusyId(null); }
  }, [onRefresh, load]);

  const [renewalStatus, setRenewalStatus] = useState<FacilityRenewalStatus | null>(null);
  const [renewalBusy, setRenewalBusy] = useState(false);
  const loadRenewal = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) { setRenewalStatus(null); return; }
    try {
      const result = await getFacilityRenewalStatus({ token, facilityId: ws.selFacilityId });
      if (result.ok && result.data) setRenewalStatus(result.data);
    } catch { /* renewal status is best-effort */ }
  }, [ws.selFacilityId]);
  useEffect(() => { void loadRenewal(); }, [loadRenewal]);
  const toggleRenewalOptIn = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId || !renewalStatus) return;
    const previous = renewalStatus.renewalOptIn;
    const next = !previous;
    // Retour visuel immédiat : ON/OFF bascule AU TAP ; revert si l'appel échoue.
    setRenewalStatus((cur) => cur ? { ...cur, renewalOptIn: next } : cur);
    setRenewalBusy(true); setError('');
    try {
      const result = await setFacilityRenewalOptIn({ token, facilityId: ws.selFacilityId, optIn: next });
      if (result.ok && result.data) {
        setRenewalStatus((cur) => cur ? { ...cur, renewalOptIn: result.data?.renewalOptIn ?? next } : cur);
        setToast(result.data.renewalOptIn ? 'Renouvellement automatique activé.' : 'Renouvellement automatique désactivé.');
      } else {
        setRenewalStatus((cur) => cur ? { ...cur, renewalOptIn: previous } : cur);
        setError(result.error?.message ?? 'Impossible de changer le renouvellement automatique.');
      }
    } catch {
      setRenewalStatus((cur) => cur ? { ...cur, renewalOptIn: previous } : cur);
      setError('Impossible de changer le renouvellement automatique.');
    }
    finally { setRenewalBusy(false); }
  }, [ws.selFacilityId, renewalStatus]);
  const runRenewNow = useCallback(async () => {
    const token = await getAuthToken();
    if (!token || !ws.selFacilityId) return;
    setRenewalBusy(true); setError('');
    try {
      const result = await renewFacilityPro({ token, facilityId: ws.selFacilityId });
      if (result.ok && result.data) {
        if (result.data.renewed) setToast('Pro renouvelé pour 30 jours.');
        else setToast(result.data.status === 'insufficient_funds' ? 'Solde insuffisant. Rechargez votre portefeuille pour prolonger Pro.' : 'Pas de renouvellement dû pour le moment.');
        void loadRenewal();
      } else {
        setError(result.error?.message ?? 'Impossible de renouveler Pro.');
      }
    } catch { setError('Impossible de renouveler Pro.'); }
    finally { setRenewalBusy(false); }
  }, [ws.selFacilityId, loadRenewal]);

  const stockSignal = ws.stockCount > 0 ? `${ws.stockCount} produit${ws.stockCount > 1 ? 's' : ''} · ${ws.stockTotal} unité${ws.stockTotal > 1 ? 's' : ''} Omni` : 'Aucun produit publié';
  const onMapCount = ws.ownedPublic.length;
  // Le catalogue vendeur est un objet même sans facilité ({facilities:[],products:[]}).
  // `hasData` dit seulement « le serveur a répondu » ; c'est `ws.hasFacility` qui dit
  // « ce compte a quelque chose à gérer ». Sans facilité, on montre l'entrée vendeur.
  const hasData = (propsCatalogue ?? catalogue) !== null;
  const hasFacility = ws.hasFacility;

  useEffect(() => { if (hasFacility) void loadSellerTransactions(); }, [hasFacility, loadSellerTransactions]);

  const renderStrip = () => (
    <>
      {sellerFacilities.length > 1 && (
        <div className="chips mt-8" role="group" aria-label="Sélectionner une branche ou un lieu">
          {sellerFacilities.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip${f.id === ws.selFacilityId ? ' active' : ''}`}
              aria-pressed={f.id === ws.selFacilityId}
              onClick={() => selectFacility(f.id)}
            >
              <span className="dot" />{f.name}
            </button>
          ))}
        </div>
      )}
      <div className="seller-kpi-grid">
        <button type="button" onClick={onReply} className="seller-kpi">
          <small>{lang.requests}</small>
          <strong>{ws.pendingCount}</strong>
        </button>
        <div className="seller-kpi accent">
          <small>{lang.facility}</small>
          <strong>{activeFacility?.name ?? (onMapCount ? `${onMapCount} sur la carte` : 'N/D')}</strong>
        </div>
      </div>
    </>
  );

  // BRANCHES-IDENTITY/SLOT : un seul formulaire partagé entre l'entrée vendeur et l'ajout de lieu.
  const renderCreateForm = () => (
    <div className="cardbox mt-10">
      {createError && <p className="sheet-alert" role="alert">{createError}</p>}
      <div className="form-stack">
        <div className="form-field">
          <label>Vous vendez en tant que</label>
          <div className="seg-buttons">
            {(['individu', 'organisation'] as OfferOwnerKind[]).map((k) => (
              <button key={k} type="button" className={ownerKind === k ? 'btn sm' : 'btn ghost sm'} onClick={() => setOwnerKind(k)}>{k === 'individu' ? 'Particulier' : 'Commerce / organisation'}</button>
            ))}
          </div>
          <p className="tiny muted">
            {ownerKind === 'individu'
              ? 'Un particulier : une vente confirmée suffit à confirmer votre confiance.'
              : 'Un commerce : trois ventes à des acheteurs distincts confirment votre confiance.'}
          </p>
        </div>
        <div className="form-field">
          <label>Type d'établissement</label>
          <div className="seg-buttons">
            {(['fixe', 'mobile', 'digital'] as FacilityType[]).map((t) => (
              <button key={t} type="button" className={facilityType === t ? 'btn sm' : 'btn ghost sm'} onClick={() => setFacilityType(t)}>{t === 'fixe' ? 'Fixe' : t === 'mobile' ? 'Mobile / ambulant' : 'Digital / en ligne'}</button>
            ))}
          </div>
        </div>
        <div className="form-field">
          <label>Nom</label>
          <input className="input" type="text" value={facilityName} onChange={(e) => setFacilityName(e.target.value)} maxLength={180} placeholder="Ex: Le Fournil d'Or" />
          {(() => {
            const nameMatches = findExistingEntityNameMatches(facilityName, publicFacilities, 3);
            if (nameMatches.length === 0) return null;
            return (
              <div className="nested-card mt-6" role="status">
                <b className="tiny block">Ce nom existe déjà sur Omni</b>
                <span className="tiny muted block mt-4">
                  Choisissez l’action adaptée : demander l’accès au gestionnaire de l’organisation, revendiquer le lieu existant, ou confirmer qu’il s’agit d’une entité distincte avec le même nom.
                </span>
                <div className="chips mt-6">
                  {nameMatches.map((match) => (
                    <button
                      key={match.id}
                      type="button"
                      className="chip"
                      onClick={() => onClaim ? onClaim(match) : onClaimExisting?.(match.id)}
                    >
                      <span className="dot" />Revendiquer / accéder : {match.name}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
        <div className="form-field">
          <label>Catégorie (optionnel)</label>
          <input className="input" type="text" value={facilityCategory} onChange={(e) => setFacilityCategory(e.target.value)} maxLength={120} placeholder="Ex: Boulangerie & Pâtisserie" />
        </div>
        <div className="form-field">
          <label>Adresse {ownerKind === 'organisation' ? '(recommandée si activité déclarée)' : '(optionnel)'}</label>
          <input className="input" type="text" value={facilityAddress} onChange={(e) => setFacilityAddress(e.target.value)} maxLength={200} placeholder="Quartier, rue, ville…" />
          {ownerKind === 'organisation' && (
            <span className="tiny muted">Pour une entreprise légalement déclarée, renseigner l’adresse accélère la vérification d’équipe.</span>
          )}
        </div>
        {facilityType !== 'digital' ? (
          <div className="form-field">
            <div className="inline-action-row">
              <label>Position</label>
              <button className="btn ghost sm btn-auto" type="button" onClick={locateMe}><LocateFixed size={13} /> Me localiser</button>
            </div>
            <div className="form-row-2">
              <input className="input" type="number" inputMode="decimal" value={facilityLat} onChange={(e) => setFacilityLat(e.target.value)} placeholder="Latitude" />
              <input className="input" type="number" inputMode="decimal" value={facilityLng} onChange={(e) => setFacilityLng(e.target.value)} placeholder="Longitude" />
            </div>
          </div>
        ) : (
          <div className="nested-card">
            <b className="tiny block">{DUAL_INDEX_DEFINITION.fr.title}</b>
            <p className="tiny muted mt-4">{DUAL_INDEX_DEFINITION.fr.summary}</p>
            <div className="form-row-2 mt-6">
              <input className="input" type="number" inputMode="decimal" value={facilityLat} onChange={(e) => setFacilityLat(e.target.value)} placeholder="Latitude siège (optionnel)" />
              <input className="input" type="number" inputMode="decimal" value={facilityLng} onChange={(e) => setFacilityLng(e.target.value)} placeholder="Longitude siège (optionnel)" />
            </div>
          </div>
        )}
        {facilityType === 'mobile' && (
          <div className="form-field">
            <label>Rayon de découverte (km)</label>
            <input className="input" type="number" inputMode="decimal" min={1} max={500} value={facilityRayon} onChange={(e) => setFacilityRayon(e.target.value)} />
          </div>
        )}
        <div className="form-row-2">
          <div className="form-field">
            <label>Téléphone (optionnel)</label>
            <input className="input" type="tel" value={facilityPhone} onChange={(e) => setFacilityPhone(e.target.value)} maxLength={40} placeholder="+228 90 00 00 00" />
          </div>
          <div className="form-field">
            <label>WhatsApp (optionnel)</label>
            <input className="input" type="tel" value={facilityWhatsapp} onChange={(e) => setFacilityWhatsapp(e.target.value)} maxLength={40} placeholder="+228 90 00 00 00" />
          </div>
        </div>
        <p className="tiny muted">Le contact n'est visible par les acheteurs qu'après une intention d'achat (jamais sur la fiche publique).</p>
        <div className="btnrow mt-6">
          <button className="btn" type="button" disabled={createBusy} onClick={() => void submitCreate()}>{createBusy ? 'Création…' : 'Créer ma facilité'}</button>
          <button className="btn ghost" type="button" disabled={createBusy} onClick={() => setShowCreateForm(false)}>Annuler</button>
        </div>
      </div>
    </div>
  );

  return (
    <section className="sheet h-mid" data-sheet="seller" role="region" aria-label="Espace vendeur">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Espace vendeur</div><h1>Ce qui demande votre attention.</h1></div>
        <div className="inline-row-gap">
          <button type="button" className="btn ghost sm btn-auto" onClick={() => { if (onRefresh) onRefresh(); else void load(); }}><RefreshCw size={14} /> Actualiser</button>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
        </div>
      </div>
      <RoleGuideBanner role="seller" />
      {error && <p className="sheet-alert" role="alert">{error}</p>}
      {toast && <p className="sheet-notice" role="status">{toast}</p>}
      {busy && !hasData && <SkeletonDetail rows={4} />}
      {!hasData && !busy && (
        <div className="cardbox mt-9">
          <div className="eyebrow">Espace vendeur</div>
          <Skeleton variant="kv" count={2} />
        </div>
      )}
      {hasData && !hasFacility && (
        <div className="cardbox mt-9">
          <div className="eyebrow">Bienvenue dans votre espace vendeur</div>
          <p className="sub">Tout compte Omni peut vendre: une facilité d'abord, puis un catalogue et des offres.</p>
          <p className="tiny muted">Revendiquez une facilité déjà sur la carte, ou créez la vôtre en 2 minutes.</p>

          {ws.claimable.length > 0 ? (
            <>
              <div className="label mt-9">Facilités à revendiquer près de vous</div>
              <div className="seller-list-stack">
                {ws.claimable.slice(0, 6).map((facility) => (
                  <button key={facility.id} type="button" className="cardbox card-btn" onClick={() => onClaim?.(facility)}>
                    <b className="tiny block">{facility.name}</b>
                    <span className="tiny muted">{facility.category}{facility.address ? ` · ${facility.address}` : ''} · Non revendiquée</span>
                  </button>
                ))}
              </div>
              <div className="btnrow mt-7">
                <button className="btn" type="button" onClick={onMap}>Voir toutes les facilités sur la carte</button>
                <button className="btn ghost" type="button" onClick={() => { setCreateError(''); setShowCreateForm((v) => !v); }}>Créer une facilité</button>
              </div>
            </>
          ) : (
            <div className="btnrow mt-7">
              <button className="btn" type="button" onClick={onMap}>Ouvrir la carte pour revendiquer</button>
              <button className="btn ghost" type="button" onClick={() => { setCreateError(''); setShowCreateForm((v) => !v); }}>Créer une facilité</button>
            </div>
          )}
          {/* BRANCHES-IDENTITY — la création recouvre un lieu existant : on nomme le lieu et on
              route vers la revendication (voie légitime), jamais un refus sec. */}
          {shadow && (
            <div className="cardbox mt-9 cardbox-warn" role="alert">
              <div className="eyebrow">Lieu déjà sur la carte</div>
              <p className="sub">{shadow.message}</p>
              <div className="btnrow mt-7">
                <button className="btn" type="button" onClick={() => onClaimExisting?.(shadow.id)}>Revendiquer « {shadow.name} »</button>
                <button className="btn ghost" type="button" onClick={() => setShadow(null)}>Changer le nom</button>
              </div>
            </div>
          )}
          {/* BRANCHES-SLOT (D-J) — emplacements : 1 gratuit par compte, puis payants. Le solde
              décide de la possibilité de créer, et l'achat est un débit wallet idempotent. */}
          {slots && (
            <div className="cardbox mt-9">
              <div className="eyebrow">Emplacements</div>
              <p className="sub tabular">
                {slots.standing.freeUsed} / {Math.max(slots.standing.freeTotal, 1)} emplacement gratuit utilisé
                {slots.standing.paidTotal > 0 ? ` · ${slots.standing.paidUsed} payant${slots.standing.paidUsed > 1 ? 's' : ''}` : ''}
              </p>
              {!slots.standing.canCreate && (
                <>
                  <p className="tiny muted mt-4">Vos emplacements sont tous occupés. Achetez un emplacement pour créer une autre facilité.</p>
                  {slotError && <p className="sub" role="alert">{slotError}</p>}
                  <div className="btnrow mt-7">
                    <button className="btn" type="button" disabled={slotBusy} onClick={() => void buySlot()}>
                      {slotBusy ? 'Achat…' : `Acheter un emplacement · ${formatMoney(slots.slotPriceMinor, slots.billingCurrency)}`}
                    </button>
                  </div>
                </>
              )}
              {slots.standing.canCreate && slots.standing.paidAvailable > 0 && (
                <p className="tiny muted mt-4">Un emplacement payant est libre : il sera utilisé à la prochaine création.</p>
              )}
            </div>
          )}
          {showCreateForm && renderCreateForm()}
        </div>
      )}
      {hasFacility && (
        <>
          {renderStrip()}
          <div className="workspace-tabs" role="tablist" aria-label="Sections espace vendeur">
            <button type="button" role="tab" aria-selected={sellerTab === 'today'} className={`workspace-tab${sellerTab === 'today' ? ' active' : ''}`} onClick={() => setSellerTab('today')}>Aujourd’hui</button>
            <button type="button" role="tab" aria-selected={sellerTab === 'catalogue'} className={`workspace-tab${sellerTab === 'catalogue' ? ' active' : ''}`} onClick={() => setSellerTab('catalogue')}>Catalogue</button>
            <button type="button" role="tab" aria-selected={sellerTab === 'trust'} className={`workspace-tab${sellerTab === 'trust' ? ' active' : ''}`} onClick={() => setSellerTab('trust')}>Confiance</button>
            <button type="button" role="tab" aria-selected={sellerTab === 'growth'} className={`workspace-tab${sellerTab === 'growth' ? ' active' : ''}`} onClick={() => setSellerTab('growth')}>Croissance</button>
          </div>
        </>
      )}

      {hasFacility && sellerTab === 'today' && (
        <>
          <div className="cardbox mt-9">
            <div className="inline-row-between">
              <span className="tiny muted">Je suis actif en ce moment</span>
              <div className="seller-seg-toggle" role="group" aria-label="État d’activité">
                <button type="button" className={opState === 'ouvert' ? 'active' : ''} disabled={toogleBusy || !ws.selFacilityId} onClick={() => void toggleOpState('ouvert')}>ON</button>
                <button type="button" className={opState !== 'ouvert' ? 'active' : ''} disabled={toogleBusy || !ws.selFacilityId} onClick={() => void toggleOpState('ferme')}>OFF</button>
              </div>
            </div>
            <div className="btnrow mt-8">
              <button className="btn" type="button" onClick={onProducts}>{lang.catalogue}</button>
              <button className="btn ghost" type="button" onClick={onScan}><ScanLine size={14} /> {lang.scanner}</button>
            </div>
            {(onFreshness || onVerification || onCompany) && (
              <div className="chips mt-8">
                {onFreshness && (
                  <button type="button" className="chip" onClick={onFreshness}><span className="dot" />Fraîcheur dispo</button>
                )}
                {onVerification && (
                  <button type="button" className="chip" onClick={onVerification}><span className="dot" />Vérification</button>
                )}
                {onCompany && (
                  <button type="button" className="chip" onClick={onCompany}><span className="dot" />Fiche &amp; visuel promo</button>
                )}
              </div>
            )}
            {((propsCatalogue ?? catalogue)?.products?.length ?? 0) > 0 && (
              <p className={`tiny mt-6 ${(propsCatalogue ?? catalogue)?.catalogReady ? 'seller-accent-text' : 'seller-warn-text'}`}>
                {(propsCatalogue ?? catalogue)?.catalogReady ? 'Catalogue prêt · offres visibles après vérification' : 'Catalogue incomplet pour la publication'}
              </p>
            )}
          </div>

          {(() => {
            const hasOffers = facilityProducts.length > 0;
            const hasMedia = facilityProducts.some((p) => (p.media?.length ?? 0) > 0);
            const hasPublished = facilityProducts.some((p) => p.publicationState === 'published');
            const isVerified = activeFacility?.trustState === 'confirmed' || activeFacility?.trustState === 'certified';
            if (isVerified && hasPublished) return null;
            const steps = [
              { label: 'Entité & branche créées', done: Boolean(activeFacility), action: onCompany },
              { label: 'Créer un brouillon d’offre', done: hasOffers, action: () => { setSellerTab('catalogue'); setShowOfferForm(true); } },
              { label: 'Ajouter un visuel & aperçu', done: hasMedia, action: onProducts },
              { label: 'Publier (visibilité après vérif)', done: hasPublished, action: onProducts },
              { label: 'Valider l’identité / activité', done: isVerified, action: onVerification },
            ];
            return (
              <div className="cardbox mt-9">
                <div className="inline-row-between">
                  <div>
                    <b className="tiny block">Parcours vendeur · visibilité sur Omni</b>
                    <span className="tiny muted">Vos brouillons sont sauvegardés tout de suite. Rien n’est visible publiquement tant que votre vérification n’est pas validée.</span>
                  </div>
                  <span className="status warn">{steps.filter((s) => s.done).length}/{steps.length}</span>
                </div>
                <div className="chips mt-8">
                  {steps.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      className={`chip${s.done ? ' active' : ''}`}
                      onClick={() => s.action?.()}
                    >
                      <span className="dot" />{s.label}
                    </button>
                  ))}
                </div>
                <p className="tiny muted mt-6">
                  Délai de réponse conseillé : {AVAILABILITY_SILENCE_WARNING_MIN} min. En cas de silence, Omni avertit les acheteurs avant qu’ils ne se déplacent.
                </p>
              </div>
            );
          })()}

          <div className="cardbox mt-9">
            <div className="inline-row-between">
              <div>
                <b className="tiny block">Valider un code de commande Omni</b>
                <span className="tiny muted">{QR_ROLE_DEFINITIONS.transaction.summary}</span>
              </div>
              <span className="status ok mono-code">OMN-XXXX</span>
            </div>
            <div className="express-finder-row mt-6">
              <input className="fld tabular mono-code" value={expressCode} onChange={(e) => { setExpressCode(e.target.value.toUpperCase()); setExpressErr(''); }} placeholder="OMN-XXXX-XXXX" aria-label="Code Omni à vérifier" />
              <button className="btn ghost sm btn-auto" type="button" disabled={expressBusy} onClick={() => void runExpressLookup(false)}>{expressBusy ? '…' : 'Vérifier'}</button>
              <button className="btn ok sm btn-auto" type="button" disabled={expressBusy} onClick={() => void runExpressLookup(true)}>Valider remise</button>
            </div>
            {expressErr && <p className="sheet-alert" role="alert">{expressErr}</p>}
            {expressFound && (
              <div className="nested-card">
                <div className="inline-row-between">
                  <div>
                    <b className="tabular mono-code">{expressFound.normalizedCode}</b>
                    <span className="tiny muted block">{expressFound.productName} · {expressFound.facilityName} · {expressFound.benefitLabel}</span>
                  </div>
                  <span className={`status ${expressFound.status === 'consumed' ? 'ok' : 'ink'}`}>{expressFound.status === 'consumed' ? 'Consommé' : 'Prêt'}</span>
                </div>
                {expressFound.transactionId && (
                  <button className="btn ghost sm mt-6" type="button" onClick={() => onOpenTransaction?.({ transactionId: expressFound.transactionId!, counterparty: expressFound.buyerLabel, actorRole: 'seller' })}>Ouvrir la Room</button>
                )}
              </div>
            )}
          </div>

          {activeFacility?.facilityType === 'fixe' && (
            <div className="geofence-banner mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Protection présence boutique</b>
                  <span className="tiny muted">
                    {geofenceStatus?.alert
                      ? (geofenceStatus.message ?? `Vous semblez à ${geofenceStatus.distanceMeters} m de ${activeFacility.name}. Mettre en pause ?`)
                      : geofenceStatus
                        ? `Présence confirmée (${geofenceStatus.distanceMeters} m du point fixe).`
                        : 'Vérifiez votre proximité avec le commerce pour garder le statut honnête.'}
                  </span>
                </div>
                <button className="btn ghost sm btn-xs-auto" type="button" disabled={geofenceBusy} onClick={checkGeofence}>
                  {geofenceBusy ? '…' : 'Contrôler GPS'}
                </button>
              </div>
              {geofenceStatus?.alert && !geofenceDismissed && (
                <div className="btnrow mt-6">
                  <button className="btn ghost sm" type="button" onClick={() => { setGeofenceDismissed(true); setToast('Statut maintenu : gérant signalé présent.'); }}>Rester ouvert (gérant)</button>
                  <button className="btn sm" type="button" disabled={toogleBusy} onClick={() => void toggleOpState('temporairement_indisponible')}>Pause 2 h</button>
                  <button className="btn ghost sm" type="button" disabled={toogleBusy} onClick={() => void toggleOpState('ferme')}>Fermer</button>
                </div>
              )}
            </div>
          )}

          {ws.selFacilityCatalogue?.name && activeFacility?.facilityType !== 'digital' && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">{activeFacility?.facilityType === 'mobile' ? 'Ma position · ambulant' : 'Position du lieu'}</b>
                  {activeFacility?.positionDeclaredAt ? (
                    <span className="tiny muted tabular">Déclarée · {new Date(activeFacility.positionDeclaredAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}. Jamais vérifiée.</span>
                  ) : (
                    <span className="tiny muted">{activeFacility?.facilityType === 'mobile' ? 'Vous vous déplacez : dites où vous êtes maintenant.' : 'Corrigez le point du lieu si besoin.'}</span>
                  )}
                </div>
                <button className="btn ghost sm btn-auto" type="button" disabled={positionBusy} onClick={declarePosition}><LocateFixed size={13} /> {positionBusy ? '…' : 'Je suis ici'}</button>
              </div>
            </div>
          )}

          <div className="cardbox mt-9">
            <div className="inline-row-between">
              <div>
                <b className="tiny block">Transactions</b>
                <span className="tiny muted">Vos ventes Omni : conversation, paiement et remise par transaction.</span>
              </div>
              <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => void loadSellerTransactions()}>Actualiser</button>
            </div>
            {sellerTxnState === 'loading' && <div className="mt-9"><Skeleton variant="kv" count={2} /></div>}
            {sellerTxnState === 'error' && <p className="tiny muted mt-6">Vos transactions ne peuvent pas être chargées pour le moment.</p>}
            {sellerTxnState === 'idle' && (
              <>
                {sellerTxn.open.length === 0 && sellerTxn.closed.length === 0 && (
                  <p className="tiny muted mt-6">Aucune transaction pour l'instant. Elle apparaît ici dès qu'un acheteur vérifie votre QR.</p>
                )}
                {sellerTxn.open.map((transaction) => (
                  <div key={transaction.transactionId} className="mt-6">
                    <button type="button" className="cardbox card-btn" onClick={() => onOpenTransaction?.({ transactionId: transaction.transactionId, counterparty: 'Acheteur', actorRole: 'seller', lastEventAt: transaction.lastEventAt })}>
                      <div className="inline-row-between">
                        <div><b>{transaction.productName ?? 'Transaction'}</b><br /><span className="tiny muted tabular">{transaction.quantity} unité{transaction.quantity === 1 ? '' : 's'}</span></div>
                        <span className="status gray">{transactionStateLabel(transaction.state)}</span>
                      </div>
                      <span className="tiny muted mt-4 block">Ouvrir la Room · {relativeAge(transaction.lastEventAt)}</span>
                    </button>
                  </div>
                ))}
                {sellerTxn.closed.map((transaction) => {
                  const expired = transaction.state === 'expired';
                  return (
                  <div key={transaction.transactionId} className="mt-6">
                    <button type="button" className="cardbox card-btn" onClick={() => onOpenTransaction?.({ transactionId: transaction.transactionId, counterparty: 'Acheteur', actorRole: 'seller', lastEventAt: transaction.lastEventAt })}>
                      <div className="inline-row-between">
                        <div><b>{transaction.productName ?? 'Transaction'}</b><br /><span className="tiny muted tabular">{transaction.quantity} unité{transaction.quantity === 1 ? '' : 's'}</span></div>
                        <span className={`status ${expired ? 'gray' : 'ok'}`}>{expired ? 'Expirée' : 'Clôturée'}</span>
                      </div>
                      <span className="tiny muted mt-4 block">Conversation · {relativeAge(transaction.lastEventAt)}</span>
                    </button>
                  </div>
                  );
                })}
              </>
            )}
          </div>
        </>
      )}

      {hasFacility && sellerTab === 'catalogue' && (
        <>
          <div className="editorial-banner holiday">
            <div className="editorial-banner-head">
              <span className="editorial-banner-title">{OMNI_DISCOUNT_MODEL_SELLER.headline}</span>
              <span className="holiday-pill-badge">Espace vendeur</span>
            </div>
            <p className="tiny muted">{OMNI_DISCOUNT_MODEL_SELLER.summary}</p>
          </div>

          {ws.selFacilityCatalogue?.name && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Mes offres</b>
                  <span className="tiny muted">Cette offre appartient à {ws.selFacilityCatalogue?.name} · l'entité. L'emplacement reste optionnel.</span>
                </div>
                {!showOfferForm && (
                  <button className="btn ghost sm btn-auto" type="button" onClick={() => setShowOfferForm(true)}>Ajouter une offre</button>
                )}
              </div>
              <div className="btnrow mt-8">
                <button className="btn ghost sm" type="button" onClick={onProducts}>{lang.catalogue}</button>
              </div>
              {showOfferForm && (() => {
                const rawPriceMinor = Math.round(Number(offerPrice) * 100);
                const rawPct = Math.round(Number(offerDiscount));
                const validPreview = Number.isInteger(rawPriceMinor) && rawPriceMinor > 0 && Number.isInteger(rawPct) && rawPct >= 1 && rawPct <= 100;
                const previewNetMinor = validPreview ? rawPriceMinor - Math.floor((rawPriceMinor * rawPct) / 100) : 0;
                const previewDisplay = validPreview
                  ? priceDisplay({ prixOriginal: rawPriceMinor, prixReduit: previewNetMinor, currency: activeFacility?.currency ?? 'XOF' })
                  : null;
                const isFreeOffer = rawPct === 100;
                return (
                <div className="form-stack mt-9">
                  {offerError && <p className="sheet-alert" role="alert">{offerError}</p>}
                  <div className="form-field">
                    <label className="tiny muted">Nom de l'offre</label>
                    <input className="input input-full" type="text" value={offerName} onChange={(e) => setOfferName(e.target.value)} maxLength={180} placeholder="Ex: Coffret épices, cours en ligne, vélo d'occasion" />
                  </div>
                  <div className="seller-form-grid-3">
                    <div className="form-field">
                      <label className="tiny muted">Prix de réf. (F)</label>
                      <input className="input input-full tabular" type="number" inputMode="numeric" value={offerPrice} onChange={(e) => setOfferPrice(e.target.value)} placeholder="1000" />
                    </div>
                    <div className="form-field">
                      <label className="tiny muted">Avantage (%)</label>
                      <input className="input input-full tabular" type="number" inputMode="numeric" min={1} max={100} value={offerDiscount} onChange={(e) => setOfferDiscount(e.target.value)} />
                    </div>
                    <div className="form-field">
                      <label className="tiny muted">{offerUnique ? 'Présence' : 'Quantité'}</label>
                      {offerUnique ? (
                        <div className="seg-buttons-tight">
                          {([['1', 'Présente'], ['0', 'Retirée']] as const).map(([v, label]) => (
                            <button key={v} type="button" className={offerQty === v ? 'btn sm' : 'btn ghost sm'} onClick={() => setOfferQty(v)}>{label}</button>
                          ))}
                        </div>
                      ) : (
                        <input className="input input-full tabular" type="number" inputMode="numeric" min={0} value={offerQty} onChange={(e) => setOfferQty(e.target.value)} />
                      )}
                    </div>
                  </div>
                  <div className="inline-row-between">
                    <button
                      type="button"
                      className={`chip${isFreeOffer ? ' active' : ''}`}
                      aria-pressed={isFreeOffer}
                      onClick={() => setOfferDiscount(isFreeOffer ? '10' : '100')}
                    >
                      <span className="dot" />Don / Gratuit (100 %)
                    </button>
                    {previewDisplay && (
                      <span className="tiny tabular">
                        <strong>{previewDisplay.price}</strong>
                        {previewDisplay.original && <span className="muted"> ({previewDisplay.original} · {previewDisplay.promo})</span>}
                      </span>
                    )}
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">Unité</label>
                    <input className="input input-full" type="text" value={offerUnit} onChange={(e) => setOfferUnit(e.target.value)} maxLength={40} placeholder="unit · sac · kg · heure · séance" />
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">Position</label>
                    <div className="seg-buttons-tight">
                      {(['fixe', 'mobile', 'immaterielle'] as OfferPositionKind[]).map((k) => (
                        <button
                          key={k}
                          type="button"
                          className={offerPosition === k ? 'btn sm' : 'btn ghost sm'}
                          onClick={() => {
                            setOfferPosition(k);
                            if (k === 'immaterielle' && offerHandover === 'retrait') setOfferHandover('immateriel');
                            else if (k !== 'immaterielle' && offerHandover === 'immateriel') setOfferHandover('retrait');
                          }}
                        >{k === 'fixe' ? 'Fixe' : k === 'mobile' ? 'Mobile' : 'Immatérielle'}</button>
                      ))}
                    </div>
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">Unicité</label>
                    <div className="seg-buttons-tight">
                      {(['renouvelable', 'piece_unique'] as OfferUniquenessKind[]).map((k) => (
                        <button
                          key={k}
                          type="button"
                          className={offerUniqueness === k ? 'btn sm' : 'btn ghost sm'}
                          onClick={() => {
                            setOfferUniqueness(k);
                            if (k === 'piece_unique' && offerQty !== '0' && offerQty !== '1') setOfferQty('1');
                          }}
                        >{k === 'renouvelable' ? 'Renouvelable' : 'Pièce unique'}</button>
                      ))}
                    </div>
                    {offerUnique && <span className="tiny muted mt-4">Une pièce unique est une présence : elle se vend une fois, puis disparaît de la recherche.</span>}
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">Remise</label>
                    <div className="seg-buttons-tight">
                      {(['retrait', 'livraison', 'immateriel'] as OfferHandoverKind[]).map((k) => (
                        <button key={k} type="button" className={offerHandover === k ? 'btn sm' : 'btn ghost sm'} onClick={() => setOfferHandover(k)}>{k === 'retrait' ? 'Retrait' : k === 'livraison' ? 'Livraison' : 'Immatériel'}</button>
                      ))}
                    </div>
                  </div>
                  <div className="seller-form-grid-2">
                    <div className="form-field">
                      <label className="tiny muted">État</label>
                      <div className="seg-buttons-tight">
                        {(['neuf', 'occasion'] as OfferConditionKind[]).map((k) => (
                          <button key={k} type="button" className={offerCondition === k ? 'btn sm' : 'btn ghost sm'} onClick={() => setOfferCondition(k)}>{k === 'neuf' ? 'Neuf' : 'Occasion'}</button>
                        ))}
                      </div>
                    </div>
                    <div className="form-field">
                      <label className="tiny muted">Prix</label>
                      <div className="seg-buttons-tight">
                        {(['fixe', 'negociable'] as OfferPriceKind[]).map((k) => (
                          <button key={k} type="button" className={offerPriceKind === k ? 'btn sm' : 'btn ghost sm'} onClick={() => setOfferPriceKind(k)}>{k === 'fixe' ? 'Fixe' : 'À négocier'}</button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">
                      Description{offerCondition === 'occasion' ? ' (requise pour une occasion, 10 caractères min.)' : ' (optionnelle)'}
                    </label>
                    <textarea
                      className="input input-full"
                      rows={2}
                      maxLength={600}
                      value={offerDescription}
                      onChange={(e) => setOfferDescription(e.target.value)}
                      placeholder={offerCondition === 'occasion' ? 'Décrivez l’état réel, l’usure éventuelle et ce qui est inclus.' : 'Détails utiles pour l’acheteur (optionnel).'}
                    />
                  </div>
                  <div className="btnrow mt-11">
                    <button className="btn" type="button" disabled={offerBusy} onClick={() => void submitOffer()}>{offerBusy ? 'Enregistrement…' : 'Créer le brouillon'}</button>
                    <button className="btn ghost" type="button" disabled={offerBusy} onClick={() => setShowOfferForm(false)}>Annuler</button>
                  </div>
                  <p className="tiny muted mt-6">Créée en brouillon : ajoutez une photo, vérifiez l’aperçu acheteur puis publiez ou dépubliez librement depuis le catalogue.</p>
                </div>
                );
              })()}
            </div>
          )}

          {ws.selFacilityCatalogue?.name && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Automatisation · disponibilité (Pro)</b>
                  <span className="tiny muted">Le badge suit votre stock alloué, vos horaires et la règle de silence de {AVAILABILITY_SILENCE_WARNING_MIN} min.</span>
                </div>
                <span className="ai-ready-pill">Auto Pro</span>
              </div>
              {!autoEligible ? (
                <p className="tiny muted mt-6">Réservé aux facilités Pro actives. « Bientôt » reste toujours manuel.</p>
              ) : facilityProducts.length === 0 ? (
                <p className="tiny muted mt-6">Aucune offre publiée sur cette facilité.</p>
              ) : (
                <div className="mt-6">
                  {facilityProducts.map((p) => {
                    const autoOn = autoOverride[p.id] ?? p.autoAvailability;
                    return (
                    <div key={p.id} className="seller-auto-row">
                      <span className="tiny seller-auto-name">{p.name} · {availabilityLabel(String(p.availabilityState))}</span>
                      <span className="tiny muted">{autoOn ? 'Auto ON' : 'Auto OFF'}</span>
                      <button className={`btn sm btn-xs-auto ${autoOn ? '' : 'ghost'}`} type="button" disabled={autoBusyId === p.id} onClick={() => void toggleAuto(p.id, !autoOn)}>{autoBusyId === p.id ? '…' : autoOn ? 'Désactiver' : 'Activer'}</button>
                      {autoOn && (
                        <button className="btn ghost sm btn-xs-auto" type="button" disabled={autoBusyId === p.id} onClick={() => void refreshAuto(p.id)}>Actualiser</button>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
              <p className="tiny muted mt-6">« À valider / En stock » dérivent du stock (alloué − réservé). « Vérifié » reste un palier de confiance, jamais automatique.</p>
            </div>
          )}
        </>
      )}

      {hasFacility && sellerTab === 'trust' && (
        <>
          {ws.selFacilityCatalogue?.name && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div><b>{ws.selFacilityCatalogue?.name}</b><br /><span className="tiny muted">{stockSignal}</span></div>
                <button className="btn ghost sm btn-auto" type="button" onClick={onCompany}>QR Vitrine &amp; fiche</button>
              </div>
              <p className="tiny muted mt-6">{QR_ROLE_DEFINITIONS.entity.summary}</p>
            </div>
          )}
          {ws.selFacilityCatalogue?.name && (
            <div className={`cardbox mt-9${bonusStatus?.status === 'eligible' ? ' cardbox-accent' : ''}`}>
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Bonus confiance</b>
                  {bonusStatus?.status === 'granted' ? (
                    <span className="tiny seller-accent-text">✓ {BONUS_LABEL} crédités dans le portefeuille. Merci pour votre confiance.</span>
                  ) : bonusStatus?.status === 'eligible' ? (
                    <span className="tiny seller-accent-text">{trustRequiredCount}/{trustRequiredCount} {trustRequiredCount === 1 ? 'vente confirmée' : 'acheteurs distincts'} : le bonus {BONUS_LABEL} est débloqué.</span>
                  ) : (
                    <span className="tiny muted tabular">{bonusStatus?.distinctBuyerCount ?? 0}/{trustRequiredCount} {trustRequiredCount === 1 ? 'vente confirmée (particulier)' : 'acheteurs distincts'} · {BONUS_LABEL} verrouillé (ventes QR)</span>
                  )}
                </div>
                {bonusStatus?.status === 'eligible' && (
                  <button className="btn sm btn-auto" type="button" disabled={bonusBusy} onClick={() => void claimBonus()}>{bonusBusy ? '…' : 'Débloquer'}</button>
                )}
              </div>
              {onVerification && (
                <div className="btnrow mt-7">
                  <button className="btn ghost sm" type="button" onClick={onVerification}>Voir ma vérification</button>
                </div>
              )}
            </div>
          )}
          {ws.selFacilityCatalogue?.name && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Contact vendeur</b>
                  {activeFacility?.contactPhone || activeFacility?.contactWhatsapp ? (
                    <span className="tiny muted tabular">
                      {activeFacility?.contactPhone && <b>{activeFacility.contactPhone}</b>}
                      {activeFacility?.contactPhone && activeFacility?.contactWhatsapp && ' · '}
                      {activeFacility?.contactWhatsapp && <b>WhatsApp {activeFacility.contactWhatsapp}</b>}
                    </span>
                  ) : (
                    <span className="tiny muted">Aucun contact renseigné</span>
                  )}
                  <br />
                  <span className="tiny muted">Visible par les acheteurs après intention d'achat.</span>
                </div>
                <button className="btn ghost sm btn-auto" type="button" onClick={() => setContactEditOpen((v) => !v)}>{contactEditOpen ? 'Fermer' : 'Modifier'}</button>
              </div>
              {contactEditOpen && (
                <div className="form-stack">
                  <div className="form-field">
                    <label className="tiny muted">Téléphone</label>
                    <input className="input input-full" type="tel" value={contactPhoneDraft} onChange={(e) => setContactPhoneDraft(e.target.value)} maxLength={40} placeholder="+228 90 00 00 00" />
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">WhatsApp</label>
                    <input className="input input-full" type="tel" value={contactWhatsappDraft} onChange={(e) => setContactWhatsappDraft(e.target.value)} maxLength={40} placeholder="+228 90 00 00 00" />
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">Moyens de paiement acceptés au point de remise</label>
                    <div className="inline-row-gap mt-4">
                      <button
                        className={`chip ${paymentCash ? 'on' : ''}`}
                        type="button"
                        aria-pressed={paymentCash}
                        onClick={() => setPaymentCash((v) => !v)}
                      >Espèces</button>
                      <button
                        className={`chip ${paymentMobile ? 'on' : ''}`}
                        type="button"
                        aria-pressed={paymentMobile}
                        onClick={() => setPaymentMobile((v) => !v)}
                      >Mobile Money</button>
                    </div>
                    <span className="tiny muted mt-4">Rien de coché = non déclaré : l'acheteur verra les deux. Les deux cochés = les deux acceptés.</span>
                  </div>
                  <button className="btn sm" type="button" disabled={contactBusy} onClick={() => void saveContact()}>{contactBusy ? 'Enregistrement…' : 'Enregistrer le contact'}</button>
                </div>
              )}
            </div>
          )}
          {slots && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div className="eyebrow">Emplacements</div>
                <span className="tiny muted tabular">{slots.standing.freeUsed + slots.standing.paidUsed} occupé{slots.standing.freeUsed + slots.standing.paidUsed > 1 ? 's' : ''}</span>
              </div>
              <p className="sub mt-4 tabular">
                {slots.standing.freeUsed} / {Math.max(slots.standing.freeTotal, 1)} gratuit
                {slots.standing.paidTotal > 0 ? ` · ${slots.standing.paidUsed} payant${slots.standing.paidUsed > 1 ? 's' : ''}` : ''}
                {slots.standing.canCreate ? ` · ${slots.standing.freeAvailable + slots.standing.paidAvailable} libre${slots.standing.freeAvailable + slots.standing.paidAvailable > 1 ? 's' : ''}` : ' · aucun libre'}
              </p>
              {slotError && <p className="sub" role="alert">{slotError}</p>}
              <div className="btnrow mt-7">
                <button className="btn ghost" type="button" disabled={slotBusy} onClick={() => void buySlot()}>
                  {slotBusy ? 'Achat…' : `Acheter un emplacement · ${formatMoney(slots.slotPriceMinor, slots.billingCurrency)}`}
                </button>
                <button className="btn ghost" type="button" onClick={() => { setCreateError(''); setShowCreateForm((v) => !v); }}>{showCreateForm ? 'Fermer le formulaire' : 'Créer une facilité'}</button>
              </div>
              {showCreateForm && renderCreateForm()}
            </div>
          )}
        </>
      )}

      {hasFacility && sellerTab === 'growth' && (
        <>
          {ws.selFacilityCatalogue?.name && renewalStatus && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Pro · renouvellement</b>
                  {renewalStatus.plan === 'pro_active' ? (
                    <span className="tiny muted tabular">Actif · reste {renewalStatus.daysLeft} j · {formatUsdSticker(renewalStatus.baseProPriceUsdMinor)}/mois ≈ {formatMoney(renewalStatus.proPriceMinor, renewalStatus.billingCurrency)}</span>
                  ) : renewalStatus.plan === 'pro_expired' ? (
                    <span className="tiny muted">Expiré · renouvellement via portefeuille</span>
                  ) : (
                    <span className="tiny muted">Gratuit · {formatUsdSticker(renewalStatus.baseProPriceUsdMinor)}/mois ou {annualSellerProPriceLabel(resolveUserCurrency({}))}</span>
                  )}
                </div>
                {renewalStatus.plan !== 'free' && (
                  <div className="inline-row-gap">
                    <span className="tiny muted">{renewalStatus.renewalOptIn ? 'Auto ON' : 'Auto OFF'}</span>
                    <button className={`btn sm btn-auto ${renewalStatus.renewalOptIn ? '' : 'ghost'}`} type="button" disabled={renewalBusy || !ws.selFacilityId} onClick={() => void toggleRenewalOptIn()}>{renewalBusy ? '…' : renewalStatus.renewalOptIn ? 'Désactiver' : 'Activer'}</button>
                  </div>
                )}
              </div>
              {renewalStatus.plan === 'pro_expired' && renewalStatus.renewalOptIn && !renewalStatus.sufficientFunds && (
                <p className="tiny mt-6 seller-warn-text tabular">Solde insuffisant pour le renouvellement auto ({formatMoney(renewalStatus.walletBalanceMinor, renewalStatus.billingCurrency)} sur {formatMoney(renewalStatus.proPriceMinor, renewalStatus.billingCurrency)}). Rechargez votre portefeuille.</p>
              )}
              {renewalStatus.plan === 'pro_expired' && (
                <button className="btn ghost sm btn-xs-auto mt-6" type="button" disabled={renewalBusy} onClick={() => void runRenewNow()}>{renewalBusy ? '…' : 'Renouveler Pro maintenant'}</button>
              )}
            </div>
          )}

          {ws.selFacilityCatalogue?.name && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Performance</b>
                  <span className="tiny muted">{ws.selFacilityCatalogue.name}</span>
                </div>
                <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => void loadAnalytics()}>Actualiser</button>
              </div>
              {!analytics ? (
                <div className="mt-9"><Skeleton variant="stat" count={2} /></div>
              ) : (
                <div className="seller-kpi-grid">
                  <div className="seller-kpi">
                    <small>Demandes reçues</small>
                    <strong className="seller-kpi-val">{analytics.requests}</strong>
                  </div>
                  <div className="seller-kpi">
                    <small>Transactions</small>
                    <strong className="seller-kpi-val">{analytics.transactionsStarted}<small className="fs-7 muted"> · {analytics.transactionsClosed} clôturées</small></strong>
                  </div>
                  <div className="seller-kpi">
                    <small>Revenu</small>
                    <strong className="seller-kpi-val">{formatMoney(analytics.grossRevenueMinor, analytics.billingCurrency)}</strong>
                  </div>
                  <div className="seller-kpi">
                    <small>QR vérifiés</small>
                    <strong className="seller-kpi-val">{analytics.qrScansVerified}</strong>
                  </div>
                </div>
              )}
            </div>
          )}

          {ws.selFacilityCatalogue?.name && renewalStatus && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Campagnes sponsorisées</b>
                  <span className="tiny muted tabular">
                    {renewalStatus.plan === 'pro_active'
                      ? `Budget portefeuille restant ${adBudgetRemaining === null ? '…' : formatMoney(adBudgetRemaining, 'XOF')}`
                      : 'Réservé aux facilités Pro actives'}
                  </span>
                </div>
                {renewalStatus.plan === 'pro_active' && (
                  <button className="btn ghost sm btn-xs-auto" type="button" onClick={() => void loadAdCampaigns()}>Actualiser</button>
                )}
              </div>
              {renewalStatus.plan !== 'pro_active' ? (
                <p className="tiny muted mt-6">Activez Omni Pro pour lancer une campagne sponsorisée : votre facilité apparaît en tête de recherche avec le badge « Sponsorisé ».</p>
              ) : (
                <div className="mt-9">
                  <div className="seller-ad-form">
                    <input className="fld" value={adName} onChange={(e) => setAdName(e.target.value)} placeholder="Nom de la campagne" disabled={adBusy} />
                    <input className="fld tabular" type="number" min="0" step="0.01" value={adBudget} onChange={(e) => setAdBudget(e.target.value)} placeholder="Budget (XOF)" disabled={adBusy} />
                    <button className="btn sm btn-auto" type="button" disabled={adBusy || !adName.trim() || adBudget.trim() === ''} onClick={() => void createCampaign()}>{adBusy ? '…' : 'Lancer'}</button>
                  </div>
                  {(!adCampaigns || adCampaigns.length === 0) ? (
                    <p className="tiny muted">Aucune campagne. Budget réservé dans le portefeuille au lancement (30 jours).</p>
                  ) : (
                    <div className="seller-list-stack">
                      {adCampaigns.map((c) => (
                        <div key={c.id} className="seller-ad-row">
                          <div>
                            <b className="tiny block">{c.name}</b>
                            <span className="tiny muted tabular">{formatMoney(c.budgetMinor, 'XOF')} · dépensé {formatMoney(c.spentMinor, 'XOF')} · du {new Date(c.startsAt).toLocaleDateString('fr-FR')} au {new Date(c.endsAt).toLocaleDateString('fr-FR')}</span>
                          </div>
                          <span className={`status ${c.status === 'active' ? 'ok' : c.status === 'terminee' ? 'dash' : 'warn'}`}>{c.status === 'active' ? 'Active' : c.status === 'planifiee' ? 'Planifiée' : c.status === 'pausee' ? 'En pause' : 'Terminée'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          <p className="tiny muted mt-6">{lang.wallet} : recharge depuis votre menu.</p>
        </>
      )}
    </section>
  );
}
