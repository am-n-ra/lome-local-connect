import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarClock, Eye, Globe, ImagePlus, Package, Plus, Trash2, Video } from 'lucide-react';
import { getAuthToken } from '../auth';
import { updateSellerEntityProfile } from './api';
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
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const entityProfiles = useMemo<SellerEntityProfile[]>(() => {
    if (!catalogue) return [];
    if (catalogue.entities && catalogue.entities.length > 0) return catalogue.entities;
    // Graceful fallback when older API responses omit `entities`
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
    // Reset editor only when switching entities or initial load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEntity?.id]);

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
      if (!parsed) { setError('Lien vidéo non supporté. Utilisez un lien YouTube, Vimeo, TikTok ou Instagram (https://).'); return; }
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
                    <label className="tiny muted">Logo (URL https://)</label>
                    <input className="input input-full" type="url" value={editor.logoUrl} onChange={(e) => setEditor({ ...editor, logoUrl: e.target.value })} placeholder="https://..." />
                  </div>
                  <div className="form-field">
                    <label className="tiny muted">Couverture (URL https://)</label>
                    <input className="input input-full" type="url" value={editor.coverUrl} onChange={(e) => setEditor({ ...editor, coverUrl: e.target.value })} placeholder="https://..." />
                  </div>
                </div>
                <div className="form-field">
                  <label className="tiny muted">Site &amp; réseaux (optionnels, https://)</label>
                  <div className="form-stack">
                    <input className="input input-full" type="url" value={editor.socialLinks.website ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, website: e.target.value } })} placeholder="Site web (https://...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.instagram ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, instagram: e.target.value } })} placeholder="Instagram (https://instagram.com/...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.facebook ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, facebook: e.target.value } })} placeholder="Facebook (https://facebook.com/...)" />
                    <input className="input input-full" type="url" value={editor.socialLinks.tiktok ?? ''} onChange={(e) => setEditor({ ...editor, socialLinks: { ...editor.socialLinks, tiktok: e.target.value } })} placeholder="TikTok (https://tiktok.com/...)" />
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
                <label className="tiny muted">Note spéciale (fêtes, livraison, exception)</label>
                <input
                  className="input input-full"
                  type="text"
                  maxLength={180}
                  value={editor.openingHours.note ?? ''}
                  onChange={(e) => setEditor({ ...editor, openingHours: { ...editor.openingHours, note: e.target.value || null } })}
                  placeholder="Ex: Ouvert le 24 déc. jusqu’à 21 h"
                />
              </div>
              <div className="btnrow mt-8">
                <button className="btn sm" type="button" disabled={saving} onClick={() => void saveProfile()}>{saving ? 'Enregistrement…' : 'Enregistrer les horaires'}</button>
              </div>
            </div>
          )}

          {tab === 'media' && (
            <div className="cardbox mt-9">
              <b className="tiny block">Galerie photos &amp; vidéos intégrées</b>
              <p className="tiny muted mt-4">Intégrez des images ou des vidéos (YouTube, Vimeo, TikTok, Instagram) en https:// sécurisé. Elles s’affichent sur votre fiche publique.</p>
              <div className="seg-buttons mt-8">
                <button type="button" className={mediaKind === 'image' ? 'btn sm' : 'btn ghost sm'} onClick={() => setMediaKind('image')}>
                  <ImagePlus size={13} /> Image
                </button>
                <button type="button" className={mediaKind === 'video_embed' ? 'btn sm' : 'btn ghost sm'} onClick={() => setMediaKind('video_embed')}>
                  <Video size={13} /> Vidéo intégrée
                </button>
              </div>
              <div className="form-stack mt-8">
                <input className="input input-full" type="url" value={mediaUrlInput} onChange={(e) => setMediaUrlInput(e.target.value)} placeholder={mediaKind === 'image' ? 'https://.../photo.jpg' : 'https://youtube.com/watch?v=... ou TikTok / Instagram'} />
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
          )}

          {tab === 'promo' && (
            <div className="cardbox mt-9">
              <div className="editorial-banner holiday">
                <div>
                  <span className="holiday-pill-badge">{QR_ROLE_DEFINITIONS.entity.badge}</span>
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
                    {(['website', 'instagram', 'facebook', 'tiktok'] as const).map((k) => {
                      const safe = sanitizeExternalUrl(editor.socialLinks[k]);
                      if (!safe) return null;
                      return (
                        <a key={k} className="chip" href={safe} target="_blank" rel="noopener noreferrer">
                          <Globe size={12} /> {k === 'website' ? 'Site' : k}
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