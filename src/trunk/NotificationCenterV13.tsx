import { X } from 'lucide-react';
import { relativeAge } from './transaction-time';
import { notificationLabel, notificationTarget, type NotificationTarget } from './notification-center';
import { Skeleton } from './Skeleton';
import type { NotificationSummary } from './types';

/** MV1 X03 — le centre liste des ÉVÉNEMENTS (pas des messages) : chacun porte sa cible.
 * Tap = marquer vue PUIS ouvrir la cible. Une cible `none` ne rend aucun geste
 * (mieux qu'un lien mort) mais reste lisible : l'événement a eu lieu.
 */
export function NotificationCenterV13({ notifications, state, error, onOpen, onClose }: {
  notifications: NotificationSummary[];
  state: 'idle' | 'loading' | 'error';
  error: string;
  onOpen: (notification: NotificationSummary, target: NotificationTarget) => void;
  onClose: () => void;
}) {
  return (
    <section className="sheet h-mid" data-sheet="notifs" role="region" aria-label="Notifications">
      <div className="handle" />
      <div className="sheet-head">
        <div className="notif-brand">
          <img className="omni-mark" src="/omni-logo-compact.png" alt="" width={28} height={28} />
          <div><div className="eyebrow">Activité · Omni</div><h1>Notifications</h1></div>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
      </div>
      {state === 'idle' && notifications.length > 0 && (() => {
        const unreadCount = notifications.filter((n) => n.seenAt === null).length;
        return (
          <div className="editorial-banner mt-8">
            <div className="editorial-banner-head">
              <span className={unreadCount > 0 ? 'holiday-pill-badge' : 'gold-pill-badge'}>
                {unreadCount > 0 ? `${unreadCount} non lue${unreadCount > 1 ? 's' : ''}` : 'Tout est lu'}
              </span>
              <span className="tiny muted tabular">{notifications.length} événement{notifications.length > 1 ? 's' : ''}</span>
            </div>
          </div>
        );
      })()}
      {state === 'loading' && <Skeleton variant="pitem" count={3} />}
      {state === 'error' && <p className="sub" role="alert">{error || 'Vos notifications ne peuvent pas être chargées pour le moment.'}</p>}
      {state === 'idle' && notifications.length === 0 && (
        <p className="sub">Aucune activité pour le moment. Les réponses, vérifications et tours de transaction apparaîtront ici.</p>
      )}
      {state === 'idle' && notifications.length > 0 && (
        <div className="plist">
          {notifications.map((notification) => (
            <NotificationRow key={notification.id} notification={notification} onOpen={onOpen} />
          ))}
        </div>
      )}
    </section>
  );
}

function NotificationRow({ notification, onOpen }: {
  notification: NotificationSummary;
  onOpen: (notification: NotificationSummary, target: NotificationTarget) => void;
}) {
  // La cible est calculée au rendu depuis les faits, jamais stockée : si le serveur
  // ajoute un type demain, les anciennes lignes restent lisibles sans migration.
  const target = notificationTarget(notification);
  const unread = notification.seenAt === null;
  return (
    <button
      type="button"
      className={`pitem notif-row${unread ? ' unread' : ''}`}
      onClick={() => onOpen(notification, target)}
      aria-label={`${notificationLabel(notification)}${unread ? ', non lue' : ''}`}
    >
      <span className="notif-dot" aria-hidden="true" />
      <span className="notif-copy">
        <b>{notificationLabel(notification)}</b>
        <small>{relativeAge(notification.createdAt)}</small>
      </span>
    </button>
  );
}
