import { Sparkles, Snowflake } from 'lucide-react';
import type { AppRoute, FestiveLevel } from './types';

interface Props {
  route: AppRoute;
  festiveLevel: FestiveLevel;
  onNavigate: (route: AppRoute) => void;
  onCycleFestive: () => void;
}

export function OmniTopBar({ route, festiveLevel, onNavigate, onCycleFestive }: Props) {
  return (
    <header className="om-topbar">
      <div className="om-topbar-inner">
        <button type="button" onClick={() => onNavigate('landing')} className="om-wordmark" aria-label="Accueil Omni 2027">
          <img src="/omni-logo-compact.png" alt="" className="w-7 h-7 rounded-md shrink-0" />
          <span>Omni</span>
        </button>

        <nav className="om-navlinks" aria-label="Navigation principale">
          <button
            type="button"
            className="om-navlink"
            aria-current={route === 'landing' ? 'page' : undefined}
            onClick={() => onNavigate('landing')}
          >
            Accueil
          </button>
          <button
            type="button"
            className="om-navlink"
            aria-current={route === 'app' ? 'page' : undefined}
            onClick={() => onNavigate('app')}
          >
            Carte
          </button>
          <button
            type="button"
            className="om-navlink"
            aria-current={route === 'seller' ? 'page' : undefined}
            onClick={() => onNavigate('seller')}
          >
            Vendeurs
          </button>
          <button
            type="button"
            className="om-navlink"
            aria-current={route === 'download' ? 'page' : undefined}
            onClick={() => onNavigate('download')}
          >
            Télécharger
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCycleFestive}
            className="om-btn om-btn-ghost min-h-[40px] px-3"
            title={`Ambiance Noël : ${festiveLevel === 'full' ? 'Festive' : festiveLevel === 'subtle' ? 'Subtile' : 'Désactivée'}`}
            aria-label="Changer l'ambiance de Noël"
          >
            {festiveLevel === 'off' ? (
              <Sparkles className="w-4 h-4 text-[#707880]" aria-hidden="true" />
            ) : (
              <Snowflake className={`w-4 h-4 ${festiveLevel === 'full' ? 'text-[#b91c1c]' : 'text-[#143d30]'}`} aria-hidden="true" />
            )}
          </button>
          <button type="button" onClick={() => onNavigate('app')} className="om-btn om-btn-primary">
            Ouvrir la carte
          </button>
        </div>
      </div>
    </header>
  );
}
