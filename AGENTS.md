# قواعد العمل على Skedix Agent

لأي مساعد بيشتغل على المشروع ده (Claude أو ChatGPT أو غيرهم). GitHub هو المصدر المشترك: اللي مش مكتوب هنا أو في `docs/` محدش تاني يعرفه.

## ابدأ منين

1. [docs/HANDOFF.md](docs/HANDOFF.md): الوضع دلوقتي، وآخر حاجة اتعملت، والمستني.
2. [docs/WORKSTREAMS.md](docs/WORKSTREAMS.md): مين مسؤول عن إيه، والملفات والعقود المشتركة.
3. [docs/ROADMAP.md](docs/ROADMAP.md): المراحل والبوابات الأساسية؛ شروط الاعتماد التفصيلية تتحدد قبل تنفيذ المرحلة.
4. [docs/DECISIONS.md](docs/DECISIONS.md): القرارات وأسبابها. متعيدش فتح قرار من غير سبب جديد.
5. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): الكود وحدوده. و[docs/SECURITY.md](docs/SECURITY.md) و[docs/OPERATIONS.md](docs/OPERATIONS.md).
6. [docs/DEPLOY_PLAN.md](docs/DEPLOY_PLAN.md): النشر والرجوع، خطوة خطوة.
7. [docs/ENGINEERING_STANDARDS.md](docs/ENGINEERING_STANDARDS.md): قواعد الجودة الإلزامية لكل مرحلة.
8. [docs/TECHNICAL_DEBT.md](docs/TECHNICAL_DEBT.md): سجل الديون التقنية وشروط إغلاقها.

## ممنوع من غير موافقة صريحة من صاحب المشروع على الخطوة نفسها

- Push أو فتح PR من غير موافقة محددة على الفرع والنطاق.
- تفعيل AI أو خصائص مقفولة، أو شراء/تغيير استضافة أو DNS أو billing.
- Merge في `main`. **الدمج بينشر على الإنتاج لوحده.**
- تشغيل migration على قاعدة الإنتاج، أو تعديل بياناتها أو إعداداتها.
- Deploy، أو تغيير إعدادات Vercel أو Supabase أو ميتا.
- Force push، أو تغيير تاريخ Git، أو حذف فرع أو مشروع أو نسخة احتياطية.
- إرسال رد حقيقي لعميل، أو نقل صفحة حقيقية.

## المستودع ظاهر للكل

- مفيش أسرار ولا بيانات عملاء ولا أرقام مشاريع، لا في الكود ولا في التوثيق ولا في الـ PR.
- التوكنات الوهمية في الاختبارات تتبني وقت التشغيل، عشان فحص الأسرار ميعتبرهاش حقيقية. ومتضيفش قاعدة تجاهل.
- `vercel.json` بيقفل النشر لكل الفروع ما عدا `main`. متشيلش السطر ده، وأي متغير سري جديد على Vercel يبقى Production بس.
  **فرع متاخد من `main` قبل دمج PR #18 معندوش القفل ده، فلازم أول commit فيه يضيفه، قبل أي push.**

## قبل أي push

```bash
npx tsc --noEmit
npm test                 # في الذاكرة
npm run build
gitleaks git . --redact  # النتيجة الوحيدة المقبولة مكتوبة في SECURITY.md
```

لو لمست قاعدة البيانات أو `lib/db.ts` أو الطابور: شغّل الاختبارات على Postgres 17 كمان (الطريقة في README).

## الكود

- Next.js 16: اقرا `node_modules/next/dist/docs/` قبل ما تعتمد على ذاكرتك.
- حدود الأجزاء متفحصة في `tests/architecture.test.ts`. لو وقع، غالبًا الكود في المكان الغلط، مش الاختبار.
- أي رد بيخرج من `lib/outbound.ts` بس. وأي حدث بيدخل من `modules/events/engine.ts` بس.
- migration جديدة: احجز رقمها في WORKSTREAMS الأول.
- كلام الشاشات في `src/i18n/`، عربي وإنجليزي.

## بعد ما تخلص

حدّث `docs/HANDOFF.md` في نفس الـ PR: اللي اتعمل، والنتايج الفعلية، واللي متجربش. القياس غير التقدير، وقول أنهي فيهم.
