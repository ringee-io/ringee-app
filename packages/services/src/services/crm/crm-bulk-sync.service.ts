import { Injectable, Logger } from "@nestjs/common";
import {
  CrmConnection,
  CrmConnectionRepository,
  CrmOutboxRepository,
} from "@ringee/database";
import {
  CrmProviderRegistry,
  OwnershipContext,
  CrmError,
} from "@ringee/platform";
import {
  CrmConnectionService,
  toCrmCredentials,
} from "./crm-connection.service";
import { CrmContactSyncService } from "./crm-contact-sync.service";
import { CrmCompanySyncService } from "./crm-company-sync.service";

const PAGE_SIZE = 50;
const MAX_PAGES = 100;
const THROTTLE_MS = 200;

@Injectable()
export class CrmBulkSyncService {
  private readonly logger = new Logger(CrmBulkSyncService.name);
  private inFlight = false;

  constructor(
    private readonly registry: CrmProviderRegistry,
    private readonly connectionRepo: CrmConnectionRepository,
    private readonly connectionService: CrmConnectionService,
    private readonly contactSync: CrmContactSyncService,
    private readonly companySync: CrmCompanySyncService,
    private readonly outbox: CrmOutboxRepository,
  ) {}

  async syncAllActiveConnections(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      const connections = await this.connectionRepo.listAllActive();
      for (const conn of connections) {
        await this.syncConnection(conn).catch((err) => {
          this.logger.error(
            `BulkSync failed for connection ${conn.id}: ${err instanceof Error ? err.message : err}`,
          );
        });
      }
    } finally {
      this.inFlight = false;
    }
  }

  async syncConnection(connection: CrmConnection): Promise<{
    contacts: {
      synced: number;
      created: number;
      errors: number;
      skippedNoPhone: number;
      /** Contacts this pass put into the campaign their CRM record named. */
      campaignLeadsAdded: number;
      /** Records naming a campaign that does not resolve — see the warnings. */
      campaignUnresolved: number;
    };
    companies: { synced: number; created: number; errors: number };
  }> {
    const provider = this.registry.get(connection.provider);
    const ctx = this.buildOwnershipContext(connection);

    let decrypted =
      await this.connectionService.getValidCredentials(connection);
    let creds = toCrmCredentials(decrypted);

    const throttleMs = Math.max(
      THROTTLE_MS,
      // The adapters enforce their full quota windows. This only spaces bursty
      // requests, so a daily quota does not become a long delay between pages.
      Math.min(
        500,
        Math.ceil(60_000 / provider.capabilities.rateLimit.requestsPerMinute),
      ),
    );
    const readPage = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof CrmError && err.code === "AUTH_EXPIRED") {
          decrypted = await this.connectionService.forceRefresh(
            decrypted.connection,
          );
          creds = toCrmCredentials(decrypted);
          return fn();
        }
        if (
          err instanceof CrmError &&
          err.code === "RATE_LIMITED" &&
          err.retryAfterMs != null &&
          err.retryAfterMs <= 2_000
        ) {
          await this.throttle(Math.max(err.retryAfterMs, throttleMs));
          return fn();
        }
        throw err;
      }
    };

    const result = {
      contacts: {
        synced: 0,
        created: 0,
        errors: 0,
        skippedNoPhone: 0,
        campaignLeadsAdded: 0,
        campaignUnresolved: 0,
      },
      companies: { synced: 0, created: 0, errors: 0 },
    };

    let completed = true;
    if (
      provider.listCompanies &&
      this.connectionService.allows(connection, "supportsCompanies")
    ) {
      this.logger.log(
        `BulkSync: syncing companies for connection ${connection.id}`,
      );
      let pageToken: string | null = null;
      let pages = 0;

      do {
        try {
          const page = await readPage(() =>
            provider.listCompanies!(creds, pageToken, PAGE_SIZE),
          );
          for (const companyResult of page.data) {
            try {
              const r = await this.companySync.upsertCompany(
                connection,
                companyResult,
                ctx,
              );
              result.companies.synced++;
              if (r.created) result.companies.created++;
            } catch (err) {
              result.companies.errors++;
              this.logger.warn(
                `BulkSync company error: ${err instanceof Error ? err.message : err}`,
              );
            }
          }
          pageToken = page.nextPageToken;
          pages++;
          await this.throttle(throttleMs);
        } catch (err) {
          completed = false;
          result.companies.errors++;
          await this.handleProviderError(connection, err);
          break;
        }
      } while (pageToken && pages < MAX_PAGES);
    }

    if (provider.listPersons) {
      this.logger.log(
        `BulkSync: syncing contacts for connection ${connection.id}`,
      );
      const resumable = connection.provider === "nocrm";
      const passId = new Date().toISOString();
      let pageToken = resumable ? connection.contactImportCursor : null;
      let pages = 0;

      do {
        try {
          const page = await readPage(() =>
            provider.listPersons!(creds, pageToken, PAGE_SIZE),
          );
          const failedIds: string[] = [];
          for (const contactResult of page.data) {
            try {
              const r = await this.contactSync.upsertContact(
                connection,
                contactResult,
                ctx,
              );
              if (r.skipped === "no_phone") {
                result.contacts.skippedNoPhone++;
                continue;
              }
              result.contacts.synced++;
              if (r.created) result.contacts.created++;
              if (r.campaign?.status === "added") {
                result.contacts.campaignLeadsAdded++;
              } else if (r.campaign && r.campaign.status !== "already_member") {
                result.contacts.campaignUnresolved++;
              }
            } catch (err) {
              result.contacts.errors++;
              failedIds.push(contactResult.contact.externalId);
              this.logger.warn(
                `BulkSync contact error: ${err instanceof Error ? err.message : err}`,
              );
            }
          }
          // The checkpoint moves past this page, and it can take days of quota
          // to come around again. A failed person is retried from the outbox;
          // if that cannot be queued, the checkpoint stays here.
          if (resumable)
            await this.outbox.enqueueOnce(
              failedIds.map((externalId) => ({
                connectionId: connection.id,
                provider: connection.provider,
                kind: "record.refresh",
                payload: {
                  externalId,
                  accountId: connection.externalAccountId,
                  recordType: "person",
                },
                dedupeKey: `record.refresh:${connection.provider}:${connection.id}:import:${passId}:person:${externalId}`,
              })),
            );
          if (
            resumable &&
            pageToken !== page.nextPageToken &&
            !(await this.connectionRepo.advanceContactImportCursor(
              connection,
              pageToken,
              page.nextPageToken,
            ))
          ) {
            // A concurrent pass advanced the checkpoint or the connection changed.
            completed = false;
            break;
          }
          pageToken = page.nextPageToken;
          pages++;
          if (pageToken) await this.throttle(throttleMs);
        } catch (err) {
          completed = false;
          result.contacts.errors++;
          await this.handleProviderError(connection, err);
          break;
        }
      } while (pageToken && pages < MAX_PAGES);
      if (resumable && pageToken) completed = false;
    }

    if (completed) await this.connectionService.touchLastSync(connection.id);
    this.logger.log(
      `BulkSync completed for ${connection.id}: ` +
        `contacts(synced=${result.contacts.synced},created=${result.contacts.created},` +
        `errors=${result.contacts.errors},skippedNoPhone=${result.contacts.skippedNoPhone},` +
        `campaignLeadsAdded=${result.contacts.campaignLeadsAdded},` +
        `campaignUnresolved=${result.contacts.campaignUnresolved}) ` +
        `companies(synced=${result.companies.synced},created=${result.companies.created},errors=${result.companies.errors})`,
    );

    return result;
  }

  private buildOwnershipContext(connection: CrmConnection): OwnershipContext {
    return {
      userId: connection.userId,
      organizationId: connection.organizationId,
    };
  }

  private async handleProviderError(
    connection: CrmConnection,
    err: unknown,
  ): Promise<void> {
    if (
      err instanceof CrmError &&
      (err.code === "AUTH_REVOKED" || err.code === "AUTH_EXPIRED")
    ) {
      await this.connectionService.markStatus(
        connection.id,
        "revoked",
        err.code,
      );
      this.logger.error(
        `BulkSync: connection ${connection.id} revoked (${err.code})`,
      );
    } else {
      this.logger.error(
        `BulkSync page error for ${connection.id}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  private throttle(delayMs: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}
