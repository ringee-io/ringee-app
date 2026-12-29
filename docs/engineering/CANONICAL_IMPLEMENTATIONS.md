# Canonical implementations

The existing owner of a responsibility. **Search here before creating anything.**
Adding a second implementation of one of these is a defect, not a refactor.

## Tenancy and identity

| Responsibility                            | Owner                                                                                                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ownership context from a request user     | `createOwnershipContext` — `packages/platform/src/auth/ownership.types.ts`                                                                                                                                           |
| Prisma filter for a workspace             | `buildOwnershipFilter` — same file                                                                                                                                                                                   |
| Ownership fields on create                | `buildOwnershipData` — same file                                                                                                                                                                                     |
| Is a loaded row in this workspace         | `isInWorkspace` / `isSameWorkspace` / `workspaceOf` — same file (WRK-002)                                                                                                                                            |
| Workspace member / admin, either type     | `OrganizationRepository.isWorkspaceMember` / `isWorkspaceAdmin`                                                                                                                                                      |
| Principal, authority, source of a request | `ExecutionContext` factories (`fromIntegrationKey`, `fromPersonalKey`, `fromOAuthUser`, `fromClerkUser`) — `platform/src/auth/execution-context.ts` (DP-201); existing services still take `toOwnershipContext(ctx)` |
| Agent credential's workspace and role     | `OrganizationService.getActiveWorkspace` (one membership read; MCP-006)                                                                                                                                              |
| Member narrowing on list endpoints        | `resolveMemberFilter` — same file                                                                                                                                                                                    |
| Analytics scoping                         | `createDashboardContext` — same file                                                                                                                                                                                 |
| Current user in a controller              | `@CurrentUser()` — `platform/src/auth/clerk/current.user.ts`                                                                                                                                                         |
| Org-admin gate                            | `@OrgAdminOnly()` / `OrgAdminGuard` — `platform/src/auth/org-admin.guard.ts`                                                                                                                                         |
| Staff gate                                | `@SuperAdminOnly()` — `apps/backend/src/api/guards/super-admin.guard.ts`                                                                                                                                             |
| Client-side role state                    | `useOrgRole()` — `packages/frontend-shared/src/hooks/use-org-role.ts`                                                                                                                                                |
| Creating a login (+ emailed password)     | `AccountProvisioningService` — `services/accounts/` (LIFE-005)                                                                                                                                                       |
| Vetting a demo request                    | `DemoRequestReviewService` — `services/demo-requests/` (LIFE-004)                                                                                                                                                    |
| Pacing a public route per client address  | `ClientRateLimitGuard`: extend it with the limit — `apps/backend/src/api/guards/`                                                                                                                                    |

## Money

| Responsibility                         | Owner                                                                      |
| -------------------------------------- | -------------------------------------------------------------------------- |
| Any balance mutation                   | `CreditService` — `packages/services/src/services/credit.service.ts`       |
| Idempotent debit                       | `CreditRepository.consumeOnce`                                             |
| Idempotent grant                       | `CreditRepository.grantOnce`                                               |
| Idempotent purchase                    | `CreditRepository.topupOnce`                                               |
| Debit ref for an already-incurred cost | `incurredCostDebitRef` — `services/credit.service.ts`                      |
| Balance policy thresholds              | `services/credit-policy.ts` (call gate **and** alerts read these)          |
| Low-balance alerts                     | `CreditBalanceAlertService` — `services/credit-balance-alert.service.ts`   |
| Call price from provider cost          | `calculateCallCharge` — `services/call-cost.util.ts`                       |
| Margin env parsing                     | `readProfitMultiplier` — same file                                         |
| AI token pricing                       | `computeTokenCost` / `isModelPriced` — `platform/src/ai-agents/pricing.ts` |
| Stripe API access                      | `StripeService` — `platform/src/stripe/stripe.service.ts`                  |

## Telephony

Outbound HTTP pacing is owned by `ProviderDispatchService` in
`platform/src/telephony/dispatch`; durable AI queue transitions are owned by
`AiVoiceAgentCallDispatchRepository`, with orchestration in `DispatchQueueService`
and `VoiceAgentCallService`. Credit holds extend `CreditService` /
`CreditRepository`. Do not add a controller-specific limiter, integration queue
or second balance mutation path. Coverage limits are documented in
`docs/telnyx-cps-cost-protection.md`.

