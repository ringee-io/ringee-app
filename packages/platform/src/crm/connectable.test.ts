import { beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("@ringee/configuration", () => ({ apiConfiguration: config }));

import { connectableCrmProviders } from "./connectable";

const ODOO = ["odoo_14_18", "odoo_19_plus"];

describe("connectableCrmProviders", () => {
  beforeEach(() => {
    for (const key of Object.keys(config)) delete config[key];
    Object.assign(config, {
      CRM_API_KEY_PROVIDERS: [],
      ZOHO_OAUTH_REGIONAL_SECRETS: {},
      ZOHO_OAUTH_AUTHORIZATION_REGION: "us",
    });
  });

  it("opens nothing but Odoo while no credentials are set", () => {
    expect(connectableCrmProviders()).toEqual(ODOO);
  });

  it.each([
    ["attio", "ATTIO"],
    ["hubspot", "HUBSPOT"],
    ["pipedrive", "PIPEDRIVE"],
    ["gohighlevel", "GOHIGHLEVEL"],
    ["kommo", "KOMMO"],
    ["zoho", "ZOHO"],
    ["capsule", "CAPSULE"],
    ["monday", "MONDAY"],
    ["bitrix24", "BITRIX24"],
  ])("opens only %s once both its credentials are set", (type, prefix) => {
    config[`${prefix}_OAUTH_CLIENT_ID`] = "test-id";
    config[`${prefix}_OAUTH_CLIENT_SECRET`] = "";
    expect(connectableCrmProviders()).toEqual(ODOO);

    config[`${prefix}_OAUTH_CLIENT_SECRET`] = "test-secret";
    expect(connectableCrmProviders()).toEqual([type, ...ODOO]);
  });

  it("opens Zoho with the secret of the region where authorization starts", () => {
    config.ZOHO_OAUTH_CLIENT_ID = "test-id";
    config.ZOHO_OAUTH_REGIONAL_SECRETS = { eu: "test-secret" };
    expect(connectableCrmProviders()).toEqual(ODOO);

    config.ZOHO_OAUTH_AUTHORIZATION_REGION = "eu";
    expect(connectableCrmProviders()).toEqual(["zoho", ...ODOO]);
  });

  it("opens API key CRMs by name, and no other CRM that way", () => {
    config.NOCRM_API_PARTNER_KEY = "test-partner-key";
    expect(connectableCrmProviders()).toEqual(ODOO);

    config.CRM_API_KEY_PROVIDERS = ["activecampaign", "pipedrive"];
    expect(connectableCrmProviders()).toEqual(["activecampaign", ...ODOO]);
  });
});
