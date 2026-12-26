export type OmniRole = 'buyer' | 'seller' | 'operator' | 'reviewer' | 'admin';

export type ManagedStaffRole = 'operator' | 'reviewer';

export const ALL_PERMISSION_KEYS = [
  'kyc.view_docs',
  'kyc.decide',
  'claims.decide',
  'reports.decide',
  'offers.moderate',
  'field.tours',
  'field.zones',
  'field.import',
  'market.view',
  'objectives.manage',
  'audit.view',
  'wallet.reconcile',
  'sellers.activate',
  'roles.manage',
  'teams.manage',
] as const;

export type OmniPermission = (typeof ALL_PERMISSION_KEYS)[number];

const PERMISSION_SET = new Set<string>(ALL_PERMISSION_KEYS);

export function isValidPermissionKey(value: unknown): value is OmniPermission {
  return typeof value === 'string' && PERMISSION_SET.has(value);
}

export function sanitizePermissionList(values: unknown): OmniPermission[] {
  if (!Array.isArray(values)) return [];
  const unique = new Set<OmniPermission>();
  for (const item of values) {
    if (isValidPermissionKey(item)) unique.add(item);
  }
  return ALL_PERMISSION_KEYS.filter((key) => unique.has(key));
}

export type PermissionGroupId = 'kyc' | 'moderation' | 'field' | 'market' | 'governance';

export interface PermissionMeta {
  key: OmniPermission;
  group: PermissionGroupId;
  labelFr: string;
  labelEn: string;
  descFr: string;
  descEn: string;
}

export interface PermissionGroupMeta {
  id: PermissionGroupId;
  labelFr: string;
  labelEn: string;
  descFr: string;
  descEn: string;
}

export const PERMISSION_GROUPS: readonly PermissionGroupMeta[] = [
  {
    id: 'kyc',
    labelFr: 'KYC & Revendications',
    labelEn: 'KYC & Ownership',
    descFr: 'Lecture des justificatifs privés et décision sur les dossiers.',
    descEn: 'Private document review and dossier decisions.',
  },
  {
    id: 'moderation',
    labelFr: 'Modération',
    labelEn: 'Moderation',
    descFr: 'Traitement des signalements sur les offres et publicités.',
    descEn: 'Handling reports on offers and promoted cards.',
  },
  {
    id: 'field',
    labelFr: 'Terrain & Zones',
    labelEn: 'Field & Zones',
    descFr: 'Missions terrain, découpage des zones et import de lieux.',
    descEn: 'Field missions, zone assignments and place imports.',
  },
  {
    id: 'market',
    labelFr: 'Marché & Audit',
    labelEn: 'Market & Audit',
    descFr: 'Signaux de demande, objectifs et journal de traçabilité.',
    descEn: 'Demand signals, acquisition goals and audit trail.',
  },
  {
    id: 'governance',
    labelFr: 'Finance & Équipe',
    labelEn: 'Finance & Team',
    descFr: 'Recharges, activation vendeurs, rôles et groupes.',
    descEn: 'Top-ups, seller activation, staff roles and teams.',
  },
] as const;