| Responsibility                        | Owner                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| Any provider command                  | `TelephonyService` — `platform/src/telephony/telephony.service.ts`                   |
| Telnyx API calls                      | `TelnyxService` — `platform/src/telephony/telnyx/` (only importer of the SDK)        |
| Telnyx webhook signature              | `TelnyxWebhookVerifier`                                                              |
| Provider failure → readable reason    | `describeTelnyxError` — `platform/src/telephony/telnyx/telnyx.error.ts`              |
| Carrier event → Ringee event          | `TelnyxEventNormalizer` — `platform/src/telephony/telnyx/telnyx.event.normalizer.ts` |
| Inbound event contract                | `TelephonyEvent` — `platform/src/telephony/interfaces/telephony.event.ts`            |
| Call lifecycle & `Call.status`        | `CallService.handleTelephonyEvent`                                                   |
| Which number an inbound call was for  | `ExternalCarrierService.identifyInbound` (carrier calls), else the dialed number     |
| Who owns an inbound call              | `InboundRouteResolverService.resolve` — `services/inbound-routing/`                  |
| Default inbound behavior (no route)   | `legacyInboundDestination` — `inbound-routing/legacy-inbound-fallback.ts`            |
| Executing a routing decision          | `InboundCallRouterService.routeInboundCall` + one handler per destination            |
| Ring legs, and who won the call       | `InboundRingService` + `CallRepository.claimInboundAnswer`                           |
| Whether a call was missed             | `isMissedInboundCall` — `services/inbox/missed-call.ts` (CALL-015)                   |
| A call ending → inbox, queue, email   | `InboxTimelineService.recordEndedCall` (both webhooks and the stale-call sweep)      |
| Missed-call email                     | `MissedCallNotificationService` — `services/inbox/`                                  |
| Route / ring group configuration      | `InboundRouteService`, `RingGroupService`                                            |
| One call at a time                    | `ConcurrentCallGuardService` — `services/security/`                                  |
| Stale call cleanup                    | `StaleCallSweeperService` — same folder                                              |
| Killing a user's live calls           | `ActiveCallTerminationService` — same folder                                         |
| Telnyx state → Ringee state (browser) | `packages/dialer-core/src/engine/state-map.ts`                                       |
| WebRTC engine                         | `packages/dialer-core/src/engine/telnyx-engine.ts`                                   |
| Campaign dial loop                    | `DialerOrchestrationService`                                                         |
| Lead claiming                         | `CampaignLeadRepository.lockNextLead`                                                |
| Calling-window / DNC checks           | `ComplianceService`                                                                  |
| Caller-ID selection with rotation     | `CallerIdRotationService`                                                            |
| Caller-ID verification                | `CallerIdService`                                                                    |
| Calling rates (cached table)          | `TelephonyRateService`                                                               |
| Dialer campaign authorization         | `CampaignService.assertDialableCampaign` / `assertCampaignInWorkspace`               |
| Workspace encryption key (read)       | `EncryptionKeyService`                                                               |
| Recording decrypted server-side       | `RecordingService.getPlaybackAudio` — clients that cannot decrypt (REC-001)          |
| Mobile reads + their visibility check | `MobileReadService`                                                                  |
| Clerk user/org sync                   | `UserService.syncFromClerk`, `OrganizationService.syncFromClerk`                     |
| Push-token registration               | `UserDeviceService.registerPushToken`                                                |

## Call outcomes and dispositions

