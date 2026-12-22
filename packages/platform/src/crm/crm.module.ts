import { Global, Module, OnModuleInit } from "@nestjs/common";
import { apiConfiguration } from "@ringee/configuration";
import { RedisService } from "../redis/redis.service";
import { ActiveCampaignProvider } from "./providers/activecampaign/activecampaign.provider";
import { AttioProvider } from "./providers/attio/attio.provider";
import { Bitrix24Provider } from "./providers/bitrix24/bitrix24.provider";
import { CapsuleProvider } from "./providers/capsule/capsule.provider";
import { GoHighLevelProvider } from "./providers/gohighlevel/gohighlevel.provider";
import { HubSpotProvider } from "./providers/hubspot/hubspot.provider";
import { KommoProvider } from "./providers/kommo/kommo.provider";
import { MondayProvider } from "./providers/monday/monday.provider";
import { NoCrmProvider } from "./providers/nocrm/nocrm.provider";
import { OdooJson2Provider } from "./providers/odoo/odoo-json2.provider";
import { OdooLegacyProvider } from "./providers/odoo/odoo-legacy.provider";
import { PipedriveProvider } from "./providers/pipedrive/pipedrive.provider";
import { ZohoProvider } from "./providers/zoho/zoho.provider";
import { CrmProviderRegistry } from "./registry";

/** Scope lists are configured space-separated, as HubSpot's install URL takes them. */
function splitScopes(value: string): string[] {
  return value.split(/\s+/).filter(Boolean);
}

@Global()
@Module({
  providers: [
    CrmProviderRegistry,
    {
      provide: ActiveCampaignProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) => new ActiveCampaignProvider(redis),
    },
    {
      provide: Bitrix24Provider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new Bitrix24Provider(
          {
            clientId: apiConfiguration.BITRIX24_OAUTH_CLIENT_ID,
            clientSecret: apiConfiguration.BITRIX24_OAUTH_CLIENT_SECRET,
          },
          redis,
        ),
    },
    {
      provide: MondayProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new MondayProvider(
          {
            clientId: apiConfiguration.MONDAY_OAUTH_CLIENT_ID,
            clientSecret: apiConfiguration.MONDAY_OAUTH_CLIENT_SECRET,
          },
          redis,
        ),
    },
    {
      provide: CapsuleProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new CapsuleProvider(
          {
            clientId: apiConfiguration.CAPSULE_OAUTH_CLIENT_ID,
            clientSecret: apiConfiguration.CAPSULE_OAUTH_CLIENT_SECRET,
          },
          redis,
        ),
    },
    {
      provide: NoCrmProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new NoCrmProvider(redis, apiConfiguration.NOCRM_API_PARTNER_KEY),
    },
    {
      provide: ZohoProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new ZohoProvider(
          {
            clientId: apiConfiguration.ZOHO_OAUTH_CLIENT_ID,
            clientSecret: apiConfiguration.ZOHO_OAUTH_CLIENT_SECRET,
            regionalSecrets: apiConfiguration.ZOHO_OAUTH_REGIONAL_SECRETS,
            authorizationRegion:
              apiConfiguration.ZOHO_OAUTH_AUTHORIZATION_REGION,
          },
          redis,
        ),
    },
    {
      provide: KommoProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new KommoProvider(
          {
            clientId: apiConfiguration.KOMMO_OAUTH_CLIENT_ID,
            clientSecret: apiConfiguration.KOMMO_OAUTH_CLIENT_SECRET,
            redirectUri: `${apiConfiguration.BACKEND_URL.replace(/\/$/, "")}/api/crm/kommo/oauth/callback`,
          },
          redis,
        ),
    },
    {
      provide: PipedriveProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new PipedriveProvider(
          {
            clientId: apiConfiguration.PIPEDRIVE_OAUTH_CLIENT_ID,
            clientSecret: apiConfiguration.PIPEDRIVE_OAUTH_CLIENT_SECRET,
          },
          redis,
        ),
    },
    {
      provide: GoHighLevelProvider,
      inject: [RedisService],
      useFactory: (redis: RedisService) =>
        new GoHighLevelProvider(
          {
            clientId: apiConfiguration.GOHIGHLEVEL_OAUTH_CLIENT_ID,
            clientSecret: apiConfiguration.GOHIGHLEVEL_OAUTH_CLIENT_SECRET,
            scopes: splitScopes(apiConfiguration.GOHIGHLEVEL_OAUTH_SCOPES),
          },
          redis,
        ),
    },
    {
      provide: AttioProvider,
      useFactory: () =>
        new AttioProvider({
          clientId: apiConfiguration.ATTIO_OAUTH_CLIENT_ID ?? "",
          clientSecret: apiConfiguration.ATTIO_OAUTH_CLIENT_SECRET ?? "",
          apiBaseUrl:
            apiConfiguration.ATTIO_API_BASE_URL ?? "https://api.attio.com",
          authorizeUrl:
            apiConfiguration.ATTIO_OAUTH_AUTHORIZE_URL ??
            "https://app.attio.com/authorize",
          tokenUrl:
            apiConfiguration.ATTIO_OAUTH_TOKEN_URL ??
            "https://app.attio.com/oauth/token",
        }),
    },
    {
      provide: HubSpotProvider,
      useFactory: () =>
        new HubSpotProvider({
          clientId: apiConfiguration.HUBSPOT_OAUTH_CLIENT_ID ?? "",
          clientSecret: apiConfiguration.HUBSPOT_OAUTH_CLIENT_SECRET ?? "",
          apiBaseUrl: apiConfiguration.HUBSPOT_API_BASE_URL,
          authorizeUrl: apiConfiguration.HUBSPOT_OAUTH_AUTHORIZE_URL,
          scopes: splitScopes(apiConfiguration.HUBSPOT_OAUTH_SCOPES),
          optionalScopes: splitScopes(
            apiConfiguration.HUBSPOT_OAUTH_OPTIONAL_SCOPES,
          ),
        }),
    },
    OdooLegacyProvider,
    OdooJson2Provider,
  ],
  exports: [
    CrmProviderRegistry,
    AttioProvider,
    HubSpotProvider,
    OdooLegacyProvider,
    OdooJson2Provider,
  ],
})
export class CrmModule implements OnModuleInit {
  constructor(
    private readonly registry: CrmProviderRegistry,
    private readonly pipedrive: PipedriveProvider,
    private readonly gohighlevel: GoHighLevelProvider,
    private readonly kommo: KommoProvider,
    private readonly zoho: ZohoProvider,
    private readonly nocrm: NoCrmProvider,
    private readonly capsule: CapsuleProvider,
    private readonly monday: MondayProvider,
    private readonly bitrix24: Bitrix24Provider,
    private readonly activecampaign: ActiveCampaignProvider,
    private readonly attio: AttioProvider,
    private readonly hubspot: HubSpotProvider,
    private readonly odooLegacy: OdooLegacyProvider,
    private readonly odooJson2: OdooJson2Provider,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.pipedrive);
    this.registry.register(this.gohighlevel);
    this.registry.register(this.kommo);
    this.registry.register(this.zoho);
    this.registry.register(this.nocrm);
    this.registry.register(this.capsule);
    this.registry.register(this.monday);
    this.registry.register(this.bitrix24);
    this.registry.register(this.activecampaign);
    this.registry.register(this.attio);
    this.registry.register(this.hubspot);
    this.registry.register(this.odooLegacy);
    this.registry.register(this.odooJson2);
  }
}
