# Skedix Agent: المرحلة الأولى (BBCode)

طبقة الذكاء الاصطناعي اللي هتبقى جوه Skedix. في المرحلة دي بتشتغل على صفحة BBCode على Facebook وحساب Instagram بتاعها بس، وبطريقة "موافقة الأول": الـ agent بيجهّز، وإنت اللي بتوافق.

## بيعمل إيه

1. **الكابشن:** تكتب الموضوع، فيكتبلك اقتراحين، كل اقتراح فيه نسخة لـ Facebook ونسخة لـ Instagram وهاشتاجات وسؤال في الآخر يفتح نقاش.
2. **خطة الأسبوع:** بيقرا أداء آخر 30 يوم ويقترح مواضيع ومواعيد للأسبوع الجاي.
3. **الكومنتات:** أي كومنت جديد بيوصل لحظياً عن طريق Webhook من Meta، وبعدها:
   - الموديل السريع بيصنّفه: مدح، سؤال متكرر، سؤال، شكوى، طلب شغل، سبام.
   - السبام بيتساب، والشكاوى وطلبات الشغل بتظهرلك من غير رد.
   - الباقي بيتكتبله رد، وبيستنى موافقتك في صفحة الموافقات. تقدر تعدّل الرد قبل ما يتبعت.
4. **الرد التلقائي:** مقفول افتراضياً. لما تفتحه، بيرد لوحده على المدح والأسئلة المتكررة بس، وبشروط (تحت في جزء الأمان).
5. **التقرير الأسبوعي:** كل سبت الساعة 10 الصبح بتوقيت القاهرة: أحسن بوست وأضعف بوست والسبب، واقتراحات للأسبوع الجاي.

## المرحلة التانية: أكتر من عميل وصندوق وارد واحد

1. كل عميل ليه **مساحة شغل** لوحده: صفحاته، وطريقة كلامه، وأسئلته المتكررة، والرد التلقائي.
2. الدخول بالإيميل والباسورد أو بجوجل (Supabase Auth)، بدل الباسورد الواحد.
3. الصفحات بتتربط من **الإعدادات** بزرار "اربط صفحة فيسبوك"، وحساب إنستجرام المربوط بالصفحة بيتربط معاها. توكن الصفحة بيتحفظ متشفر.
4. الكومنتات والرسايل الخاصة من فيسبوك وإنستجرام في صندوق وارد واحد.
5. المساعد بيتعلم من تعديلاتك على الردود قبل ما تبعتها.
6. تنبيهات مجانية على تليجرام لطلبات الشغل والشكاوى.

### خطوات التشغيل

1. **قاعدة البيانات:** في Supabase افتح SQL Editor، وشغّل `supabase/migrations/0002_workspaces_inbox.sql`. ده بيضيف جداول جديدة بس، ومش بيلمس القديمة.
2. **الدخول في Supabase:**
   1. من Authentication ← URL Configuration، خلي Site URL هو رابط الموقع، وضيف `https://<الموقع>/auth/callback` في Redirect URLs.
   2. من Authentication ← Sign In / Providers، فعّل Google وحط بيانات OAuth من Google Cloud.
3. **متغيرات Vercel الجديدة:** `NEXT_PUBLIC_SUPABASE_URL`، و `NEXT_PUBLIC_SUPABASE_ANON_KEY` (المفتاح العام `sb_publishable_`)، و `META_APP_ID`، و `TOKEN_ENCRYPTION_KEY` (نص عشوائي 32 حرف على الأقل، ومتغيروش بعد كده). وللتليجرام: `TELEGRAM_BOT_TOKEN` و `TELEGRAM_BOT_USERNAME` و `TELEGRAM_WEBHOOK_SECRET`. القايمة كاملة في `.env.example`.
4. **ميتا:** في Facebook Login for Business ← Settings، ضيف `https://<الموقع>/api/channels/callback` في Valid OAuth Redirect URIs. وفي Webhooks بتاع الصفحة فعّل `messages` جنب `feed`، وفي إنستجرام فعّل `messages` جنب `comments`.
5. ادخل الموقع، واعمل حساب، واعمل مساحة شغل، واربط الصفحة من الإعدادات. ولو عايز الكومنتات القديمة، دوس "انقل الكومنتات القديمة".

