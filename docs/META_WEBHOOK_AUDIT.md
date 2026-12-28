# فحص Webhooks ميتا (28 ديسمبر 2026)

Claude، من المتصفح، **قراية بس**. مفيش إعداد اتغير ولا حساب اتربط من جديد.

## الخلاصة

الرسايل الخاصة الواردة مبتوصلش لسببين مختلفين:

- **إنستجرام:** الإعداد سليم، والتطبيق **Unpublished** وصلاحياته Standard Access بس. ده السبب المرجح بقوة، ومتأكدش بتجربة لأن تأكيده محتاج نشر التطبيق.
- **فيسبوك (Messenger):** مش متوصل من الأساس. مفيش اشتراك Webhooks للصفحة، والتطبيق معندوش `pages_messaging`. ده مؤكد من لوحة ميتا وسجل نشاطها.

الكومنتات مش متأثرة: المزامنة بتجيبها كل 5 دقايق.

## اللي اتشاف

| الحاجة | الوضع |
|---|---|
| وضع التطبيق | In development / Unpublished، ومتنشرش قبل كده. شروط النشر كلها مكتملة |
| Business verification | مكتملة |
| App Review | **Not submitted** |
| مستوى كل الصلاحيات | Standard Access ("Ready for testing") |
| Callback URL لإنستجرام | `https://skedix-agent.vercel.app/api/webhooks/meta`، ومتحقق منه |
| حقول إنستجرام | `comments` و`messages` مشترك فيهم. الباقي لأ |
| Webhooks للصفحة | **مش موجودة.** زرار Add لسه ظاهر، وسجل النشاط فيه "Subscribed to instagram webhooks" بس |
| `pages_messaging` | **مش في التطبيق** (محتاج Messenger use case) |
| `instagram_manage_messages` و`instagram_manage_comments` و`pages_manage_metadata` | موجودين، Standard |
| الأدوار | مدير واحد، وTester واحد لسه Pending |
| سجلات تسليم من ميتا | مفيش في اللوحة. صندوق التنبيهات فاضي |
| الـ endpoint | شغال، وبيرفض رمز تحقق غلط بـ403 |

## الدليل من قاعدة الإنتاج

- فيه محادثة رسايل واحدة على إنستجرام، فيها **5 رسايل صادرة من الصفحة وصفر واردة**. أولهم 12 ديسمبر واتسجل بعد إرساله بـ3 ثواني، وآخرهم 25 ديسمبر. مفيش طريق تاني في الكود يعمل محادثة زي دي، يعني **العنوان والتوقيع والتخزين اشتغلوا فعلًا**.
- سجل الأحداث (`inbound_events`) اتنشر 27 ديسمبر، ومن ساعتها مفيهوش ولا حدث webhook.
- كلام ميتا في النقطة دي مش متفق مع بعضه: صفحة بتقول مفيش أي بيانات حقيقية في وضع التطوير، وصفحة تانية بتقول بتوصل لو الشخص ليه دور في التطبيق. اللي شفناه أقرب للتانية.

المصادر: [Webhooks](https://developers.facebook.com/docs/graph-api/webhooks)، [Webhooks لرسايل إنستجرام](https://developers.facebook.com/docs/instagram-messaging/webhooks)، [أوضاع التطبيق](https://developers.secure.facebook.com/docs/messenger-platform/instagram/features/webhook/)، [Webhooks إنستجرام](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup).

## الحل، بالترتيب (كل خطوة بموافقة صاحب المشروع)

1. زرار **Test** على حقل `messages` لإنستجرام: بيأكد إن الـ endpoint الحالي بيستقبل. حدث وهمي لحساب مش مربوط، فمبيتخزنش.
2. **نشر التطبيق.** بعدها رسالة من حساب ليه دور في التطبيق، ورسالة من حساب ملوش. النتيجة بتأكد السبب أو تنفيه.
3. **App Review** لـ`instagram_manage_messages` و`instagram_manage_comments`: من غيرها رسايل الناس العادية مش مضمونة حتى بعد النشر. وقبل التقديم: القايمة الحالية فيها صلاحيات التطبيق مبيستخدمهاش (كتالوج، وإعلانات، وbranded content، وغيرها). تتشال، لأن كل واحدة محتاجة تبرير.
4. **فيسبوك:** إضافة Messenger use case، وWebhooks للصفحة بنفس العنوان على `feed` و`messages`، و`pages_messaging`، وبعدها إعادة ربط الصفحة.

## ملاحظات في الكود، لـ ChatGPT

| # | المشكلة | الملف |
|---|---|---|
| W1 | `subscribePage` بيرجع `"feed"` لما ميتا ترفض الرسايل، والنتيجة **بتترمي**. المستخدم بيشوف "متصل"، ومحدش بيقوله إن رسايل فيسبوك مش هتوصل | `src/app/api/channels/callback/route.ts` سطر 46، و`src/lib/meta/graph.ts` سطر 304 |
| W2 | المزامنة مبتقراش رسايل خاصة جديدة، غير مرة واحدة بعد نقل صفحة (`messages_from`). لو الـ webhook وقف، الرسايل بتضيع في صمت. `fetchUnansweredMessages` موجودة وممكن تبقى حل احتياطي كل كام دقيقة. متجربش هل ميتا بترجّع بيها رسايل كل الناس بصلاحية Standard | `src/lib/sync.ts` سطر 207، و`src/lib/meta/graph.ts` |
| W3 | webhook لحساب مش مربوط، أو شكله مش معروف، بياخد 200 ومبيسيبش أي سطر. التشخيص بيبقى صعب | `src/app/api/webhooks/meta/route.ts`، و`receive` في `src/modules/events/engine.ts` |
| W4 | `pages_messaging` مش في الصلاحيات المطلوبة، عن قصد لحد خطوة 4 | `src/config/index.ts` سطر 36 |
| W5 | خطوات الـ webhook في README ناقصة: النشر مكتوب "غالبًا"، ومفيش App Review | `README.md` قسم 6 |
