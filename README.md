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

## الأدوات

1. الواجهة والـ API: Next.js 16
2. المهام في الخلفية: BullMQ على Upstash Redis. الـ worker بيشتغل جوه الموقع نفسه، أو لوحده بـ `npm run worker`
3. قاعدة البيانات: Supabase (PostgreSQL)
4. الذكاء الاصطناعي: موديل للكتابة وموديل أسرع للتصنيف والردود القصيرة. فيه اختيارين، وبتغيّر بينهم من متغيّر واحد اسمه `AI_PROVIDER`:
   - `gemini` (الافتراضي، للتجربة): Gemini 3.8 Flash للكتابة، و Gemini 3.5 Flash-Lite للتصنيف. ليه خطة مجانية.
   - `claude`: Claude Sonnet 5.5 للكتابة، و Claude Haiku 5.5 للتصنيف. محتاج رصيد مدفوع.
5. Meta Graph API بالصلاحيات العادية (Standard Access)، ومن غير App Review لأن الصفحة بتاعتك

## خطوات الإعداد

كل المفاتيح بتتحط في ملف `.env.local` على جهازك، أو في إعدادات Render. متبعتش أي مفتاح في شات.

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

### 3. Upstash Redis

1. اعمل قاعدة Redis جديدة على upstash.com.
2. خد الرابط اللي بيبدأ بـ `rediss://` وحطه في `REDIS_URL`.

### 4. مفتاح الذكاء الاصطناعي

**دلوقتي: Gemini (مجاني للتجربة)**

1. افتح https://aistudio.google.com/apikey وادخل بحساب Google بتاعك.
2. اعمل API key، وحطه في `GEMINI_API_KEY`.
3. سيب `AI_PROVIDER=gemini`.
4. الخطة المجانية مش محتاجة كارت، بس ليها حد لعدد الطلبات في الدقيقة واليوم. لو الحد خلص، الكومنت بيتعاد تاني لوحده لحد 3 مرات.
5. خد بالك: في الخطة المجانية، Google ممكن تستخدم الكلام اللي بيتبعت (الكومنتات والكابشن) عشان تحسّن منتجاتها. ماتبعتش فيها بيانات سرية.
6. لو اسم موديل وقف أو اتغيّر، غيّره من `GEMINI_WRITER_MODEL` أو `GEMINI_FAST_MODEL` من غير ما تلمس الكود.

**بعدين: Claude**

1. من console.anthropic.com اعمل API key وحطه في `ANTHROPIC_API_KEY`.
2. غيّر `AI_PROVIDER` لـ `claude`.
3. حط حد أقصى للصرف في الشهر من Limits، عشان تبقى مطمّن على الفلوس.

### 5. Meta (تطبيق Skedix)

1. اتأكد إن حساب Instagram بتاع BBCode حساب Business أو Creator، ومربوط بصفحة BBCode على Facebook.
2. من Graph API Explorer، اختار تطبيق Skedix، واطلب الصلاحيات دي:
   `pages_show_list`, `pages_read_engagement`, `pages_read_user_content`, `pages_manage_engagement`, `pages_manage_metadata`, `instagram_basic`, `instagram_manage_comments`
3. خد Page access token طويل المدة (long-lived) لصفحة BBCode، وحطه في `FB_PAGE_ACCESS_TOKEN`، وحط رقم الصفحة في `FB_PAGE_ID`.
4. هات رقم حساب Instagram من الطلب ده في Graph API Explorer:
   `GET /{page-id}?fields=instagram_business_account`
   وحطه في `IG_USER_ID`.
5. من App settings ثم Basic، خد App Secret وحطه في `META_APP_SECRET`.
6. اختار أي كلمة سر من عندك وحطها في `META_WEBHOOK_VERIFY_TOKEN`.

### 6. الرفع على Render (الخطة المجانية)

التطبيق كله بيشتغل كخدمة واحدة: الموقع، والـ worker جوّاه، لأن الخطة المجانية في Render مفيهاش worker منفصل. ده بيتظبط بـ `RUN_WORKER_IN_WEB=true`.

**الخطوات (تنفع من الموبايل):**

