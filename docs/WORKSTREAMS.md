# مسارات الشغل

## مين مسؤول عن إيه

من 28 ديسمبر 2026، بعد نشر PR #18:

| الدور | المسؤول |
|---|---|
| قيادة التطوير وكتابة الكود: ترتيب المراحل، والتصميم، والـ PRs، والـ migrations، وTikTok | **ChatGPT** |
| الاختبارات المحلية (في الذاكرة وPostgres 17)، والمراجعة المستقلة لكل PR، وأي مهمة محتاجة متصفح (Vercel وSupabase وميتا والتطبيق نفسه) | **Claude** |
| القرارات، والموافقات، والمفاتيح، وإعدادات الخدمات | صاحب المشروع (Moustafa) |

### الدورة

1. ChatGPT بيفتح فرع وDraft PR، وبيكتب فيه: اللي اتغير، والملفات المشتركة اللي اتلمست، وهل فيه migration.
2. Claude بيشغّل الاختبارات محليًا على نفس الـ commit، وبيراجع، وبيكتب على الـ PR: رقم الـ commit، والنتايج الفعلية، والملاحظات. **مبيكتبش كود على فرع ChatGPT.**
3. إصلاح الملاحظات على ChatGPT. لو صاحب المشروع طلب من Claude يكتب كود، بيبقى على فرع لوحده.
4. صاحب المشروع بيوافق على كل خطوة لوحدها: migration، أو دمج (وهو النشر)، أو إعداد.
5. Claude بينفذ خطوات الإنتاج من المتصفح بعد الموافقة، وبيكتب النتيجة في HANDOFF.

اللي كتب الكود مبيعتمدوش بنفسه.

| المسار | الفرع | الحالة |
|---|---|---|
| استقرار النسخة الحالية والأمان | PR #18 | اتدمج واتنشر |
| TikTok Integration (ChatGPT) | `feat/tiktok-review-callback` | لسه مترفعش. PR #18 مبقاش مانع |
| فحص الـ webhook (Claude) | | خلص: META_WEBHOOK_AUDIT. فاضل قرارات صاحب المشروع |
| قياس الاستهلاك (Claude) | | 29 ديسمبر |

## ملفات مشتركة: اكتبها في الـ PR لو لمستها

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
| `0001` لـ`0014` | | على الإنتاج |
| `0015` | TikTok (ChatGPT) | محجوز |
| `0016` | ملاحظات M1 وM11 وL3 وL4 (ChatGPT، ومراجعة Claude) | محجوز |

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

## الأماكن اللي TikTok هيحتاج يغيرها

PR #18 اتدمج، فالطريق مفتوح.

- `Platform` في `shared/types.ts`، وكل `z.enum(["facebook","instagram"])` (events، policy، tools)، وصف جديد في `adapters`.
- قيود `platform in ('facebook','instagram')` في تلات جداول (`0001` و`0002`): محتاجة `0015`.
- الـ Callback المستقل ميحتاجش أي حاجة من دول. لو محتاج يتفتح من غير دخول، ضيف مساره في `PUBLIC_PATHS` في `src/proxy.ts`.
- مسار `/tiktok` محتاج تحقق من التوقيع زي `webhooks/meta`، ومعاه اختبار في `tests/security`.
