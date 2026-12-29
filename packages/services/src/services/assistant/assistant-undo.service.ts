import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { ExecutionContext } from "@ringee/platform";
import { ContactService } from "../contact.service";
import { CallbackService } from "../outbound/callback.service";
import { ComplianceService } from "../outbound/compliance.service";

/** What an action left behind: enough to take that back and nothing else. */
export type StoredUndo =
  | { kind: "callback_created"; callbackId: string; at: string }
  | { kind: "callback_moved"; callbackId: string; at: string; from: string }
  | { kind: "contact_created"; contactId: string; at: string }
  | { kind: "note_added"; contactId: string; noteId: string }
  | { kind: "dnc_added"; entryId: string };

/**
 * Takes an action back, with a real operation and never a guess.
 *
 * It is undone only while it stands as the action left it: a callback moved
 * since, a contact somebody used or edited, a number listed again are not this
 * card's to undo. The write that reverses it is the one that checks, so nothing
 * slips in between the two.
 */
@Injectable()
export class AssistantUndoService {
  constructor(
    private readonly callbacks: CallbackService,
    private readonly contacts: ContactService,
    private readonly compliance: ComplianceService,
  ) {}

  /** Throws, having changed nothing, when it can no longer be undone. */
  async run(execution: ExecutionContext, undo: StoredUndo): Promise<void> {
    try {
      await this.reverse(execution, undo);
    } catch (error) {
      // Somebody took it away already.
      if (error instanceof NotFoundException) throw changedSince();
      throw error;
    }
  }

  private async reverse(
    execution: ExecutionContext,
    undo: StoredUndo,
  ): Promise<void> {
    switch (undo.kind) {
      case "callback_created":
        await this.callbacks.cancel(execution, undo.callbackId, {
          ifStillAt: new Date(undo.at),
        });
        return;
      case "callback_moved":
        if (Date.parse(undo.from) <= Date.now())
          throw new ConflictException(
            "The time it had before has passed, so it stays where it is.",
          );
        await this.callbacks.reschedule(
          execution,
          undo.callbackId,
          new Date(undo.from),
          { ifStillAt: new Date(undo.at) },
        );
        return;
      case "note_added":
        await this.contacts.deleteNote(execution, undo.contactId, undo.noteId);
        return;
      case "contact_created":
        if (
          !(await this.contacts.deleteUnused(
            execution,
            undo.contactId,
            new Date(undo.at),
          ))
        )
          throw changedSince();
        return;
      case "dnc_added":
        // That entry and no other: a number listed again since has a new one.
        await this.compliance.deleteDNCById(execution, undo.entryId);
        return;
    }
  }
}

function changedSince(): ConflictException {
  return new ConflictException(
    "This changed since, so it can no longer be undone from here.",
  );
}
