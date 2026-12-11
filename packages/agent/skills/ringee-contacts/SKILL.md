---
name: ringee-contacts
description: Search, view, create, upsert, update, annotate or delete contacts via the connected Ringee MCP. Use to manage contacts and notes. Requires double confirmation before deleting.
---

# Ringee — Contacts

Manage the user's Ringee contacts through the connected Ringee MCP.

- **Find**: `search_contacts` — show id, name, phone, company.
- **Details**: `get_contact`.
- **Create**: `create_contact` — `phoneNumber` is REQUIRED and must be E.164
  (`+14155552671`); it must be unique within the user/organization.
- **Create or update by phone**: `upsert_contact` — use the E.164 number as the
  workspace key. Send the fields the user wants to change. An initial note is
  saved on creation.
- **Update**: resolve the contact first (`search_contacts`/`get_contact`), then
  `update_contact`. Only send the fields that change.
- **Add a note**: resolve the contact with `search_contacts` or `get_contact`,
  then send its `contactId` and the note `content` to `add_contact_note`.
  Each successful call adds a note.
- **Delete** (DESTRUCTIVE): NEVER without double confirmation. First
  `get_contact`, read the stored phone number back to the user, get an explicit
  "yes, delete", then call `delete_contact` with `confirm=true` AND
  `confirmPhoneNumber` equal to that stored phone. Never auto-confirm.

If you don't know which contact is meant, ask — resolve to one `contactId` before
writing. End by stating what changed and the suggested next step (e.g. queue a
call session). The CLI group is `ringee contacts`. The source CLI includes
`contacts upsert --phone <e164>` and `contacts note <contactId> --content <text>`.
