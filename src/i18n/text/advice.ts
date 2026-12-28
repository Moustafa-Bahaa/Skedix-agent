import type { Urgent, Why } from "@/modules/conversations/advice";
import { text } from "..";

/** What to do next in a conversation, and what shouldn't wait. */
export const advice = text<{ why: Record<Why, string>; urgent: Record<Urgent, string> }>(
  {
    why: {
      settle_first: "نتأكد الأول إن الرد اللي فات وصل",
      account_broken: "الحساب محتاج يتربط تاني قبل ما نقدر نرد",
      looks_spam: "شكله سبام",
      hide_from_people: "يختفي من قدام الناس كمان",
      needs_person: "محتاجة شخص يتابعها",
      write_answer_once: "اكتب إجابتها مرة، والمساعد يستخدمها بعد كده",
      draft_ready: "راجع المسودة وابعتها",
      no_draft: "مفيش مسودة جاهزة",
      window_closed: "عدى 24 ساعة، وميتا مش هتسمح بالرد من هنا. رد من التطبيق نفسه واقفلها",
      no_reply_needed: "مش محتاجة رد غالبًا",
    },
    urgent: {
      unknown_send: "فيه رد مش مؤكد إذا كان وصل. حسمه قبل أي حاجة.",
      hostile: "الشخص متضايق. رد هادي منك إنت أحسن من أي رد جاهز.",
      complaint: "دي شكوى قدام الناس. كل ما الرد يبقى أسرع، يبقى أحسن.",
      job_request: "ده طلب شغل. كلّمه بنفسك.",
    },
  },
  {
    why: {
      settle_first: "First make sure that the last reply arrived",
      account_broken: "The account has to be connected again before we can reply",
      looks_spam: "It looks like spam",
      hide_from_people: "People stop seeing it too",
      needs_person: "Someone should follow this up",
      write_answer_once: "Write the answer once, and the assistant will use it from then on",
      draft_ready: "Review the draft and send it",
      no_draft: "There is no draft ready",
      window_closed: "24 hours have passed, so Meta won't allow a reply from here. Answer in the app itself, then close it",
      no_reply_needed: "It probably doesn't need a reply",
    },
    urgent: {
      unknown_send: "We aren't sure that a reply arrived. Settle that before anything else.",
      hostile: "This person is upset. A calm reply from you beats any ready-made one.",
      complaint: "This is a complaint that everyone can see. The sooner it's answered, the better.",
      job_request: "This is a job request. Talk to them yourself.",
    },
  },
);
