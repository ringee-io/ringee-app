import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import {
  CallbackTaskRepository,
  PrismaClient,
  ReminderRepository,
  ReminderStatus,
  ReminderSubjectType,
} from "@ringee/database";
import { CallbackService } from "../outbound/callback.service";
import { ReminderService } from "./reminder.service";

const url = process.env.RINGEE_REMINDER_TEST_DATABASE_URL;

it(
  "moves callback reminders and repairs same-time retries on PostgreSQL",
  {
    skip: !url,
    timeout: 30_000,
  },
  async () => {
    const target = new URL(url!);
    assert.ok(["127.0.0.1", "localhost"].includes(target.hostname));
    assert.match(target.pathname, /_test$/);
    const prisma = new PrismaClient({ datasourceUrl: url });
    const db = prisma as never;
    const callbacks = new CallbackTaskRepository(db);
    const reminders = new ReminderRepository(db);
    const notificationService = new ReminderService(
      reminders,
      {} as never,
      callbacks,
      {} as never,
      {} as never,
      [],
      {} as never,
      {} as never,
      {} as never,
    );
    const service = new CallbackService(
      callbacks,
      {} as never,
      {} as never,
      notificationService,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const owner = { userId: randomUUID(), organizationId: null };
    const subject = {
      ...owner,
      subjectType: ReminderSubjectType.callback,
      subjectId: randomUUID(),
    };
    const original = new Date(Date.now() + 3_600_000);
    const moved = new Date(original.getTime() + 3_600_000);
    const key = (offset: number) =>
      `callback:${subject.subjectId}:T-${offset}m`;
    const row = (offset: number) =>
      prisma.reminder.findUniqueOrThrow({ where: { dedupeKey: key(offset) } });

    try {
      await prisma.user.create({ data: { id: owner.userId } });
      const contact = await prisma.contact.create({
        data: { ...owner, phoneNumber: "+12025550123" },
      });
      await prisma.callbackTask.create({
        data: {
          ...owner,
          id: subject.subjectId,
          contactId: contact.id,
          scheduledAt: original,
        },
      });
      await notificationService.scheduleForSubject({
        ...subject,
        fireAt: original,
        offsetsMinutes: [15, 5, 30],
      });
      const first = await row(15);
      const second = await row(5);
      await prisma.reminder.update({
        where: { id: first.id },
        data: { status: ReminderStatus.cancelled },
      });

      // An ordinary create replay cannot restore a cancelled reminder.
      await notificationService.scheduleForSubject({
        ...subject,
        fireAt: original,
      });
      assert.equal((await row(15)).status, ReminderStatus.cancelled);
      await reminders.snooze(second.id, original);

      await service.reschedule(owner, subject.subjectId, moved);
      for (const [offset, id] of [
        [15, first.id],
        [5, second.id],
      ] as const) {
        const updated = await row(offset);
        assert.equal(updated.id, id);
        assert.equal(updated.status, ReminderStatus.pending);
        assert.equal(updated.snoozedUntil, null);
        assert.equal(
          updated.fireAt.getTime(),
          moved.getTime() - offset * 60_000,
        );
      }
      assert.equal((await row(30)).status, ReminderStatus.cancelled);

      // A delivery that read the previous slot cannot close the moved reminder.
      assert.equal(await reminders.markSent(second), false);
      assert.equal(await reminders.markFailed(second, "stale"), false);
      assert.equal((await row(5)).status, ReminderStatus.pending);

      assert.equal(await reminders.markSent(await row(5)), true);
      await prisma.reminder.update({
        where: { id: first.id },
        data: { status: ReminderStatus.cancelled },
      });
      await service.reschedule(owner, subject.subjectId, moved);
      assert.equal((await row(15)).status, ReminderStatus.pending);
      assert.equal((await row(5)).status, ReminderStatus.sent);
      assert.equal(await prisma.reminder.count({ where: subject }), 3);

      // A delayed projection for the previous appointment cannot undo the move.
      await notificationService.rescheduleForSubject({
        ...subject,
        fireAt: original,
      });
      assert.equal(
        (await row(15)).fireAt.getTime(),
        moved.getTime() - 15 * 60_000,
      );
    } finally {
      await prisma.user.deleteMany({ where: { id: owner.userId } });
      await prisma.$disconnect();
    }
  },
);
