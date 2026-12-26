// Couche « ajouter à l'écran d'accueil » — le préalable honnête du Web Push.
//
// iOS Safari ne supporte NI `beforeinstallprompt` NI le push hors écran d'accueil
// (16.4+). On ne peut donc pas prompter sur iOS : on GUIDE (Partager → Sur l'écran
// d'accueil). Sur Android, l'action principale dirige vers le téléchargement direct
// de l'APK officiel (avec repli PWA dans la feuille). Sur PC, on déclenche le vrai
// prompt PWA `beforeinstallprompt` (ou le guide navigateur s'il n'est pas encore émis).

export type InstallPlatform = 'ios-safari' | 'android' | 'desktop' | 'other';
export type InstallState = 'installed' | 'installable' | 'manual-guide' | 'unsupported';
export type InstallBannerMode = 'android-apk' | 'ios-guide' | 'desktop-pwa' | 'desktop-guide' | 'browser-guide';

export interface InstallBannerAction {
  mode: InstallBannerMode;
  title: string;
  subtitle: string;
  buttonLabel: string;
  href?: string;
}

/** iOS et iPadOS se présentent pareil ; on les distingue de l'Android et du desktop. */
export function detectInstallPlatform(userAgent: string): InstallPlatform {
  const ua = userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua));
  if (ios) return 'ios-safari';
  if (/Android/.test(ua)) return 'android';
  if (/Windows|Macintosh|Linux|CrOS/.test(ua)) return 'desktop';
  return 'other';
}

/** Déjà installé ? `navigator.standalone` (iOS) ou display-mode standalone (Android/desktop). */
export function isStandalone(displayModeStandalone: boolean, navigatorStandalone?: boolean): boolean {
  return Boolean(displayModeStandalone || navigatorStandalone);
}

/**
 * L'état dit ce que l'UI peut faire, honnêtement :
 * - `installed`   : déjà une app → on ne montre rien.
 * - `installable` : un `beforeinstallprompt` a été capturé → vrai bouton.
 * - `manual-guide`: iOS Safari (ou Android/PC sans prompt encore reçu) → action contextuelle.
 * - `unsupported` : navigateur sans PWA installable → on n'invente pas de bouton.
 */
export function installStateFor(
  platform: InstallPlatform,
  standalone: boolean,
  hasDeferredPrompt: boolean,
): InstallState {
  if (standalone) return 'installed';
  if (hasDeferredPrompt) return 'installable';
  if (platform === 'ios-safari') return 'manual-guide';
  if (platform === 'android' || platform === 'desktop') return 'manual-guide';
  return 'unsupported';
}

/** Action contextuelle du bandeau d'installation selon le type d'appareil détecté. */
export function installBannerActionFor(
  platform: InstallPlatform,
  state: InstallState,
  apkUrl: string,
): InstallBannerAction {
  if (platform === 'android') {
    return {
      mode: 'android-apk',
      title: 'Application Android Omni',
      subtitle: 'Téléchargez directement l’application officielle',
      buttonLabel: 'Télécharger',
      href: apkUrl,
    };
  }
  if (platform === 'ios-safari') {
    return {
      mode: 'ios-guide',
      title: 'Omni sur iPhone / iPad',
      subtitle: 'Guide : Partager → Sur l’écran d’accueil',
      buttonLabel: 'Voir le guide',
    };
  }
  if (platform === 'desktop') {
    if (state === 'installable') {
      return {
        mode: 'desktop-pwa',
        title: 'Installer Omni sur PC',
        subtitle: 'Ouvrez Omni en application bureau rapide',
        buttonLabel: 'Installer PWA',
      };
    }
    return {
      mode: 'desktop-guide',
      title: 'Installer Omni sur PC',
      subtitle: 'Installez la version bureau depuis votre navigateur',
      buttonLabel: 'Installer',
    };
  }
  return {
    mode: 'browser-guide',
    title: 'Installer Omni',
    subtitle: 'Ajoutez Omni depuis le menu de votre navigateur',
    buttonLabel: 'Guide',
  };
}

export interface InstallStep {
  icon: 'share' | 'add' | 'confirm' | 'menu';
  title: string;
  body: string;
}

/** Étapes illustrées, par plateforme. La vidéo/animation viendra se poser sur ces étapes. */
export function installStepsFor(platform: InstallPlatform): InstallStep[] {
  if (platform === 'ios-safari') {
    return [
      { icon: 'share', title: 'Ouvrez Omni dans Safari', body: 'Sur iPhone/iPad, l’installation se fait depuis le navigateur Safari.' },
      { icon: 'share', title: 'Touchez Partager', body: 'L’icône carré avec une flèche vers le haut, en bas de l’écran.' },
      { icon: 'add', title: '« Sur l’écran d’accueil »', body: 'Faites défiler le menu et touchez cette ligne.' },
      { icon: 'confirm', title: 'Touchez « Ajouter »', body: 'Omni apparaît alors comme une application sur votre écran.' },
    ];
  }
  if (platform === 'android') {
    return [
      { icon: 'menu', title: 'Ouvrez Omni dans Chrome', body: 'L’installation se fait depuis le navigateur Chrome.' },
      { icon: 'menu', title: 'Menu ⋮ en haut à droite', body: 'Touchez les trois points du navigateur.' },
      { icon: 'add', title: '« Installer l’application »', body: 'Ou « Ajouter à l’écran d’accueil » selon votre version.' },
      { icon: 'confirm', title: 'Confirmez', body: 'Omni s’installe et s’ouvre en plein écran.' },
    ];
  }
  return [
    { icon: 'add', title: 'Icône d’installation', body: 'Repérez l’icône « Installer » dans la barre d’adresse de votre navigateur.' },
    { icon: 'confirm', title: 'Confirmez l’installation', body: 'Omni s’ouvre alors comme une application.' },
  ];
}

/** Vrai si le guide doit être proposé (jamais quand c'est déjà une app). */
export function shouldOfferInstall(state: InstallState): boolean {
  return state === 'installable' || state === 'manual-guide';
}

/**
 * Bandeau proactif : tant qu'Omni est ouvert DANS UN NAVIGATEUR, on propose
 * l'installation adaptée à l'appareil (APK Android, PWA PC, guide iPhone).
 * Une app déjà installée ne redemande jamais, et un refus explicite est respecté.
 */
export function shouldShowInstallBanner(state: InstallState, dismissed: boolean): boolean {
  return shouldOfferInstall(state) && !dismissed;
}
