import { getStoredOrDetectedLocale, sanitizePlainText, type AppLocale } from './i18n';

export type ApiErrorInput = {
  code?: string | null;
  message?: string | null;
} | null | undefined;

type ErrorCatalogEntry = {
  fr: string;
  en: string;
};

const CODE_MESSAGES: Record<string, ErrorCatalogEntry> = {
  AUTH_REQUIRED: {
    fr: 'Connectez-vous pour effectuer cette action.',
    en: 'Please sign in to perform this action.',
  },
  FORBIDDEN: {
    fr: 'Vous n’avez pas l’autorisation pour cette action.',
    en: 'You do not have permission for this action.',
  },
  FORBIDDEN_OR_PRO_REQUIRED: {
    fr: 'Cette automatisation est réservée aux entités Pro actives.',
    en: 'This automation is available for active Pro entities.',
  },
  INSUFFICIENT_CREDITS: {
    fr: 'Crédits insuffisants pour lancer cette action.',
    en: 'Insufficient credits to complete this action.',
  },
  SLOT_REQUIRED: {
    fr: 'Ajoutez un emplacement supplémentaire avant de créer un nouveau lieu.',
    en: 'Add an extra slot before creating a new location.',
  },
  EVIDENCE_STORAGE_UNAVAILABLE: {
    fr: 'Le dépôt de justificatifs est momentanément indisponible. Réessayez plus tard.',
    en: 'Document upload is temporarily unavailable. Please try again later.',
  },
  EVIDENCE_NOT_FOUND: {
    fr: 'Le justificatif demandé est introuvable.',
    en: 'The requested verification document was not found.',
  },
  POLICY_REJECTED: {
    fr: 'Cette action ne respecte pas les règles actuelles de publication ou de vérification.',
    en: 'This action does not meet the current publishing or verification rules.',
  },
  SCHEMA_UPGRADE_REQUIRED: {
    fr: 'La mise à jour de base de données pour les fiches vitrine (migration 076) n’est pas encore activée. Vos offres restent accessibles.',
    en: 'The database update for digital showcase profiles (migration 076) is not enabled yet. Your offers remain accessible.',
  },
  INTERNAL_RECOVERABLE: {
    fr: 'Service momentanément indisponible. Réessayez dans un instant.',
    en: 'Service temporarily unavailable. Please try again in a moment.',
  },
  HTTP_400: {
    fr: 'Certaines informations saisies sont incomplètes ou invalides.',
    en: 'Some entered details are incomplete or invalid.',
  },
  HTTP_401: {
    fr: 'Votre session a expiré. Reconnectez-vous.',
    en: 'Your session expired. Please sign in again.',
  },
  HTTP_403: {
    fr: 'Accès refusé pour cette action.',
    en: 'Access denied for this action.',
  },
  HTTP_404: {
    fr: 'Élément introuvable.',
    en: 'Item not found.',
  },
  HTTP_409: {
    fr: 'Action refusée en raison de l’état actuel de l’élément.',
    en: 'Action declined due to the current state of this item.',
  },
  HTTP_500: {
    fr: 'Erreur serveur temporaire. Réessayez dans un instant.',
    en: 'Temporary server error. Please try again shortly.',
  },
};

