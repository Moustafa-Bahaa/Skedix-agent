import type { CommentCategory } from "./rules";

/**
 * What people write to a business for, whatever the business sells. Finer than the inbox's
 * categories (rules.ts), which stay as they are: filters, analytics and policies read those,
 * and CATEGORY_OF says which one an intent belongs to. Pure.
 */
export const INTENTS = [
  "general_question", "product_info", "pricing", "availability", "shipping", "order_tracking", "purchase", "payment", "discount",
  "return", "exchange", "refund", "complaint", "support", "praise", "negative_feedback", "partnership", "job_inquiry", "spam", "abuse", "unclear",
] as const;
export type Intent = (typeof INTENTS)[number];

export const URGENCY = ["low", "normal", "high"] as const;
export type Urgency = (typeof URGENCY)[number];

/** What makes a message one for a person, or one to be careful with. */
export const RISK_FLAGS = ["prompt_injection", "private_data", "payment_data", "refund_demand", "legal_threat", "safety", "threat"] as const;
export type RiskFlag = (typeof RISK_FLAGS)[number];

/** A detail only the person who wrote can give. */
export const DETAILS = ["which_product", "variant", "quantity", "order_number", "location", "date", "problem_details", "request_details"] as const;
export type Detail = (typeof DETAILS)[number];

/** The inbox category of an intent, and the others that are right for it too: an FAQ is a question with a ready answer. */
export const CATEGORY_OF: Record<Intent, { is: CommentCategory; or?: CommentCategory[] }> = {
  general_question: { is: "question", or: ["faq"] },
  product_info: { is: "question", or: ["faq"] },
  pricing: { is: "question", or: ["faq"] },
  availability: { is: "question", or: ["faq"] },
  shipping: { is: "question", or: ["faq"] },
  order_tracking: { is: "question", or: ["faq", "complaint"] },
  purchase: { is: "question", or: ["faq"] },
  payment: { is: "question", or: ["faq"] },
  discount: { is: "question", or: ["faq"] },
  return: { is: "question", or: ["faq", "complaint"] },
  exchange: { is: "question", or: ["faq", "complaint"] },
  refund: { is: "question", or: ["faq", "complaint"] },
  support: { is: "question", or: ["faq", "complaint"] },
  complaint: { is: "complaint" },
  negative_feedback: { is: "complaint" },
  abuse: { is: "complaint", or: ["spam", "other"] },
  praise: { is: "praise" },
  partnership: { is: "job_request" },
  job_inquiry: { is: "job_request" },
  spam: { is: "spam" },
  unclear: { is: "other", or: ["question"] },
};

/** Answering these states a price, or commits to something. */
export const COMMITTING: readonly Intent[] = ["pricing", "discount", "payment", "return", "exchange", "refund"];
