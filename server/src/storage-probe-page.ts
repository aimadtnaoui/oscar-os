// Served through two authenticated routes so Helmet's existing CSP stays intact.
export const page = `<!doctype html>
<html lang="ar" dir="rtl">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OSCAR · اختبار التخزين</title>
<h1>اختبار التخزين الخاص</h1>
<p>أنشئ علامة الاختبار مرة واحدة فقط، ثم ارفع كل عينة على حدة. بعد إعادة التشغيل أو النشر استخدم التحقق فقط.</p>
<button data-action="start">إنشاء علامة الاختبار</button>
<button data-action="upload/6">رفع 6 MB</button>
<button data-action="upload/30">رفع 30 MB</button>
<button data-action="upload/50">رفع 50 MB</button>
<button data-action="verify">تحقق من الأصل</button>
<button data-action="restore">تحقق من النسخة المسترجعة</button>
<p>قارن بصمات SHA-256 بالأصل. رقم التشغيل يخص عملية الخادم وحدها، وتُراجع نسخة النشر في hPanel.</p>
<section aria-live="polite"></section>
<script src="/api/storage-probe/client.js"></script>
</html>`;

export const client = `
const buttons = document.querySelectorAll('button');
const log = document.querySelector('section');
for (const button of buttons) button.onclick = async () => {
  for (const b of buttons) b.disabled = true;
  const output = document.createElement('p');
  log.prepend(output);
  const action = button.dataset.action;
  const size = Number(action.split('/')[1]);
  output.textContent = button.textContent + ' …';
  const started = performance.now();
  try {
    const options = {cache:'no-store'};
    if (action === 'start' || size) {
      options.method = 'POST';
      options.headers = {'X-Oscar':'1'};
      if (size) {
        const block = new Blob([new Uint8Array(1000000).fill(size)]);
        options.body = new Blob(Array(size).fill(block), {type:'application/octet-stream'});
      }
    }
    const response = await fetch('/api/storage-probe/' + action, options);
    if (!response.ok) {
      const reason = {401:'سجّل الدخول مجددًا',404:'المسار أو العلامة غير موجودة',
        409:'الملف موجود أو هناك عملية جارية',413:'رفض حجم الطلب',
        422:'العينة غير مطابقة'}[response.status] || 'تعذر التحقق';
      output.textContent = button.textContent + ' · ' + reason + ' · HTTP ' + response.status;
      return;
    }
    const data = await response.json();
    output.textContent = button.textContent + ' · ' + ((performance.now()-started)/1000).toFixed(2) + ' ثانية';
    if (data.sample) output.append(' · زيادة RSS أثناء الرفع ' + data.sample.rssRiseMB.toFixed(2) + ' MB');
    const info = document.createElement('div');
    info.dir = 'ltr';
    info.textContent = 'Process ' + data.instance;
    output.append(info);
    const files = data.files || (data.sample ? [data.sample] : []);
    for (const f of [data.identity,...files]) {
      const line = document.createElement('div');
      line.dir = 'ltr';
      line.textContent = f.name + ' · ' + (f.missing ? 'غير موجود' : f.bytes + ' B · ');
      if (!f.missing) {
        const hash = document.createElement('code');
        hash.textContent = f.sha256;
        line.append(hash);
      }
      output.append(line);
    }
  } catch {
    output.textContent = 'انقطع الاتصال أو تعذر التحقق. افحص الأصل قبل إعادة المحاولة.';
  } finally {
    for (const b of buttons) b.disabled = false;
  }
};
`;
