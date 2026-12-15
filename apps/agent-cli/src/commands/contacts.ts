import { Command } from "commander";
import type {
  CallOutcome,
  ContactSummary,
  ContactListSummary,
  CreateContactInput,
  OutcomeContactSummary,
} from "@ringee-io/agent";
import { getClient, run } from "../client.js";
import {
  c,
  fail,
  heading,
  info,
  json,
  kv,
  line,
  ok,
  sensitivityTag,
  wantsJson,
  warn,
} from "../ui.js";

function printContact(ct: ContactSummary): void {
  const title =
    ct.name ||
    [ct.firstName, ct.lastName].filter(Boolean).join(" ") ||
    ct.phoneNumber;
  line(`${c.bold(title)}  ${c.gray(ct.id)}`);
  kv("phone", ct.phoneNumber);
  kv("email", ct.email);
  kv("company", ct.company);
  kv("title", ct.jobTitle);
  if (ct.lastCallAt) kv("last call", ct.lastCallAt);
}

function printOutcomeContact(ct: OutcomeContactSummary): void {
  const title =
    ct.name ||
    [ct.firstName, ct.lastName].filter(Boolean).join(" ") ||
    ct.phoneNumber;
  line(`${c.bold(title)}  ${c.gray(ct.id)}`);
  kv("phone", ct.phoneNumber);
  kv("email", ct.email);
  kv("company", ct.company);
  kv("title", ct.jobTitle);
  kv("seniority", ct.seniority);
  kv("department", ct.department);
  kv("country", ct.locationCountryCode);
  kv("score", ct.score);
  kv("stage", ct.lifecycleStage);
  kv("last outcome", ct.lastOutcome);
  if (ct.lastCallAt) kv("last call", ct.lastCallAt);
}

function contactCreateOptions(command: Command) {
  return command
    .requiredOption("--phone <e164>", "phone number in E.164 (+14155552671)")
    .option("--name <name>", "display name")
    .option("--first <firstName>", "first name")
    .option("--last <lastName>", "last name")
    .option("--email <email>", "email")
    .option("--title <jobTitle>", "job title")
    .option("--company <organization>", "company name")
    .option("--note <note>", "initial note");
}

function contactCreateInput(options: {
  phone: string;
  name?: string;
  first?: string;
  last?: string;
  email?: string;
  title?: string;
  company?: string;
  note?: string;
}): CreateContactInput {
  return {
    phoneNumber: options.phone,
    name: options.name,
    firstName: options.first,
    lastName: options.last,
    email: options.email,
    jobTitle: options.title,
    organization: options.company,
    note: options.note,
  };
}

