# خارطة الطريق

30 ديسمبر 2026. المرجع الحالي للتطوير؛ حالة النشر والتفاصيل في HANDOFF. كل مرحلة تخضع لـ [Engineering Standards](ENGINEERING_STANDARDS.md) و[Technical Debt](TECHNICAL_DEBT.md). الدمج لا يفعّل الخصائص تلقائيًا.

| Phase | النطاق | الحالة / شرط الاعتماد |
|---|---|---|
| 0 | Infrastructure, stability, lifecycle/recovery | التنفيذ والدمج واختبارات الإنتاج المحدودة تمت؛ lifecycle/recovery مقفولين |
| 1 | Intelligent Agent & Playground | PR31 تم؛ AI/Playground مقفولين |
| 2 | Business Knowledge | PR33 تم؛ PR32 reliability included |
| 3 | Customer Memory | لم تبدأ؛ provenance/retention/deletion، SKX-01/02/03/06 |
| 4 | Smart Automation | سياسة وأدوات وجدولة واحدة، SKX-04 |
| 5 | Inbox & Team | عزل وصلاحيات، SKX-06/12 |
| 6 | Content Management | نشر وجدولة وموافقات |
| 7 | Analytics | تعريف المقاييس، SKX-11 |
| 8 | Onboarding | provisioning ذري قبل التسجيل العام، SKX-10 |
| 9 | SaaS Management | quotas/subscriptions/tenant isolation |
| 10 | Security & Privacy | مراجعة مخصصة؛ المشاكل الحرجة تتصلح فورًا |
| 11 | Real Pilot | قياس فعلي، SKX-07/08، تحقق Meta وAI وإذن المالك |
| 12 | Hosting & Commercial Launch | backup/restore، privacy، readiness، موافقة الشراء والنقل والنشر |

Engineering Governance: توثيق قبل Phase 3. إصلاحات صغيرة منفصلة عند الحاجة، لا rewrite ولا إيقاف كل التطوير لـ P2/P3. Meta review مستقل عن التطوير، TikTok ليس شرطًا للـ MVP الحالي. الاستضافة الحالية مؤقتة؛ إعادة التحقق من حدود Vercel والتكلفة قبل 27 يناير 2027؛ لا شراء أو نقل بدون موافقة.

## سجل المراجعات السابقة (تاريخي، ليس حالة تشغيل حالية)

## ملاحظات المراجعة القديمة

الأرقام من مراجعة الـ backend (27 ديسمبر).

| الرقم | الملاحظة | الوضع |
|---|---|---|
| H1، H2 | نقل الصفحة، والموافقة الإجبارية | اتصلحوا (PR #18) |
| M3 | كومنت يقفل القسم بتاعه جوه طلب الموديل | اتصلحت (PR #18) |
| M4 | سقف التكلفة لكل مساحة | جزء: الوارد المفتوح مبيشغّلش ميتا. سقف الموديل اليومي لسه |
| L8، L10، L12 | سجل تغيير الإعدادات، ورسالة ميتا الخام، ومدة لينك تليجرام | اتصلحوا (PR #18) |
| L13 | الفحص لأحدث 50 محادثة | بقى 100، وقبل كل رد بنسأل عن محادثته |
| M10 | التسجيل مفتوح لأي حد | اتقفل في الكود (D-12). قفل Supabase في خطة النشر |
| M1، M2، L4، L5 | حدود الرد التلقائي، وردين مختلفين من شخصين | قبل تشغيل الرد التلقائي. M1 وL4 محتاجين migration |
| M6، M7، M8 | المهمة اليومية، ومهلة الموديل، والتنبيه | قبل أول عميل |
| M11، L3، L14 | سجل migrations، وقيود في القاعدة | مع أول migration بعد `0014` |
| M5، M9، L1، L2، L6، L7، L9، L11 | أرقام وتحسينات | بعد الإطلاق المبدئي |
