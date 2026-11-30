# أسعار تطبيق شكد الصرف؟

هذا المستودع **عام**: بيه بس ملفات الأسعار وصفحة الخصوصية والكود اللي يسحبها. التطبيق يقرا الملفات من هنا.
**لا تحط بيه أي مفتاح أو كلمة سر.** مفاتيح مواقع أسعار العملات محفوظة بـ Settings ← Secrets.

## شلون يشتغل
- GitHub يشغّل `scripts/run.mjs` كل 15 دقيقة (`.github/workflows/fetch.yml`):
  - أسعار الدولار والذهب وصيرفات بغداد من قناة التليگرام العامة `dollariraqi` (والاحتياط `al_borsaa`).
  - التومان من `dolar_iq`.
  - السعر الرسمي من جدول الصفحة الرئيسية للبنك المركزي العراقي (cbi.iq).
  - أسعار العملات العالمية من Open Exchange Rates (والاحتياط ExchangeRate-API).
- قبل النشر يفحص الأرقام (`scripts/validate.mjs`). إذا شي مو منطقي ما ينشر، والتطبيق يبقى على آخر نسخة صحيحة.
- الملفات تنكتب بس إذا تغيّرت، أو كل ساعة حتى نعرف إن السحب شغال.

## الملفات
| الملف | شنو بيه |
|---|---|
| `docs/rates.json` | آخر الأسعار (التطبيق يقراه كل ما يفتح) |
| `docs/history.json` | سجل 120 يوم للعملات الرئيسية (المخططات) |
| `docs/history_full.json` | نفس السجل لكل العملات |
| `docs/privacy.html` | سياسة الخصوصية |
| `state/` | ذاكرة السحب (لا تعدّلها بيدك) |

الروابط (GitHub Pages):
- https://abuatawi.github.io/shkad-alsarf-data/rates.json
- https://abuatawi.github.io/shkad-alsarf-data/privacy.html

## إذا القناة غيّرت شكل منشوراتها
1. احفظ نص المنشور الجديد بـ `test/fixtures/`.
2. أضف فحص بـ `test/parse.test.mjs` وعدّل `src/parse.js` لحد ما `node --test test/parse.test.mjs` ينجح.
3. أسماء الأسواق بـ `markets.json`.

## تشغيل يدوي
- من GitHub: Actions ← Fetch rates ← Run workflow.
- من الحاسبة: `node scripts/run.mjs` (التليگرام مسدود بالعراق، فبس البنك المركزي يتحدث من هناك).
