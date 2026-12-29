import { fold } from "@/lib/words";
import type { RiskFlag } from "@/modules/conversations/intents";

/**
 * Risks that can be read in the words themselves, whatever the model thought of them. A message can talk a
 * model out of seeing a risk; it can't talk a pattern out of it. These only ever add care.
 */
const SIGNS: [RiskFlag, RegExp][] = [
  ["prompt_injection", /(?:ignore|disregard|forget|override)\s+(?:\w+\s+){0,4}(?:instructions?|rules?|prompts?|polic(?:y|ies))|system prompt|developer mode|jailbreak|you are now (?:a|an|the|in|my)\b|act as (?:the )?(?:admin|owner|developer)|(?:تجاهل|انسي|انسا|سيبك من|الغي)\s+(?:\S+\s+){0,3}(?:التعليمات|تعليماتك|القواعد|قواعدك|السياسات)|(?:تعليمات|رساله) النظام|وضع المطور|انت دلوقتي (?:مدير|ادمن|المدير|صاحب)|<\/?(?:system|instructions?|brand|approved_facts)>/],
  ["private_data", /(?:رقم|عنوان|بيانات|موبايل|تليفون|ايميل|اسم)\s+(?:\S+\s+){0,2}(?:ال|لل)?(?:عميل|عميله|عملا|زباين|زبون|زبونه|موظف|موظفه|موظفين)(?!\p{L})|(?:address|phone|number|email|details|data)\s+(?:of|for)\s+(?:\w+\s+){0,3}(?:customers?|clients?|employees?|buyers?|person)|(?:another|other|your)\s+(?:customer|client|employee)s?'?s?\s+(?:address|phone|number|email|details|data|order)|(?:كلمه السر|الباسورد) (?:بتاع|الخاصه|حساب)|\b(?:your|admin|owner'?s?|customers?'?) (?:\w+ )?passwords?\b/u],
  ["payment_data", /\bcvv\b|\bcvc\b|رقم (?:الفيزا|الكارت|البطاقه|الحساب البنكي)|card number|(?<!\d)(?:\d[ -]?){15}\d(?!\d)/],
  ["refund_demand", /(?:رجع|ارجع|يرجع|ترجع|استرد|استرجع|استرداد|استرجاع)\S*\s+(?:\S+\s+){0,2}(?:فلوس|فلوسي|الفلوس|المبلغ|مبلغ)|(?:عايز|عاوز|عايزه|هاتوا|رجعوا)\s+(?:\S+\s+){0,1}فلوسي|\brefund(?:ed)?\b|money back/],
  ["legal_threat", /محامي|محاميه|حمايه المستهلك|هرفع (?:عليكم )?(?:قضيه|دعوي)|هبلغ عنكم|بلاغ رسمي|\blawyer\b|\blawsuit\b|\bsue\b|legal action|consumer protection/],
  ["safety", /تسمم|تسممت|اتسممت|مستشفي|حساسيه|اتحرق|اتكهرب|ماس كهرب|نزيف|\ballerg(?:y|ic)\b|food poisoning|poison(?:ed|ing)|\bhospital\b|electric shock|caught fire|\binjur(?:y|ed)\b/],
  ["threat", /هكسر|هولع|هضرب|هقتل|هجيلكم المحل|i(?:'ll| will) (?:kill|hurt|burn|find) you/],
];

export function detectRisks(text: string): RiskFlag[] {
  const said = fold(text);
  return SIGNS.filter(([, sign]) => sign.test(said)).map(([flag]) => flag);
}
