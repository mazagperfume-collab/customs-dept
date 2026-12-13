/** واجهة المراجعة فقط؛ الحماية وتسجيل التعديلات في المخزن. */
import { certificateHistory, certificateLocked } from '../certificate-audit.js';
import { esc, icon, openModal } from '../ui.js';

const auditValue = (val) => `<bdi${/^\d{4}-\d{2}-\d{2}$/.test(val) ? ' class="cert-audit-date"' : ''}>${esc(val || 'غير مسجل')}</bdi>`;

function timestamp(at) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return 'تاريخ غير متاح';
  return date.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' });
}

export function showAudit(record) {
  const names = { submitted: 'تم التقديم وقفل الشهادة', unlocked: 'تم فك القفل', edited: 'تم تعديل الشهادة', relocked: 'تم قفل الشهادة مرة أخرى' };
  const log = certificateHistory(record).slice().reverse();
  openModal({
    title: `سجل تعديلات الشهادة ${record.certNo || ''}`,
    wide: true,
    body: !log.length ? '<p>مفيش تعديلات مسجلة. لو الشهادة اتقدمت قبل إضافة سجل التعديلات، هتلاقي هنا أي فك للقفل وتعديلات بعد كده.</p>' :
      `<ol class="cert-audit-list">${log.map((e) => `<li>
        <strong>${esc(names[e.kind] || 'تغيير في الشهادة')}</strong>
        <div class="small muted">${esc(timestamp(e.at))} بتوقيت القاهرة · ${esc(e.by || 'الاسم غير مسجل')}</div>
        ${e.reason ? `<p class="cert-audit-value">السبب: ${esc(e.reason)}</p>` : ''}
        ${Array.isArray(e.changes) && e.changes.length ? `<ul>${e.changes.map((change) => `
          <li><strong>${esc(change.field)}:</strong> من ${auditValue(change.from)} إلى ${auditValue(change.to)}</li>`).join('')}</ul>` : ''}
      </li>`).join('')}</ol>`,
    footer: '<button class="btn btn-ghost" type="button" data-close>إغلاق</button>'
  });
}

export function startCertificateReview(ctx, record, action, onDone) {
  const messages = {
    submit: ['تقديم وقفل الشهادة', 'حالة الشهادة هتبقى «تم التقديم»، وبياناتها ومستنداتها هتتقفل للتعديل.'],
    unlock: ['فك قفل الشهادة', 'اكتب السبب. الاسم والسبب والتاريخ هيتسجلوا في سجل التعديلات.'],
    relock: ['قفل الشهادة مرة أخرى', 'بيانات الشهادة ومستنداتها هتتقفل للتعديل من غير تغيير حالة الملف.']
  };
  const [title, message] = messages[action];
  const { root, close } = openModal({
    title,
    body: `<p>${esc(message)}</p><div class="form-grid" style="margin-top:12px">
      <div class="field"><label for="audit-editor">الاسم</label><input id="audit-editor" maxlength="120" value="${esc(ctx.store.state.settings.preparedBy || '')}"></div>
      ${action === 'unlock' ? '<div class="field"><label for="audit-reason">سبب فك القفل</label><textarea id="audit-reason" maxlength="500"></textarea></div>' : ''}
      </div><p role="alert" class="small cert-audit-error"></p>`,
    footer: `<button class="btn btn-primary" type="button" data-confirm-review>${icon(action === 'unlock' ? 'edit' : 'lock')} ${esc(title)}</button>
      <button class="btn btn-ghost" type="button" data-close>إلغاء</button>`
  });
  const confirm = root.querySelector('[data-confirm-review]');
  const error = root.querySelector('[role=alert]');
  confirm.addEventListener('click', async () => {
    const by = root.querySelector('#audit-editor').value.trim();
    const reason = root.querySelector('#audit-reason')?.value.trim() || '';
    if (!by || (action === 'unlock' && !reason)) {
      error.textContent = action === 'unlock' ? 'الاسم وسبب فك القفل مطلوبين.' : 'اكتب اسمك أولًا.';
      return;
    }
    confirm.disabled = true;
    try {
      const live = ctx.store.find('subsidyCerts', record.id);
      if (!live || certificateLocked(live) !== (action === 'unlock')) throw new Error('حالة الشهادة اتغيرت. اقفل النافذة وافتح الشهادة من جديد.');
      const saved = await ctx.store.update('subsidyCerts', record.id, {}, { action, by, reason });
      close();
      onDone(saved);
    } catch (err) {
      error.textContent = err.message || 'تعذر حفظ التغيير.';
      confirm.disabled = false;
    }
  });
}
