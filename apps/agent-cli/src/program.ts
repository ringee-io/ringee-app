import { Command } from "commander";
import { CLI_VERSION } from "./client.js";
import { registerContacts } from "./commands/contacts.js";
import { registerLeads } from "./commands/leads.js";
import { registerSessions } from "./commands/sessions.js";
import { registerActivity } from "./commands/activity.js";
import { registerCampaigns } from "./commands/campaigns.js";
import { registerAnalytics } from "./commands/analytics.js";
import { registerDnc } from "./commands/dnc.js";
import { registerPipelines } from "./commands/pipelines.js";
import { registerVoiceAgents } from "./commands/voice-agents.js";
import { registerConfig } from "./commands/config.js";
import { registerAuth } from "./commands/auth.js";
import { registerCall } from "./commands/call.js";
import { addCatalogHelp } from "./catalog.js";
import { c } from "./ui.js";

/**
 * The `ringee` command tree, without running it: `index.ts` parses the
 * process arguments with it, and the CLI reference
 * (docs/developer-platform/generated/cli.md, DP-206) is generated from it.
 */
export function buildProgram(): Command {
  const program = new Command();

  program
    .name("ringee")
    .description(
      "Operate Ringee — contacts, leads, campaigns, call sessions, callbacks, " +
        "meetings, DNC and analytics — on top of the Ringee backend/MCP.",
    )
    .version(CLI_VERSION, "-v, --version")
    .option("--json", "output raw JSON instead of formatted text")
    .addHelpText(
      "after",
      `\nExamples:\n` +
        `  ${c.dim("ringee login")}\n` +
        `  ${c.dim("ringee contacts search acme")}\n` +
        `  ${c.dim('ringee leads search --title "VP Sales" --country US')}\n` +
        `  ${c.dim('ringee sessions create --contact <id> --title "Tue outbound" --yes')}\n` +
        `  ${c.dim("ringee campaigns list --status active")}\n` +
        `  ${c.dim("ringee campaigns analytics <campaignId>")}\n` +
        `  ${c.dim("ringee voice-agents list")}\n` +
        `  ${c.dim("ringee voice-agents call <agentId> --to +13055550123 --yes")}\n` +
        `  ${c.dim("ringee analytics calls --range 30d --campaign none")}\n` +
        `  ${c.dim("ringee analytics day 2026-06-02 --offset -04:00")}\n` +
        `  ${c.dim("ringee callbacks list --status scheduled")}\n` +
        `  ${c.dim('ringee dnc add +14155552671 --reason "asked not to be called"')}\n` +
        `  ${c.dim("ringee pipelines results objection_intelligence --org")}\n` +
        `  ${c.dim("ringee config check")}\n\n` +
        `Log in with \`ringee login\`. For CI or agents set RINGEE_API_KEY instead\n` +
        `(optionally with RINGEE_MCP_URL). UUID-based MCP URLs now return 410.`,
    );

  registerAuth(program);
  registerContacts(program);
  registerLeads(program);
  registerSessions(program);
  registerActivity(program);
  registerCampaigns(program);
  registerAnalytics(program);
  registerDnc(program);
  registerPipelines(program);
  registerVoiceAgents(program);
  registerConfig(program);
  registerCall(program);
  addCatalogHelp(program);

  return program;
}
