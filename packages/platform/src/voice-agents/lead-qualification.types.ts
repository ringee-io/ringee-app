/** Provider-neutral, additive contracts shared by API clients and voice agents. */
export type QualificationAnswerType =
  | "short_text"
  | "long_text"
  | "number"
  | "currency"
  | "yes_no"
  | "single_selection"
  | "multiple_selection"
  | "date"
  | "email";
export type QualificationOperator =
  | "equals"
  | "not_equals"
  | "greater_than"
  | "less_than"
  | "between"
  | "contains"
  | "is_one_of"
  | "is_answered"
  | "semantic";
export type QualificationValue = string | number | boolean | string[];
export interface QualificationRule {
  id: string;
  operator: QualificationOperator;
  value?: QualificationValue | number[];
  points: number;
  mandatory: boolean;
  disqualify: boolean;
  /** Used only by semantic conditions; the server still owns the final score. */
  description: string;
}
export interface QualificationQuestion {
  id: string;
  fieldName: string;
  text: string;
  description: string;
  answerType: QualificationAnswerType;
  options: string[];
  enabled: boolean;
  required: boolean;
  weight: number;
  followUpInstructions: string;
  rules: QualificationRule[];
  /** An existing workspace custom field definition; validated before save. */
  contactFieldId?: string;
}
export interface QualificationClassification {
  id: string;
  name: string;
  color: string;
  minScore: number;
  maxScore: number;
  qualified: boolean;
  requiredQuestionIds: string[];
}
export type QualificationActionType =
  | "add_tag"
  | "add_to_list"
  | "add_to_campaign"
  | "notify_sales"
  | "webhook"
  | "do_not_contact"
  | "update_contact_status"
  | "schedule_follow_up";
export interface QualificationAction {
  id: string;
  classificationId: string;
  type: QualificationActionType;
  /** Selected resource ID, never a prospect-supplied URL or address. */
  targetId?: string;
  contactStatus?: string;
  delayMinutes?: number;
}
export interface LeadQualificationConfig {
  schemaVersion: 1;
  templateId: string;
  business: {
    productsServices: string;
    idealCustomerProfile: string;
    targetIndustries: string;
    tone: string;
  };
  conversation: {
    greeting: string;
    reason: string;
    objectives: string;
    additionalInstructions: string;
    closing: string;
    objectionHandling: string;
    maxCallSeconds: number;
  };
  questions: QualificationQuestion[];
  classifications: QualificationClassification[];
  incompleteLabel: string;
  disqualifiedLabel: string;
  minimumAnsweredPercent: number;
  scheduling: {
    enabled: boolean;
    minimumScore: number;
    minimumNoticeMinutes: number;
    requiredQuestionIds: string[];
    memberIds: string[];
  };
  actions: QualificationAction[];
}
export interface QualificationAnswer {
  questionId: string;
  value: QualificationValue | null;
  confidence: "confirmed" | "uncertain" | "unknown";
  evidence: string;
  source: "conversation" | "contact";
  semantic: Array<{
    ruleId: string;
    matches: boolean | null;
    evidence: string;
  }>;
}
export interface LeadQualificationResult {
  score: number | null;
  classificationId: string;
  classification: string;
  color: string;
  status: "completed" | "incomplete" | "disqualified";
  qualified: boolean;
  reason: string;
  missingQuestionIds: string[];
  answers: QualificationAnswer[];
  ruleResults: Array<{
    questionId: string;
    ruleId: string;
    matches: boolean | null;
    points: number;
  }>;
  summary: string;
  budget: number | null;
  decisionMakingAuthority: string | boolean | null;
  purchaseTimeline: string | number | null;
  currentSolution: string | null;
  meetingStatus: "booked" | "not_booked" | "unknown";
  followUpStatus: "scheduled" | "not_scheduled" | "unknown";
  painPoints: string[];
  needs: string[];
  objections: string[];
  interestLevel: "high" | "medium" | "low" | "unknown";
  recommendedNextAction: string;
  doNotContact: boolean;
}
export interface QualificationSnapshot {
  authorizedByUserId: string;
  version: number;
  config: LeadQualificationConfig;
  insightIds: Record<string, string>;
}

export interface QualificationCampaignSettings {
  agentId: string;
  excludePreviouslyQualified: boolean;
  requalify: boolean;
  completion: "qualification" | "qualified" | "meeting";
  statuses: string[];
  consentConfirmed: true;
  /** Derived from the authenticated administrator, never accepted from a client. */
  configuredByUserId: string;
}
