import { ArrowLeft, ShieldCheck } from 'lucide-react';
import type { AppRoute } from './types';

export function LegalView({ onNavigate }: { onNavigate: (route: AppRoute) => void }) {
  return (
    <main className="w-full bg-white min-h-screen">
      <div className="max-w-3xl mx-auto px-6 py-12 space-y-10">
        <button type="button" onClick={() => onNavigate('landing')} className="om-btn om-btn-ghost px-0">
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Retour à l’accueil</span>
        </button>

        <header className="space-y-3 border-b border-[#e4e6e8] pb-8">
          <div className="flex items-center gap-2 text-[#143d30]">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            <span className="om-kicker">Transparence & confiance</span>
          </div>
          <h1 className="om-display text-4xl font-semibold text-[#0b0e0d]">Mentions légales et engagements Omni 2027</h1>
          <p className="text-sm text-[#707880]">Édition Noël · Dernière mise à jour : 25 décembre 2026</p>
        </header>

        <section className="space-y-3">
          <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">1. Disponibilité et vérification</h2>
          <p className="text-[#4e565d] leading-relaxed">
            Omni affiche deux informations distinctes : le niveau de confiance du lieu (Non revendiquée, Non confirmée,
            Confirmée) et la disponibilité réelle d’un produit pour une quantité donnée. Une demande manuelle vise une
            réponse sous 15 minutes et expire automatiquement au-delà sans promesse trompeuse.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">2. Double QR et sécurité des échanges</h2>
          <p className="text-[#4e565d] leading-relaxed">
            Le QR d’Entité permet uniquement d’identifier un point de vente et ses offres publiques. Le QR de Transaction
            (OMN-XXXX) est à usage unique, horodaté et lié à la commande en cours afin de prévenir toute réutilisation
            frauduleuse au comptoir.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">3. Règles sur les emplacements sponsorisés</h2>
          <p className="text-[#4e565d] leading-relaxed">
            Toute mise en avant payante est explicitement étiquetée « Sponsorisé ». Elle n’est jamais affichée dans les
            conversations privées, le tunnel de paiement, la vérification de stock ni les espaces Vendeur Pro.
          </p>
        </section>

        <section className="space-y-3">
          <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">4. Données locales et hors ligne</h2>
          <p className="text-[#4e565d] leading-relaxed">
            Pour fonctionner de façon fiable sur mobile et en mode hors ligne, Omni enregistre localement vos
            préférences d’affichage, votre dernière vue cartographique et les transactions à reprendre. La position GPS
            et la caméra QR ne sont sollicitées qu’à votre demande explicite.
          </p>
        </section>
      </div>
    </main>
  );
}
