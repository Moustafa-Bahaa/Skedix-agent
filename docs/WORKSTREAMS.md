# مسارات الشغل

## مين مسؤول عن إيه

| المسار | المسؤول | الفرع | الحالة |
|---|---|---|---|
| استقرار النسخة الحالية، والأمان، والاختبارات | Claude | `fix-high-isolation-approvals` ← PR #18 (historical) | سجل قديم، مش مسار نشط |
| تكامل المرحلة 0: وضع المراقبة + الرسايل بنسخ + الاسترجاع | Claude | `integration/phase-0-observe-recovery` ← PR #30 | اندمج؛ الفروع المتراكبة تاريخية، متدمجهاش تاني |
| المرحلة 1: المساعد الذكي وساحة التجربة | Claude | `feat/phase-1-intelligent-agent` ← PR #31 | اندمجت واتنشرت واتجربت على الإنتاج (29 ديسمبر). الـ AI وساحة التجربة ونسخ الرسايل والاسترجاع مقفولين |
| كومنتات بوست خرج من آخر 8 بوستات | Claude، جلسة منفصلة | `fix/comment-sync-post-window` ← PR #32 | خلصت: اندمجت واتنشرت واتأكدنا منها على الإنتاج (29 ديسمبر). لمست `lib/sync.ts` و`lib/meta/comments.ts` و`shared/types.ts`، من غير migration |
| المرحلة 2: محرك معرفة البيزنس | Claude | `feat/phase-2-business-knowledge` ← PR #33 | اندمجت في 1ed01d6 واتنشرت حسب تقرير Claude. لمست `modules/approvals/decisions.ts` و`owner-actions.ts` و`modules/policy/explain.ts` و`shared/errors.ts` و`shared/types.ts` (`DraftSource`)، من غير migration، ومن غير لمس المزامنة |
| Engineering Governance | ChatGPT | `docs/engineering-governance` ← PR #34 | خلصت: اندمجت في `7dcb177` واتنشرت. توثيق بس |
| SKX-09: عدد كومنتات مش معروف | ChatGPT (الباتش)، Claude (التطبيق والتحقق) | `fix/skx09-comment-count` (محلي) | مستني المراجعة. لمس `lib/meta/comments.ts` بس |
| Phase 3 Customer Memory | Claude بعد اعتماد المالك | لم يبدأ | قواعد الجودة والسجل إلزاميين |
| TikTok Integration | ChatGPT | `feat/tiktok-review-callback` | لسه مترفعش وقت كتابة ده |
| المراجعة المستقلة لـ PR #18 | ChatGPT | مراجعة على الـ PR | راجع `ab8e410` |
| القرارات، والموافقات، والمفاتيح، وإعدادات الخدمات | صاحب المشروع (Moustafa) | | |

قواعد الجودة: [ENGINEERING_STANDARDS.md](ENGINEERING_STANDARDS.md). سجل الديون: [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md). PR #19 القديم مش معتمد للدمج. Claude مبيلمسش TikTok. وChatGPT مبيعدلش على فرع Claude، بيكتب ملاحظاته على الـ PR.

## ملفات مشتركة: نسّق قبل ما تلمسها

| الملف | ليه |
|---|---|
| `src/modules/integrations/platform.ts` و`index.ts` | العقد بين النظام وأي منصة |
| `src/lib/outbound.ts` | الباب الوحيد لأي رد |
| `src/modules/events/event.ts` و`engine.ts` | شكل الحدث، والمدخل الوحيد |
| `src/modules/policy/*` و`src/modules/approvals/*` | مين يبعت إيه |
| `src/modules/jobs/job.ts` و`handlers.ts` و`schedule.ts` | أنواع المهام |
| `src/shared/types.ts` و`src/shared/errors.ts` | `Platform`، وأكواد الأخطاء |
| `src/lib/db.ts` و`supabase/migrations/*` | جدول `channels` والقاعدة كلها |
| `src/proxy.ts` | الصفحات المفتوحة من غير دخول |
| `vercel.json` | قفل النشر |

