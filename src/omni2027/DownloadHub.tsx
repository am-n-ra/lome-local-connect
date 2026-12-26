import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import {
  detectInstallPlatform,
  installStateFor,
  installStepsFor,
  isStandalone,
} from '../trunk/pwa-install';
import type { AppRoute } from './types';
import mobileShowcaseImg from '../assets/images/omni_mobile_clean_showcase_1798232434679.jpg';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface Props {
  onNavigate: (route: AppRoute) => void;
  onNotify: (msg: string) => void;
}

const APK_DOWNLOAD_URL =
  'https://github.com/am-n-ra/lome-local-connect/releases/download/android-1.0.2/omni-1.0.2.apk';
const APK_SHA256 = '595A2981B62DF7F523DCEE300E50F0646021B26E6D182C1EDF383139F5E940CD';

export function DownloadHub({ onNavigate, onNotify }: Props) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  const platform = detectInstallPlatform(typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const standalone = isStandalone(
    typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches,
    typeof navigator !== 'undefined' ? (navigator as unknown as { standalone?: boolean }).standalone : false,
  );
  const state = installStateFor(platform, standalone || installed, Boolean(deferredPrompt));
  const steps = installStepsFor(platform);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
      onNotify('Omni 2027 est maintenant installé sur votre appareil.');
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [onNotify]);

  const handleInstallPwa = async () => {
    if (!deferredPrompt) {
      onNotify('Suivez le guide ci-dessous pour ajouter Omni à votre écran d’accueil.');
      return;
    }
    await deferredPrompt.prompt();
    const res = await deferredPrompt.userChoice;
    if (res.outcome === 'accepted') {
      setInstalled(true);
      setDeferredPrompt(null);
    }
  };

  return (
    <main className="w-full bg-white min-h-screen">
      <div className="max-w-[1280px] mx-auto px-5 sm:px-8 py-10 lg:py-16 space-y-14">
        <button type="button" onClick={() => onNavigate('landing')} className="om-btn om-btn-ghost px-0">
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Retour à l’accueil</span>
        </button>

        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-5">
            <p className="om-kicker om-kicker-ruby">Centre de téléchargement · Omni 2027.1</p>
            <h1 className="om-display text-4xl sm:text-5xl font-semibold text-[#0b0e0d]">
              Omni sur votre téléphone, dès aujourd’hui.
            </h1>
            <p className="text-[#4e565d] leading-relaxed text-[1.02rem]">
              Installez immédiatement la version autonome hors ligne, ou préparez le paquet Android APK pensé pour la
              diffusion directe puis les stores publics.
            </p>
            <div className="om-meta-line">
              <span className="om-mono text-[#0b0e0d] font-semibold">v2027.1-noel</span>
              <span aria-hidden="true">·</span>
              <span>Android 9+ & iOS Safari</span>
              <span aria-hidden="true">·</span>
              <span>Mode hors ligne inclus</span>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              {state === 'installed' ? (
                <div className="inline-flex items-center gap-2 text-[#143d30] font-semibold">
                  <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                  <span>Application déjà installée sur cet appareil</span>
                </div>
              ) : (
                <button type="button" onClick={() => void handleInstallPwa()} className="om-btn om-btn-primary">
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>{deferredPrompt ? 'Installer maintenant' : 'Installer sur l’écran d’accueil'}</span>
                </button>
              )}
              <button type="button" onClick={() => onNavigate('app')} className="om-btn om-btn-outline">
                <span>Ouvrir la version web</span>
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-[28px] overflow-hidden border border-[#e4e6e8]">
            <img
              src={mobileShowcaseImg}
              alt="Application mobile Omni 2027 sur smartphone"
              className="w-full aspect-[16/10] object-cover block"
            />
          </div>
        </section>

        {/* Guide d'installation immédiate */}
        <section className="space-y-6">
          <div className="space-y-2">
            <p className="om-kicker">Installation immédiate</p>
            <h2 className="om-display text-3xl font-semibold text-[#0b0e0d]">
              {platform === 'ios-safari' ? 'Ajouter Omni sur iPhone ou iPad' : platform === 'android' ? 'Ajouter Omni sur Android' : 'Installer Omni sur votre appareil'}
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {steps.map((step, i) => (
              <div key={step.title} className="om-card p-5 space-y-3">
                <span className="om-mono text-xs font-bold text-[#b8860b]">0{i + 1}</span>
                <h3 className="font-semibold text-[#0b0e0d]">{step.title}</h3>
                <p className="text-sm text-[#4e565d] leading-relaxed">{step.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Paquet APK & feuille de route stores */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="om-card p-7 space-y-5 bg-[#0b0e0d] text-white border-[#0b0e0d]">
            <div className="flex items-center gap-2 text-[#d4a62a]">
              <Smartphone className="w-5 h-5" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-widest">Paquet Android APK</span>
            </div>
            <h3 className="om-display text-2xl font-semibold text-white">Distribution directe signée</h3>
            <p className="text-sm text-white/75 leading-relaxed">
              L’APK Android 1.0.2 est signé avec la clé de production SparkaFrika. Téléchargez-le directement
              depuis cette carte, vérifiez l’empreinte SHA-256 ci-dessous, puis autorisez l’installation depuis
              le navigateur sur votre téléphone.
            </p>
            <div className="pt-3 border-t border-white/15 space-y-2 text-xs text-white/70">
              <div className="flex justify-between">
                <span>Canal</span>
                <span className="om-mono text-white">Omni 1.0.2 · Android</span>
              </div>
              <div className="flex justify-between">
                <span>Permissions</span>
                <span className="text-white">Position, Caméra QR</span>
              </div>
              <div className="flex justify-between">
                <span>Statut du binaire APK</span>
                <span className="text-white font-semibold">APK signé · v1.0.2 disponible</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="shrink-0">SHA-256</span>
                <span className="om-mono text-white break-all text-right">{APK_SHA256}</span>
              </div>
            </div>
            <a
              href={APK_DOWNLOAD_URL}
              className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-3 text-sm font-bold text-[#0b0e0d] transition-colors hover:bg-[#d4a62a]"
            >
              <Download className="w-5 h-5" aria-hidden="true" />
              Télécharger l’APK Omni 1.0.2
            </a>
          </div>

          <div className="om-card p-7 space-y-5">
            <div className="flex items-center gap-2 text-[#143d30]">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-widest">Feuille de route Stores</span>
            </div>
            <h3 className="om-display text-2xl font-semibold text-[#0b0e0d]">Déploiement progressif</h3>
            <ol className="space-y-4">
              {[
                { step: 'Phase 1', title: 'PWA hors ligne & APK direct', note: 'Accessible immédiatement sans compte store.' },
                { step: 'Phase 2', title: 'Stores Android gratuits', note: 'Distribution ouverte (Uptodown, APKPure) pour élargir les tests terrain.' },
                { step: 'Phase 3', title: 'Google Play & Apple App Store', note: 'Publication officielle avec notifications push natives et signature magasin.' },
              ].map((row) => (
                <li key={row.step} className="flex items-start gap-4 pb-3 border-b border-[#e4e6e8] last:border-0 last:pb-0">
                  <span className="om-mono text-xs font-bold text-[#143d30] pt-1 shrink-0">{row.step}</span>
                  <div>
                    <p className="font-semibold text-[#0b0e0d] text-sm">{row.title}</p>
                    <p className="text-xs text-[#4e565d] mt-0.5">{row.note}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="text-xs text-[#707880] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#b8860b]" aria-hidden="true" />
              <span>Un seul code source alimente le web, la PWA, l’APK et les stores.</span>
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
