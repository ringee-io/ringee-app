import { Injectable } from "@nestjs/common";
import {
  AiVoiceAgent,
  AiVoiceAgentCustomVoice,
  AiVoiceAgentKnowledgeSource,
  AiVoiceAgentKnowledgeStatus,
  AiVoiceAgentStatus,
  AiVoiceAgentType,
  Prisma,
} from "@prisma/client";
import {
  buildOwnershipData,
  buildOwnershipFilter,
  OwnershipContext,
} from "@ringee/platform";
import { PrismaService } from "../prisma.service";
import { workspaceOwnershipSql } from "./workspace-scope";

function mergeRetiredInsights(
  analysis: unknown,
  retired: unknown,
): Prisma.InputJsonValue {
  const base =
    analysis && typeof analysis === "object" && !Array.isArray(analysis)
      ? (analysis as Record<string, unknown>)
      : {};
  const ids = new Map<string, { insightGroupId: string; insightId: string }>();
  for (const item of [
    ...(Array.isArray(base.retiredQualificationInsights)
      ? base.retiredQualificationInsights
      : []),
    ...(Array.isArray(retired) ? retired : []),
  ]) {
    if (
      item &&
      typeof item.insightGroupId === "string" &&
      typeof item.insightId === "string"
    )
      ids.set(`${item.insightGroupId}:${item.insightId}`, item);
  }
  return {
    ...base,
    ...(ids.size ? { retiredQualificationInsights: [...ids.values()] } : {}),
  } as Prisma.InputJsonValue;
}

export interface AiVoiceAgentWithSources extends AiVoiceAgent {
  knowledgeSources: AiVoiceAgentKnowledgeSource[];
}

/** A knowledge source together with the agent it currently belongs to. */
export interface AiVoiceAgentKnowledgeSourceWithAgent
  extends AiVoiceAgentKnowledgeSource {
  agent: { id: string; name: string };
}

/**
 * Agents and their knowledge sources. Every workspace-scoped read goes through
 * the ownership filter; `findByIdForOwner` is the only lookup services should
 * use before acting on an agent.
 */
@Injectable()
export class AiVoiceAgentRepository {
  constructor(private readonly prisma: PrismaService) {}

  // ── Agents ───────────────────────────────────────────────────

