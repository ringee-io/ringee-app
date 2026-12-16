import type { Contact, ContactNote } from "@ringee/database";

export function toContactSummary(contact: Contact) {
  return {
    id: contact.id,
    name: contact.name,
    firstName: contact.firstName,
    lastName: contact.lastName,
    phoneNumber: contact.phoneNumber,
    email: contact.email,
    company: contact.company,
    jobTitle: contact.jobTitle,
    state: contact.locationRegion,
    website: contact.websiteUrl,
    revenue: contact.revenue,
    companySize: contact.companySize,
  };
}

export function toContactNote(note: ContactNote) {
  return {
    id: note.id,
    contactId: note.contactId,
    content: note.content,
    createdAt: note.createdAt,
  };
}
