import { Injectable } from "@nestjs/common";
import { AiToolEvent, AiToolEventKind, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";

@Injectable()
export class AiToolEventRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(input: {
    conversationId: string;
    messageId?: string | null;
    kind: AiToolEventKind;
    payload: Record<string, unknown>;
  }): Promise<AiToolEvent> {
    return this.prisma.aiToolEvent.create({
      data: {
        conversationId: input.conversationId,
        messageId: input.messageId ?? null,
        kind: input.kind,
        payload: input.payload as Prisma.InputJsonValue,
      },
    });
  }

  findById(id: string): Promise<AiToolEvent | null> {
    return this.prisma.aiToolEvent.findUnique({ where: { id } });
  }

  resolve(
    id: string,
    resolutionData: Record<string, unknown>,
  ): Promise<AiToolEvent> {
    return this.prisma.aiToolEvent.update({
      where: { id },
      data: {
        resolved: true,
        resolvedAt: new Date(),
        resolutionData: resolutionData as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Resolves an event once: only the caller that finds it unresolved gets
   * `true`, however many ask at the same moment. `createdAfter` refuses one
   * that has expired in the same write.
   */
  async claim(
    input: {
      id: string;
      conversationId: string;
      kind: AiToolEventKind;
      createdAfter?: Date;
    },
    resolutionData: Record<string, unknown>,
  ): Promise<boolean> {
    const { count } = await this.prisma.aiToolEvent.updateMany({
      where: {
        id: input.id,
        conversationId: input.conversationId,
        kind: input.kind,
        resolved: false,
        ...(input.createdAfter
          ? { createdAt: { gt: input.createdAfter } }
          : {}),
      },
      data: {
        resolved: true,
        resolvedAt: new Date(),
        resolutionData: resolutionData as Prisma.InputJsonValue,
      },
    });
    return count === 1;
  }

  /** What came of an event already claimed, and when it was known. */
  setResolution(
    id: string,
    resolutionData: Record<string, unknown>,
  ): Promise<AiToolEvent> {
    return this.prisma.aiToolEvent.update({
      where: { id },
      data: {
        resolvedAt: new Date(),
        resolutionData: resolutionData as Prisma.InputJsonValue,
      },
    });
  }

  /** Gives a claim back, so what failed can be asked for again. */
  reopen(id: string): Promise<AiToolEvent> {
    return this.prisma.aiToolEvent.update({
      where: { id },
      data: {
        resolved: false,
        resolvedAt: null,
        resolutionData: Prisma.DbNull,
      },
    });
  }

  /** The latest events of a conversation, oldest first. */
  async recentForConversation(
    conversationId: string,
    take: number,
  ): Promise<AiToolEvent[]> {
    const rows = await this.prisma.aiToolEvent.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      take,
    });
    return rows.reverse();
  }

  listForConversation(
    conversationId: string,
    limit = 200,
  ): Promise<AiToolEvent[]> {
    return this.prisma.aiToolEvent.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
      take: limit,
    });
  }

  listPendingConfirmations(conversationId: string): Promise<AiToolEvent[]> {
    return this.prisma.aiToolEvent.findMany({
      where: {
        conversationId,
        kind: "confirmation_request",
        resolved: false,
      },
      orderBy: { createdAt: "asc" },
    });
  }
}