| Responsibility                                       | Owner                                                                                          |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| The canonical outcome set                            | `CallOutcome` (Prisma enum) — `GET /api/dispositions/outcomes` serves it                       |
| Recording an outcome (with or without a disposition) | `CallRepository.recordOutcome` (DISP-005)                                                      |
| Workspace dispositions: CRUD, order, defaults        | `DispositionService` — `services/outbound/disposition.service.ts`                              |
| Disposition → canonical outcome                      | `canonicalOutcomeOf`, `DispositionService.resolveSelectable` — same file                       |
| What a disposition does to a campaign lead           | `OUTCOME_BEHAVIOUR` — same file (DISP-002)                                                     |
| What counts as a campaign conversion                 | `isConversionSql` / `CONVERSION_OUTCOMES` — `database/repositories/campaign-conversion.sql.ts` |
| What counts as an answered call / connected attempt  | `answeredCallWhere` / `isConnectedAttemptSql` — `database/repositories/answered-call.sql.ts`   |
| Whose call / callback: an AI agent's or a person's   | `callAgentWhere` (`history-filters.ts`) / `callbackAgentWhere` (CALL-016)                      |
| A campaign's dispositions                            | `DispositionService.listByCampaign` / `setCampaignSet` / `resolveForCampaign`                  |
| Lazy defaults, unique names (workspace lock)         | `DispositionRepository.seedWorkspaceIfEmpty` / `createForWorkspace`                            |
| Manual/MCP outcome write                             | `MeetingService.updateCallOutcome` (`POST /meetings/call-outcome`, `log_call_outcome`)         |
| Campaign outcome write                               | `CallAttemptService.submitDisposition` (`POST /dialer/dispose`)                                |

## AI voice agents

| Responsibility                           | Owner                                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Any voice-agent provider command         | `VoiceAgentProviderService` — `platform/src/voice-agents/`                                                          |
| Module access + automation admission     | `voiceAgentAccess` — `services/voice-agents/voice-agent-access.ts` (AGENT-011)                                      |
| Module gate on the authenticated API     | `VoiceAgentAccessGuard` — `apps/backend/src/api/guards/` (personal owner from auth)                                 |
| Provider assistant ⇄ Ringee config       | `telnyx.voice-agent.mapper.ts` (+ spec)                                                                             |
| What an agent type _is_                  | `services/voice-agents/blueprints/*` + `VoiceAgentBlueprintRegistry`                                                |
| Agent CRUD + assistant sync              | `VoiceAgentService` — `services/voice-agents/voice-agent.service.ts`                                                |
| Starting an agent call (all surfaces)    | `VoiceAgentCallService.startCall` / `startInbound`                                                                  |
| Conversation events → result             | `VoiceAgentResultService`                                                                                           |
| AI usage settlement                      | `VoiceAgentBillingService` (BILL-020)                                                                               |
| Agent tool callbacks                     | `VoiceAgentToolService`                                                                                             |
| Human-support notification delivery      | `VoiceAgentHumanSupportService`                                                                                     |
| Knowledge bases                          | `VoiceAgentKnowledgeService` + `TelnyxKnowledgeStore`                                                               |
| Inbound agent directory and transfer     | `VoiceAgentToolService` → `InboundRouteResolverService` / `InboundCallRouterService`                                |
| Browser test sessions                    | `VoiceAgentTestSessionService` (AGENT-005)                                                                          |
| Agent company context (AGENT-007)        | `CompanyProfileService.resolveForAgent`                                                                             |
| Voice sample playback                    | `VoiceAgentService.previewVoice` → `renderVoicePreview`                                                             |
| Workspace voice cloning                  | VoiceAgentService.cloneVoice / listCustomVoices + AiVoiceAgentRepository                                            |
| Voice-clone reading samples              | `VoiceCloneReadingSampleService`                                                                                    |
| Browser microphone lifecycle             | useAudioRecorder — frontend-shared/src/hooks/use-audio-recorder.ts                                                  |
| Browser WAV encoding                     | encodeBlobToWav — frontend-shared/src/lib/audio-wav.ts                                                              |
| Curated voice list                       | `curateVoices` — `platform/src/voice-agents/voices.catalog.ts`                                                      |
| Model behind each user choice            | `resolveVoiceAgentModel` — `platform/src/voice-agents/models.catalog.ts`                                            |
| BYO LLM key verification                 | `LlmCredentialVerifier`                                                                                             |
| Bookable slots for an agent              | `CalendarService.getBookableSlots` (strict; AGENT-002)                                                              |
| Which calendar a booking uses            | `CalendarService.resolveCalendar` — never a model-supplied id                                                       |
| Ringee calendars (CRUD, archive)         | `CalendarService` + `CalendarRepository`                                                                            |
| The workspace's global calendar          | `CalendarService.ensureGlobalCalendar`                                                                              |
| Recurring booking hours and capacity     | `CalendarService.updateAvailabilitySettings` + `CalendarAvailabilityRepository`                                     |
| Pushing a booking to Google/Microsoft    | `CalendarService.syncMeetingToExternalCalendar` (idempotent; CAL-002)                                               |
| Periodic Google calendar synchronization | `MeetingService.syncGoogleCalendars` — Temporal `ringee.calendar-sync` (CAL-005)                                    |
| Imported Google reservations             | `CalendarService.refreshExternalEvents` + `CalendarRepository.replaceExternalEvents` — never Meeting rows (CAL-005) |
| Moving a meeting's external event        | `CalendarService.moveExternalEvent` — from `MeetingService.afterMove` (CAL-002)                                     |
| Fetching a user-supplied web page        | `requirePublicUrl` (+ `htmlToText`) — `services/voice-agents/public-url.ts`                                         |
| Create / edit surface (full screen)      | `AgentScreen` + `useAgentDraft` — `features/ai-voice-agents/`                                                       |
| The rail's quick actions (AGENT-018)     | `VoiceAgentAutomationService` — `services/voice-agents/automations/`                                                |
| Rail pilot flag (both workspace types)   | `voiceAgentAutomationsEnabled` / `assertVoiceAgentAutomations` / `automationAdmissionFilter` — same folder          |
| One rail agent per capability (claim)    | `AiVoiceAgentAutomationRepository.claim`                                                                            |
| Planning reminder calls (AGENT-019)      | `ReminderService.planMeetingCalls` / `planPolicyCalls` + `planReminderCallAt`                                       |
| Placing reminder calls                   | `MeetingReminderCallService` (claim, re-check, dial key) — `voice-agents/automations`                               |
| What an agent knows of past calls        | `VoiceAgentConversationContextService.previousInteractions`                                                         |
| Recording attendance (AGENT-017)         | `VoiceAgentToolService.confirmMeetingAttendance` → `MeetingService.recordAttendance`                                |
| Attendance email delivery (AGENT-020)    | `MeetingEmailService` — `services/meeting-email.service.ts`                                                         |
| An agent moving a handed meeting         | `VoiceAgentToolService.moveMeeting` → `MeetingService.moveForAgent` (AGENT-021)                                     |
| Handing a receptionist's numbers back    | `InboundRouteService.releaseReceptionist` (compare-and-set on `InboundRoute.version`)                               |
| The rail in the dashboard                | `VoiceAgentsRail` — `features/ai-voice-agents/automations/`                                                         |
| Agent → agent handoff (AGENT-021)        | `VoiceAgentHandoffService` — `voice-agents/automations`                                                             |
| Who may act on an agent call             | `VoiceAgentHandoffService.grantFor` — never `agentId` alone                                                         |
| Handoff requests and participations      | `AiVoiceAgentHandoffRepository` (activation row-locked)                                                             |
| Provider handoff capability              | `VoiceAgentTool` `handoff`, `assistantHandoffMode()`                                                                |
| Agent callbacks for a request            | `CallbackService.scheduleAgentCallback` (lease, dial key)                                                           |

