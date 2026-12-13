/** ملف iCalendar محلي: لقطة من المواعيد الحالية، من غير ربط بحساب تقويم. */
import { addMonthsISO } from './calc.js';
import { TEMP_MONTHS } from './schema.js';
import { downloadBlob, icon, openModal, toast } from './ui.js';

const utf8 = new TextEncoder();
const calendarText = (value) => String(value ?? '').replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');

function fold(line) {
  let out = '', length = 0;
  for (const char of line) {
    const size = utf8.encode(char).length;
    if (length + size > 75) { out += '\r\n '; length = 1; }
    out += char;
    length += size;
  }
  return out;
}

function dateOnly(value) {
  const str = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return '';
  const d = new Date(`${str}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === str ? str : '';
}

function icsDate(str, nextDay = false) {
  if (!nextDay) return str.replace(/-/g, '');
  const date = new Date(`${str}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

function utcStamp(d) { return d.toISOString().replace(/[-:]|\.\d{3}/g, ''); }

export function calendarDeadlines(data) {
  const events = new Map();
  const add = (kind, label, record, sourceDate) => {
    const date = dateOnly(sourceDate);
    if (!date || !record.id) return;
    const uid = `${kind}-${encodeURIComponent(record.id)}@mazagperfume-collab.github.io`;
    events.set(uid, { uid, date, title: `${label}: ${record.certNo || 'بدون رقم'}`, updatedAt: record.updatedAt });
  };
  for (const inb of data.inbounds || []) {
    add('guarantee', 'انتهاء الضمان', inb, inb.guaranteeExpiry);
    add('settlement', 'نهاية مهلة تسوية الوارد', inb, addMonthsISO(inb.releaseDate, TEMP_MONTHS));
  }
  for (const cert of data.subsidyCerts || []) add('legal', 'نهاية المهلة القانونية', cert, cert.deadlineDate);
  return [...events.values()].sort((a, b) => a.date.localeCompare(b.date) || a.uid.localeCompare(b.uid));
}

export function formatDeadlineCalendar(events, now = new Date()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Customs Department//Deadline Calendar//AR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:مهل التخليص الجمركي'];
  for (const { uid, date, title, updatedAt } of events) {
    const stamp = utcStamp(now);
    const updated = new Date(updatedAt || '');
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`,
      ...(Number.isFinite(updated.getTime()) ? [`LAST-MODIFIED:${utcStamp(updated)}`] : []),
      `DTSTART;VALUE=DATE:${icsDate(date)}`, `DTEND;VALUE=DATE:${icsDate(date, true)}`,
      `SUMMARY:${calendarText(title)}`, 'TRANSP:TRANSPARENT');
    for (const days of [30, 15, 7]) lines.push('BEGIN:VALARM', `TRIGGER:-P${days}D`, 'ACTION:DISPLAY', `DESCRIPTION:${calendarText(title)}`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  return lines.concat('END:VCALENDAR').map(fold).join('\r\n') + '\r\n';
}

export function openDeadlineCalendar(data) {
  const events = calendarDeadlines(data);
  if (!events.length) { toast('لا توجد مواعيد ضمان أو مهل صالحة للتصدير.'); return; }
  const { root, close } = openModal({
    title: 'تصدير المهل للتقويم',
    body: `<p>هيتنزّل ملف ICS فيه ${events.length} موعد ليوم كامل، مع تنبيهات قبل الموعد بـ&nbsp;٣٠ و١٥ و٧ أيام.</p>
      <p class="small muted" style="margin-top:10px">الملف نسخة من المواعيد الحالية. استورده في تقويم منفصل؛ لما المواعيد تتغيّر امسح النسخة القديمة من التقويم المنفصل قبل استيراد الجديدة. بعد الاستيراد اتأكد إن التنبيهات ظهرت، لأن بعض تطبيقات التقويم ما بتنقلهاش من الملف.</p>`,
    footer: `<button class="btn btn-primary" type="button" data-download-ics>${icon('download')} تنزيل ملف ICS</button>
      <button class="btn btn-ghost" type="button" data-close>إلغاء</button>`
  });
  root.querySelector('[data-download-ics]').addEventListener('click', () => {
    downloadBlob('customs-deadlines.ics', new Blob([formatDeadlineCalendar(events)], { type: 'text/calendar;charset=utf-8' }));
    close();
  });
}