  /** Agents a number can be routed to: active, provisioned receptionists. */
  listReceptionistCandidates(ctx: OwnershipContext) {
    return this.prisma.aiVoiceAgent.findMany({
      where: {
        ...buildOwnershipFilter(ctx),
        type: AiVoiceAgentType.receptionist,
        deletedAt: null,
        status: "active",
        providerAssistantId: { not: null },
        toolSecretHash: { not: null },
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
  }

  create(
    ctx: OwnershipContext,
    data: Omit<
      Prisma.AiVoiceAgentUncheckedCreateInput,
      "userId" | "organizationId"
    >,
  ): Promise<AiVoiceAgent> {
    return this.prisma.aiVoiceAgent.create({
      data: { ...data, ...buildOwnershipData(ctx) },
    });
  }

  /** Publish the local agent and its automation association before provider I/O. */
  async createForAutomation(
    ctx: OwnershipContext,
    data: Omit<
      Prisma.AiVoiceAgentUncheckedCreateInput,
      "userId" | "organizationId"
    >,
    claim: { id: string; token: string },
  ): Promise<AiVoiceAgent | null> {
    return this.prisma.$transaction(async (tx) => {
      // The claim must be this workspace's: the organization's, or the
      // personal owner's own row (WRK-001).
      const [owner] = await tx.$queryRaw<
        Array<{ claimToken: string | null; agentId: string | null }>
      >`
        SELECT "claimToken", "agentId" FROM "AiVoiceAgentAutomation"
        WHERE "id" = ${claim.id}::uuid AND ${workspaceOwnershipSql(ctx)}
        FOR UPDATE
      `;
      if (!owner || owner.claimToken !== claim.token || owner.agentId)
        return null;
      const agent = await tx.aiVoiceAgent.create({
        data: { ...data, ...buildOwnershipData(ctx) },
      });
      await tx.aiVoiceAgentAutomation.update({
        where: { id: claim.id },
        data: { agentId: agent.id },
      });
      return agent;
    });
  }

  /** Workspace-checked lookup. Never load an agent by id alone. */
  findByIdForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<AiVoiceAgentWithSources | null> {
    return this.prisma.aiVoiceAgent.findFirst({
      where: { id, deletedAt: null, ...buildOwnershipFilter(ctx) },
      include: { knowledgeSources: { orderBy: { createdAt: "asc" } } },
    });
  }

  /**
   * Workspace-checked name lookup for event payloads and other read-only
   * references. Same ownership rule as `findByIdForOwner`, without loading the
   * knowledge sources a reference never needs. A soft-deleted agent still
   * resolves: an event about a past call must name the agent that placed it.
   */
  findRefForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<{ id: string; name: string } | null> {
    return this.prisma.aiVoiceAgent.findFirst({
      where: { id, ...buildOwnershipFilter(ctx) },
      select: { id: true, name: true },
    });
  }

  /**
   * Lookup by the provider's assistant id, used when a provider callback names
   * an assistant. The caller still has to prove the workspace matches.
   */
  findByProviderAssistantId(
    providerAssistantId: string,
  ): Promise<AiVoiceAgent | null> {
    return this.prisma.aiVoiceAgent.findFirst({
      where: { providerAssistantId, deletedAt: null },
    });
  }

  /**
   * Lookup by id alone, for the provider tool callbacks: those arrive with no
   * Ringee session, so the caller proves itself with the agent's shared secret
   * and derives the workspace from this row. Never use it on a request that
   * carries a user.
   */
  findByIdForToolCallback(id: string): Promise<AiVoiceAgent | null> {
    return this.prisma.aiVoiceAgent.findUnique({ where: { id } });
  }

  async listForOwner(
    ctx: OwnershipContext,
    options?: {
      page?: number;
      limit?: number;
      type?: AiVoiceAgentType;
      status?: AiVoiceAgentStatus;
    },
  ): Promise<{
    data: AiVoiceAgent[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = options?.page ?? 1;
    const limit = options?.limit ?? 20;
    const where: Prisma.AiVoiceAgentWhereInput = {
      deletedAt: null,
      ...buildOwnershipFilter(ctx),
      ...(options?.type ? { type: options.type } : {}),
      ...(options?.status ? { status: options.status } : {}),
    };
    const [total, data] = await Promise.all([
      this.prisma.aiVoiceAgent.count({ where }),
      this.prisma.aiVoiceAgent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { data, total, page, limit };
  }

  /** Call counts per agent, for the list screen. */
  async countCallsByAgent(agentIds: string[]): Promise<Map<string, number>> {
    if (agentIds.length === 0) return new Map();
    const rows = await this.prisma.aiVoiceAgentCall.groupBy({
      by: ["agentId"],
      where: { agentId: { in: agentIds } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.agentId, r._count._all]));
  }

  /**
   * The company contexts already written in this workspace, newest first, so a
   * new agent can adopt one instead of retyping it. Only the company columns
   * are selected — this feeds a picker, not an agent load.
   */
  listCompanyContextsForOwner(ctx: OwnershipContext): Promise<
    Array<{
      id: string;
      name: string;
      companyName: string | null;
      companyWebsite: string | null;
      companyDescription: string | null;
    }>
  > {
    return this.prisma.aiVoiceAgent.findMany({
      where: {
        deletedAt: null,
        ...buildOwnershipFilter(ctx),
        OR: [
          { companyName: { not: null } },
          { companyDescription: { not: null } },
        ],
      },
      select: {
        id: true,
        name: true,
        companyName: true,
        companyWebsite: true,
        companyDescription: true,
      },
      orderBy: { updatedAt: "desc" },
      take: 50,
    });
  }

  update(
    id: string,
    data: Prisma.AiVoiceAgentUncheckedUpdateInput,
  ): Promise<AiVoiceAgent> {
    return this.prisma.aiVoiceAgent.update({ where: { id }, data });
  }

  /** Provider work for an older qualification must never publish over a newer save. */
  async updateIfQualificationVersion(
    ctx: OwnershipContext,
    id: string,
    qualificationVersion: number,
    data: Prisma.AiVoiceAgentUncheckedUpdateInput,
    expectedQualificationInsightId?: string | null,
  ): Promise<AiVoiceAgent | null> {
    const where = {
      id,
      qualificationVersion,
      deletedAt: null,
      ...buildOwnershipFilter(ctx),
    };
    if (data.analysisSettings === undefined) {
      const [row] = await this.prisma.aiVoiceAgent.updateManyAndReturn({
        where,
        data,
      });
      return row ?? null;
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgent" WHERE "id"=${id}::uuid AND ${workspaceOwnershipSql(ctx)} FOR UPDATE`;
      const current = await tx.aiVoiceAgent.findFirst({ where });
      if (!current) return null;
      const currentInsightId =
        (
          current.analysisSettings as {
            insightIds?: { qualification?: string };
          } | null
        )?.insightIds?.qualification ?? null;
      if (
        expectedQualificationInsightId !== undefined &&
        currentInsightId !== expectedQualificationInsightId
      )
        return null;
      const retired = (
        current.analysisSettings as {
          retiredQualificationInsights?: unknown;
        } | null
      )?.retiredQualificationInsights;
      const [row] = await tx.aiVoiceAgent.updateManyAndReturn({
        where,
        data: {
          ...data,
          analysisSettings: mergeRetiredInsights(
            data.analysisSettings,
            retired,
          ),
        },
      });
      return row ?? null;
    });
  }

  /** Unpublished resources still need a durable owner after a superseded sync. */
  async retainRetiredQualificationInsights(
    ctx: OwnershipContext,
    id: string,
    retired: Array<{ insightGroupId: string; insightId: string }>,
  ) {
    if (!retired.length) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgent" WHERE "id"=${id}::uuid AND ${workspaceOwnershipSql(ctx)} FOR UPDATE`;
      const row = await tx.aiVoiceAgent.findFirst({
        where: { id, ...buildOwnershipFilter(ctx) },
      });
      if (row)
        await tx.aiVoiceAgent.update({
          where: { id },
          data: {
            analysisSettings: mergeRetiredInsights(
              row.analysisSettings,
              retired,
            ),
          },
        });
    });
  }

  listWithRetiredQualificationInsights(afterId?: string) {
    return this.prisma.aiVoiceAgent.findMany({
      where: {
        ...(afterId ? { id: { gt: afterId } } : {}),
        AND: [
          {
            analysisSettings: {
              path: ["retiredQualificationInsights"],
              not: Prisma.AnyNull,
            },
          },
          {
            analysisSettings: {
              path: ["retiredQualificationInsights"],
              not: [],
            },
          },
        ],
      },
      orderBy: { id: "asc" },
      take: 50,
    });
  }

  /** Serialize the provider mutation with configuration saves. Provider reads
   * stay outside this fence; its single HTTP write has a 30-second timeout. */
  withQualificationSyncFence(
    ctx: OwnershipContext,
    id: string,
    version: number,
    insightId: string | undefined,
    write: () => Promise<void>,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "AiVoiceAgent" WHERE "id"=${id}::uuid AND ${workspaceOwnershipSql(ctx)} FOR UPDATE`;
        const current = await tx.aiVoiceAgent.findFirst({
          where: {
            id,
            qualificationVersion: version,
            deletedAt: null,
            ...buildOwnershipFilter(ctx),
            ...(insightId
              ? {
                  analysisSettings: {
                    path: ["insightIds", "qualification"],
                    equals: insightId,
                  },
                }
              : {}),
          },
          select: { id: true },
        });
        if (current) await write();
      },
      { timeout: 60_000 },
    );
  }

  /** Every pinned call retains its definition until finalization, including
   * terminal rows whose conversation/analysis delivery has not arrived yet. */
  async hasPendingQualificationInsight(agentId: string, insightId: string) {
    return !!(await this.prisma.aiVoiceAgentCall.findFirst({
      where: {
        agentId,
        qualificationCompletedAt: null,
        qualificationSnapshot: {
          path: ["insightIds", "qualification"],
          equals: insightId,
        },
      },
      select: { id: true },
    }));
  }

  /** Preserve a concurrent sync's analysis and retirement list. */
  async removeRetiredQualificationInsight(
    id: string,
    expectedAnalysis: Prisma.InputJsonValue,
    analysis: Prisma.InputJsonValue,
  ) {
    return this.prisma.aiVoiceAgent.updateMany({
      where: { id, analysisSettings: { equals: expectedAnalysis } },
      data: { analysisSettings: analysis },
    });
  }

  softDelete(id: string): Promise<AiVoiceAgent> {
    return this.prisma.aiVoiceAgent.update({
      where: { id },
      data: { deletedAt: new Date(), status: AiVoiceAgentStatus.disabled },
    });
  }

  // ── Custom voices ────────────────────────────────────────────

  listCustomVoicesForOwner(ctx: OwnershipContext) {
    return this.prisma.aiVoiceAgentCustomVoice.findMany({
      where: buildOwnershipFilter(ctx),
      orderBy: { createdAt: "desc" },
    });
  }

  findCustomVoiceByRequestKey(ctx: OwnershipContext, requestKey: string) {
    return this.prisma.aiVoiceAgentCustomVoice.findFirst({
      where: { requestKey, ...buildOwnershipFilter(ctx) },
    });
  }

  /** Worker-only scan. Ownership is reconstructed per row before settlement. */
  listUnsettledCustomVoices(afterId?: string) {
    return this.prisma.aiVoiceAgentCustomVoice.findMany({
      where: {
        chargedAt: null,
        status: { in: ["pending", "ready"] },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: "asc" },
      take: 100,
    });
  }

  /** Only the request that inserts the reservation may upload to the provider. */
  async reserveCustomVoice(
    ctx: OwnershipContext,
    data: Omit<
      Prisma.AiVoiceAgentCustomVoiceUncheckedCreateInput,
      "userId" | "organizationId"
    >,
  ): Promise<{ created: boolean; voice: AiVoiceAgentCustomVoice }> {
    try {
      const voice = await this.prisma.aiVoiceAgentCustomVoice.create({
        data: { ...data, ...buildOwnershipData(ctx) },
      });
      return { created: true, voice };
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2002"
      )
        throw error;
      const targets = Array.isArray(error.meta?.target)
        ? error.meta.target.map((target) =>
            String(target).replace(/"/g, "").toLowerCase(),
          )
        : [];
      if (
        !targets.some(
          (target) =>
            target === "requestkey" || target.endsWith("_requestkey_key"),
        )
      )
        throw error;
      const voice = await this.prisma.aiVoiceAgentCustomVoice.findFirstOrThrow({
        where: { requestKey: data.requestKey, ...buildOwnershipFilter(ctx) },
      });
      return { created: false, voice };
    }
  }

  async updateCustomVoice(
    ctx: OwnershipContext,
    id: string,
    data: Pick<
      Prisma.AiVoiceAgentCustomVoiceUpdateManyMutationInput,
      "providerCloneId" | "voiceId" | "status" | "lastError" | "chargedAt"
    >,
  ) {
    await this.prisma.aiVoiceAgentCustomVoice.updateMany({
      where: { id, ...buildOwnershipFilter(ctx) },
      data,
    });
    return this.prisma.aiVoiceAgentCustomVoice.findFirstOrThrow({
      where: { id, ...buildOwnershipFilter(ctx) },
    });
  }

  // ── Knowledge sources ────────────────────────────────────────

  createKnowledgeSource(
    data: Prisma.AiVoiceAgentKnowledgeSourceUncheckedCreateInput,
  ): Promise<AiVoiceAgentKnowledgeSource> {
    return this.prisma.aiVoiceAgentKnowledgeSource.create({ data });
  }

  listKnowledgeSources(
    agentId: string,
  ): Promise<AiVoiceAgentKnowledgeSource[]> {
    return this.prisma.aiVoiceAgentKnowledgeSource.findMany({
      where: { agentId },
      orderBy: { createdAt: "asc" },
    });
  }

  findKnowledgeSource(
    agentId: string,
    id: string,
  ): Promise<AiVoiceAgentKnowledgeSource | null> {
    return this.prisma.aiVoiceAgentKnowledgeSource.findFirst({
      where: { id, agentId },
    });
  }

  /**
   * Every source in the caller's workspace, whichever agent it sits on, so one
   * document can be reused instead of uploaded again. Scoped through the
   * agent's own ownership fields — a source has no tenancy of its own.
   */
  listKnowledgeSourcesForOwner(
    ctx: OwnershipContext,
  ): Promise<AiVoiceAgentKnowledgeSourceWithAgent[]> {
    return this.prisma.aiVoiceAgentKnowledgeSource.findMany({
      where: { agent: { deletedAt: null, ...buildOwnershipFilter(ctx) } },
      include: { agent: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  /** The workspace-checked lookup for a source the caller named by id alone. */
  findKnowledgeSourceForOwner(
    ctx: OwnershipContext,
    id: string,
  ): Promise<AiVoiceAgentKnowledgeSourceWithAgent | null> {
    return this.prisma.aiVoiceAgentKnowledgeSource.findFirst({
      where: { id, agent: { deletedAt: null, ...buildOwnershipFilter(ctx) } },
      include: { agent: { select: { id: true, name: true } } },
    });
  }

  updateKnowledgeSource(
    id: string,
    data: Prisma.AiVoiceAgentKnowledgeSourceUncheckedUpdateInput,
  ): Promise<AiVoiceAgentKnowledgeSource> {
    return this.prisma.aiVoiceAgentKnowledgeSource.update({
      where: { id },
      data,
    });
  }

  setKnowledgeSourceStatus(
    id: string,
    status: AiVoiceAgentKnowledgeStatus,
    lastError?: string | null,
  ): Promise<AiVoiceAgentKnowledgeSource> {
    return this.prisma.aiVoiceAgentKnowledgeSource.update({
      where: { id },
      data: { status, lastError: lastError ?? null },
    });
  }

  deleteKnowledgeSource(id: string): Promise<AiVoiceAgentKnowledgeSource> {
    return this.prisma.aiVoiceAgentKnowledgeSource.delete({ where: { id } });
  }
}