export function registerContacts(program: Command): void {
  const tags = program.command("tags").description("Browse workspace tags");
  tags
    .command("list")
    .description("List tags and their ids")
    .action(() =>
      run(async () => {
        const result = await getClient().listTags();
        if (wantsJson()) return json(result);
        heading(`${result.tags.length} tag(s)`);
        for (const tag of result.tags)
          line(`${c.bold(tag.name)}  ${c.gray(tag.id)}`);
      }),
    );

  const lists = program.command("lists").description("Browse contact lists");
  const printList = (list: ContactListSummary) => {
    line(`${c.bold(list.name)}  ${c.gray(list.id)}`);
    kv("contacts", list.contactCount);
    kv("description", list.description);
  };
  lists
    .command("list")
    .description("List accessible contact lists")
    .option("--search <text>")
    .option("--page <n>", "page number", Number)
    .option("--limit <n>", "page size (max 50)", Number)
    .action((opts) =>
      run(async () => {
        const result = await getClient().listContactLists(opts);
        if (wantsJson()) return json(result);
        heading(
          `${result.total} list(s) — page ${result.page}/${result.totalPages}`,
        );
        result.lists.forEach(printList);
      }),
    );
  lists
    .command("get <listId>")
    .description("Show one contact list")
    .action((listId: string) =>
      run(async () => {
        const list = await getClient().getContactList({ listId });
        if (wantsJson()) return json(list);
        printList(list);
      }),
    );
  lists
    .command("contacts <listId>")
    .description("List contacts in a contact list")
    .option("--search <text>")
    .option("--page <n>", "page number", Number)
    .option("--limit <n>", "page size (max 50)", Number)
    .action((listId: string, opts) =>
      run(async () => {
        const result = await getClient().listContactListEntries({
          listId,
          ...opts,
        });
        if (wantsJson()) return json(result);
        heading(
          `${result.total} contact(s) — page ${result.page}/${result.totalPages}`,
        );
        for (const contact of result.contacts) {
          line(
            `${c.bold(contact.name ?? contact.phoneNumber)}  ${c.gray(contact.id)}`,
          );
          kv("phone", contact.phoneNumber);
          kv(
            "disposition",
            contact.disposition.label ?? contact.disposition.key,
          );
        }
      }),
    );

  const contacts = program
    .command("contacts")
    .description("Search, view and manage contacts");

  contacts
    .command("search <query...>")
    .description("Search contacts by name, phone, email or company")
    .option("-p, --page <n>", "page number", (v) => parseInt(v, 10))
    .option("-l, --limit <n>", "page size (max 50)", (v) => parseInt(v, 10))
    .action((queryParts: string[], opts) =>
      run(async () => {
        const res = await getClient().searchContacts({
          query: queryParts.join(" "),
          page: opts.page,
          limit: opts.limit,
        });
        if (wantsJson()) return json(res);
        if (res.contacts.length === 0) {
          warn("No contacts matched.");
          return;
        }
        heading(`${res.total} contact(s) — page ${res.page}/${res.totalPages}`);
        res.contacts.forEach((ct) => {
          line("");
          printContact(ct);
        });
      }),
    );

  contacts
    .command("get <contactId>")
    .description("Fetch full details for a contact")
    .action((contactId: string) =>
      run(async () => {
        const res = await getClient().getContact({ contactId });
        json(res);
      }),
    );

  contacts
    .command("by-outcome <outcomes...>")
    .description(
      "Find contacts by call outcome (e.g. sale interested) to learn the ICP",
    )
    .option(
      "-m, --match <mode>",
      "'any' (default) or 'last' (most recent call only)",
      "any",
    )
    .option("--include-unreachable", "include doNotCall/unsubscribed contacts")
    .option("-p, --page <n>", "page number", (v) => parseInt(v, 10))
    .option("-l, --limit <n>", "page size (max 50)", (v) => parseInt(v, 10))
    .action((outcomes: string[], opts) =>
      run(async () => {
        const res = await getClient().findContactsByOutcome({
          // Raw argv strings; the client's zod schema validates them and throws
          // a friendly error on anything that is not a real CallOutcome.
          outcomes: outcomes as CallOutcome[],
          match: opts.match,
          includeUnreachable: opts.includeUnreachable ?? undefined,
          page: opts.page,
          limit: opts.limit,
        });
        if (wantsJson()) return json(res);
        if (res.contacts.length === 0) {
          warn("No contacts matched those outcomes.");
          return;
        }
        heading(
          `${res.total} contact(s) — ${res.match} match · page ${res.page}/${res.totalPages}`,
        );
        res.contacts.forEach((ct) => {
          line("");
          printOutcomeContact(ct);
        });
      }),
    );

  contactCreateOptions(
    contacts
      .command("create")
      .description("Create a contact (phone required, E.164)"),
  ).action((opts) =>
    run(async () => {
      const res = await getClient().createContact(contactCreateInput(opts));
      if (wantsJson()) return json(res);
      if (!res.ok || !res.contact) {
        fail(res.error || "Could not create contact.");
        return;
      }
      ok("Contact created.");
      line("");
      printContact(res.contact);
    }),
  );

  contactCreateOptions(
    contacts
      .command("upsert")
      .description("Create or update a contact by phone number"),
  )
    .option("--state <region>", "state or region")
    .option("--website <url>", "company website")
    .option("--revenue <range>", "company revenue or range")
    .option("--company-size <range>", "company size or range")
    .option("--source <source>", "contact source")
    .option(
      "--tags <ids>",
      "replace with comma-separated workspace tag IDs (empty string clears tags)",
      (ids: string) =>
        ids === "" ? [] : ids.split(",").map((id) => id.trim()),
    )
    .action((opts) =>
      run(async () => {
        const res = await getClient().upsertContact({
          ...contactCreateInput(opts),
          state: opts.state,
          website: opts.website,
          revenue: opts.revenue,
          companySize: opts.companySize,
          source: opts.source,
          tagIds: opts.tags,
        });
        if (wantsJson()) return json(res);
        if (!res.ok || !res.contact) {
          fail(res.error || "Could not save contact.");
          process.exitCode = 1;
          return;
        }
        ok(res.created ? "Contact created." : "Contact updated.");
        line("");
        printContact(res.contact);
      }),
    );

  contacts
    .command("note <contactId>")
    .description("Append a note to a contact")
    .requiredOption("--content <text>", "note text")
    .action((contactId: string, opts) =>
      run(async () => {
        const res = await getClient().addContactNote({
          contactId,
          content: opts.content,
        });
        if (wantsJson()) return json(res);
        if (!res.ok || !res.note) {
          fail(res.error || "Could not add contact note.");
          process.exitCode = 1;
          return;
        }
        ok("Note added.");
        kv("note ID", res.note.id);
      }),
    );

  contacts
    .command("update <contactId>")
    .description("Update fields on a contact")
    .option("--phone <e164>", "new phone (E.164)")
    .option("--name <name>")
    .option("--first <firstName>")
    .option("--last <lastName>")
    .option("--email <email>")
    .option("--title <jobTitle>")
    .option("--company <organization>")
    .action((contactId: string, opts) =>
      run(async () => {
        const res = await getClient().updateContact({
          contactId,
          phoneNumber: opts.phone,
          name: opts.name,
          firstName: opts.first,
          lastName: opts.last,
          email: opts.email,
          jobTitle: opts.title,
          organization: opts.company,
        });
        if (wantsJson()) return json(res);
        if (!res.ok || !res.contact) {
          fail(res.error || "Could not update contact.");
          return;
        }
        ok("Contact updated.");
        line("");
        printContact(res.contact);
      }),
    );

  contacts
    .command("delete <contactId>")
    .description(
      `${sensitivityTag("destructive")} Soft-delete a contact (double-confirmation required)`,
    )
    .requiredOption(
      "--confirm-phone <e164>",
      "must EXACTLY match the contact's stored phone",
    )
    .option("-y, --yes", "acknowledge this is destructive")
    .action((contactId: string, opts) =>
      run(async () => {
        if (!opts.yes) {
          fail("Refusing to delete without --yes. This is destructive.");
          info("First verify the contact: ringee contacts get <id>");
          info(
            "Then: ringee contacts delete <id> --confirm-phone <storedPhone> --yes",
          );
          process.exitCode = 1;
          return;
        }
        const res = await getClient().deleteContact({
          contactId,
          confirm: true,
          confirmPhoneNumber: opts.confirmPhone,
        });
        if (wantsJson()) return json(res);
        if (!res.ok || !res.deleted) {
          fail(res.error || "Delete was rejected (phone mismatch?).");
          return;
        }
        ok(`Contact deleted (${res.phoneNumber}).`);
      }),
    );
}
