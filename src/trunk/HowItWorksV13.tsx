import { GUIDE_MOMENTS, guideLevels, GUIDE_UNCLAIMED_SILENCE } from './how-it-works';

/**
 * GUIDE-1b — le corps « Comment ça marche », rendu UNE fois et réutilisé par les deux
 * surfaces qui montrent le guide (l'accueil à la première fois, la feuille du menu).
 * Le contenu vient de `how-it-works.ts` (source unique) : jamais de texte dupliqué ici.
 */
export function HowItWorksBody() {
  const levels = guideLevels();
  return (
    <div className="guide-stack">
      <div className="guide-card">
        <div className="eyebrow">Le cœur d’Omni en 3 temps</div>
        <div className="guide-moments">
          {GUIDE_MOMENTS.map((moment) => (
            <div className="guide-moment-row" key={moment.order}>
              <span className="guide-num" aria-hidden="true">{moment.order}</span>
              <div className="guide-moment-body">
                <strong>{moment.title}</strong>
                <p>{moment.line}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="guide-card">
        <div className="eyebrow">L’échelle de fiabilité · 0 à 4</div>
        <div className="guide-levels">
          {levels.map((entry) => (
            <div className="guide-level-row" key={entry.level}>
              <div className="guide-level-head">
                <span className={`guide-level-badge${entry.level >= 3 ? ' ok' : ''}`}>{entry.level}</span>
                <strong>{entry.label}</strong>
              </div>
              <p>{entry.hint}</p>
            </div>
          ))}
        </div>
        <p className="guide-note">
          Beaucoup de lieux démarrent au niveau 0 : Omni les situe, puis chacun peut revendiquer et confirmer sa disponibilité réelle.
        </p>
      </div>

      <div className="guide-card guide-card-subtle">
        <div className="eyebrow">Transparence avant tout</div>
        <p className="guide-copy">
          Sur un lieu non revendiqué, Omni n’invente ni {GUIDE_UNCLAIMED_SILENCE.join(', ni ')}. Il affiche ce qui est vrai, puis permet de le revendiquer.
        </p>
      </div>
    </div>
  );
}
