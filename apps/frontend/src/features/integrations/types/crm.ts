export type CrmProviderType =
  | 'attio'
  | 'hubspot'
  | 'pipedrive'
  | 'gohighlevel'
  | 'kommo'
  | 'zoho'
  | 'nocrm'
  | 'capsule'
  | 'monday'
  | 'bitrix24'
  | 'activecampaign'
  | 'salesforce'
  | 'odoo_14_18'
  | 'odoo_19_plus';
export type CrmAuthKind = 'oauth' | 'odoo_credentials' | 'api_key';
export type CrmConnectionScope = 'personal' | 'organization';
export type CrmAuthorizationSettings = Partial<
  Record<
    'accountHost' | 'contactBoardId' | 'companyBoardId' | 'taskBoardId',
    string
  >
>;
export type CrmAuthorize = (
  provider: CrmProviderType,
  scope: CrmConnectionScope,
  settings?: CrmAuthorizationSettings
) => void | Promise<void>;
export type CrmConnectionStatus =
  | 'active'
  | 'error'
  | 'revoked'
  | 'disconnected';
export type CrmSyncStatus =
  | 'pending'
  | 'in_progress'
  | 'done'
  | 'failed'
  | 'skipped'
  | 'needs_resolution';

export interface CrmConnectionSummary {
  id: string;
  provider: CrmProviderType;
  scope: CrmConnectionScope;
  status: CrmConnectionStatus;
  accountName: string | null;
  accountId: string;
  lastSyncAt: string | null;
  lastErrorCode: string | null;
  lastErrorAt: string | null;
  createdAt: string;
  pending: number;
  failed: number;
  needsResolution: number;
  done: number;
}

