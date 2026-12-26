import { useCallback, useEffect, useState } from 'react';
import { listPublicFacilities, getPublicStats } from '../trunk/api';
import { loadCachedFacilities, saveCachedFacilities } from '../trunk/offline-cache';
import { useOnlineStatus } from '../trunk/useOnlineStatus';
import type { PublicFacility, PublicProduct } from '../trunk/types';
import { IntroReveal } from './IntroReveal';
import { OmniTopBar } from './OmniTopBar';
import { OmniLanding } from './OmniLanding';
import { OmniWorkspace } from './OmniWorkspace';
import { DownloadHub } from './DownloadHub';
import { LegalView } from './LegalView';
import { FestiveOverlay } from './FestiveOverlay';
import {
  createDemoSeedActivity,
  generateOmniCode,
  INITIAL_ADMIN_ITEMS,
  INITIAL_SELLER_OFFERS,
  readStored,
  STORE_KEYS,
  writeStored,
} from './dataAdapter';
import type {
  AppRoute,
  FestiveLevel,
  LocalAdminItem,
  LocalAvailabilityRequest,
  LocalSellerOffer,
  LocalTransaction,
  RoleMode,
} from './types';

function routeFromPath(pathname: string): AppRoute {
  if (pathname.startsWith('/telecharger')) return 'download';
  if (pathname.startsWith('/vendeur')) return 'seller';
  if (pathname.startsWith('/admin')) return 'admin';
  if (pathname.startsWith('/legal')) return 'legal';
  if (pathname.startsWith('/app')) return 'app';
  return 'landing';
}

function pathForRoute(route: AppRoute): string {
  if (route === 'download') return '/telecharger';
  if (route === 'seller') return '/vendeur';
  if (route === 'admin') return '/admin';
  if (route === 'legal') return '/legal';
  if (route === 'app') return '/app';
  return '/';
}

const INTRO_SEEN_KEY = 'omni-2027-intro-seen';
const FESTIVE_KEY = 'omni-2027-festive-level';

