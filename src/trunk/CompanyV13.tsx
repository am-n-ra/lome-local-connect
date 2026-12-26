import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock, CheckCircle2, Eye, Globe, ImagePlus, Link2, LogOut, Package, Plus, RefreshCw, Trash2, Video } from 'lucide-react';
import { getAuthToken } from '../auth';
import {
  getVideoOAuthStatus,
  getVideoOAuthUrl,
  importPublicChannelVideos,
  listOAuthVideos,
  logoutVideoOAuth,
  updateSellerEntityProfile,
  type ImportedVideoCandidateClient,
  type OAuthAccountProfileClient,
  type VideoOAuthProviderClient,
  type VideoOAuthStatusMap,
} from './api';
import { Skeleton } from './Skeleton';
import { OmniQr } from './OmniQr';
import { entityQrPayload } from './entity-qr';
import { EntityMediaEmbed } from './EntityMediaEmbed';
import { EntityPromoCard } from './EntityPromoCard';
import {
  defaultOpeningHours,
  ENTITY_ARCHETYPE_LABEL,
  ENTITY_ARCHETYPES,
  formatOpeningHoursSummary,
  parseVideoEmbed,
  sanitizeExternalUrl,
  WEEKDAY_LABEL,
  WEEKDAY_ORDER,
  type EntityArchetype,
  type EntityMediaItem,
  type OpeningHoursConfig,
  type SocialLinks,
} from '../domain/entity-media';
import { QR_ROLE_DEFINITIONS } from '../domain/omni-core-rules';
import type { SellerCatalogueFacility, SellerCatalogueProduct, SellerCatalogueResult, SellerEntityProfile } from './types';

type CompanyV13Props = {
  onClose: () => void;
  onProducts: () => void;
  catalogue: SellerCatalogueResult | null;
  onRefresh?: () => void;
};

type EntityEditorState = {
  displayName: string;
  archetype: EntityArchetype;
  category: string;
  bio: string;
  logoUrl: string;
  coverUrl: string;
  openingHours: OpeningHoursConfig;
  media: EntityMediaItem[];
  socialLinks: SocialLinks;
};

const SOCIAL_PROVIDERS: readonly VideoOAuthProviderClient[] = [
  'youtube',
  'tiktok',
  'instagram',
  'facebook',
  'linkedin',
];

function socialProviderLabel(provider: VideoOAuthProviderClient): string {
  switch (provider) {
    case 'youtube': return 'YouTube';
    case 'tiktok': return 'TikTok';
    case 'instagram': return 'Instagram';
    case 'facebook': return 'Facebook';
    case 'linkedin': return 'LinkedIn';
  }
}

function trustLabelOf(trust: string): string {
  if (trust === 'confirmed' || trust === 'certified') return 'Confirmée';
  if (trust === 'unconfirmed') return 'À confirmer';
  return 'Non revendiquée';
}

function buildEditorState(profile: SellerEntityProfile): EntityEditorState {
  return {
    displayName: profile.displayName,
    archetype: profile.archetype ?? (profile.kind === 'individu' ? 'particulier' : 'informel'),
    category: profile.category ?? '',
    bio: profile.bio ?? '',
    logoUrl: profile.logoUrl ?? '',
    coverUrl: profile.coverUrl ?? '',
    openingHours: profile.openingHours ?? defaultOpeningHours(),
    media: profile.media ?? [],
    socialLinks: profile.socialLinks ?? {},
  };
}

