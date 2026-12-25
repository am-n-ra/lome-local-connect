import { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { OmniChristmasCanvas } from './OmniChristmasCanvas';
import type { FestiveLevel } from './types';

interface Props {
  festiveLevel: FestiveLevel;
  onFinish: () => void;
}

export function IntroReveal({ festiveLevel, onFinish }: Props) {
  useEffect(() => {
    const timer = window.setTimeout(onFinish, 3000);
    return () => window.clearTimeout(timer);
  }, [onFinish]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-between bg-white px-6 py-8"
      role="dialog"
      aria-label="Ouverture cinématique Omni 2027 Édition Noël"
    >
      <div className="flex items-center justify-between max-w-6xl mx-auto w-full">
        <span className="om-wordmark">
          <img src="/omni-logo-compact.png" alt="Omni" className="w-7 h-7 rounded-md" />
          <span>Omni</span>
        </span>
        <button type="button" onClick={onFinish} className="om-btn om-btn-outline">
          <span>Passer l’intro</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="relative flex-1 min-h-0 max-w-4xl mx-auto w-full my-4 rounded-3xl overflow-hidden bg-white">
        <OmniChristmasCanvas preset="christmas_hub" festiveLevel={festiveLevel} />
      </div>

      <div className="max-w-xl mx-auto w-full text-center space-y-4">
        <p className="om-kicker om-kicker-ruby">25 décembre · Édition Noël vers 2027</p>
        <h1 className="om-display text-3xl sm:text-4xl font-semibold text-[#0b0e0d]">
          Voir vraiment ce qui existe près de vous.
        </h1>
        <div className="w-full h-[2px] bg-[#e4e6e8] overflow-hidden rounded-full">
          <div className="om-intro-bar h-full w-full bg-[#143d30]" />
        </div>
      </div>
    </div>
  );
}
