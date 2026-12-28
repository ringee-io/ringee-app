import { apiConfiguration } from "@ringee/configuration";
import type { CrmProviderType } from "@ringee/database";

function hasOAuthApp(clientId?: string, clientSecret?: string): boolean {
  return Boolean(clientId && clientSecret);
}

/**
 * The CRMs this deployment accepts new connections for. An OAuth CRM opens once
 * its app credentials are set. noCRM.io and ActiveCampaign connect with the
 * customer's own API key, so there is nothing of ours to wait for: they open
 * when `CRM_API_KEY_PROVIDERS` names them. Every adapter stays registered
 * either way, so connections that already exist keep syncing.
 *
 * Typed as a full record so that a new `CrmProviderType` cannot be left out.
 */
export function connectableCrmProviders(): CrmProviderType[] {
  const config = apiConfiguration;
  const zohoRegion =
    config.ZOHO_OAUTH_AUTHORIZATION_REGION as keyof typeof config.ZOHO_OAUTH_REGIONAL_SECRETS;
  const open: Record<CrmProviderType, boolean> = {
    attio: hasOAuthApp(
      config.ATTIO_OAUTH_CLIENT_ID,
      config.ATTIO_OAUTH_CLIENT_SECRET,
    ),
    hubspot: hasOAuthApp(
      config.HUBSPOT_OAUTH_CLIENT_ID,
      config.HUBSPOT_OAUTH_CLIENT_SECRET,
    ),
    pipedrive: hasOAuthApp(
      config.PIPEDRIVE_OAUTH_CLIENT_ID,
      config.PIPEDRIVE_OAUTH_CLIENT_SECRET,
    ),
    gohighlevel: hasOAuthApp(
      config.GOHIGHLEVEL_OAUTH_CLIENT_ID,
      config.GOHIGHLEVEL_OAUTH_CLIENT_SECRET,
    ),
    kommo: hasOAuthApp(
      config.KOMMO_OAUTH_CLIENT_ID,
      config.KOMMO_OAUTH_CLIENT_SECRET,
    ),
    zoho: hasOAuthApp(
      config.ZOHO_OAUTH_CLIENT_ID,
      config.ZOHO_OAUTH_REGIONAL_SECRETS[zohoRegion] ||
        config.ZOHO_OAUTH_CLIENT_SECRET,
    ),
    capsule: hasOAuthApp(
      config.CAPSULE_OAUTH_CLIENT_ID,
      config.CAPSULE_OAUTH_CLIENT_SECRET,
    ),
    monday: hasOAuthApp(
      config.MONDAY_OAUTH_CLIENT_ID,
      config.MONDAY_OAUTH_CLIENT_SECRET,
    ),
    bitrix24: hasOAuthApp(
      config.BITRIX24_OAUTH_CLIENT_ID,
      config.BITRIX24_OAUTH_CLIENT_SECRET,
    ),
    nocrm: config.CRM_API_KEY_PROVIDERS.includes("nocrm"),
    activecampaign: config.CRM_API_KEY_PROVIDERS.includes("activecampaign"),
    odoo_14_18: true,
    odoo_19_plus: true,
    salesforce: false,
  };
  return (Object.keys(open) as CrmProviderType[]).filter((type) => open[type]);
}