export interface CrmCallSyncRow {
  id: string;
  connectionId: string;
  provider: CrmProviderType;
  callId: string;
  status: CrmSyncStatus;
  idempotencyKey: string;
  externalActivityId: string | null;
  externalRecordId: string | null;
  externalRecordType: string | null;
  attemptCount: number;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CrmFieldMapping {
  id: string;
  connectionId: string;
  provider: CrmProviderType;
  ringeeEntity: string;
  ringeeField: string;
  externalEntity: string;
  externalField: string;
  transform: Record<string, unknown> | null;
  direction: 'push' | 'pull' | 'bidirectional';
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CrmListRef {
  externalId: string;
  name: string;
  type?: string;
}

export interface CrmOwnerRef {
  externalId: string;
  email: string | null;
  name: string | null;
}

/** A workspace member and the CRM user they are on one connection. */
export interface CrmMemberLink {
  userId: string;
  name: string | null;
  email: string | null;
  imageUrl: string | null;
  /** `manual` once an admin chose; `email` while it follows the e-mail match. */
  source: 'email' | 'manual';
  /** The CRM user what Ringee creates for them is owned by; null = nobody. */
  crmMember: CrmOwnerRef | null;
  /** A manual link to a CRM user the CRM no longer lists. */
  stale: boolean;
  /** The CRM user one of their e-mails matches — what "by e-mail" means. */
  emailMatch: CrmOwnerRef | null;
}

export interface CrmMemberLinksView {
  /** Whether this CRM applies member links; when false only CRM users are listed. */
  ownerAssignment: boolean;
  /** False when the CRM's users could not be read just now. */
  crmMembersLoaded: boolean;
  crmMembers: CrmOwnerRef[];
  members: CrmMemberLink[];
}

export interface CrmContactSyncResult {
  contactId: string;
  created: boolean;
}

export interface CrmCompanySyncResult {
  companyId: string;
  created: boolean;
}

export const PROVIDER_META: Record<
  CrmProviderType,
  {
    name: string;
    description: string;
    color: string;
    /**
     * Fallback for when the API cannot say which CRMs are open. Normally it
     * decides (`useConnectableCrms`): a CRM opens once this deployment has its
     * credentials.
     */
    available: boolean;
    logo?: string;
    logoDarkInvert: boolean;
    authKind: CrmAuthKind;
    /** Short subtitle shown under the title (e.g. API mode tag). */
    subtitle?: string;
  }
> = {
  pipedrive: {
    name: 'Pipedrive',
    description:
      'Sync people and organizations, log calls, and send notes, tasks, meetings and recordings.',
    color: 'bg-emerald-500/15 text-emerald-600 border-emerald-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  gohighlevel: {
    name: 'GoHighLevel',
    description:
      'Sync contacts and businesses with your sub-account. Log calls and meetings on the contact timeline.',
    color: 'bg-blue-500/15 text-blue-600 border-blue-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  kommo: {
    name: 'Kommo',
    description:
      'Sync contacts and companies, and log calls, notes, tasks and meeting activities.',
    color: 'bg-indigo-500/15 text-indigo-600 border-indigo-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  zoho: {
    name: 'Zoho CRM',
    description:
      'Sync contacts and accounts, and send calls, meetings, tasks, notes and recordings to Zoho CRM.',
    color: 'bg-red-500/15 text-red-600 border-red-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  nocrm: {
    name: 'noCRM.io',
    description:
      'Import leads and client folders, and log calls, notes, meetings and recordings on leads.',
    color: 'bg-cyan-500/15 text-cyan-600 border-cyan-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'api_key'
  },
  capsule: {
    name: 'Capsule',
    description:
      'Sync people and organizations, and log calls, meetings, tasks and recordings in Capsule.',
    color: 'bg-sky-500/15 text-sky-600 border-sky-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  monday: {
    name: 'monday CRM',
    description:
      'Sync contact and account boards. Send call and meeting summaries, notes and follow-up tasks.',
    color: 'bg-rose-500/15 text-rose-600 border-rose-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  bitrix24: {
    name: 'Bitrix24',
    description:
      'Sync contacts and companies with your cloud portal and send CRM activities.',
    color: 'bg-sky-500/15 text-sky-600 border-sky-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  activecampaign: {
    name: 'ActiveCampaign',
    description:
      'Sync contacts and accounts, and send call summaries, notes and follow-up tasks.',
    color: 'bg-blue-500/15 text-blue-600 border-blue-500/20',
    available: false,
    logoDarkInvert: false,
    authKind: 'api_key'
  },
  attio: {
    name: 'Attio',
    description:
      'Sync call activity, dispositions, recordings and notes to your Attio workspace.',
    color: 'bg-violet-500/15 text-violet-500 border-violet-500/20',
    available: true,
    logo: '/companies/attio.svg',
    logoDarkInvert: true,
    authKind: 'oauth'
  },
  odoo_14_18: {
    name: 'Odoo 14–18',
    description:
      'Legacy RPC compatibility. Best for existing Odoo instances running versions 14 to 18.',
    color: 'bg-fuchsia-500/15 text-fuchsia-500 border-fuchsia-500/20',
    available: true,
    logo: '/companies/odoo.svg',
    logoDarkInvert: false,
    authKind: 'odoo_credentials',
    subtitle: 'Legacy RPC'
  },
  odoo_19_plus: {
    name: 'Odoo 19+',
    description:
      'Modern JSON-2 API. Best for newer Odoo instances (19 and above).',
    color: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/20',
    available: true,
    logo: '/companies/odoo.svg',
    logoDarkInvert: false,
    authKind: 'odoo_credentials',
    subtitle: 'JSON-2 API'
  },
  hubspot: {
    name: 'HubSpot',
    description:
      'Log calls as native HubSpot call activities with outcomes, recordings and notes, and sync contacts and companies.',
    color: 'bg-orange-500/15 text-orange-500 border-orange-500/20',
    available: true,
    logo: '/companies/hubspot.svg',
    logoDarkInvert: false,
    authKind: 'oauth'
  },
  salesforce: {
    name: 'Salesforce',
    description: 'Coming soon — enterprise-grade sync with SFDC objects.',
    color: 'bg-sky-500/15 text-sky-500 border-sky-500/20',
    available: false,
    logo: '/companies/salesforce.svg',
    logoDarkInvert: false,
    authKind: 'oauth'
  }
};

export const ODOO_VALIDATION_MESSAGES: Record<string, string> = {
  invalid_credentials:
    'The login or API key was rejected. Double-check the API key and — for Odoo 14–18 — your login/email.',
  database_not_found:
    'The database name could not be found on this Odoo server.',
  invalid_base_url: 'The Odoo URL is unreachable. Check the URL and try again.',
  unsupported_version:
    'This Odoo version is older than 14 and is not supported.',
  api_mode_not_available:
    'The selected API mode is not available on this server. Try the other Odoo option.',
  crm_module_missing:
    'The Odoo CRM module is not installed. Lead sync will not work.',
  insufficient_permissions:
    'This API key does not have permission to modify res.partner.',
  partner_access_denied:
    'This API key cannot read res.partner on the selected database.',
  activity_access_denied: 'This API key cannot create mail.activity records.',
  unknown_odoo_error:
    "Odoo returned an error we couldn't map. Check the server logs."
};
