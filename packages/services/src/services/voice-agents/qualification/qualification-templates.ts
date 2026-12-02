import type {
  LeadQualificationConfig,
  QualificationQuestion,
} from "@ringee/platform";
import { BadRequestException } from "@nestjs/common";

const question = (
  id: string,
  text: string,
  answerType: QualificationQuestion["answerType"],
  weight = 25,
): QualificationQuestion => ({
  id,
  fieldName: id,
  text,
  answerType,
  description: "",
  options: [],
  enabled: true,
  required: true,
  weight,
  followUpInstructions: "Ask for clarification when the answer is unclear.",
  rules: [
    {
      id: `${id}_answered`,
      operator: "is_answered",
      points: weight,
      mandatory: false,
      disqualify: false,
      description: "",
    },
  ],
});
const bant = (): QualificationQuestion[] => [
  {
    ...question("budget", "What is your estimated monthly budget?", "currency"),
    rules: [
      {
        id: "budget_threshold",
        operator: "greater_than",
        value: 1000,
        points: 25,
        mandatory: false,
        disqualify: false,
        description: "",
      },
    ],
  },
  {
    ...question(
      "authority",
      "Are you responsible for making purchasing decisions?",
      "yes_no",
    ),
    rules: [
      {
        id: "authority_yes",
        operator: "equals",
        value: true,
        points: 25,
        mandatory: false,
        disqualify: false,
        description: "",
      },
    ],
  },
  {
    ...question(
      "need",
      "What problem are you currently trying to solve?",
      "long_text",
    ),
    rules: [
      {
        id: "clear_need",
        operator: "semantic",
        points: 25,
        mandatory: false,
        disqualify: false,
        description:
          "The prospect describes a concrete business problem the company can address, rather than general curiosity.",
      },
    ],
  },
  {
    ...question(
      "timeline",
      "In how many days are you planning to implement a solution?",
      "number",
    ),
    rules: [
      {
        id: "timeline_30",
        operator: "between",
        value: [0, 30],
        points: 25,
        mandatory: false,
        disqualify: false,
        description: "",
      },
    ],
  },
];

export const QUALIFICATION_TEMPLATES = [
  {
    id: "bant",
    name: "BANT",
    description: "Budget, authority, need and timeline.",
  },
  {
    id: "basic",
    name: "Basic Lead Qualification",
    description: "Understand the prospect's needs and interest.",
  },
  {
    id: "b2b",
    name: "B2B Sales Qualification",
    description: "Company fit, decision makers and buying readiness.",
  },
  {
    id: "real_estate",
    name: "Real Estate Lead Qualification",
    description: "Property needs, financing and timing.",
  },
  {
    id: "agency",
    name: "Agency and Professional Services",
    description: "Project scope, budget and decision process.",
  },
  {
    id: "saas",
    name: "SaaS Lead Qualification",
    description: "Team size, current tools and product fit.",
  },
  {
    id: "custom",
    name: "Custom Qualification",
    description: "Start with an empty questionnaire.",
  },
] as const;

export function qualificationTemplate(
  templateId = "bant",
): LeadQualificationConfig {
  if (!QUALIFICATION_TEMPLATES.some((template) => template.id === templateId))
    throw new BadRequestException("Choose an existing qualification template.");
  let questions = bant();
  switch (templateId) {
    case "custom":
      questions = [];
      break;
    case "basic":
      questions = [
        question(
          "need",
          "What problem are you trying to solve?",
          "long_text",
          50,
        ),
        question(
          "interest",
          "Would you like to explore a solution?",
          "yes_no",
          50,
        ),
      ];
      questions[1].rules[0] = {
        ...questions[1].rules[0],
        operator: "equals",
        value: true,
      };
      break;
    case "b2b":
      questions.push(
        question(
          "industry",
          "What industry does your company operate in?",
          "short_text",
          0,
        ),
        question(
          "employees",
          "How many employees does your company have?",
          "number",
          0,
        ),
      );
      break;
    case "real_estate":
      questions = [
        question(
          "property",
          "What kind of property are you looking for?",
          "short_text",
        ),
        question("budget", "What is your property budget?", "currency"),
        question("financing", "Has your financing been approved?", "yes_no"),
        question("timeline", "When would you like to move?", "date"),
      ];
      questions[2].rules[0] = {
        ...questions[2].rules[0],
        operator: "equals",
        value: true,
      };
      break;
    case "agency":
      questions[2].text =
        "What project do you need help with, and what would success look like?";
      break;
    case "saas":
      questions.push(
        question(
          "current_solution",
          "What solution are you using today?",
          "short_text",
          0,
        ),
        question(
          "employees",
          "How many people would use the product?",
          "number",
          0,
        ),
      );
      break;
  }
  return {
    schemaVersion: 1,
    templateId,
    business: {
      productsServices: "",
      idealCustomerProfile: "",
      targetIndustries: "",
      tone: "Friendly, professional and concise",
    },
    conversation: {
      greeting: "",
      reason:
        "Understand your needs and see whether our services could be useful.",
      objectives:
        "Learn about the prospect's situation, evaluate fit and agree on an appropriate next step.",
      additionalInstructions: "",
      closing: "Thank you for your time.",
      objectionHandling:
        "Acknowledge concerns, answer honestly from the knowledge base, and respect a clear no.",
      maxCallSeconds: 600,
    },
    questions,
    classifications: [
      {
        id: "hot",
        name: "Hot",
        color: "#dc2626",
        minScore: 80,
        maxScore: 100,
        qualified: true,
        requiredQuestionIds: [],
      },
      {
        id: "warm",
        name: "Warm",
        color: "#d97706",
        minScore: 50,
        maxScore: 79,
        qualified: false,
        requiredQuestionIds: [],
      },
      {
        id: "cold",
        name: "Cold",
        color: "#2563eb",
        minScore: 0,
        maxScore: 49,
        qualified: false,
        requiredQuestionIds: [],
      },
    ],
    incompleteLabel: "Incomplete",
    disqualifiedLabel: "Disqualified",
    minimumAnsweredPercent: 75,
    scheduling: {
      enabled: false,
      minimumScore: 80,
      minimumNoticeMinutes: 60,
      requiredQuestionIds: [],
      memberIds: [],
    },
    actions: [],
  };
}
