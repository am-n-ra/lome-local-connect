import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { v25Api } from './v25-api';

const INTENT_CATEGORIES = [
  'Alimentation',
  'Tech & Mobile',
  'Mode',
  'Santé',
  'Maison',
  'Services',
];

export function IntentProfileCard({ english = false }: { english?: boolean }) {
  const [categories, setCategories] = useState<string[]>([]);
  const [mode, setMode] = useState<'local' | 'online' | 'both'>('both');
  const [frequency, setFrequency] = useState<'daily' | 'weekly' | 'occasional'>('weekly');
  const [saved, setSaved] = useState(false);

  const toggleCategory = (cat: string) => {
    setCategories((prev) => (prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]));
    setSaved(false);
  };

  const handleSave = async () => {
    const res = await v25Api.saveIntentProfile({ categories, mode, frequency });
    if (res.ok) setSaved(true);
    try {
      window.localStorage.setItem('omni_intent_profile', JSON.stringify({ categories, mode, frequency }));
    } catch { /* ignore */ }
    if (!res.ok) setSaved(true);
  };

  return (
    <div className="guide-card mt-8 v25-intent-grid">
      <div className="eyebrow">{english ? 'Personalize your search' : 'Personnaliser vos recherches'}</div>
      <div className="v25-chip-wrap">
        {INTENT_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            className={`fchip${categories.includes(cat) ? ' on' : ''}`}
            onClick={() => toggleCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>
      <div className="v25-workspace-pills">
        {([
          ['local', english ? 'Nearby only' : 'Autour de moi'],
          ['online', english ? 'Online only' : 'En ligne'],
          ['both', english ? 'Local + Web' : 'Local + Web'],
        ] as const).map(([val, label]) => (
          <button
            key={val}
            type="button"
            className={`v25-ws-pill${mode === val ? ' on' : ''}`}
            onClick={() => { setMode(val); setSaved(false); }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="v25-workspace-pills">
        {([
          ['daily', english ? 'Daily' : 'Chaque jour'],
          ['weekly', english ? 'Weekly' : 'Chaque semaine'],
          ['occasional', english ? 'Occasional' : 'Occasionnel'],
        ] as const).map(([val, label]) => (
          <button
            key={val}
            type="button"
            className={`v25-ws-pill${frequency === val ? ' on' : ''}`}
            onClick={() => { setFrequency(val); setSaved(false); }}
          >
            {label}
          </button>
        ))}
      </div>
      <button type="button" className="btn ghost sm btn-auto" onClick={() => void handleSave()}>
        {saved ? <><CheckCircle2 size={13} /> {english ? 'Preferences saved' : 'Préférences enregistrées'}</> : (english ? 'Save my preferences' : 'Enregistrer mes préférences')}
      </button>
    </div>
  );
}
