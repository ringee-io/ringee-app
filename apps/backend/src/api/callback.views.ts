import type { CallbackStatus } from "@ringee/database";

export function toCallbackState(callback: {
  id: string;
  scheduledAt: Date;
  status: CallbackStatus;
}) {
  return {
    callbackId: callback.id,
    scheduledAt: callback.scheduledAt,
    status: callback.status,
  };
}

export function toCallbackSummary(
  callback: Parameters<typeof toCallbackState>[0] & {
    note: string | null;
    completedAt: Date | null;
    callId: string | null;
    contact?: {
      id: string;
      name: string | null;
      phoneNumber: string;
      company: string | null;
    } | null;
    campaignLead?: { campaign?: { id: string; name: string } | null } | null;
  },
) {
  const contact = callback.contact;
  const campaign = callback.campaignLead?.campaign;
  return {
    ...toCallbackState(callback),
    note: callback.note,
    completedAt: callback.completedAt,
    callId: callback.callId,
    contact: contact
      ? {
          id: contact.id,
          name: contact.name,
          phoneNumber: contact.phoneNumber,
          company: contact.company,
        }
      : null,
    campaign: campaign ? { id: campaign.id, name: campaign.name } : null,
  };
}