## Persistent follow-up objectives (AGENT-022)

- `PendingActionService` / `PendingActionRepository` own the optional
  `PendingActionFollowUp` child of an existing pending action.
- `PendingActionService.recordHumanOutcome` authorizes manual/campaign enrollment,
  in an organization or an enrolled personal workspace (`followUpWorkspaceKey`
  keys the source per workspace);
  `CallRepository.recordOutcome` and `acceptHumanOutcome` persist the semantic
  source revision, objective and first step together. `MeetingRepository.createIfAvailable`
  binds successful booking evidence to the exact execution.
- `PendingActionService.reconcileFollowUp` / `controlFollowUp` own evidence and
  controls; `pending-action-follow-up.persistence.ts` shares transaction helpers
  with the specialized handoff and callback repositories.
- `CallbackTaskRepository.commitFollowUpDispatch` is the final dispatch fence;
  it shares the objective lock with controls. The existing callback tick is the
  executor. See [FOLLOW_UP.md](FOLLOW_UP.md).

## Automatic follow-up activation (Stage 4C, AGENT-023)

- `VoiceAgentAutomationService.followUpReview` / `saveFollowUpConfiguration` /
  `adoptFollowUp` own the shared review; pure decisions (draft parsing, state,
  proposal defaults) live in `voice-agents/automations/follow-up-activation.ts`.