1. ادخل render.com وسجّل بحساب GitHub بتاعك.
2. اختار **New** ثم **Blueprint**، واختار repo اسمه Skedix-agent. لو مش ظاهر، ادّي Render صلاحية عليه.
3. Render هيقرا ملف `render.yaml` لوحده، ويجهّز خدمة اسمها skedix-agent في Frankfurt على الخطة المجانية.
4. هيطلب منك قيمة كل مفتاح سري. حطها بنفسك هناك من غير ما تبعتها لحد:
   `GEMINI_API_KEY`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `FB_PAGE_ID`, `FB_PAGE_ACCESS_TOKEN`, `IG_USER_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `REDIS_URL`, `DASHBOARD_PASSWORD`
5. اضغط **Apply**، واستنى أول build يخلص.
6. رابطك هيبقى زي `https://skedix-agent.onrender.com`، ورابط الـ webhook:
   `https://<الرابط بتاعك>/api/webhooks/meta`

**الأوامر لو عملت الخدمة بإيدك من غير Blueprint:**

1. Build Command: `npm ci && npm run build`
2. Start Command: `npm start`
3. Health Check Path: `/api/health`
4. ضيف `RUN_WORKER_IN_WEB=true` مع باقي المتغيرات.

**حدود الخطة المجانية، خد بالك منها:**

1. الخدمة بتنام بعد 15 دقيقة من غير زيارات، وبتصحى في حوالي دقيقة مع أول طلب. الكومنت الجديد بيصحّيها لوحده، لأن Meta بتبعت للـ webhook.
2. وهي نايمة، مفيش حاجة بتشتغل. فلو كانت نايمة سبت الساعة 10، التقرير الأسبوعي مش هيتعمل في ميعاده. أول ما تصحى، بتشوف إن التقرير فاته، وبتعمله بعد دقيقتين. وتقدر دايماً تضغط "تقرير دلوقتي" من صفحة التقارير.
3. لو Meta بعتت كومنت والخدمة نايمة، أول طلب بيستنى لحد ما تصحى. لو الطلب فشل، Meta بتبعته تاني، ومفيش كومنت بيتعالج مرتين لأن كل كومنت ليه رقم ثابت. لسه محتاجين نتأكد من ده في التجربة الحقيقية.
4. Upstash المجاني ليه حد 500 ألف أمر في الشهر. الـ worker متظبط يسأل Redis كل دقيقة بس وهو فاضي، عشان يفضل بعيد عن الحد.
5. Render بيدّي 750 ساعة تشغيل مجانية في الشهر لكل الحساب، والخدمة وهي نايمة مش بتحسب.
6. لما تحب الخدمة متنامش، ممكن بعدين تنقلها لخطة مدفوعة، أو تشغّل `npm run worker` كخدمة منفصلة وتخلّي `RUN_WORKER_IN_WEB=false`.

### 7. ربط الـ Webhook

1. في تطبيق Skedix على Meta، افتح Webhooks.
2. لـ Page: حط الرابط والـ verify token، واشترك في `feed`.
3. لـ Instagram: نفس الرابط، واشترك في `comments`.
4. اربط التطبيق بالصفحة بالطلب ده في Graph API Explorer، بالـ Page token:
   `POST /{page-id}/subscribed_apps?subscribed_fields=feed`
5. محتاج تتأكد: غالباً التطبيق لازم يبقى في وضع Live عشان توصله كومنتات الناس العادية مش بس حسابات التيست. وضع Live بالصلاحيات العادية بيطلب رابط Privacy Policy، ومن غير App Review.

### 8. أسلوب BBCode

افتح `config/brand.bbcode.json` وغيّر كل سطر مكتوب فيه `PLACEHOLDER`:

1. `voice`: إزاي بتتكلم.
2. `sampleCaptions`: حوالي 10 كابشن عجبوك من صفحتك.
3. `faqs`: الأسئلة المتكررة وردك عليها.
4. `bannedWords`: الكلمات اللي مش عايزها تتقال.
5. `autoReply`: حدود الرد التلقائي.

### 9. التشغيل على جهازك

```bash
npm run dev      # الواجهة على localhost:3000
npm run worker   # في terminal تاني، لو RUN_WORKER_IN_WEB=false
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
  worker/start.ts      الـ worker (بيشتغل جوه الموقع أو لوحده)
  instrumentation.ts   بيشغّل الـ worker جوه الموقع لما RUN_WORKER_IN_WEB=true
config/brand.bbcode.json   أسلوب BBCode
supabase/migrations/       جداول قاعدة البيانات
tests/                     الـ tests
```

## الخطوة الجاية

1. رسايل الـ DM ونظام كلمة "skill".
2. ربط الكود ده بـ Skedix نفسه، بحيث يبقى قسم "المساعد" جوه نفس اللوحة.
3. حسابات أكتر من براند، وده المرحلة التانية في الخطة.