export function CompanyV13({ onClose, onProducts, catalogue, onRefresh }: CompanyV13Props) {
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [tab, setTab] = useState<'identity' | 'hours' | 'media' | 'promo' | 'preview'>('identity');
  const [editor, setEditor] = useState<EntityEditorState | null>(null);
  const [mediaKind, setMediaKind] = useState<'image' | 'video_embed'>('image');
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [mediaCaptionInput, setMediaCaptionInput] = useState('');
  const [channelImportUrl, setChannelImportUrl] = useState('');
  const [channelBusy, setChannelBusy] = useState(false);
  const [oauthStatus, setOauthStatus] = useState<VideoOAuthStatusMap | null>(null);
  const [oauthBusyProvider, setOauthBusyProvider] = useState<VideoOAuthProviderClient | null>(null);
  const [importedVideos, setImportedVideos] = useState<ImportedVideoCandidateClient[]>([]);
  const [importedProfile, setImportedProfile] = useState<OAuthAccountProfileClient | null>(null);
  const oauthPopupRef = useRef<Window | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const entityProfiles = useMemo<SellerEntityProfile[]>(() => {
    if (!catalogue) return [];
    if (catalogue.entities && catalogue.entities.length > 0) return catalogue.entities;
    const map = new Map<string, SellerEntityProfile>();
    for (const p of catalogue.products) {
      if (!p.entityId || map.has(p.entityId)) continue;
      const facility = catalogue.facilities.find((f) => f.id === p.facilityId);
      map.set(p.entityId, {
        id: p.entityId,
        displayName: p.entityName,
        kind: facility?.entityKind ?? 'organisation',
        archetype: facility?.entityKind === 'individu' ? 'particulier' : 'informel',
        category: facility?.category ?? null,
        bio: null,
        logoUrl: null,
        coverUrl: null,
        media: [],
        socialLinks: {},
        openingHours: null,
        parentEntityId: null,
        trustState: facility?.trustState ?? 'unconfirmed',
        qualifyingSales: facility?.qualifyingSales ?? 0,
        isPro: facility?.availabilityProEligible === true,
      });
    }
    for (const f of catalogue.facilities) {
      if (!f.entityId || map.has(f.entityId)) continue;
      map.set(f.entityId, {
        id: f.entityId,
        displayName: f.name,
        kind: f.entityKind ?? 'organisation',
        archetype: f.entityKind === 'individu' ? 'particulier' : 'informel',
        category: f.category,
        bio: null,
        logoUrl: null,
        coverUrl: null,
        media: [],
        socialLinks: {},
        openingHours: null,
        parentEntityId: null,
        trustState: f.trustState,
        qualifyingSales: f.qualifyingSales ?? 0,
        isPro: f.availabilityProEligible === true,
      });
    }
    return Array.from(map.values());
  }, [catalogue]);

  const activeEntity = entityProfiles.find((e) => e.id === selectedEntityId) ?? entityProfiles[0] ?? null;

  useEffect(() => {
    if (activeEntity) {
      setSelectedEntityId(activeEntity.id);
      setEditor(buildEditorState(activeEntity));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEntity?.id]);

  const refreshOAuthStatus = useCallback(async () => {
    try {
      const res = await getVideoOAuthStatus();
      if (res.ok && res.data) setOauthStatus(res.data);
    } catch {
      /* statut optionnel */
    }
  }, []);

  useEffect(() => {
    if (tab === 'media') void refreshOAuthStatus();
  }, [tab, refreshOAuthStatus]);

  const fetchAccountVideos = useCallback(async (provider: VideoOAuthProviderClient) => {
    setOauthBusyProvider(provider);
    setError('');
    setNotice('');
    try {
      const token = await getAuthToken();
      if (!token) { setError('Connectez-vous pour importer vos médias.'); return; }
      const label = socialProviderLabel(provider);
      const res = await listOAuthVideos({ token, provider });
      if (res.ok && res.data) {
        setImportedVideos(res.data.videos);
        setImportedProfile(res.data.profile ?? null);
        setNotice(
          res.data.videos.length > 0
            ? `${res.data.videos.length} élément(s) récupéré(s) depuis ${label}.`
            : res.data.profile
              ? `Profil ${label} récupéré. Aucun média public supplémentaire détecté.`
              : `Aucun média public trouvé sur ce compte ${label}.`,
        );
      } else {
        setError(res.error?.message ?? 'Récupération des médias impossible.');
      }
    } catch {
      setError('Récupération des médias impossible pour le moment.');
    } finally {
      setOauthBusyProvider(null);
    }
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (oauthPopupRef.current && event.source !== oauthPopupRef.current) return;
      const payload = event.data as {
        type?: string;
        provider?: VideoOAuthProviderClient | null;
        error?: string;
      } | null;
      if (!payload) return;
      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        oauthPopupRef.current = null;
        void refreshOAuthStatus();
        if (payload.provider) void fetchAccountVideos(payload.provider);
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        oauthPopupRef.current = null;
        void refreshOAuthStatus();
        setError(payload.error || 'La connexion au compte social a échoué.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fetchAccountVideos, refreshOAuthStatus]);

  const connectVideoAccount = useCallback(async (provider: VideoOAuthProviderClient) => {
    setOauthBusyProvider(provider);
    setError('');
    setNotice('');
    try {
      const token = await getAuthToken();
      if (!token) { setError('Connectez-vous pour associer votre compte.'); return; }
      const res = await getVideoOAuthUrl({ token, provider });
      if (!res.ok || !res.data?.url) {
        setError(res.error?.message ?? 'Connexion directe indisponible.');
        return;
      }
      const popup = window.open(res.data.url, `omni_${provider}_oauth`, 'width=560,height=720');
      if (!popup) {
        setError('Autorisez la fenêtre surgissante pour connecter votre compte.');
        return;
      }
      oauthPopupRef.current = popup;
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer);
          oauthPopupRef.current = null;
          void refreshOAuthStatus();
        }
      }, 600);
    } catch {
      setError('Connexion au compte impossible pour le moment.');
    } finally {
      setOauthBusyProvider(null);
    }
  }, [refreshOAuthStatus]);

  const disconnectVideoAccount = useCallback(async (provider: VideoOAuthProviderClient) => {
    setOauthBusyProvider(provider);
    try {
      await logoutVideoOAuth({ provider });
      setImportedVideos((prev) => prev.filter((v) => v.provider !== provider));
      setImportedProfile((prev) => (prev?.provider === provider ? null : prev));
      await refreshOAuthStatus();
      setNotice(`Compte ${socialProviderLabel(provider)} déconnecté.`);
    } finally {
      setOauthBusyProvider(null);
    }
  }, [refreshOAuthStatus]);

  const handleChannelImport = useCallback(async () => {
    const clean = sanitizeExternalUrl(channelImportUrl);
    if (!clean) {
      setError('Indiquez une adresse YouTube, TikTok, Instagram, Facebook ou LinkedIn en https://.');
      return;
    }
    setChannelBusy(true);
    setError('');
    setNotice('');
    try {
      const token = await getAuthToken();
      if (!token) { setError('Connectez-vous pour importer depuis un lien public.'); return; }
      const res = await importPublicChannelVideos({ token, url: clean });
      if (res.ok && res.data) {
        setImportedVideos(res.data.videos);
        setNotice(
          res.data.videos.length > 0
            ? `${res.data.videos.length} élément(s) trouvé(s). Choisissez ceux à afficher.`
            : 'Aucun média détecté à cette adresse.',
        );
      } else {
        setError(res.error?.message ?? 'Analyse du lien impossible.');
      }
    } catch {
      setError('Analyse du lien impossible.');
    } finally {
      setChannelBusy(false);
    }
  }, [channelImportUrl]);

  const applyImportedProfile = useCallback(() => {
    if (!editor || !importedProfile) return;
    const nextSocial = { ...editor.socialLinks };
    const safeProfileUrl = sanitizeExternalUrl(importedProfile.profileUrl);
    if (safeProfileUrl && importedProfile.provider !== 'linkedin') {
      nextSocial[importedProfile.provider] = nextSocial[importedProfile.provider] || safeProfileUrl;
    }
    const safeAvatar = sanitizeExternalUrl(importedProfile.avatarUrl);
    setEditor({
      ...editor,
      logoUrl: editor.logoUrl || safeAvatar || '',
      bio: editor.bio || importedProfile.bio || '',
      socialLinks: nextSocial,
    });
    setNotice(`Informations ${socialProviderLabel(importedProfile.provider)} préremplies sur la fiche. Pensez à enregistrer.`);
  }, [editor, importedProfile]);

  const addCandidateVideo = useCallback((candidate: ImportedVideoCandidateClient) => {
    if (!editor) return;
    if (candidate.kind === 'image') {
      const cleanImg = sanitizeExternalUrl(candidate.url);
      if (!cleanImg) {
        setError('Adresse d’image invalide.');
        return;
      }
      if (editor.media.some((m) => m.url === cleanImg)) return;
      setEditor({
        ...editor,
        media: [
          ...editor.media,
          {
            kind: 'image',
            url: cleanImg,
            caption: candidate.title.slice(0, 140),
          },
        ],
      });
      setNotice('Photo ajoutée à la galerie. Pensez à enregistrer.');
      return;
    }
    const parsed = parseVideoEmbed(candidate.url);
    if (!parsed) {
      setError('Format de lien non reconnu pour cet élément.');
      return;
    }
    if (editor.media.some((m) => m.url === parsed.canonicalUrl)) return;
    setEditor({
      ...editor,
      media: [
        ...editor.media,
        {
          kind: 'video_embed',
          url: parsed.canonicalUrl,
          provider: parsed.provider,
          embedUrl: parsed.embedUrl,
          caption: candidate.title.slice(0, 140),
        },
      ],
    });
    setNotice('Vidéo ajoutée à la galerie. Pensez à enregistrer.');
  }, [editor]);

  const entityProducts = useMemo<SellerCatalogueProduct[]>(() => {
    if (!catalogue || !activeEntity) return [];
    return catalogue.products.filter((p) => p.entityId === activeEntity.id);
  }, [catalogue, activeEntity]);

  const entityBranches = useMemo<SellerCatalogueFacility[]>(() => {
    if (!catalogue || !activeEntity) return [];
    const byId = catalogue.facilities.filter((f) => f.entityId === activeEntity.id);
    if (byId.length > 0) return byId;
    const facIds = new Set(entityProducts.map((p) => p.facilityId).filter(Boolean));
    return catalogue.facilities.filter((f) => facIds.has(f.id));
  }, [catalogue, activeEntity, entityProducts]);

  const addMediaItem = useCallback(() => {
    if (!editor) return;
    setError('');
    if (mediaKind === 'image') {
      const clean = sanitizeExternalUrl(mediaUrlInput);
      if (!clean) { setError('Renseignez une URL d’image valide commençant par https://.'); return; }
      setEditor({
        ...editor,
        media: [...editor.media, { kind: 'image', url: clean, caption: mediaCaptionInput.trim() || null }],
      });
    } else {
      const parsed = parseVideoEmbed(mediaUrlInput);
      if (!parsed) { setError('Lien non supporté. Utilisez YouTube, Vimeo, TikTok, Instagram, Facebook ou LinkedIn (https://).'); return; }
      setEditor({
        ...editor,
        media: [...editor.media, { kind: 'video_embed', url: parsed.canonicalUrl, provider: parsed.provider, embedUrl: parsed.embedUrl, caption: mediaCaptionInput.trim() || null }],
      });
    }
    setMediaUrlInput('');
    setMediaCaptionInput('');
  }, [editor, mediaKind, mediaUrlInput, mediaCaptionInput]);

  const saveProfile = useCallback(async () => {
    if (!activeEntity || !editor) return;
    if (!editor.displayName.trim()) { setError('Le nom public de l’entité est requis.'); return; }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const token = await getAuthToken();
      if (!token) { setError('Connectez-vous pour enregistrer votre fiche.'); return; }
      const res = await updateSellerEntityProfile({
        token,
        entityId: activeEntity.id,
        displayName: editor.displayName.trim(),
        archetype: editor.archetype,
        category: editor.category.trim() || null,
        bio: editor.bio.trim() || null,
        logoUrl: editor.logoUrl.trim() || null,
        coverUrl: editor.coverUrl.trim() || null,
        media: editor.media,
        socialLinks: editor.socialLinks,
        openingHours: editor.openingHours,
      });
      if (res.ok && res.data) {
        setNotice('Fiche entité enregistrée.');
        setEditor(buildEditorState(res.data));
        onRefresh?.();
      } else {
        setError(res.error?.message ?? 'Enregistrement impossible pour le moment.');
      }
    } catch {
      setError('Enregistrement impossible pour le moment.');
    } finally {
      setSaving(false);
    }
  }, [activeEntity, editor, onRefresh]);

  if (!catalogue || !catalogue.authorized) return (
    <section className="sheet h-mid" data-sheet="company" role="region" aria-label="Fiche de l’entité">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Identité digitale</div><h1>Mon entité</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><ArrowLeft size={15} /></button>
      </div>
      <Skeleton variant="pitem" count={3} />
    </section>
  );

  const entityUuid = activeEntity && /^[0-9a-fA-F-]{36}$/.test(activeEntity.id) ? activeEntity.id : null;
  const qrPayload = entityUuid ? entityQrPayload(entityUuid, window.location.origin) : null;
  const maxDiscount = entityProducts.reduce((m, p) => Math.max(m, p.pourcentageReduction), 0);
  const hasFreeOffer = entityProducts.some((p) => p.pourcentageReduction >= 100 || (p.prixReduit === 0 && p.prixOriginal > 0));
  const bestDiscountLabel = hasFreeOffer ? 'Dons gratuits & remises sur Omni' : maxDiscount > 0 ? `Jusqu’à −${maxDiscount} % avec Omni` : null;

  return (
    <section className="sheet h-full" data-sheet="company" role="region" aria-label="Fiche de l’entité">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Identité digitale &amp; vitrine</div><h1>{activeEntity?.displayName ?? 'Mon entité'}</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><ArrowLeft size={15} /></button>
      </div>

      {notice && <p className="sheet-notice" role="status">{notice}</p>}
      {error && <p className="sheet-alert" role="alert">{error}</p>}

      {entityProfiles.length > 1 && (
        <div className="chips mt-8" role="group" aria-label="Sélectionner une entité">
          {entityProfiles.map((e) => (
            <button
              key={e.id}
              type="button"
              className={`chip${activeEntity?.id === e.id ? ' active' : ''}`}
              aria-pressed={activeEntity?.id === e.id}
              onClick={() => setSelectedEntityId(e.id)}
            >
              <span className="dot" />{e.displayName}
            </button>
          ))}
        </div>
      )}

      {!activeEntity || !editor ? (
        <p className="sub mt-8">Aucune entité enregistrée.</p>
      ) : (
        <>
          <div className="workspace-tabs mt-8" role="tablist" aria-label="Sections de la fiche entité">
            <button type="button" role="tab" aria-selected={tab === 'identity'} className={`workspace-tab${tab === 'identity' ? ' active' : ''}`} onClick={() => setTab('identity')}>Identité</button>
            <button type="button" role="tab" aria-selected={tab === 'hours'} className={`workspace-tab${tab === 'hours' ? ' active' : ''}`} onClick={() => setTab('hours')}>Horaires</button>
            <button type="button" role="tab" aria-selected={tab === 'media'} className={`workspace-tab${tab === 'media' ? ' active' : ''}`} onClick={() => setTab('media')}>Médias</button>
            <button type="button" role="tab" aria-selected={tab === 'promo'} className={`workspace-tab${tab === 'promo' ? ' active' : ''}`} onClick={() => setTab('promo')}>QR &amp; Promo</button>
            <button type="button" role="tab" aria-selected={tab === 'preview'} className={`workspace-tab${tab === 'preview' ? ' active' : ''}`} onClick={() => setTab('preview')}>Aperçu</button>
          </div>

          {tab === 'identity' && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block">Profil public de l’entité</b>
                  <span className="tiny muted">Votre vitrine Omni : entreprise déclarée, commerce local, indépendant ou particulier.</span>
                </div>
                <span className={`status ${activeEntity.trustState === 'confirmed' || activeEntity.trustState === 'certified' ? 'ok' : 'gray'}`}>
                  {trustLabelOf(activeEntity.trustState)}
                </span>
              </div>
              <div className="form-stack mt-9">
                <div className="form-field">
                  <label className="tiny muted">Nom public</label>
                  <input className="input input-full" type="text" maxLength={140} value={editor.displayName} onChange={(e) => setEditor({ ...editor, displayName: e.target.value })} />
                </div>
                <div className="form-field">
                  <label className="tiny muted">Type d’activité</label>
                  <div className="chips">
                    {ENTITY_ARCHETYPES.map((arch) => (
                      <button
                        key={arch}
                        type="button"
                        className={`chip${editor.archetype === arch ? ' active' : ''}`}
                        aria-pressed={editor.archetype === arch}
                        onClick={() => setEditor({ ...editor, archetype: arch })}
                      >
                        <span className="dot" />{ENTITY_ARCHETYPE_LABEL[arch]}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="form-field">
                  <label className="tiny muted">Catégorie</label>
                  <input className="input input-full" type="text" maxLength={80} value={editor.category} onChange={(e) => setEditor({ ...editor, category: e.target.value })} placeholder="Ex: Supermarché, Restauration, Cours, Électronique" />
                </div>
                <div className="form-field">
                  <label className="tiny muted">Présentation / bio</label>
                  <textarea className="input input-full" rows={3} maxLength={600} value={editor.bio} onChange={(e) => setEditor({ ...editor, bio: e.target.value })} placeholder="Présentez ce que vous proposez, vos atouts et comment commander." />
                </div>
                <div className="seller-form-grid-2">
                  <div className="form-field">
                    <label className="tiny muted">Logo (https://)</label>
                    <input className="input input-full" type="url" value={editor.logoUrl} onChange={(e) => setEditor({ ...editor, logoUrl: e.target.value })} placeholder="https://..." />
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">Couverture (https://)</label>
                    <input className="input input-full" type="url" value={editor.coverUrl} onChange={(e) => setEditor({ ...editor, coverUrl: e.target.value })} placeholder="https://..." />
                  </div>
                </div>
                <div className="form-field">
                  <label className="tiny muted">Site &amp; réseaux (optionnels, https://)</label>
                  <div className="form-stack">
                    <input className="input input-full" type="url" value={editor.socialLinks.website ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, website: e.target.value } })} placeholder="Site web (https://...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.youtube ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, youtube: e.target.value } })} placeholder="YouTube (https://youtube.com/@...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.tiktok ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, tiktok: e.target.value } })} placeholder="TikTok (https://tiktok.com/@...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.instagram ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, instagram: e.target.value } })} placeholder="Instagram (https://instagram.com/...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.facebook ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, facebook: e.target.value } })} placeholder="Facebook (https://facebook.com/...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.linkedin ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, linkedin: e.target.value } })} placeholder="LinkedIn (https://linkedin.com/company/... ou /in/...)" />
                  </div>
                </div>
                <div className="btnrow">
                  <button className="btn sm" type="button" disabled={saving} onClick={() => void saveProfile()}>{saving ? 'Enregistrement…' : 'Enregistrer la fiche'}</button>
                  <button className="btn ghost sm" type="button" onClick={onProducts}><Package size={13} /> Mes offres</button>
                </div>
              </div>
              {entityBranches.length > 0 && (
                <div className="mt-10">
                  <div className="menu-section-label">Branches &amp; points rattachés ({entityBranches.length})</div>
                  {entityBranches.map((b) => (
                    <div className="kv" key={b.id}>
                      <span><b>{b.name}</b>{b.address ? ` · ${b.address}` : ''}</span>
                      <span className="status gray">{b.facilityType ?? 'fixe'}</span>
                    </div>
                  ))}
                </div>
              )}
              {qrPayload && (
                <div className="entity-qr-compact mt-10">
                  <OmniQr value={qrPayload} size={84} />
                  <div>
                    <b className="tiny block">QR public</b>
                    <span className="tiny muted">Les acheteurs le scannent en vitrine pour voir vos offres et votre remise Omni.</span>
                    <button type="button" className="btn ghost sm btn-auto mt-6" onClick={() => setTab('promo')}>Carte promo &amp; QR</button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'hours' && (
            <div className="cardbox mt-9">
              <div className="inline-row-between">
                <div>
                  <b className="tiny block"><CalendarClock size={13} /> Horaires d’ouverture</b>
                  <span className="tiny muted">{formatOpeningHoursSummary(editor.openingHours)}</span>
                </div>
              </div>
              <div className="chips mt-8">
                {([
                  ['weekly', 'Horaires hebdomadaires'],
                  ['always_open', 'Ouvert 24 h / 24'],
                  ['by_appointment', 'Sur rendez-vous'],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    className={`chip${editor.openingHours.mode === mode ? ' active' : ''}`}
                    aria-pressed={editor.openingHours.mode === mode}
                    onClick={() => setEditor({ ...editor, openingHours: { ...editor.openingHours, mode } })}
                  >
                    <span className="dot" />{label}
                  </button>
                ))}
              </div>
              {editor.openingHours.mode === 'weekly' && (
                <div className="hours-grid mt-9">
                  {WEEKDAY_ORDER.map((day) => {
                    const sched = editor.openingHours.days[day];
                    return (
                      <div className="hours-row" key={day}>
                        <button
                          type="button"
                          className={`chip${sched.open ? ' active' : ''}`}
                          aria-pressed={sched.open}
                          onClick={() => setEditor({
                            ...editor,
                            openingHours: {
                              ...editor.openingHours,
                              days: { ...editor.openingHours.days, [day]: { ...sched, open: !sched.open } },
                            },
                          })}
                        >
                          {WEEKDAY_LABEL[day]}
                        </button>
                        {sched.open ? (
                          <div className="hours-times">
                            <input
                              type="time"
                              aria-label={`${WEEKDAY_LABEL[day]} ouverture`}
                              value={sched.start}
                              onChange={(e) => setEditor({
                                ...editor,
                                openingHours: {
                                  ...editor.openingHours,
                                  days: { ...editor.openingHours.days, [day]: { ...sched, start: e.target.value } },
                                },
                              })}
                            />
                            <span className="tiny muted">à</span>
                            <input
                              type="time"
                              aria-label={`${WEEKDAY_LABEL[day]} fermeture`}
                              value={sched.end}
                              onChange={(e) => setEditor({
                                ...editor,
                                openingHours: {
                                  ...editor.openingHours,
                                  days: { ...editor.openingHours.days, [day]: { ...sched, end: e.target.value } },
                                },
                              })}
                            />
                          </div>
                        ) : (
                          <span className="tiny muted">Fermé</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="form-field mt-8">
                <label className="tiny muted">Note spéciale (horaire, livraison, exception)</label>
                <input
                  className="input input-full"
                  type="text"
                  maxLength={180}
                  value={editor.openingHours.note ?? ''}
                  onChange={(e) => setEditor({ ...editor, openingHours: { ...editor.openingHours, note: e.target.value || null } })}
                  placeholder="Ex: Ouvert le samedi jusqu’à 21 h"
                />
              </div>
              <div className="btnrow mt-8">
                <button className="btn sm" type="button" disabled={saving} onClick={() => void saveProfile()}>{saving ? 'Enregistrement…' : 'Enregistrer les horaires'}</button>
              </div>
            </div>
          )}

          {tab === 'media' && (
            <div className="sheet-stack mt-9">
              {/* Mode 1 : Connexion directe YouTube / TikTok / Instagram / Facebook / LinkedIn */}
              <div className="cardbox">
                <b className="tiny block">1. Connecter un compte social (import auto)</b>
                <p className="tiny muted mt-4">Associez YouTube, TikTok, Instagram, Facebook ou LinkedIn pour importer vos médias et infos publiques sur votre vitrine Omni.</p>
                <div className="media-oauth-grid mt-8">
                  {SOCIAL_PROVIDERS.map((provider) => {
                    const label = socialProviderLabel(provider);
                    const info = oauthStatus?.[provider];
                    const busyThis = oauthBusyProvider === provider;
                    return (
                      <div className="nested-card" key={provider}>
                        <div className="inline-row-between">
                          <b>{label}</b>
                          <span className={`status ${info?.connected ? 'ok' : info?.configured ? 'ink' : 'gray'}`}>
                            {info?.connected ? 'Connecté' : info?.configured ? 'Prêt' : 'Lien public'}
                          </span>
                        </div>
                        {info?.configured ? (
                          <div className="btnrow mt-6">
                            {!info.connected ? (
                              <button
                                type="button"
                                className="btn sm"
                                disabled={busyThis}
                                onClick={() => void connectVideoAccount(provider)}
                              >
                                <Link2 size={13} /> {busyThis ? 'Connexion…' : `Connecter ${label}`}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="btn sm"
                                  disabled={busyThis}
                                  onClick={() => void fetchAccountVideos(provider)}
                                >
                                  <RefreshCw size={13} /> {busyThis ? 'Chargement…' : 'Choisir mes médias'}
                                </button>
                                <button
                                  type="button"
                                  className="btn ghost sm btn-auto"
                                  disabled={busyThis}
                                  aria-label={`Déconnecter ${label}`}
                                  onClick={() => void disconnectVideoAccount(provider)}
                                >
                                  <LogOut size={13} />
                                </button>
                              </>
                            )}
                          </div>
                        ) : (
                          <p className="tiny muted mt-4">Connexion directe non activée ici : utilisez l’import par lien ci-dessous.</p>
                        )}
                      </div>
                    );
                  })}
                </div>
                {importedProfile && (
                  <div className="nested-card mt-8">
                    <div className="inline-row-between">
                      <div className="inline-row-gap">
                        {sanitizeExternalUrl(importedProfile.avatarUrl) && (
                          <img className="entity-logo-avatar" src={sanitizeExternalUrl(importedProfile.avatarUrl)!} alt="" />
                        )}
                        <div>
                          <b className="tiny block">{importedProfile.displayName ?? socialProviderLabel(importedProfile.provider)}</b>
                          {importedProfile.bio && <span className="tiny muted">{importedProfile.bio.slice(0, 90)}</span>}
                        </div>
                      </div>
                      <button type="button" className="btn ghost sm btn-auto" onClick={applyImportedProfile}>
                        Préremplir logo / bio
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Mode 2 : Importer via lien public */}
              <div className="cardbox">
                <b className="tiny block">2. Importer depuis une adresse publique</b>
                <p className="tiny muted mt-4">Collez l’adresse d’une chaîne ou playlist YouTube, ou d’une publication TikTok, Instagram, Facebook ou LinkedIn.</p>
                <div className="inline-field-row mt-6">
                  <input
                    className="fld flex-1-fld"
                    type="url"
                    value={channelImportUrl}
                    onChange={(e) => setChannelImportUrl(e.target.value)}
                    placeholder="https://youtube.com/@..., tiktok.com/..., instagram.com/reel/... ou facebook.com/..."
                    aria-label="Adresse publique de chaîne ou publication"
                  />
                  <button
                    type="button"
                    className="btn sm btn-auto"
                    disabled={channelBusy}
                    onClick={() => void handleChannelImport()}
                  >
                    {channelBusy ? 'Analyse…' : 'Importer'}
                  </button>
                </div>
              </div>

              {/* Sélecteur de médias importés (Modes 1 & 2) */}
              {importedVideos.length > 0 && (
                <div className="cardbox">
                  <div className="inline-row-between">
                    <b className="tiny">Médias détectés ({importedVideos.length})</b>
                    <button type="button" className="linkbtn" onClick={() => setImportedVideos([])}>Vider la liste</button>
                  </div>
                  <div className="video-picker-grid mt-8">
                    {importedVideos.map((v) => {
                      const already = editor.media.some((m) => m.url === v.url);
                      return (
                        <div className="video-pick-card" key={`${v.provider}-${v.id}`}>
                          {v.thumbnailUrl && (
                            <img src={v.thumbnailUrl} alt={v.title} className="video-pick-thumb" loading="lazy" />
                          )}
                          <div className="video-pick-body">
                            <span className="status gray">{socialProviderLabel(v.provider)}{v.kind === 'image' ? ' · Photo' : ''}</span>
                            <b className="tiny block mt-4">{v.title}</b>
                            <button
                              type="button"
                              className={already ? 'btn ghost sm mt-6' : 'btn sm mt-6'}
                              disabled={already}
                              onClick={() => addCandidateVideo(v)}
                            >
                              {already ? <><CheckCircle2 size={13} /> Ajouté</> : <><Plus size={13} /> Ajouter à la page</>}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Mode 3 : Ajout manuel photo / vidéo HTTPS */}
              <div className="cardbox">
                <b className="tiny block">3. Ajout manuel photo ou vidéo</b>
                <p className="tiny muted mt-4">Ajoutez une photo produit ou un lien direct (YouTube, Vimeo, TikTok, Instagram, Facebook, LinkedIn) en https://.</p>
                <div className="seg-buttons mt-8">
                  <button type="button" className={mediaKind === 'image' ? 'btn sm' : 'btn ghost sm'} onClick={() => setMediaKind('image')}>
                    <ImagePlus size={13} /> Image
                  </button>
                  <button type="button" className={mediaKind === 'video_embed' ? 'btn sm' : 'btn ghost sm'} onClick={() => setMediaKind('video_embed')}>
                    <Video size={13} /> Vidéo / post intégré
                  </button>
                </div>
                <div className="form-stack mt-8">
                  <input className="input input-full" type="url" value={mediaUrlInput} onChange={(e) => setMediaUrlInput(e.target.value)} placeholder={mediaKind === 'image' ? 'https://.../photo.jpg' : 'https://youtube.com/watch?v=... ou TikTok / Instagram / Facebook / LinkedIn'} />
                  <input className="input input-full" type="text" maxLength={140} value={mediaCaptionInput} onChange={(e) => setMediaCaptionInput(e.target.value)} placeholder="Légende courte (optionnelle)" />
                  <button className="btn ghost sm" type="button" onClick={addMediaItem}><Plus size={13} /> Ajouter à la galerie</button>
                </div>
                {editor.media.length > 0 && (
                  <div className="mt-9">
                    {editor.media.map((m, idx) => (
                      <div className="kv" key={`${m.url}-${idx}`}>
                        <span className="tiny">
                          <b>{m.kind === 'image' ? 'Image' : `Vidéo ${m.provider ?? ''}`}</b> · {m.caption ?? m.url.slice(0, 38)}
                        </span>
                        <button
                          type="button"
                          className="sheet-close"
                          aria-label="Retirer ce média"
                          onClick={() => setEditor({ ...editor, media: editor.media.filter((_, i) => i !== idx) })}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="btnrow mt-8">
                  <button className="btn sm" type="button" disabled={saving} onClick={() => void saveProfile()}>{saving ? 'Enregistrement…' : 'Enregistrer la galerie'}</button>
                </div>
              </div>
            </div>
          )}

          {tab === 'promo' && (
            <div className="cardbox mt-9">
              <div className="editorial-banner">
                <div>
                  <span className="gold-pill-badge">{QR_ROLE_DEFINITIONS.entity.badge}</span>
                  <h3>{QR_ROLE_DEFINITIONS.entity.title}</h3>
                  <p>{QR_ROLE_DEFINITIONS.entity.summary}</p>
                </div>
              </div>
              {qrPayload && (
                <>
                  <div className="entity-qr-wrap">
                    <OmniQr value={qrPayload} size={148} />
                    <span className="entity-qr-caption">QR public : affichez-le en boutique ou sur vos supports.</span>
                  </div>
                  <EntityPromoCard
                    entityName={editor.displayName}
                    archetype={editor.archetype}
                    category={editor.category || null}
                    bio={editor.bio || null}
                    trustLabel={trustLabelOf(activeEntity.trustState)}
                    branchCount={Math.max(entityBranches.length, 1)}
                    offerCount={entityProducts.length}
                    openingHours={editor.openingHours}
                    qrPayload={qrPayload}
                    bestDiscountLabel={bestDiscountLabel}
                  />
                </>
              )}
            </div>
          )}

          {tab === 'preview' && (
            <div className="mt-9">
              <div className="offer-preview-kicker mb-6"><Eye size={13} /> Aperçu public tel que vu par les acheteurs</div>
              <div className="entity-hero-card">
                {sanitizeExternalUrl(editor.coverUrl) && (
                  <img className="entity-cover-img" src={sanitizeExternalUrl(editor.coverUrl)!} alt={`Couverture de ${editor.displayName}`} />
                )}
                <div className="entity-hero-top">
                  <span className={`status ${activeEntity.trustState === 'confirmed' || activeEntity.trustState === 'certified' ? 'ok' : 'gray'}`}>
                    {trustLabelOf(activeEntity.trustState)}
                  </span>
                  <span className="entity-kind-tag">{ENTITY_ARCHETYPE_LABEL[editor.archetype]}</span>
                </div>
                <div className="inline-row-gap">
                  {sanitizeExternalUrl(editor.logoUrl) && (
                    <img className="entity-logo-avatar" src={sanitizeExternalUrl(editor.logoUrl)!} alt="" />
                  )}
                  <div>
                    <h3 className="offer-preview-title">{editor.displayName}</h3>
                    {editor.category && <span className="tiny muted">{editor.category}</span>}
                  </div>
                </div>
                {editor.bio && <p className="tiny">{editor.bio}</p>}
                <div className="kv"><span>Horaires</span><b>{formatOpeningHoursSummary(editor.openingHours)}</b></div>
                {editor.openingHours.note && <p className="tiny muted">{editor.openingHours.note}</p>}
                <div className="kv"><span>Branches / lieux</span><b className="tabular">{Math.max(entityBranches.length, 1)}</b></div>
                {Object.values(editor.socialLinks).some((v) => sanitizeExternalUrl(v)) && (
                  <div className="chips mt-6">
                    {(['website', 'youtube', 'instagram', 'facebook', 'tiktok', 'linkedin'] as const).map((k) => {
                      const safe = sanitizeExternalUrl(editor.socialLinks[k]);
                      if (!safe) return null;
                      return (
                        <a key={k} className="chip" href={safe} target="_blank" rel="noopener noreferrer">
                          <Globe size={12} /> {k === 'website' ? 'Site' : k === 'linkedin' ? 'LinkedIn' : k}
                        </a>
                      );
                    })}
                  </div>
                )}
                <p className="entity-privacy-note">Votre numéro et WhatsApp restent privés jusqu’à une intention d’achat confirmée.</p>
              </div>
              <EntityMediaEmbed items={editor.media} />
              <div className="btnrow mt-8">
                <button className="btn sm" type="button" disabled={saving} onClick={() => void saveProfile()}>{saving ? 'Enregistrement…' : 'Enregistrer les changements'}</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}