- `FollowUpActivationRepository` persists the row per workspace and version.
- Reminder coverage of an adopted policy: `policyCoversMeeting`
  (`reminders/reminder-call-schedule.ts`); policies are written only through the
  existing reminder-policy path (`configureReminders`).
- Frontend: `features/ai-voice-agents/automations/follow-up/` — the screen, its
  entry helpers (`followUpHref`, `useFollowUpInvitation`) and the first-result
  card. Entry points offer it through `offerOutcomeInvitation` /
  `offerMeetingInvitation`, never by building their own invitation.

## Product analytics and error tracking (Stage 4B, OBS)

| Responsibility               | Owner                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------- |
| Provider SDK                 | `platform/src/analytics/` (`PRODUCT_ANALYTICS_PROVIDER`)                                      |
| Event contract / sanitizer   | `platform/src/analytics/event-contract.ts`, `sanitize.ts`                                     |
| Backend facts and delivery   | `ProductAnalyticsService` (`services/analytics/`) + schedule `ringee.product-analytics-drain` |
| Server exception capture     | `captureJourneyException` → `ProductAnalyticsService.captureException`                        |
| Browser events               | `useAnalytics` (`frontend-shared/hooks/use.analytics.ts`) → `lib/analytics/posthog.ts`        |
| Browser identity / pageviews | `useAnalyticsIdentity`, `AnalyticsSignOut`; `PostHogPageviews` (root layout)                  |
| Which pages are measured     | `frontend-shared/lib/analytics/pages.ts`                                                      |

See [ANALYTICS.md](ANALYTICS.md).

## Contacts and lists

