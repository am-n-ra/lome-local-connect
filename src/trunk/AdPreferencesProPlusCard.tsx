import { useEffect, useState } from 'react';
import { CheckCircle2, SlidersHorizontal } from 'lucide-react';
import { v25Api, type AdPreference } from './v25-api';

const AD_CATEGORIES = ['Alimentation', 'Tech & Mobile', 'Mode', 'Santé', 'Services', 'Maison'];

export function AdPreferencesProPlusCard() {
  const [pref, setPref] = useState<AdPreference>('standard');
  const [cats, setCats] = useState<string[]>([]);
  const [savedMsg, setSavedMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const res = await v25Api.getAdPreference();
      if (res.ok && res.data) {
        setPref(res.data.adPreference);
        setCats(res.data.adCategories);
      }
    })();
  }, []);

  const save = async (nextPref: AdPreference, nextCats: string[]) => {
    setPref(nextPref);
    setCats(nextCats);
    setBusy(true);
    setSavedMsg('');
    const res = await v25Api.saveAdPreference(nextPref, nextCats);
    setBusy(false);
    if (res.ok) setSavedMsg('Préférence enregistrée.');
  };

  const toggleCat = (cat: string) => {
    const next = cats.includes(cat) ? cats.filter((c) => c !== cat) : [...cats, cat];
    void save(pref, next);
  };

  return (
    <div className="cardbox mt-10">
      <div className="inline-row-between">
        <div>
          <div className="eyebrow">Acheteur Pro+</div>
          <b>Contrôle publicitaire</b>
        </div>
        <SlidersHorizontal size={15} />
      </div>
      <p className="tiny muted mt-4">
        Gratuit et Pro gardent des annonces étiquetées. Pro+ vous laisse choisir : aucune publicité ou uniquement des catégories sélectionnées.
      </p>
      <div className="v25-workspace-pills mt-8">
        <button type="button" disabled={busy} className={`v25-ws-pill${pref === 'zero_ads' ? ' on' : ''}`} onClick={() => void save('zero_ads', cats)}>
          Zéro publicité
        </button>
        <button type="button" disabled={busy} className={`v25-ws-pill${pref === 'targeted_ads' ? ' on' : ''}`} onClick={() => void save('targeted_ads', cats)}>
          Publicités ciblées
        </button>
        <button type="button" disabled={busy} className={`v25-ws-pill${pref === 'standard' ? ' on' : ''}`} onClick={() => void save('standard', cats)}>
          Standard
        </button>
      </div>
      {pref === 'targeted_ads' && (
        <div className="v25-chip-wrap mt-8">
          {AD_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`fchip${cats.includes(cat) ? ' on' : ''}`}
              onClick={() => toggleCat(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      )}
      {savedMsg && <p className="tiny v25-ok-line mt-6"><CheckCircle2 size={12} /> {savedMsg}</p>}
    </div>
  );
}
