import { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Globe,
  Play,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  TreePine,
} from 'lucide-react';
import { OmniChristmasCanvas } from './OmniChristmasCanvas';
import type { AppRoute, ChristmasScenePreset, FestiveLevel } from './types';
import mobileShowcaseImg from '../assets/images/omni_mobile_clean_showcase_1798232434679.jpg';

interface Props {
  festiveLevel: FestiveLevel;
  publicCount: number | null;
  onNavigate: (route: AppRoute) => void;
  onReplayIntro: () => void;
  onChangeFestive: (level: FestiveLevel) => void;
}

const PRESETS: Array<{ id: ChristmasScenePreset; label: string; icon: typeof Globe }> = [
  { id: 'globe', label: 'Globe & Lomé', icon: Globe },
  { id: 'christmas_hub', label: 'Scène de Noël', icon: TreePine },
  { id: 'dual_qr', label: 'Double QR', icon: QrCode },
];

export function OmniLanding({ festiveLevel, publicCount, onNavigate, onReplayIntro, onChangeFestive }: Props) {
  const [preset, setPreset] = useState<ChristmasScenePreset>('globe');
  const [videoLang, setVideoLang] = useState<'fr' | 'en'>('fr');
  const [activeVideo, setActiveVideo] = useState<'full' | 'teaser'>('full');

  return (
    <main className="w-full bg-white text-[#0f1312]">
      {/* ── HERO CINÉMATIQUE 3D ───────────────────────────────────────────── */}
      <section className="max-w-[1440px] mx-auto px-5 sm:px-6 lg:px-8 pt-6 pb-16 lg:pt-10 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          <div className="lg:col-span-5 space-y-6 om-enter">
            <div className="om-meta-line">
              <span className="om-kicker om-kicker-ruby">25 décembre · Noël</span>
              <span aria-hidden="true">·</span>
              <span className="om-kicker">Cap 2027</span>
            </div>

            <h1 className="om-display text-4xl sm:text-5xl xl:text-[3.7rem] font-semibold text-[#0b0e0d]">
              Omni, votre regard sur les offres disponibles.
            </h1>

            <p className="text-[1.03rem] leading-relaxed text-[#4e565d] max-w-lg">
              Découvrez ce qui est disponible près de vous, vérifiez la quantité réelle, commandez en retrait ou en livraison et profitez des remises de fin d’année grâce au code Omni.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button type="button" onClick={() => onNavigate('app')} className="om-btn om-btn-primary">
                <span>Explorer la carte</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => onNavigate('download')} className="om-btn om-btn-outline">
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Télécharger l’APK</span>
              </button>
            </div>

            <div className="om-meta-line pt-3 border-t border-[#e4e6e8]">
              <span>
                <strong className="om-num text-[#0b0e0d]">
                  {publicCount && publicCount > 50 ? `${publicCount.toLocaleString('fr-FR')} lieux` : 'Prêt pour 16 000+ lieux'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>Réponse garantie 15 min</span>
              <span aria-hidden="true">·</span>
              <span>Double QR</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#707880] mr-1">Noël</span>
              {(['off', 'subtle', 'full'] as FestiveLevel[]).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  className="om-chip"
                  aria-pressed={festiveLevel === lvl}
                  onClick={() => onChangeFestive(lvl)}
                >
                  {lvl === 'off' ? 'Sobre' : lvl === 'subtle' ? 'Subtil' : 'Festif'}
                </button>
              ))}
              <button type="button" onClick={onReplayIntro} className="om-btn om-btn-ghost min-h-[36px] text-xs px-3">
                Revoir l’intro
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col gap-3">
            <div className="relative w-full aspect-[4/3] sm:aspect-[16/11] rounded-[28px] border border-[#e4e6e8] bg-white overflow-hidden">
              <OmniChristmasCanvas preset={preset} festiveLevel={festiveLevel} />
            </div>

            {/* Compact bottom control bar outside WebGL canvas (no blur over 3D) */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Changer de scène 3D">
                {PRESETS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="om-chip"
                      aria-pressed={preset === item.id}
                      onClick={() => setPreset(item.id)}
                    >
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
              <span className="text-xs text-[#707880]">Glissez pour explorer en 3D</span>
            </div>
          </div>
        </div>
      </section>

      {/* ── DÉMOS VIDÉO INTÉGRÉES ─────────────────────────────────────────── */}
      <section className="w-full bg-[#f7f7f5] border-y border-[#e4e6e8]">
        <div className="om-section">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 mb-10">
            <div className="space-y-3 max-w-2xl">
              <p className="om-kicker">Démonstration</p>
              <h2 className="om-display text-3xl sm:text-4xl font-semibold text-[#0b0e0d]">
                Tout le parcours Omni en images.
              </h2>
              <p className="text-[#4e565d] leading-relaxed">
                De la recherche locale à la remise validée par QR unique, découvrez comment acheteurs et vendeurs
                gagnent du temps au comptoir.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Choisir la vidéo">
              <button
                type="button"
                className="om-chip"
                aria-pressed={activeVideo === 'full'}
                onClick={() => setActiveVideo('full')}
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{videoLang === 'en' ? 'Full demo (35s)' : 'Présentation (35s)'}</span>
              </button>
              <button
                type="button"
                className="om-chip"
                aria-pressed={activeVideo === 'teaser'}
                onClick={() => setActiveVideo('teaser')}
              >
                <span>{videoLang === 'en' ? 'Mini-film (15s)' : 'Mini-film (15s)'}</span>
              </button>
              <button
                type="button"
                className="om-chip"
                aria-pressed={videoLang === 'fr'}
                onClick={() => setVideoLang('fr')}
              >
                <span>FR</span>
              </button>
              <button
                type="button"
                className="om-chip"
                aria-pressed={videoLang === 'en'}
                onClick={() => setVideoLang('en')}
              >
                <span>EN</span>
              </button>
            </div>
          </div>

          <div className="rounded-[24px] overflow-hidden border border-[#e4e6e8] bg-[#0b0e0d]">
            {activeVideo === 'full' ? (
              <video
                key={`full-${videoLang}`}
                src={videoLang === 'en' ? '/demo/omni-demo-35s-en.mp4?v=20261226-ai2' : '/demo/omni-demo-35s.mp4?v=20261226-ai2'}
                poster={videoLang === 'en' ? '/demo/omni-demo-poster-en.jpg?v=20261226-ai2' : '/demo/omni-demo-poster.jpg?v=20261226-ai2'}
                controls
                playsInline
                preload="metadata"
                className="w-full aspect-video object-cover block"
              >
                <track
                  kind="captions"
                  src={videoLang === 'en' ? '/demo/omni-demo-35s.en.vtt?v=20261226-ai2' : '/demo/omni-demo-35s.fr.vtt?v=20261226-ai2'}
                  srcLang={videoLang}
                  label={videoLang === 'en' ? 'English' : 'Français'}
                />
              </video>
            ) : (
              <video
                key={`teaser-${videoLang}`}
                src={videoLang === 'en' ? '/demo/omni-teaser-15s-en.mp4?v=20261226-ai2' : '/demo/omni-teaser-15s.mp4?v=20261226-ai2'}
                poster={videoLang === 'en' ? '/demo/omni-teaser-poster-en.jpg?v=20261226-ai2' : '/demo/omni-teaser-poster.jpg?v=20261226-ai2'}
                controls
                playsInline
                preload="metadata"
                className="w-full aspect-video object-cover block"
              >
                <track
                  kind="captions"
                  src={videoLang === 'en' ? '/demo/omni-teaser-15s.en.vtt?v=20261226-ai2' : '/demo/omni-teaser-15s.fr.vtt?v=20261226-ai2'}
                  srcLang={videoLang}
                  label={videoLang === 'en' ? 'English' : 'Français'}
                />
              </video>
            )}
          </div>
        </div>
      </section>

      {/* ── LES 3 PILIERS OMNI 2027 ───────────────────────────────────────── */}
      <section className="om-section">
        <div className="max-w-2xl space-y-3 mb-12">
          <p className="om-kicker">Architecture produit</p>
          <h2 className="om-display text-3xl sm:text-4xl font-semibold text-[#0b0e0d]">
            Une promesse simple, vérifiable sur le terrain.
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <article className="space-y-4 pt-5 border-t border-[#0b0e0d]">
            <Clock className="w-5 h-5 text-[#143d30]" aria-hidden="true" />
            <h3 className="om-display text-2xl font-semibold text-[#0b0e0d]">Quantité réelle, pas approximative</h3>
            <p className="text-[#4e565d] leading-relaxed text-[0.96rem]">
              Une réponse vieille de deux heures ne prouve plus rien. Demandez à l’unité ou en lot : le vendeur confirme
              la quantité exacte sous 15 minutes. Les comptes Pro accueilleront bientôt la vérification automatisée par IA.
            </p>
          </article>

          <article className="space-y-4 pt-5 border-t border-[#0b0e0d]">
            <QrCode className="w-5 h-5 text-[#b91c1c]" aria-hidden="true" />
            <h3 className="om-display text-2xl font-semibold text-[#0b0e0d]">Double QR à rôle clair</h3>
            <p className="text-[#4e565d] leading-relaxed text-[0.96rem]">
              Le <strong>QR d’Entité</strong> identifie la vitrine physique et ouvre ses offres. Le{' '}
              <strong>QR de Transaction</strong> (<span className="om-mono text-sm">OMN-XXXX</span>) sécurise le
              paiement, la remise au comptoir et la preuve d’achat.
            </p>
          </article>

          <article className="space-y-4 pt-5 border-t border-[#0b0e0d]">
            <RefreshCw className="w-5 h-5 text-[#b8860b]" aria-hidden="true" />
            <h3 className="om-display text-2xl font-semibold text-[#0b0e0d]">Reprise sans annulation</h3>
            <p className="text-[#4e565d] leading-relaxed text-[0.96rem]">
              Réseau coupé ou téléphone éteint au marché : aucune transaction en cours n’est perdue. Elle reste
              épinglée dans votre onglet Activité pour reprendre exactement là où vous vous êtes arrêté.
            </p>
          </article>
        </div>
      </section>

      {/* ── MODÈLE ÉCONOMIQUE TRANSPARENT ─────────────────────────────────── */}
      <section className="w-full bg-[#0b0e0d] text-white">
        <div className="om-section">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div className="space-y-3 max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#d4a62a]">Modèle économique clair</p>
              <h2 className="om-display text-3xl sm:text-4xl font-semibold text-white">
                Tout le monde s’y retrouve au comptoir.
              </h2>
            </div>
            <button type="button" onClick={() => onNavigate('seller')} className="om-btn bg-white text-[#0b0e0d] hover:bg-[#eef5f2]">
              <Store className="w-4 h-4" aria-hidden="true" />
              <span>Ouvrir l’espace vendeur</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              {
                title: 'Avantages au comptoir',
                metric: 'Code Omni',
                desc: 'Chaque vendeur fixe librement l’avantage réservé à votre commande tracée, en retrait ou en livraison.',
              },
              {
                title: 'Vérifications en lot',
                metric: 'Packs FCFA',
                desc: 'Besoin de comparer plusieurs vendeurs vite ? Interrogez en une fois sans enchaîner les appels.',
              },
              {
                title: 'Vendeur Pro annuel',
                metric: 'Prêt IA',
                desc: 'Multi-points de vente, analyses de ventes QR et synchronisation automatique des stocks dès son activation.',
              },
              {
                title: 'Publicité maîtrisée',
                metric: 'Sponsorisé',
                desc: 'Annonces ciblées et étiquetées. Zéro pub au paiement, ni en chat, et contrôle total avec Acheteur Pro+.',
              },
            ].map((item) => (
              <div key={item.title} className="pt-5 border-t border-white/20 space-y-3">
                <p className="om-mono text-sm font-semibold text-[#d4a62a]">{item.metric}</p>
                <h3 className="text-lg font-semibold text-white">{item.title}</h3>
                <p className="text-sm text-white/75 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── APPLICATION MOBILE APK & STORES ───────────────────────────────── */}
      <section className="om-section">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 rounded-[28px] overflow-hidden border border-[#e4e6e8] bg-[#f7f7f5]">
            <img
              src={mobileShowcaseImg}
              alt="Omni 2027 sur smartphone avec carte obsidienne et carte QR or"
              className="w-full h-full object-cover aspect-[16/10] block"
            />
          </div>
          <div className="lg:col-span-6 space-y-5">
            <p className="om-kicker">Distribution mobile</p>
            <h2 className="om-display text-3xl sm:text-4xl font-semibold text-[#0b0e0d]">
              Conçue pour la poche. Prête pour l’APK et les stores.
            </h2>
            <p className="text-[#4e565d] leading-relaxed">
              Installez Omni dès aujourd’hui en mode application autonome hors ligne. Notre page dédiée centralise
              l’APK Android, le guide iOS et le calendrier vers les stores gratuits, Google Play et l’App Store.
            </p>
            <ul className="space-y-2.5 text-sm text-[#0f1312]">
              <li className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#143d30] shrink-0" aria-hidden="true" />
                <span>Mode hors ligne pour consulter vos commandes et lieux récents</span>
              </li>
              <li className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#143d30] shrink-0" aria-hidden="true" />
                <span>Clustering haute échelle prêt pour plus de 16 000 points</span>
              </li>
              <li className="flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-[#b8860b] shrink-0" aria-hidden="true" />
                <span>Navigation pensée pour une main et zones tactiles confortables</span>
              </li>
            </ul>
            <div className="flex flex-wrap gap-3 pt-2">
              <button type="button" onClick={() => onNavigate('download')} className="om-btn om-btn-pine">
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Page de téléchargement</span>
              </button>
              <button type="button" onClick={() => onNavigate('admin')} className="om-btn om-btn-outline">
                Console terrain
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ── FOOTER ────────────────────────────────────────────────────────── */}
      <footer className="border-t border-[#e4e6e8] bg-[#f7f7f5]">
        <div className="max-w-[1440px] mx-auto px-6 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-1">
            <div className="om-wordmark">
              <img src="/omni-logo-compact.png" alt="" className="w-6 h-6 rounded-md" />
              <span>Omni 2027</span>
            </div>
            <p className="text-xs text-[#707880]">25 décembre 2026 · Lomé & déploiement progressif</p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-sm text-[#4e565d]">
            <button type="button" onClick={() => onNavigate('app')} className="hover:text-[#0b0e0d]">Carte</button>
            <button type="button" onClick={() => onNavigate('seller')} className="hover:text-[#0b0e0d]">Vendeurs</button>
            <button type="button" onClick={() => onNavigate('download')} className="hover:text-[#0b0e0d]">Télécharger l’APK</button>
            <button type="button" onClick={() => onNavigate('admin')} className="hover:text-[#0b0e0d]">Équipe terrain</button>
            <button type="button" onClick={() => onNavigate('legal')} className="hover:text-[#0b0e0d]">Mentions légales</button>
          </div>
        </div>
      </footer>
    </main>
  );
}