## أرقام الـ migrations

| الرقم | صاحبه | الحالة |
|---|---|---|
| `0001` لـ`0013` | | على الإنتاج |
| `0014` | Claude | على الإنتاج حسب HANDOFF وتقرير النشر؛ مفيش SQL جديد هنا |
| `0015` | محجوز لـ TikTok (ChatGPT) | لسه |
| `0016` | Claude: ملاحظات M1 وM11 وL3 وL4 | لسه |

## عقد `SocialPlatform`

`src/modules/integrations/platform.ts`. النظام ميعرفش غيره، والتوكنات وتقليب الصفحات جوه الـ adapter.

1. أي نداء فشل بيرمي `PlatformError` بأوصافه: `certainlyNotSent` و`gone` و`refused` و`permission` و`rateLimited`. الأوصاف دي بتقرر الإعادة، فلازم تكون صادقة:
   **لو مش متأكد إن الرد ماتبعتش، `certainlyNotSent: false`.** غير كده ممكن العميل ياخد الرد مرتين.
2. `ownReplies` مبترميش خطأ. بترجع `replies` و`gone` و`unread` و`failure`. أي محادثة ماتقرتش **لآخر صفحة** لازم تكون في `unread`: "ملقيناش رد" غير "محدش رد".
3. `newComments` بترجع `gaps` للي ملحقتش تقراه. متسيبش حاجة في صمت.
4. `replyToComment` و`sendPrivateMessage` مبينادوش عليهم غير `lib/outbound.ts`. ولازم يرجعوا رقم الرد.
5. رسالة الخطأ بتتنضف من التوكنات جوه `PlatformError`. لو TikTok ليها شكل توكن مختلف، ضيفه في `SECRETS` في `src/shared/log.ts` ومعاه اختبار.
6. الطلبات لبره من خلال `callOut` بس (مهلة وسطر في السجل)، والعنوان مبيتسجلش.

## عقد `outbound.sendOnce`

1. النية بتتسجل الأول، صف واحد لكل `key`، واللي حجز الصف هو بس اللي بينادي المنصة.
2. الترتيب: حجز ← `stillWanted` ← **هل حد رد من بره؟ (كومنتات بس، كل مرة)** ← إرسال ← تسجيل.
3. النتايج: `sent`، `already_sent`، `superseded` (حد سبق، أو مبقاش مطلوب)، `busy`، `unknown`. بيرمي خطأ بس لو الرد أكيد ماتبعتش.
4. `unknown` عمره ما بيتعاد لوحده.
5. لو المنصة مقدرتش تأكد: التلقائي مبيتبعتش. والشخص بياخد `reply_check_failed`، إلا لو المنصة رفضت السؤال نفسه (`refused`) فبيعدّي على مسؤوليته.
6. الرسايل الخاصة، لما `MESSAGE_LIFECYCLE` يتفعّل: لازم `work` من `lib/message-work.ts`، والإرسال محتاج تصريح من القاعدة قبله على طول. من غيره الكود والقاعدة بيرفضوا. التفاصيل في `MESSAGE_LIFECYCLE_PROPOSAL.md`.

## الأماكن اللي TikTok هيحتاج يغيرها

عشان نتفق عليها بدري. كلها بعد دمج PR #18.

- `Platform` في `shared/types.ts`، وكل `z.enum(["facebook","instagram"])` (events، policy، tools)، وصف جديد في `adapters`.
- قيود `platform in ('facebook','instagram')` في تلات جداول (`0001` و`0002`): محتاجة `0015`.
- الـ Callback المستقل ميحتاجش أي حاجة من دول. لو محتاج يتفتح من غير دخول، ضيف مساره في `PUBLIC_PATHS` في `src/proxy.ts`.
- مسار `/tiktok` محتاج تحقق من التوقيع زي `webhooks/meta`، ومعاه اختبار في `tests/security`.