## الأدوات

1. الواجهة والـ API: Next.js 16
2. الاستضافة: Vercel على الخطة المجانية. كل كومنت بيتعالج لحظة ما يوصل، ومهمة يومية بتعيد اللي فشل وبتعمل التقرير الأسبوعي في ميعاده
3. قاعدة البيانات: Supabase (PostgreSQL)
4. الذكاء الاصطناعي: موديل للكتابة وموديل أسرع للتصنيف والردود القصيرة. فيه اختيارين، وبتغيّر بينهم من متغيّر واحد اسمه `AI_PROVIDER`:
   - `gemini` (الافتراضي، للتجربة): Gemini 3.8 Flash للكتابة، و Gemini 3.5 Flash-Lite للتصنيف. ليه خطة مجانية.
   - `claude`: Claude Sonnet 5.5 للكتابة، و Claude Haiku 5.5 للتصنيف. محتاج رصيد مدفوع.
5. Meta Graph API بالصلاحيات العادية (Standard Access)، ومن غير App Review لأن الصفحة بتاعتك

## خطوات الإعداد

كل المفاتيح بتتحط في ملف `.env.local` على جهازك، أو في إعدادات Vercel. متبعتش أي مفتاح في شات.

### 1. على جهازك

```bash
npm install
cp .env.example .env.local
```

### 2. Supabase

1. اعمل مشروع جديد على supabase.com.
2. افتح SQL Editor، وانسخ محتوى `supabase/migrations/0001_init.sql` وشغّله.
3. من Project Settings ثم API، خد `Project URL` وحطه في `SUPABASE_URL`، وخد `service_role` وحطه في `SUPABASE_SERVICE_ROLE_KEY`.
4. مفتاح `service_role` ده سري جداً، بيفضل على السيرفر بس.

### 3. مفتاح الذكاء الاصطناعي

**دلوقتي: Gemini (مجاني للتجربة)**

1. افتح https://aistudio.google.com/apikey وادخل بحساب Google بتاعك.
2. اعمل API key، وحطه في `GEMINI_API_KEY`.
3. سيب `AI_PROVIDER=gemini`.
4. الخطة المجانية مش محتاجة كارت، بس ليها حد لعدد الطلبات في الدقيقة واليوم. لو الحد خلص، الطلب بيتعاد مرتين بعد ثواني، ولو فضل فاشل، المهمة اليومية بتعيده.
5. خد بالك: في الخطة المجانية، Google ممكن تستخدم الكلام اللي بيتبعت (الكومنتات والكابشن) عشان تحسّن منتجاتها. ماتبعتش فيها بيانات سرية.
6. لو اسم موديل وقف أو اتغيّر، غيّره من `GEMINI_WRITER_MODEL` أو `GEMINI_FAST_MODEL` من غير ما تلمس الكود.

**بعدين: Claude**

1. من console.anthropic.com اعمل API key وحطه في `ANTHROPIC_API_KEY`.
2. غيّر `AI_PROVIDER` لـ `claude`.
3. حط حد أقصى للصرف في الشهر من Limits، عشان تبقى مطمّن على الفلوس.

### 4. Meta (تطبيق Skedix)

1. اتأكد إن حساب Instagram بتاع BBCode حساب Business أو Creator، ومربوط بصفحة BBCode على Facebook.
2. من Graph API Explorer، اختار تطبيق Skedix، واطلب الصلاحيات دي:
   `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`, `pages_manage_metadata`, `instagram_basic`, `instagram_manage_comments`
3. خد Page access token طويل المدة (long-lived) لصفحة BBCode، وحطه في `FB_PAGE_ACCESS_TOKEN`، وحط رقم الصفحة في `FB_PAGE_ID`.
4. هات رقم حساب Instagram من الطلب ده في Graph API Explorer:
   `GET /{page-id}?fields=instagram_business_account`
   وحطه في `IG_USER_ID`.
