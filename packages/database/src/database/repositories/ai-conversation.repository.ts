import { Injectable } from "@nestjs/common";
import { AiAgentType, AiConversation, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";

@Injectable()
export class AiConversationRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(input: {
    userId: string;
    organizationId?: string | null;
    agent: AiAgentType;
    title?: string | null;
    agentState?: Prisma.InputJsonValue | null;
  }): Promise<AiConversation> {
    return this.prisma.aiConversation.create({
      data: {
        userId: input.userId,
        organizationId: input.organizationId ?? null,
        agent: input.agent,
        title: input.title ?? null,
        ...(input.agentState != null ? { agentState: input.agentState } : {}),
      },
    });
  }

  findById(id: string): Promise<AiConversation | null> {
    return this.prisma.aiConversation.findUnique({ where: { id } });
  }

  /**
   * The workspace's conversations; an organization's are shared by its members.
   * The assistant's are not (WRK-008): they are listed only when asked for by
   * name, and only to the person who started them.
   */
  listForOwner(input: {
    userId: string;
    organizationId: string | null;
    agent?: AiAgentType;
    limit?: number;
  }): Promise<AiConversation[]> {
    const where: Prisma.AiConversationWhereInput = {
      archivedAt: null,
      agent: input.agent ?? { not: AiAgentType.assistant },
      ...(input.organizationId
        ? { organizationId: input.organizationId }
        : { userId: input.userId, organizationId: null }),
      ...(input.agent === AiAgentType.assistant
        ? { userId: input.userId }
        : {}),
    };
    return this.prisma.aiConversation.findMany({
      where,
      orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
      take: input.limit ?? 50,
    });
  }

  updateTitle(id: string, title: string): Promise<AiConversation> {
    return this.prisma.aiConversation.update({
      where: { id },
      data: { title },
    });
  }

  updateProviderSelection(
    id: string,
    providerSelection: string | null,
  ): Promise<AiConversation> {
    return this.prisma.aiConversation.update({
      where: { id },
      data: { providerSelection },
    });
  }

  mergeAgentState(
    id: string,
    patch: Record<string, unknown>,
  ): Promise<AiConversation> {
    return this.prisma.aiConversation.update({
      where: { id },
      data: { agentState: patch as Prisma.InputJsonValue },
    });
  }

  /**
   * Changes a few keys of a conversation's state and leaves the rest, in one
   * statement: two writers never overwrite each other's keys.
   */
  async patchAgentState(
    id: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "AiConversation"
      SET "agentState" = COALESCE("agentState", '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb,
          "updatedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "id" = ${id}::uuid
    `;
  }

  /**
   * A summary and where it ends, saved together or not at all. `after` is where
   * the summary it was written from ended: when another one was saved since,
   * this one is dropped, so the conversation never goes back to an older one.
   */
  async saveSummary(
    id: string,
    summary: { text: string; tokens: number | null; through: string },
    after: string | null,
  ): Promise<boolean> {
    const saved = await this.prisma.$executeRaw`
      UPDATE "AiConversation"
      SET "summary" = ${summary.text},
          "summaryTokens" = ${summary.tokens},
          "agentState" = COALESCE("agentState", '{}'::jsonb) || ${JSON.stringify({ summarizedThrough: summary.through })}::jsonb,
          "updatedAt" = (now() AT TIME ZONE 'UTC')
      WHERE "id" = ${id}::uuid
        AND ("agentState" ->> 'summarizedThrough') IS NOT DISTINCT FROM ${after}
    `;
    return saved === 1;
  }

  setSummary(
    id: string,
    summary: string,
    summaryTokens: number | null,
  ): Promise<AiConversation> {
    return this.prisma.aiConversation.update({
      where: { id },
      data: { summary, summaryTokens },
    });
  }

  /** Add to the running AI cost total for a conversation. */
  incrementCost(id: string, amount: number): Promise<AiConversation> {
    return this.prisma.aiConversation.update({
      where: { id },
      data: { totalCostCredits: { increment: amount } },
    });
  }

  touchLastMessageAt(
    id: string,
    at: Date = new Date(),
  ): Promise<AiConversation> {
    return this.prisma.aiConversation.update({
      where: { id },
      data: { lastMessageAt: at },
    });
  }

  archive(id: string): Promise<AiConversation> {
    return this.prisma.aiConversation.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
  }
}