export const PERMISSION_META: Record<OmniPermission, PermissionMeta> = {
  'kyc.view_docs': {
    key: 'kyc.view_docs',
    group: 'kyc',
    labelFr: 'Voir les pièces KYC',
    labelEn: 'View KYC documents',
    descFr: 'Consulter les justificatifs privés transmis par les marchands.',
    descEn: 'Open private identity and business proof files.',
  },
  'kyc.decide': {
    key: 'kyc.decide',
    group: 'kyc',
    labelFr: 'Décider sur un KYC',
    labelEn: 'Decide KYC dossiers',
    descFr: 'Valider, demander une preuve ou rejeter une vérification vendeur.',
    descEn: 'Approve, request more proof or reject seller verification.',
  },
  'claims.decide': {
    key: 'claims.decide',
    group: 'kyc',
    labelFr: 'Traiter les revendications',
    labelEn: 'Decide place claims',
    descFr: 'Attribuer ou refuser la gestion d’un lieu non revendiqué.',
    descEn: 'Approve or decline ownership claims for places.',
  },
  'reports.decide': {
    key: 'reports.decide',
    group: 'moderation',
    labelFr: 'Statuer sur les signalements',
    labelEn: 'Resolve offer reports',
    descFr: 'Infirmer, confirmer ou clore un signalement acheteur avec motif.',
    descEn: 'Dismiss, confirm or close buyer reports with a reason.',
  },
  'offers.moderate': {
    key: 'offers.moderate',
    group: 'moderation',
    labelFr: 'Modérer les offres',
    labelEn: 'Moderate offers',
    descFr: 'Contrôler la conformité prix, visuel et disponibilité des annonces.',
    descEn: 'Enforce price, visual and availability quality on offers.',
  },
  'field.tours': {
    key: 'field.tours',
    group: 'field',
    labelFr: 'Tournées & constats',
    labelEn: 'Field tours & checks',
    descFr: 'Mettre un dossier en tournée et soumettre des constats terrain.',
    descEn: 'Queue dossiers for visits and submit field check reports.',
  },
  'field.zones': {
    key: 'field.zones',
    group: 'field',
    labelFr: 'Assigner les zones',
    labelEn: 'Assign zones',
    descFr: 'Affecter un secteur géographique (ex. Lomé Est) à un lieu.',
    descEn: 'Assign geographic areas (e.g. Lomé East) to facilities.',
  },
  'field.import': {
    key: 'field.import',
    group: 'field',
    labelFr: 'Importer des lieux',
    labelEn: 'Import places',
    descFr: 'Ajouter et enrichir la base publique de commerces et points.',
    descEn: 'Bulk import and enrich public places on the map.',
  },
  'market.view': {
    key: 'market.view',
    group: 'market',
    labelFr: 'Voir les signaux marché',
    labelEn: 'View market signals',
    descFr: 'Lire la demande agrégée et les recherches sans résultat.',
    descEn: 'Read aggregated demand cohorts and unmet searches.',
  },
  'objectives.manage': {
    key: 'objectives.manage',
    group: 'market',
    labelFr: 'Piloter les objectifs',
    labelEn: 'Manage objectives',
    descFr: 'Créer et faire avancer les objectifs d’acquisition d’offre.',
    descEn: 'Create and update supply acquisition objectives.',
  },
  'audit.view': {
    key: 'audit.view',
    group: 'market',
    labelFr: 'Lire le journal d’audit',
    labelEn: 'Read audit log',
    descFr: 'Consulter l’historique horodaté de toutes les décisions équipe.',
    descEn: 'Inspect timestamped history of staff decisions.',
  },
  'wallet.reconcile': {
    key: 'wallet.reconcile',
    group: 'governance',
    labelFr: 'Revérifier les recharges',
    labelEn: 'Reconcile top-ups',
    descFr: 'Relancer le contrôle des recharges portefeuille en attente.',
    descEn: 'Re-verify pending wallet recharge intents.',
  },
  'sellers.activate': {
    key: 'sellers.activate',
    group: 'governance',
    labelFr: 'Activer des vendeurs',
    labelEn: 'Activate sellers',
    descFr: 'Ouvrir l’espace Vendeur sur les comptes candidats certifiés.',
    descEn: 'Enable seller capability for ready candidate accounts.',
  },
  'roles.manage': {
    key: 'roles.manage',
    group: 'governance',
    labelFr: 'Gérer rôles & droits',
    labelEn: 'Manage roles & permissions',
    descFr: 'Attribuer des rôles staff et personnaliser les autorisations.',
    descEn: 'Grant staff roles and configure per-account permissions.',
  },
  'teams.manage': {
    key: 'teams.manage',
    group: 'governance',
    labelFr: 'Gérer les groupes',
    labelEn: 'Manage teams',
    descFr: 'Créer des équipes locales, inviter ou retirer des membres.',
    descEn: 'Create local teams, invite or revoke members.',
  },
};

export interface RoleMeta {
  role: OmniRole;
  labelFr: string;
  labelEn: string;
  summaryFr: string;
  summaryEn: string;
  defaultPermissions: readonly OmniPermission[];
  manageableInUi: boolean;
}

