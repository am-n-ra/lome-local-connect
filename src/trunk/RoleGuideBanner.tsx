import { useState } from 'react';
import { HelpCircle, X } from 'lucide-react';
import { ROLE_GUIDE_INTRO, roleGuideStorageKey, type GuideRoleId } from './MapSpotlightV13';

function readSeen(role: GuideRoleId): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(roleGuideStorageKey(role)) === '1';
  } catch {
    return false;
  }
}

function writeSeen(role: GuideRoleId): void {
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(roleGuideStorageKey(role), '1');
  } catch {
    /* stockage indisponible */
  }
}

/**
 * First-time contextual guide per role (`buyer`, `seller`, `admin`, `operator`).
 * Multi-role accounts see each role guide the first time they switch into that workspace,
 * and can replay or hide it anytime.
 */
export function RoleGuideBanner({ role }: { role: GuideRoleId }) {
  const [open, setOpen] = useState<boolean>(() => !readSeen(role));
  const guide = ROLE_GUIDE_INTRO[role];

  const dismiss = () => {
    writeSeen(role);
    setOpen(false);
  };

  if (!open) {
    return (
      <div className="role-guide-replay-row mt-6">
        <button
          type="button"
          className="btn ghost sm btn-auto"
          onClick={() => setOpen(true)}
        >
          <HelpCircle size={13} aria-hidden="true" /> Revoir le guide
        </button>
      </div>
    );
  }

  return (
    <aside className="role-guide-banner mt-8" aria-label={guide.title}>
      <div className="role-guide-head">
        <div>
          <div className="eyebrow">Guide rapide</div>
          <strong>{guide.title}</strong>
        </div>
        <button type="button" className="iconbtn" onClick={dismiss} aria-label="Fermer le guide">
          <X size={14} />
        </button>
      </div>
      <p className="tiny muted mt-4">{guide.summary}</p>
      <ul className="role-guide-list mt-6">
        {guide.bullets.map((line) => (
          <li key={line} className="tiny">{line}</li>
        ))}
      </ul>
      <div className="btnrow mt-8">
        <button type="button" className="btn ghost sm" onClick={dismiss}>Passer</button>
        <button type="button" className="btn sm" onClick={dismiss}>Compris</button>
      </div>
    </aside>
  );
}
