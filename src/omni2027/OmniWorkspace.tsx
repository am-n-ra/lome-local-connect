import { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Compass,
  Download,
  QrCode,
  Search,
  Snowflake,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { PublicFacility, PublicProduct } from '../trunk/types';
import { getFacilityDetail } from '../trunk/api';
import { OmniMap2027 } from './OmniMap2027';
import { EntityDetailPanel } from './EntityDetailPanel';
import { DualQrPanel } from './DualQrPanel';
import { ActivityPanel } from './ActivityPanel';
import { SpacePanel } from './SpacePanel';
import { SellerConsole } from './SellerConsole';
import { AdminConsole } from './AdminConsole';
import {
  availabilityLabel,
  facilityThumbnail,
  formatMoney,
  trustLabel,
} from './dataAdapter';
import type {
  AppRoute,
  FestiveLevel,
  LocalAdminItem,
  LocalAvailabilityRequest,
  LocalSellerOffer,
  LocalTransaction,
  RoleMode,
  WorkspaceTab,
} from './types';

interface Props {
  facilities: PublicFacility[];
  loadingFacilities: boolean;
  isDemoMode: boolean;
  isOnline: boolean;
  roleMode: RoleMode;
  festiveLevel: FestiveLevel;
  userEmail: string | null;
  requests: LocalAvailabilityRequest[];
  transactions: LocalTransaction[];
  sellerOffers: LocalSellerOffer[];
  adminItems: LocalAdminItem[];
  onNavigate: (route: AppRoute) => void;
  onChangeRole: (role: RoleMode) => void;
  onChangeFestive: (level: FestiveLevel) => void;
  onBoundsChange: (bounds: [number, number, number, number]) => void;
  onRequestAvailability: (input: {
    facility: PublicFacility;
    product: PublicProduct | null;
    quantity: number;
    deliveryMode: 'retrait' | 'livraison';
    note: string;
  }) => void;
  onRespondRequest: (id: string, status: 'available' | 'partial' | 'unavailable', qty?: number) => void;
  onAddOffer: (offer: LocalSellerOffer) => void;
  onToggleOfferSource: (id: string) => void;
  onAdminDecide: (id: string, status: 'approved' | 'rejected') => void;
  onAdminToggleOp: (id: string) => void;
  onAdvanceTxn: (txnId: string) => void;
  onSendMessage: (txnId: string, text: string) => void;
  onRateTxn: (txnId: string, stars: number) => void;
  onConvertRequestToTxn: (req: LocalAvailabilityRequest) => void;
  onSignedIn: (email: string) => void;
  onSignOut: () => void;
  onNotify: (msg: string) => void;
}

export function OmniWorkspace(props: Props) {
  const {
    facilities,
    loadingFacilities,
    isDemoMode,
    isOnline,
    roleMode,
    festiveLevel,
    requests,
    transactions,
  } = props;

  const [tab, setTab] = useState<WorkspaceTab>('explore');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('Tous');
  const [sortBy, setSortBy] = useState<'relevance' | 'discount' | 'trust'>('relevance');
  const [selectedFacility, setSelectedFacility] = useState<PublicFacility | null>(null);
  const [detailProducts, setDetailProducts] = useState<PublicProduct[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [comparedIds, setComparedIds] = useState<string[]>([]);
  const [drawerMode, setDrawerMode] = useState<'none' | 'entity' | 'qr' | 'activity' | 'space'>('none');
  const [qrMode, setQrMode] = useState<'entity' | 'transaction'>('transaction');
  const [qrTxn, setQrTxn] = useState<LocalTransaction | null>(transactions[0] ?? null);

  useEffect(() => {
    document.body.classList.add('om-workspace-locked');
    return () => {
      document.body.classList.remove('om-workspace-locked');
    };
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>(['Tous']);
    facilities.forEach((f) => {
      if (f.category) set.add(f.category);
    });
    return Array.from(set).slice(0, 7);
  }, [facilities]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = facilities.filter((f) => {
      if (category !== 'Tous' && f.category !== category) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        (f.category || '').toLowerCase().includes(q) ||
        (f.address || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'discount') return (b.maxDiscountPercent ?? 0) - (a.maxDiscountPercent ?? 0);
      if (sortBy === 'trust') {
        const rank = (t: PublicFacility['trust']) => (t === 'confirmed' ? 2 : t === 'unconfirmed' ? 1 : 0);
        return rank(b.trust) - rank(a.trust);
      }
      return (b.sponsored ? 1 : 0) - (a.sponsored ? 1 : 0);
    });
  }, [facilities, query, category, sortBy]);

  const handleSelectFacility = (facility: PublicFacility) => {
    setSelectedFacility(facility);
    setDrawerMode('entity');
    setLoadingDetail(true);
    setDetailProducts([]);
    void getFacilityDetail(facility.id)
      .then((res) => {
        if (res.ok && res.data?.products) {
          setDetailProducts(res.data.products);
        }
      })
      .catch(() => {
        // leave empty gracefully
      })
      .finally(() => setLoadingDetail(false));
  };

  const openQr = (mode: 'entity' | 'transaction', txn?: LocalTransaction) => {
    setQrMode(mode);
    if (txn) setQrTxn(txn);
    setDrawerMode('qr');
    setTab('scan');
  };

  const openCount = transactions.filter((t) => t.step !== 'completed').length;

  // If Seller or Admin role is active in workspace, show the full dedicated 2027 console cleanly
  const isDedicatedConsole = roleMode === 'seller' || roleMode === 'admin';

  return (
    <div className="om-ws-root">
      {/* Slim sticky workspace bar (<= 56px on mobile) */}
      <header className="h-[56px] shrink-0 bg-white border-b border-[#e4e6e8] px-4 flex items-center justify-between gap-3 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => props.onNavigate('landing')}
            className="om-wordmark text-[1.1rem]"
            aria-label="Retour à l'accueil Omni"
          >
            <img src="/omni-logo-compact.png" alt="" className="w-6 h-6 rounded-md shrink-0" />
            <span>Omni</span>
          </button>
          <span className="hidden sm:inline text-[#cdd1d6]" aria-hidden="true">|</span>
          <div className="hidden sm:flex items-center gap-1" role="group" aria-label="Changer de rôle">
            {(['buyer', 'seller', 'admin'] as RoleMode[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => props.onChangeRole(r)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                  roleMode === r ? 'bg-[#0b0e0d] text-white' : 'text-[#4e565d] hover:text-[#0b0e0d]'
                }`}
              >
                {r === 'buyer' ? 'Acheteur' : r === 'seller' ? 'Vendeur' : 'Admin'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {roleMode === 'buyer' && (
            <>
              <button
                type="button"
                onClick={() => openQr('transaction')}
                className="hidden lg:inline-flex om-btn om-btn-ghost min-h-[38px] px-3 text-xs"
              >
                <QrCode className="w-4 h-4" aria-hidden="true" />
                <span>QR</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawerMode(drawerMode === 'activity' ? 'none' : 'activity')}
                className="hidden lg:inline-flex om-btn om-btn-ghost min-h-[38px] px-3 text-xs"
              >
                <Clock className="w-4 h-4" aria-hidden="true" />
                <span>Activité{openCount > 0 ? ` (${openCount})` : ''}</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawerMode(drawerMode === 'space' ? 'none' : 'space')}
                className="hidden lg:inline-flex om-btn om-btn-ghost min-h-[38px] px-3 text-xs"
              >
                <User className="w-4 h-4" aria-hidden="true" />
                <span>Compte</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() =>
              props.onChangeFestive(festiveLevel === 'full' ? 'subtle' : festiveLevel === 'subtle' ? 'off' : 'full')
            }
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#f3f3f0]"
            aria-label="Réglage Noël"
            title="Ambiance Noël"
          >
            {festiveLevel === 'off' ? (
              <Sparkles className="w-4 h-4 text-[#707880]" aria-hidden="true" />
            ) : (
              <Snowflake className={`w-4 h-4 ${festiveLevel === 'full' ? 'text-[#b91c1c]' : 'text-[#143d30]'}`} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => props.onNavigate('download')}
            className="om-btn om-btn-outline min-h-[36px] px-3 text-xs"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">APK</span>
          </button>
        </div>
      </header>

      {/* Main body */}
      {isDedicatedConsole ? (
        <div className="flex-1 overflow-y-auto bg-white">
          {roleMode === 'seller' ? (
            <SellerConsole
              requests={requests}
              offers={props.sellerOffers}
              onRespondRequest={props.onRespondRequest}
              onAddOffer={props.onAddOffer}
              onToggleOfferSource={props.onToggleOfferSource}
              onOpenEntityQr={() => {
                props.onChangeRole('buyer');
                openQr('entity');
              }}
            />
          ) : (
            <AdminConsole
              items={props.adminItems}
              onDecide={props.onAdminDecide}
              onToggleOperational={props.onAdminToggleOp}
            />
          )}
        </div>
      ) : (
        <div className={`om-ws-body ${drawerMode !== 'none' ? 'has-drawer' : ''}`}>
          {/* Desktop left search & results rail */}
          <aside className="om-ws-rail hidden lg:flex">
            <div className="p-4 border-b border-[#e4e6e8] space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-[#707880] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Rechercher un produit, lieu ou quartier…"
                  className="w-full min-h-[42px] pl-10 pr-3 rounded-full border border-[#e4e6e8] bg-[#f7f7f5] text-sm focus:bg-white focus:border-[#0b0e0d] outline-none"
                />
              </div>

              <div className="flex gap-1.5 overflow-x-auto om-noscroll pb-0.5">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className="om-chip min-h-[32px] px-3 text-xs"
                    aria-pressed={category === cat}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between text-xs text-[#707880]">
                <span>
                  <strong className="om-num text-[#0b0e0d]">{filtered.length}</strong> lieu{filtered.length > 1 ? 'x' : ''}
                  {isDemoMode ? ' · Aperçu local' : ''}
                </span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'relevance' | 'discount' | 'trust')}
                  aria-label="Trier les résultats"
                  className="bg-transparent font-semibold text-[#0b0e0d] outline-none cursor-pointer"
                >
                  <option value="relevance">Pertinence</option>
                  <option value="discount">Remise Omni</option>
                  <option value="trust">Confiance</option>
                </select>
              </div>
            </div>

            {comparedIds.length > 0 && (
              <div className="px-4 py-2.5 bg-[#eef5f2] border-b border-[#e4e6e8] flex items-center justify-between text-xs">
                <span className="font-semibold text-[#143d30]">{comparedIds.length} lieu(x) comparés</span>
                <button type="button" onClick={() => setComparedIds([])} className="text-[#143d30] hover:underline">
                  Effacer
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              {loadingFacilities && facilities.length === 0 && (
                <p className="p-4 text-sm text-[#707880]">Chargement de la carte locale…</p>
              )}

              {!loadingFacilities && filtered.length === 0 && (
                <div className="p-6 text-center space-y-2">
                  <p className="font-semibold text-sm text-[#0b0e0d]">Aucun lieu trouvé</p>
                  <p className="text-xs text-[#707880]">Essayez un autre mot-clé ou réinitialisez les filtres.</p>
                </div>
              )}

              {filtered.map((f) => {
                const isSel = selectedFacility?.id === f.id;
                const trust = trustLabel(f.trust);
                const avail = availabilityLabel(f.availabilityState);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => handleSelectFacility(f)}
                    className={`w-full text-left om-card om-card-interactive p-3 flex gap-3 items-start ${
                      isSel ? 'border-[#0b0e0d] bg-[#f7f7f5]' : ''
                    }`}
                  >
                    <img
                      src={facilityThumbnail(f)}
                      alt=""
                      className="w-16 h-16 rounded-xl object-cover shrink-0 bg-[#f3f3f0]"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold text-sm text-[#0b0e0d] truncate">{f.name}</p>
                        {typeof f.maxDiscountPercent === 'number' && f.maxDiscountPercent > 0 && (
                          <span className="om-mono text-[11px] font-bold text-[#143d30] shrink-0">-{f.maxDiscountPercent}%</span>
                        )}
                      </div>
                      <p className="text-xs text-[#707880] truncate">{f.address || f.category}</p>
                      <div className="om-meta-line text-[11px] gap-1.5">
                        <span className={avail.tone === 'ok' ? 'om-status-ok' : 'om-status-muted'}>{avail.text}</span>
                        <span aria-hidden="true">·</span>
                        <span>{trust.text}</span>
                        {f.sponsored && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#b8860b] font-semibold">Sponsorisé</span>
                          </>
                        )}
                      </div>
                      {typeof f.minPriceMinor === 'number' && (
                        <p className="om-mono text-xs font-bold text-[#0b0e0d]">
                          Dès {formatMoney(f.minPriceMinor, f.priceCurrency)}
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Center Map Stage (16 000+ GPU clustered) */}
          <div className="om-ws-map-stage">
            <OmniMap2027
              facilities={filtered}
              selectedId={selectedFacility?.id ?? null}
              festiveLevel={festiveLevel}
              onSelectFacility={handleSelectFacility}
              onBoundsChange={props.onBoundsChange}
            />

            {/* Floating resume banner if user has an active transaction */}
            {openCount > 0 && drawerMode === 'none' && (
              <button
                type="button"
                onClick={() => {
                  setDrawerMode('activity');
                  setTab('activity');
                }}
                className="absolute top-4 left-4 z-10 inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#0b0e0d] text-white text-xs font-semibold shadow-md hover:bg-[#143d30]"
              >
                <Clock className="w-3.5 h-3.5 text-[#d4a62a]" aria-hidden="true" />
                <span>Reprendre {transactions[0]?.omniCode}</span>
              </button>
            )}
          </div>

          {/* Desktop Right Contextual Drawer */}
          {drawerMode !== 'none' && (
            <aside className="om-ws-drawer hidden lg:flex">
              {drawerMode === 'entity' && selectedFacility && (
                <EntityDetailPanel
                  facility={selectedFacility}
                  products={detailProducts}
                  loadingDetail={loadingDetail}
                  isCompared={comparedIds.includes(selectedFacility.id)}
                  onToggleCompare={() =>
                    setComparedIds((prev) =>
                      prev.includes(selectedFacility.id)
                        ? prev.filter((id) => id !== selectedFacility.id)
                        : [...prev, selectedFacility.id],
                    )
                  }
                  onClose={() => setDrawerMode('none')}
                  onOpenEntityQr={(fac) => {
                    setSelectedFacility(fac);
                    openQr('entity');
                  }}
                  onRequestAvailability={props.onRequestAvailability}
                />
              )}
              {drawerMode === 'qr' && (
                <div className="flex flex-col h-full overflow-y-auto">
                  <div className="flex justify-end p-3 pb-0">
                    <button
                      type="button"
                      onClick={() => setDrawerMode('none')}
                      className="w-8 h-8 rounded-full border border-[#e4e6e8] flex items-center justify-center"
                      aria-label="Fermer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <DualQrPanel
                    activeEntity={selectedFacility}
                    activeTransaction={qrTxn ?? transactions[0] ?? null}
                    initialMode={qrMode}
                    onVerifyCode={(code) => props.onNotify(`Code ${code} vérifié avec succès.`)}
                  />
                </div>
              )}
              {drawerMode === 'activity' && (
                <div className="flex flex-col h-full overflow-y-auto">
                  <div className="flex justify-end p-3 pb-0">
                    <button
                      type="button"
                      onClick={() => setDrawerMode('none')}
                      className="w-8 h-8 rounded-full border border-[#e4e6e8] flex items-center justify-center"
                      aria-label="Fermer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <ActivityPanel
                    requests={requests}
                    transactions={transactions}
                    isOnline={isOnline}
                    onOpenTxnQr={(t) => openQr('transaction', t)}
                    onAdvanceTxn={props.onAdvanceTxn}
                    onSendMessage={props.onSendMessage}
                    onRateTxn={props.onRateTxn}
                    onConvertRequestToTxn={props.onConvertRequestToTxn}
                  />
                </div>
              )}
              {drawerMode === 'space' && (
                <div className="flex flex-col h-full overflow-y-auto">
                  <div className="flex justify-end p-3 pb-0">
                    <button
                      type="button"
                      onClick={() => setDrawerMode('none')}
                      className="w-8 h-8 rounded-full border border-[#e4e6e8] flex items-center justify-center"
                      aria-label="Fermer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                  <SpacePanel
                    roleMode={roleMode}
                    festiveLevel={festiveLevel}
                    userEmail={props.userEmail}
                    onChangeRole={props.onChangeRole}
                    onChangeFestive={props.onChangeFestive}
                    onNavigate={props.onNavigate}
                    onSignedIn={props.onSignedIn}
                    onSignOut={props.onSignOut}
                    onNotify={props.onNotify}
                  />
                </div>
              )}
            </aside>
          )}

          {/* Mobile bottom sheet */}
          {tab !== 'explore' && (
            <div className="om-mobile-sheet lg:hidden">
              <div className="om-sheet-handle" aria-hidden="true" />
              <div className="flex items-center justify-between px-4 pb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#707880]">
                  {tab === 'search'
                    ? 'Recherche'
                    : tab === 'scan'
                      ? 'Double QR'
                      : tab === 'activity'
                        ? 'Activité & reprise'
                        : 'Espace'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTab('explore');
                    setDrawerMode('none');
                  }}
                  className="text-xs font-semibold text-[#0b0e0d] px-2 py-1"
                >
                  Fermer
                </button>
              </div>
              <div className="om-mobile-sheet-scroll flex-1">
                {tab === 'search' && (
                  <div className="space-y-3 pt-1">
                    <div className="relative">
                      <Search className="w-4 h-4 text-[#707880] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Rechercher un produit ou lieu…"
                        className="w-full min-h-[44px] pl-10 pr-3 rounded-full border border-[#e4e6e8] bg-[#f7f7f5] text-sm"
                      />
                    </div>
                    <div className="space-y-2">
                      {filtered.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            handleSelectFacility(f);
                            setTab('activity');
                            setDrawerMode('entity');
                          }}
                          className="w-full text-left om-card p-3 flex gap-3 items-center"
                        >
                          <img src={facilityThumbnail(f)} alt="" className="w-12 h-12 rounded-xl object-cover shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-sm text-[#0b0e0d] truncate">{f.name}</p>
                            <p className="text-xs text-[#707880] truncate">{f.category}</p>
                          </div>
                          {typeof f.minPriceMinor === 'number' && (
                            <span className="om-mono text-xs font-bold text-[#143d30] shrink-0">
                              {formatMoney(f.minPriceMinor, f.priceCurrency)}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {tab === 'scan' && (
                  <DualQrPanel
                    activeEntity={selectedFacility}
                    activeTransaction={qrTxn ?? transactions[0] ?? null}
                    initialMode={qrMode}
                    onVerifyCode={(code) => props.onNotify(`Code ${code} vérifié.`)}
                  />
                )}

                {tab === 'activity' && drawerMode === 'entity' && selectedFacility ? (
                  <EntityDetailPanel
                    facility={selectedFacility}
                    products={detailProducts}
                    loadingDetail={loadingDetail}
                    isCompared={comparedIds.includes(selectedFacility.id)}
                    onToggleCompare={() =>
                      setComparedIds((prev) =>
                        prev.includes(selectedFacility.id)
                          ? prev.filter((id) => id !== selectedFacility.id)
                          : [...prev, selectedFacility.id],
                      )
                    }
                    onClose={() => {
                      setDrawerMode('none');
                      setTab('explore');
                    }}
                    onOpenEntityQr={(fac) => {
                      setSelectedFacility(fac);
                      openQr('entity');
                    }}
                    onRequestAvailability={props.onRequestAvailability}
                  />
                ) : tab === 'activity' ? (
                  <ActivityPanel
                    requests={requests}
                    transactions={transactions}
                    isOnline={isOnline}
                    onOpenTxnQr={(t) => openQr('transaction', t)}
                    onAdvanceTxn={props.onAdvanceTxn}
                    onSendMessage={props.onSendMessage}
                    onRateTxn={props.onRateTxn}
                    onConvertRequestToTxn={props.onConvertRequestToTxn}
                  />
                ) : null}

                {tab === 'space' && (
                  <SpacePanel
                    roleMode={roleMode}
                    festiveLevel={festiveLevel}
                    userEmail={props.userEmail}
                    onChangeRole={props.onChangeRole}
                    onChangeFestive={props.onChangeFestive}
                    onNavigate={props.onNavigate}
                    onSignedIn={props.onSignedIn}
                    onSignOut={props.onSignOut}
                    onNotify={props.onNotify}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mobile thumb-zone bottom tab bar */}
      <nav className="om-mobile-tabbar" role="tablist" aria-label="Navigation mobile">
        {([
          { id: 'explore', label: 'Explorer', icon: Compass },
          { id: 'search', label: 'Chercher', icon: Search },
          { id: 'scan', label: 'QR', icon: QrCode },
          { id: 'activity', label: 'Activité', icon: Clock },
          { id: 'space', label: 'Espace', icon: User },
        ] as const).map((item) => {
          const Icon = item.icon;
          const active = !isDedicatedConsole && tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              className="om-mobile-tab"
              onClick={() => {
                if (isDedicatedConsole) props.onChangeRole('buyer');
                setTab(item.id);
                if (item.id === 'explore') setDrawerMode('none');
                else if (item.id === 'scan') setDrawerMode('qr');
                else if (item.id === 'activity') setDrawerMode('activity');
                else if (item.id === 'space') setDrawerMode('space');
              }}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