5. من App settings ثم Basic، خد App Secret وحطه في `META_APP_SECRET`.
6. اختار أي كلمة سر من عندك وحطها في `META_WEBHOOK_VERIFY_TOKEN`.

### 5. الرفع على Vercel (الخطة المجانية)

الخطة المجانية في Vercel مش بتطلب كارت. مفيهاش سيرفر شغال طول الوقت، فالكود متظبط على كده:

1. **الكومنت:** Meta بتاخد ردها فوراً، وبعدها مباشرة الكومنت بيتصنّف ويتكتبله رد ويتحفظ، في نفس الطلب.
2. **المهمة اليومية:** مرة كل يوم بين 10 و 11 الصبح بتوقيت القاهرة (`vercel.json`)، بتعمل حاجتين:
   - بتعيد أي كومنت فشل في آخر يومين، زي لما الخطة المجانية بتاعة Gemini توصل لحدها.
   - لو النهارده السبت، بتعمل التقرير الأسبوعي. ولو يوم السبت فات من غير تقرير، بتعمله يوم الحد.

**الخطوات (تنفع من الموبايل):**

1. ادخل vercel.com وسجّل بحساب GitHub بتاعك، واختار الخطة المجانية Hobby.
2. اختار **Add New** ثم **Project**، واختار repo اسمه Skedix-agent. لو مش ظاهر، ادّي Vercel صلاحية عليه.
3. سيب الإعدادات زي ما هي: Vercel بيعرف إنه Next.js لوحده.
4. افتح **Environment Variables**، وحط بنفسك كل متغير من `.env.example` (القائمة كاملة تحت).
5. في `CRON_SECRET` اكتب حروف وأرقام عشوائية، 16 أو أكتر، من غير مسافات.
6. اضغط **Deploy**، واستنى الـ build يخلص.
7. رابطك هيبقى زي `https://skedix-agent.vercel.app`، ورابط الـ webhook:
   `https://<الرابط بتاعك>/api/webhooks/meta`
8. لو غيّرت أي متغير بعد كده، اعمل **Redeploy** عشان يتطبّق.

**المتغيرات اللي Vercel محتاجها:**

1. لازم تتحط بنفسك (سرية): `GEMINI_API_KEY`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `FB_PAGE_ID`, `FB_PAGE_ACCESS_TOKEN`, `IG_USER_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DASHBOARD_PASSWORD`, `CRON_SECRET`
2. ليها قيمة جاهزة في `.env.example`، ومش لازم تتغيّر: `AI_PROVIDER`, `GEMINI_WRITER_MODEL`, `GEMINI_FAST_MODEL`, `META_GRAPH_VERSION`, `IG_USERNAME`, `DASHBOARD_USER`, `BRAND_ID`, `AUTO_REPLY_ENABLED`, `REPORT_CRON`, `REPORT_TIMEZONE`
3. لما ترجع لـ Claude بس: `ANTHROPIC_API_KEY`, `CLAUDE_WRITER_MODEL`, `CLAUDE_FAST_MODEL`

**حدود الخطة المجانية، خد بالك منها:**

1. المهمة اليومية بتشتغل في أي دقيقة جوه الساعة اللي محددها، ومينفعش تشتغل أكتر من مرة في اليوم. عشان كده التقرير بييجي بين 10 و 11 مش 10 بالظبط.
2. كل طلب ليه 5 دقايق بالكتير، وده كفاية لكومنت أو تقرير.
3. Redis و Upstash مبقاش ليهم لازمة. ممكن تسيب قاعدة Upstash زي ما هي أو تمسحها، الكود مش بيستخدمها.
4. الخطة المجانية في Vercel معمولة للاستخدام الشخصي. لما تبيع المنتج لعملاء، هنحتاج خطة مدفوعة أو استضافة تانية.

### 6. ربط الـ Webhook