export function Omni2027App() {
  const isOnline = useOnlineStatus();
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? routeFromPath(window.location.pathname) : 'landing',
  );
  const [roleMode, setRoleMode] = useState<RoleMode>(() => {
    if (typeof window === 'undefined') return 'buyer';
    if (window.location.pathname.startsWith('/vendeur')) return 'seller';
    if (window.location.pathname.startsWith('/admin')) return 'admin';
    return 'buyer';
  });

  const [showIntro, setShowIntro] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (window.location.pathname !== '/') return false;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
    try {
      return window.localStorage.getItem(INTRO_SEEN_KEY) !== '1';
    } catch {
      return false;
    }
  });

  const [festiveLevel, setFestiveLevel] = useState<FestiveLevel>(() => {
    if (typeof window === 'undefined') return 'subtle';
    try {
      const saved = window.localStorage.getItem(FESTIVE_KEY);
      if (saved === 'off' || saved === 'subtle' || saved === 'full') return saved;
    } catch {
      // ignore
    }
    return 'full';
  });

  const [facilities, setFacilities] = useState<PublicFacility[]>([]);
  const [loadingFacilities, setLoadingFacilities] = useState(true);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [publicCount, setPublicCount] = useState<number | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [requests, setRequests] = useState<LocalAvailabilityRequest[]>(() => readStored(STORE_KEYS.reqs, []));
  const [transactions, setTransactions] = useState<LocalTransaction[]>(() => readStored(STORE_KEYS.txns, []));
  const [sellerOffers, setSellerOffers] = useState<LocalSellerOffer[]>(() =>
    readStored(STORE_KEYS.offers, INITIAL_SELLER_OFFERS),
  );
  const [adminItems, setAdminItems] = useState<LocalAdminItem[]>(() =>
    readStored(STORE_KEYS.admin, INITIAL_ADMIN_ITEMS),
  );

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    setRoute(next);
    if (next === 'seller') setRoleMode('seller');
    else if (next === 'admin') setRoleMode('admin');
    else if (next === 'app') setRoleMode('buyer');
    try {
      window.history.pushState({}, '', pathForRoute(next));
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch {
      // ignore history errors
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      const next = routeFromPath(window.location.pathname);
      setRoute(next);
      if (next === 'seller') setRoleMode('seller');
      else if (next === 'admin') setRoleMode('admin');
      else if (next === 'app') setRoleMode('buyer');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    writeStored(STORE_KEYS.reqs, requests);
  }, [requests]);

  useEffect(() => {
    writeStored(STORE_KEYS.txns, transactions);
  }, [transactions]);

  useEffect(() => {
    writeStored(STORE_KEYS.offers, sellerOffers);
  }, [sellerOffers]);

  useEffect(() => {
    writeStored(STORE_KEYS.admin, adminItems);
  }, [adminItems]);

  const handleChangeFestive = useCallback((level: FestiveLevel) => {
    setFestiveLevel(level);
    try {
      window.localStorage.setItem(FESTIVE_KEY, level);
    } catch {
      // ignore
    }
  }, []);

  const handleFinishIntro = useCallback(() => {
    setShowIntro(false);
    try {
      window.localStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      // ignore
    }
  }, []);

  const fetchPlaces = useCallback(async (bounds?: [number, number, number, number]) => {
    try {
      const res = await listPublicFacilities(bounds);
      if (res.ok && Array.isArray(res.data)) {
        setFacilities((prev) => {
          if (!bounds) return res.data!;
          const byId = new Map(prev.map((p) => [p.id, p]));
          res.data!.forEach((p) => byId.set(p.id, p));
          return Array.from(byId.values());
        });
        saveCachedFacilities(res.data);
        setIsDemoMode(res.data.length <= 12);
        return;
      }
    } catch {
      // offline fallback below
    }
    const cached = loadCachedFacilities();
    if (cached?.data?.length) {
      setFacilities(cached.data);
      setIsDemoMode(true);
    }
  }, []);

  useEffect(() => {
    setLoadingFacilities(true);
    void Promise.all([
      fetchPlaces(),
      getPublicStats()
        .then((res) => {
          if (res.ok && res.data && typeof res.data.facilities === 'number') {
            setPublicCount(res.data.facilities);
          }
        })
        .catch(() => undefined),
    ]).finally(() => setLoadingFacilities(false));
  }, [fetchPlaces]);

  // Seed one friendly demo request/transaction so first-time explorers see how resume & dual QR feel
  useEffect(() => {
    if (facilities.length > 0 && requests.length === 0 && transactions.length === 0) {
      const seed = createDemoSeedActivity(facilities);
      setRequests(seed.requests);
      setTransactions(seed.transactions);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facilities]);

  const handleRequestAvailability = useCallback(
    (input: {
      facility: PublicFacility;
      product: PublicProduct | null;
      quantity: number;
      deliveryMode: 'retrait' | 'livraison';
      note: string;
    }) => {
      const now = Date.now();
      const newReq: LocalAvailabilityRequest = {
        id: `req-${now}`,
        facilityId: input.facility.id,
        facilityName: input.facility.name,
        productId: input.product?.id ?? `generic-${input.facility.id}`,
        productName: input.product?.name ?? `Demande directe · ${input.facility.category}`,
        unitPriceMinor: input.product?.prixReduit ?? input.facility.minPriceMinor ?? 250000,
        originalPriceMinor: input.product?.prixOriginal ?? input.facility.minPriceOriginalMinor ?? 250000,
        discountPercent: input.product?.pourcentageReduction ?? input.facility.maxDiscountPercent ?? 0,
        currency: input.product?.currency ?? input.facility.priceCurrency ?? 'XOF',
        quantity: input.quantity,
        unitLabel: input.product?.unit ?? 'unité',
        deliveryMode: input.deliveryMode,
        note: input.note,
        status: 'pending',
        availableQuantity: null,
        source: 'manual_15min',
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + 15 * 60_000).toISOString(),
        respondedAt: null,
        omniCode: null,
      };
      setRequests((prev) => [newReq, ...prev]);
      notify(`Demande envoyée à ${input.facility.name} (délai 15 min).`);
    },
    [notify],
  );

  const handleRespondRequest = useCallback(
    (id: string, status: 'available' | 'partial' | 'unavailable', qty?: number) => {
      setRequests((prev) =>
        prev.map((r) =>
          r.id === id
            ? {
                ...r,
                status,
                availableQuantity: status === 'unavailable' ? 0 : qty ?? r.quantity,
                respondedAt: new Date().toISOString(),
                omniCode: status === 'unavailable' ? null : generateOmniCode(r.id),
              }
            : r,
        ),
      );
      notify(status === 'unavailable' ? 'Rupture signalée.' : 'Disponibilité confirmée pour l’acheteur.');
    },
    [notify],
  );

  const handleConvertRequestToTxn = useCallback(
    (req: LocalAvailabilityRequest) => {
      const code = req.omniCode ?? generateOmniCode(req.id);
      const qty = req.availableQuantity ?? req.quantity;
      const total = req.unitPriceMinor * qty;
      const saved = Math.max(0, (req.originalPriceMinor - req.unitPriceMinor) * qty);
      const txn: LocalTransaction = {
        id: `txn-${Date.now()}`,
        omniCode: code,
        facilityId: req.facilityId,
        facilityName: req.facilityName,
        productName: req.productName,
        quantity: qty,
        unitLabel: req.unitLabel,
        totalMinor: total,
        savedMinor: saved,
        currency: req.currency,
        step: 'qr_ready',
        deliveryMode: req.deliveryMode,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        rating: null,
        messages: [],
      };
      setTransactions((prev) => [txn, ...prev]);
      notify(`QR ${code} généré et prêt au comptoir.`);
    },
    [notify],
  );

  const handleAdvanceTxn = useCallback(
    (txnId: string) => {
      setTransactions((prev) =>
        prev.map((t) => {
          if (t.id !== txnId) return t;
          const next = t.step === 'intent' ? 'qr_ready' : t.step === 'qr_ready' ? 'confirmed' : 'completed';
          return { ...t, step: next, updatedAt: new Date().toISOString() };
        }),
      );
      notify('Étape de transaction mise à jour.');
    },
    [notify],
  );

  const handleSendMessage = useCallback((txnId: string, text: string) => {
    setTransactions((prev) =>
      prev.map((t) =>
        t.id === txnId
          ? {
              ...t,
              messages: [...t.messages, { id: `m-${Date.now()}`, sender: 'buyer', text, at: new Date().toISOString() }],
            }
          : t,
      ),
    );
  }, []);

  const handleRateTxn = useCallback(
    (txnId: string, stars: number) => {
      setTransactions((prev) => prev.map((t) => (t.id === txnId ? { ...t, rating: stars } : t)));
      notify(`Merci pour votre note (${stars}/5).`);
    },
    [notify],
  );

  const isWorkspaceRoute = route === 'app' || route === 'seller' || route === 'admin';

  return (
    <div className="min-h-screen bg-white text-[#0f1312]">
      <FestiveOverlay level={festiveLevel} />

      {showIntro && <IntroReveal festiveLevel={festiveLevel} onFinish={handleFinishIntro} />}

      {!isWorkspaceRoute && (
        <OmniTopBar
          route={route}
          festiveLevel={festiveLevel}
          onNavigate={navigate}
          onCycleFestive={() =>
            handleChangeFestive(festiveLevel === 'full' ? 'subtle' : festiveLevel === 'subtle' ? 'off' : 'full')
          }
        />
      )}

      {route === 'landing' && (
        <OmniLanding
          festiveLevel={festiveLevel}
          publicCount={publicCount}
          onNavigate={navigate}
          onReplayIntro={() => setShowIntro(true)}
          onChangeFestive={handleChangeFestive}
        />
      )}

      {route === 'download' && <DownloadHub onNavigate={navigate} onNotify={notify} />}

      {route === 'legal' && <LegalView onNavigate={navigate} />}

      {isWorkspaceRoute && (
        <OmniWorkspace
          facilities={facilities}
          loadingFacilities={loadingFacilities}
          isDemoMode={isDemoMode}
          isOnline={isOnline}
          roleMode={roleMode}
          festiveLevel={festiveLevel}
          userEmail={userEmail}
          requests={requests}
          transactions={transactions}
          sellerOffers={sellerOffers}
          adminItems={adminItems}
          onNavigate={navigate}
          onChangeRole={(r) => {
            setRoleMode(r);
            navigate(r === 'seller' ? 'seller' : r === 'admin' ? 'admin' : 'app');
          }}
          onChangeFestive={handleChangeFestive}
          onBoundsChange={(b) => void fetchPlaces(b)}
          onRequestAvailability={handleRequestAvailability}
          onRespondRequest={handleRespondRequest}
          onAddOffer={(o) => {
            setSellerOffers((prev) => [o, ...prev]);
            notify(`Offre « ${o.name} » publiée.`);
          }}
          onToggleOfferSource={(id) => {
            setSellerOffers((prev) =>
              prev.map((o) =>
                o.id === id
                  ? { ...o, availabilitySource: o.availabilitySource === 'ai_pro_sync' ? 'manual_15min' : 'ai_pro_sync' }
                  : o,
              ),
            );
            notify('Mode de vérification mis à jour.');
          }}
          onAdminDecide={(id, status) => {
            setAdminItems((prev) =>
              prev.map((i) =>
                i.id === id
                  ? { ...i, status, trust: status === 'approved' ? 'confirmed' : i.trust, updatedAt: new Date().toISOString() }
                  : i,
              ),
            );
            notify(status === 'approved' ? 'Dossier validé.' : 'Dossier rejeté.');
          }}
          onAdminToggleOp={(id) => {
            setAdminItems((prev) =>
              prev.map((i) =>
                i.id === id
                  ? {
                      ...i,
                      operationalState:
                        i.operationalState === 'ouvert' ? 'ferme' : i.operationalState === 'ferme' ? 'temp_indispo' : 'ouvert',
                    }
                  : i,
              ),
            );
          }}
          onAdvanceTxn={handleAdvanceTxn}
          onSendMessage={handleSendMessage}
          onRateTxn={handleRateTxn}
          onConvertRequestToTxn={handleConvertRequestToTxn}
          onSignedIn={(email) => setUserEmail(email)}
          onSignOut={() => {
            setUserEmail(null);
            notify('Déconnecté.');
          }}
          onNotify={notify}
        />
      )}

      {toast && (
        <div className="om-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