| Responsibility                            | Owner                                                                                                                                                                       |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Programmable contact writes               | `ContactService.createContact`, `upsertContact`, `updateContact` and `deleteConfirmed` (HOOK-009, MCP-002)                                                                  |
| Add a note to a workspace contact         | `ContactService.addNoteForOwner` saves against the scoped parent and emits `note.created` (HOOK-012)                                                                        |
| Reading a contacts CSV                    | `ContactService.parseContactsCsv` — Contacts, Lists and campaign leads (columns: `platform/src/dtos/csv-import.schema.ts`; Apollo/Prospeo exports: `csv-import.formats.ts`) |
| Writing CSV rows as contacts              | `ContactService.importContacts` (Contacts page), `importParsedContacts` (also returns each row's contact id). Campaign leads still keep a copy.                             |
| Contact lists: visibility and permissions | `ContactListService` — `services/contact-lists/` (LIST-001..LIST-004)                                                                                                       |
| Contacts in a list, in work order         | `ContactListRepository.listEntries` (`ContactListEntry.sequence`)                                                                                                           |
| Working a list from the Call page         | `MyDayService.getListNext` / `skipListEntry`, `pickListNext` — `services/my-day/` (LIST-005)                                                                                |

CSV imports retain additional nonempty source columns in `Contact.customFields`.
Original name, email, company and city cells are retained too: importing an existing
number reuses its contact without replacing those canonical fields. Reimports merge
new source values into the existing bag and ignore blank cells.

## Phone numbers

| Responsibility                             | Owner                                                                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser-side normalize / validate / format | `packages/dialer-core/src/phone/normalize.ts` (libphonenumber)                                                                                           |
| Finding numbers in page text               | `packages/dialer-core/src/phone/detect.ts`                                                                                                               |
| Country calling code for a keypad          | `countryCallingCode` — `normalize.ts`                                                                                                                    |
| Server-side normalize + CRM matching       | `normalizePhoneE164`, `phoneSuffix`, `phoneMatchesSuffix`, `phoneNationalNumber` — `platform/src/crm/phone.ts` (libphonenumber, with a lenient fallback) |
| Phone-derived time zone estimate           | `resolvePhoneTimezone` — same file; pinned upstream prefix data, fail closed on ambiguity/non-geographic numbers                                         |
| E.164 validation in agent schemas          | `E164_REGEX` — `packages/agent/src/schemas/common.ts`                                                                                                    |

Two normalizers exist because they run in different places; both are
libphonenumber-backed and agree. The server one additionally keeps a lenient
fallback for the unparseable values CRM records hold. **Do not add a third** —
pick the one matching your runtime.

## Background work

| Responsibility          | Owner                                                             |
| ----------------------- | ----------------------------------------------------------------- |
| Starting durable work   | `OrchestratorService` — `platform/src/temporal/`                  |
| Workflow names & inputs | `platform/src/temporal/contracts.ts` (zero-import)                |
| Workflow definitions    | `apps/orchestrator/src/temporal/workflows.ts` (type-only imports) |
| Periodic jobs           | `apps/orchestrator/src/temporal/schedules.ts`                     |

## Data access

| Responsibility        | Owner                                                           |
| --------------------- | --------------------------------------------------------------- |
| All Prisma access     | repositories in `packages/database/src/database/repositories/`  |
| Raw-SQL ownership     | `workspaceOwnershipSql` — `repositories/workspace-scope.ts`     |
| Claim admission       | `workspaceAdmissionWhere` / `workspaceAdmissionSql` — same file |
| Prisma client / types | `@ringee/database` (re-exports `@prisma/client`)                |
| Transactions          | `prisma.$transaction` inside a repository, not a service        |

## Frontend

| Responsibility                         | Owner                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Client HTTP                            | `useApi()` → `ApiClient` — `frontend-shared/src/hooks/use.api.ts`, `lib/api.ts`                                   |
| Server-component HTTP                  | `apiServer` — `frontend-shared/src/lib/api.server.ts`                                                             |
| Device identity                        | `getRingeeDeviceId` / `DEVICE_ID_HEADER` — `frontend-shared/src/realtime/device-id`                               |
| UI primitives                          | `frontend-shared/src/components/ui`                                                                               |
| Form controls                          | `frontend-shared/src/components/forms/form-*`                                                                     |
| Tables                                 | `useDataTable` + `config/data-table.ts`                                                                           |
| Admin page gate                        | `RoleGuard` — `frontend-shared/src/components/role-guard.tsx`                                                     |
| AI Voice Agents nav access             | `useVoiceAgentModuleAccess` / `isNavItemAvailable` — `frontend-shared/src/hooks/use-voice-agent-access.ts`        |
| Realtime user events                   | `frontend-shared/src/realtime/user-events-client.ts`                                                              |
| Realtime socket mount                  | `AccountLockdownProvider` — `features/security/components/account-lockdown-provider.tsx`                          |
| Inbound call offers (client)           | `features/calls/store/inbound-offers.store.ts`                                                                    |
| Manual dial, from any surface          | `useDial` — `apps/frontend/src/features/calls/hooks/use.dial.ts`                                                  |
| DNC confirmation before a dial         | `confirmDncCall` → `DncPromptDialog` — `features/calls/store/dnc-prompt.store.ts`                                 |
| Public-number warning (dial)           | `confirmPublicNumberCall` → `PublicNumberPromptDialog` — `features/calls/store/public-number-prompt.store.ts`     |
| Campaign calling session UI            | `AgentSessionDialog` → `AgentWorkspace` — `features/dialer/components/`                                           |
| Starting a campaign session            | `AgentWorkspace` (`useDialerSession`); from elsewhere `AgentSessionDialog autoStart` + `SessionStartCard`         |
| A campaign's calling window            | `useCallingWindowText` — `features/campaigns/lib/calling-window.ts`                                               |
| Selling the Organization plan          | `OrganizationUpgradePanel` — `frontend-shared/src/components/organization-upgrade-panel.tsx`                      |
| Creating an organization               | `useOrganizationCreationStore.openDialog()` → `CreateOrganizationDialog` — `features/organizations/`              |
| Back from paying for that plan         | `useOrganizationPurchaseReturn` — `features/organizations/hooks/use-organization-purchase-return.ts`              |
| Announcing a payment (confetti, toast) | `celebratePayment` — `frontend-shared/src/lib/celebrate-payment.ts`                                               |
| Sidebar product updates                | `SidebarUpdates` (`features/offers`) reads eligible `SIDEBAR` offers authored in Backoffice.                      |
| Ringee logo mark (the globe)           | `RingeeMark` / `RINGEE_MARK_PATH` — `frontend-shared/src/components/ringee-mark.tsx`                              |
| Campaign disposition write             | `useDisposeLead` — `apps/frontend/src/features/dialer/hooks/use-dispose-lead.ts`                                  |
| Campaign outcome buttons               | `DispositionGrid` — `apps/frontend/src/features/dialer/components/disposition-grid.tsx`                           |
| Manual post-call buttons               | `PostCallView` — `packages/dialer-ui` (workspace dispositions via `DialerDataClient.listDispositions`)            |
| Workspace dispositions (UI)            | `DispositionsPanel` (`#settings/dispositions`), `useWorkspaceDispositions` — `features/dispositions/`             |
| Picking a campaign's set               | `DispositionPicker` — `features/dispositions/components/disposition-picker.tsx`                                   |
| Canonical outcome → label              | `useEnumLabels().outcome` — `features/call-detail/lib/labels.ts` (`calls.detail.outcomes.*`)                      |
| Playing / saving a recording           | `decryptRecordingToBlob` / `downloadRecording` — `frontend-shared/src/lib/crypto.ts` (REC-001)                    |
| Recording reference for events and MCP | `callRecordingData` — `services/custom-integrations/custom-integration-event-builders.ts`; latest public mp3 only |
| "Download recording" control           | `RecordingDownloadButton` — `features/recordings/components/recording-download-button.tsx`                        |
| Validation 400 → `fields` map          | `validationExceptionFactory` — `apps/backend/src/api/validation-error.ts`                                         |
| `ApiError` → sentence / fields         | `describeApiError`, `fieldErrorsFrom` — `features/ai-voice-agents/lib/api-error.ts`                               |

## Security primitives

| Responsibility                | Owner                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------ |
| Integration API keys          | `platform/src/custom-integrations/api-key.util.ts`                             |
| Public API key guard          | `apps/backend/src/api/guards/custom-integration-api-key.guard.ts`              |
| Public API pacing             | `apps/backend/src/api/guards/public-api-rate-limit.guard.ts` (HOOK-006)        |
| Client idempotency key        | `clientIdempotencyKey` / `VoiceAgentCallService.startCallForClient` (HOOK-008) |
| Scope of a person's own key   | `personalClientScope`, for MCP and the assistant                               |
| Call as an event carries it   | `CustomIntegrationOutboundService.getCallDetail` / `resolveCallId` (HOOK-010)  |
| Outbound webhook signing      | `platform/src/custom-integrations/webhook-signing.util.ts`                     |
| Event catalogue (in & out)    | `platform/src/custom-integrations/event-spec.ts`                               |
| Publishable keys              | `platform/src/sdk/publishable-key.ts`                                          |
| SDK session / OTP / origin    | `platform/src/sdk/*`, `services/sdk/*`                                         |
| Magic-link tokens             | `services/call-session/call-session-access-token.service.ts`                   |
| Shared-call links (CALL-017)  | `CallShareService`, `buildSharedCallView` — `services/call-share/`             |
| Encryption at rest            | `CryptoService` — `platform/src/crypto/`                                       |
| Personal API keys (MCP + CLI) | `PersonalApiKeyService` — `services/mcp-access/`; guard `PersonalApiKeyGuard`  |
| MCP auth, key or OAuth        | `McpAccessService` — `services/mcp-access/`; guard `McpAuthGuard` (MCP-010)    |
| OAuth access tokens           | `OAuthAccessTokenVerifier` — `platform/src/auth/` (Clerk adapter)              |
| MCP OAuth metadata/challenge  | `McpOAuthMetadata` — `apps/backend/src/mcp/mcp-oauth.metadata.ts`              |
| ChatGPT cards on the MCP      | `CHATGPT_APP_CARD_TOOLS` (agent) + `mcp.chatgpt-cards.ts`; `pnpm widgets:sync` |
| `ringee login` device flow    | `CliAuthService` — `services/mcp-access/cli-auth.service.ts`                   |
| MCP / CLI usage metrics       | `McpUsageService` — `services/mcp-access/mcp-usage.service.ts`                 |
| Key / device-code generation  | `platform/src/api-keys/personal-api-key.util.ts`                               |

## Programmable operations (Public API, MCP, CLI)

| Responsibility                                   | Owner                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Every programmable operation and its policy      | Operation catalog — `packages/agent/src/operations` (DP-202)                                                 |
| MCP tool inputs (one schema set)                 | `packages/agent/src/schemas` (`…Shape`); the backend compiles `apps/backend/src/generated/agent-contracts`   |
| Registering an MCP tool                          | `@McpTool(catalogTool(name))` — `apps/backend/src/mcp/mcp.tools.ts` (DP-203)                                 |
| Structured MCP results                           | `McpSettings.build` (the text block's JSON as `structuredContent`, DP-204)                                   |
| `TOOL_CATALOG` (CLI, ChatGPT app, prompts)       | Derived from the catalog — `packages/agent/src/tools/catalog.ts`                                             |
| Parity matrix, MCP / CLI / OpenAPI references    | Generated: `pnpm docs:generate` → `docs/developer-platform/` (DP-206)                                        |
| Agent workspace picker                           | `OrganizationService.listWorkspaces`                                                                         |
| One day of activity (calls, callbacks, meetings) | `DashboardService.getDayActivity`; windows from `dayWindow` / `resolveDashboardRange` (`dashboard-range.ts`) |
| An AI pipeline's results for one context         | `PipelineResultsService.getResults` — `services/ai-pipeline/`                                                |
| Importing lead search results                    | `LeadSearchService.importFromJob` (picks from the job's own snapshot)                                        |

## The assistant (the floating bar)

Not AI Agents (`services/ai-agents`), which finds new leads. The two share the
conversation tables, the ticketed event stream and the Claude adapter; each has
its own turns, tools, billing and privacy rule.

| Responsibility                                  | Owner                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Running one operation, for MCP or the assistant | `runTool` / `parseToolInput` — `apps/backend/src/mcp/mcp.tool-runner.ts` (MCP-012)                                 |
| Which operations it is offered, and exclusions  | `McpAssistantTools`, `ASSISTANT_EXCLUDED_TOOLS` — `apps/backend/src/assistant/`, behind the `ASSISTANT_TOOLS` port |
| Who may use one, and what waits for an OK       | `mayUse` / `needsApproval` — `services/assistant/assistant-policy.ts`                                              |
| The person's authority right now                | `AssistantAuthorityService`                                                                                        |
| A turn: replies, tools, stop, limits            | `AssistantTurnService`; one per conversation, `AssistantTurnLockService`                                           |
| Approvals and undo                              | `AssistantActionsService`; what is shown of each, `AssistantCardsService`; taking it back, `AssistantUndoService`  |
| Charging a reply (BILL-024)                     | `AssistantBillingService`                                                                                          |
| Suggestions, from the person's own data         | `AssistantSuggestionsService`                                                                                      |
| How much it is used, for the backoffice         | `AssistantUsageService` over `AssistantUsageRepository`: counts only (WRK-008), at `/backoffice/assistant`         |
| The bar, the chat and where it shows            | `apps/frontend/src/features/assistant` (`placeOf` in `lib/page.ts`)                                                |

## Provider registries

Adding a provider means registering it, not branching on a string:

- CRM — `platform/src/crm/registry.ts` + `providers/*`
- Enrichment — `platform/src/enrichment/registry.ts` + `providers/*`
- AI — `platform/src/ai-agents/ai-provider.registry.ts` + `providers/*`
- Storage — `platform/src/upload/upload.factory.ts`
- Email — `platform/src/email/email.interface.ts` + providers; whether a send
  was accepted is `wasEmailAccepted` (`email/email-result.ts`). A send that
  must honor its Reply-To, CC, thread headers and idempotency key goes through
  `EmailInterface.send`, which says explicitly whether the provider took it
  (`DEBT-021`)
- Telephony — `TelephonyService.getServiceProvider()`

## Lead qualification

- Configuration validation, typed answers and deterministic scoring:
  `voice-agents/qualification/qualification-scoring.ts`.
- Templates, live/final reconciliation, authorized actions and reporting:
  `LeadQualificationService` and `LeadQualificationBlueprint`.
- Persistence and action journal: `AiVoiceAgentCallRepository`; no parallel
  contact score or voice-call engine.
- Qualification campaign execution: `QualificationCampaignService`, reusing
  `LeadQueueService`, `CallAttemptRepository`, `RetryEngine` and `VoiceAgentCallService`.
- Qualification follow-ups: `CallbackService` and the existing claimed
  `CallbackTask` queue. See [LEAD_QUALIFICATION.md](LEAD_QUALIFICATION.md).