1. في تطبيق Skedix على Meta، افتح Webhooks.
2. لـ Page: حط الرابط والـ verify token، واشترك في `feed`.
3. لـ Instagram: نفس الرابط، واشترك في `comments`.
4. اربط التطبيق بالصفحة بالطلب ده في Graph API Explorer، بالـ Page token:
   `POST /{page-id}/subscribed_apps?subscribed_fields=feed`
5. محتاج تتأكد: غالباً التطبيق لازم يبقى في وضع Live عشان توصله كومنتات الناس العادية مش بس حسابات التيست. وضع Live بالصلاحيات العادية بيطلب رابط Privacy Policy، ومن غير App Review.

### 7. أسلوب BBCode

افتح `config/brand.bbcode.json` وغيّر كل سطر مكتوب فيه `PLACEHOLDER`:

1. `voice`: إزاي بتتكلم.
2. `sampleCaptions`: حوالي 10 كابشن عجبوك من صفحتك.
3. `faqs`: الأسئلة المتكررة وردك عليها.
4. `bannedWords`: الكلمات اللي مش عايزها تتقال.
5. `autoReply`: حدود الرد التلقائي.

### 8. التشغيل على جهازك

```bash
npm run dev      # الواجهة على localhost:3000
npm test         # الـ tests
```

الواجهة بتطلب اسم مستخدم وباسورد: `DASHBOARD_USER` و `DASHBOARD_PASSWORD`.

## الأمان والتحكم

1. الرد التلقائي مقفول لحد ما تخلّي `AUTO_REPLY_ENABLED=true`. نصيحتي تسيبه مقفول أسبوع وتراجع الردود الأول.
2. حتى لو مفتوح، الرد التلقائي بيحصل بس لو كل الشروط دي اتحققت:
   - الكومنت مدح أو سؤال متكرر ليه رد جاهز في `faqs`.
   - مفيهوش سؤال عن فلوس أو مواعيد أو وعود.
   - ثقة التصنيف وثقة الرد 85% أو أكتر.
   - مفيش أكتر من 20 رد تلقائي في الساعة.
   - الرد مفيهوش لينك ولا كلمة من الممنوعات.
3. الشكاوى وطلبات الشغل والكومنتات العدائية عمرها ما بتترد عليها أوتوماتيك.
4. كل رد اتبعت، تلقائي أو بموافقتك، بيتسجل في جدول `action_log`.
5. الـ agent بيتجاهل الكومنتات اللي الصفحة نفسها كاتبتها، عشان ميردش على نفسه.
6. كل الجداول عليها Row Level Security، والسيرفر بس هو اللي بيقرا ويكتب.
7. كل طلب جاي من Meta بيتأكد من توقيعه قبل أي حاجة.

## شكل المشروع

```
src/
  app/                 الواجهة (الرئيسية، الموافقات، الكابشن والخطة، التقارير) والـ API
  app/api/webhooks/    استقبال الكومنتات من Meta
  lib/ai/              الكابشن، الخطة، تصنيف الكومنتات والردود، التقرير
  lib/llm/             الاتصال بـ Gemini أو Claude، حسب `AI_PROVIDER`
  lib/meta/            Graph API والتحقق من الـ webhook
  lib/policy.ts        القرار: يرد لوحده ولا يستنى موافقتك
  lib/agent.ts         خطوات التعامل مع الكومنت والتقرير
  app/api/cron/daily/  المهمة اليومية: إعادة الكومنتات اللي فشلت، والتقرير الأسبوعي
  lib/schedule.ts      حساب ميعاد التقرير
config/brand.bbcode.json   أسلوب BBCode
supabase/migrations/       جداول قاعدة البيانات
tests/                     الـ tests
```

## الخطوة الجاية

1. رسايل الـ DM ونظام كلمة "skill".
2. ربط الكود ده بـ Skedix نفسه، بحيث يبقى قسم "المساعد" جوه نفس اللوحة.
3. حسابات أكتر من براند، وده المرحلة التانية في الخطة.