export const ROLE_META: Record<OmniRole, RoleMeta> = {
  buyer: {
    role: 'buyer',
    labelFr: 'Acheteur',
    labelEn: 'Buyer',
    summaryFr: 'Parcourt la carte, vérifie la disponibilité, réserve via code Omni et signale une offre.',
    summaryEn: 'Searches the map, checks live stock, reserves via Omni code and reports offers.',
    defaultPermissions: [],
    manageableInUi: false,
  },
  seller: {
    role: 'seller',
    labelFr: 'Vendeur',
    labelEn: 'Seller',
    summaryFr: 'Publie ses offres, répond aux demandes, valide les codes et gère son portefeuille.',
    summaryEn: 'Publishes offers, replies to stock checks, validates codes and manages wallet.',
    defaultPermissions: [],
    manageableInUi: false,
  },
  operator: {
    role: 'operator',
    labelFr: 'Opérateur terrain',
    labelEn: 'Field operator',
    summaryFr: 'Réalise les constats sur place, assigne les zones et consulte les signaux du marché.',
    summaryEn: 'Runs field checks, assigns zones and views market demand signals.',
    defaultPermissions: ['field.tours', 'field.zones', 'market.view'],
    manageableInUi: true,
  },
  reviewer: {
    role: 'reviewer',
    labelFr: 'Réviseur / Modérateur',
    labelEn: 'Reviewer / Moderator',
    summaryFr: 'Examine les pièces KYC, statue sur les revendications et modère les signalements.',
    summaryEn: 'Reviews KYC documents, decides place claims and moderates reports.',
    defaultPermissions: [
      'kyc.view_docs',
      'kyc.decide',
      'claims.decide',
      'reports.decide',
      'offers.moderate',
      'field.tours',
      'audit.view',
    ],
    manageableInUi: true,
  },
  admin: {
    role: 'admin',
    labelFr: 'Administrateur',
    labelEn: 'Administrator',
    summaryFr: 'Accès complet à la console, aux recharges, aux vendeurs, aux équipes et aux droits.',
    summaryEn: 'Full console access including top-ups, sellers, teams and permissions.',
    defaultPermissions: ALL_PERMISSION_KEYS,
    manageableInUi: false,
  },
};

export const ROLE_DISPLAY_ORDER: readonly OmniRole[] = ['buyer', 'seller', 'operator', 'reviewer', 'admin'];

export function defaultPermissionsForRoles(roles: readonly OmniRole[]): OmniPermission[] {
  const inherited = new Set<OmniPermission>();
  for (const role of roles) {
    const meta = ROLE_META[role];
    if (!meta) continue;
    for (const perm of meta.defaultPermissions) inherited.add(perm);
  }
  return ALL_PERMISSION_KEYS.filter((key) => inherited.has(key));
}

export function computeEffectivePermissions(
  roles: readonly OmniRole[],
  granted: readonly string[] = [],
  revoked: readonly string[] = [],
): OmniPermission[] {
  const active = new Set<OmniPermission>(defaultPermissionsForRoles(roles));
  for (const perm of sanitizePermissionList(granted)) active.add(perm);
  for (const perm of sanitizePermissionList(revoked)) active.delete(perm);
  return ALL_PERMISSION_KEYS.filter((key) => active.has(key));
}

export function computePermissionOverrides(
  roles: readonly OmniRole[],
  desiredEffective: readonly OmniPermission[],
): { grantedPermissions: OmniPermission[]; revokedPermissions: OmniPermission[] } {
  const defaults = new Set<OmniPermission>(defaultPermissionsForRoles(roles));
  const desired = new Set<OmniPermission>(sanitizePermissionList(desiredEffective));
  const grantedPermissions = ALL_PERMISSION_KEYS.filter((key) => desired.has(key) && !defaults.has(key));
  const revokedPermissions = ALL_PERMISSION_KEYS.filter((key) => defaults.has(key) && !desired.has(key));
  return { grantedPermissions, revokedPermissions };
}