/** Pattern matches for legacy raw English backend validation strings. */
const MESSAGE_PATTERNS: ReadonlyArray<{ pattern: RegExp; msg: ErrorCatalogEntry }> = [
  {
    pattern: /valid facility, product, price, currency, mandatory reduction/i,
    msg: {
      fr: 'Vérifiez les champs de l’offre : lieu, nom, prix supérieur à 0, devise et remise entre 1 % et 100 % (100 % = don gratuit).',
      en: 'Check your offer details: location, name, price above 0, currency, and discount from 1% to 100% (100% = free donation).',
    },
  },
  {
    pattern: /valid facility name, type, coordinates/i,
    msg: {
      fr: 'Vérifiez le nom, le type de lieu et les coordonnées (ou le rayon pour un vendeur mobile).',
      en: 'Check the name, location type, and coordinates (or discovery radius for a mobile seller).',
    },
  },
  {
    pattern: /valid owner kind/i,
    msg: {
      fr: 'Choisissez si vous vendez en tant que particulier ou organisation.',
      en: 'Choose whether you sell as an individual or organization.',
    },
  },
  {
    pattern: /valid facility type/i,
    msg: {
      fr: 'Choisissez un type valide : fixe, mobile ou digital.',
      en: 'Choose a valid type: fixed, mobile, or digital.',
    },
  },
  {
    pattern: /valid operational state/i,
    msg: {
      fr: 'Choisissez un état valide : ouvert, en pause ou fermé.',
      en: 'Choose a valid status: open, paused, or closed.',
    },
  },
  {
    pattern: /latitude and longitude are required/i,
    msg: {
      fr: 'Indiquez une latitude et une longitude valides.',
      en: 'Please provide valid latitude and longitude values.',
    },
  },
  {
    pattern: /request body must be valid json/i,
    msg: {
      fr: 'Données transmises invalides. Réessayez.',
      en: 'Submitted data could not be read. Please try again.',
    },
  },
  {
    pattern: /payload exceeds maximum/i,
    msg: {
      fr: 'Le fichier ou formulaire dépasse la taille maximale autorisée (2 Mo).',
      en: 'The file or form exceeds the maximum allowed size (2 MB).',
    },
  },
  {
    pattern: /sign in/i,
    msg: {
      fr: 'Connectez-vous pour effectuer cette action.',
      en: 'Please sign in to perform this action.',
    },
  },
  {
    pattern: /the request could not be completed/i,
    msg: {
      fr: 'La demande n’a pas pu aboutir. Vérifiez votre connexion et réessayez.',
      en: 'The request could not be completed. Check your connection and try again.',
    },
  },
  {
    pattern: /temporarily unavailable/i,
    msg: {
      fr: 'Service momentanément indisponible. Réessayez dans un instant.',
      en: 'Service temporarily unavailable. Please try again shortly.',
    },
  },
  {
    pattern: /idempotency key/i,
    msg: {
      fr: 'Impossible de sécuriser l’envoi. Réessayez en actualisant la page.',
      en: 'Could not secure this submission. Please refresh and try again.',
    },
  },
];

/**
 * Translate any API error object into a clear, safe, localized message.
 * Never returns raw HTML, control characters, or cryptic developer jargon.
 */
export function localizeApiError(
  error: ApiErrorInput,
  fallback?: { fr: string; en: string } | string,
  locale?: AppLocale,
): string {
  const activeLocale = locale ?? getStoredOrDetectedLocale();
  const code = typeof error?.code === 'string' ? error.code.trim().toUpperCase() : '';
  const rawMessage = sanitizePlainText(error?.message, 320);

  if (rawMessage) {
    for (const entry of MESSAGE_PATTERNS) {
      if (entry.pattern.test(rawMessage)) {
        return activeLocale === 'en' ? entry.msg.en : entry.msg.fr;
      }
    }
  }

  if (code && CODE_MESSAGES[code]) {
    const found = CODE_MESSAGES[code];
    return activeLocale === 'en' ? found.en : found.fr;
  }

  // Fallback keeps clean, human text without leaking raw English internals to FR users.
  if (rawMessage && !/[a-z]{4,}Error|idempotency|uuid|SQL|constraint|stack/i.test(rawMessage)) {
    const looksEnglish = /\b(must be|required|invalid|failed|cannot|unable|missing|provide|valid)\b/i.test(rawMessage);
    if (activeLocale === 'en' || !looksEnglish) {
      return rawMessage;
    }
  }

  if (typeof fallback === 'string') return sanitizePlainText(fallback, 240);
  if (fallback) return activeLocale === 'en' ? fallback.en : fallback.fr;
  return activeLocale === 'en'
    ? 'Action could not be completed. Please try again.'
    : 'L’action n’a pas pu être enregistrée. Réessayez.';
}
