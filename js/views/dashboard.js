/**
 * لوحة المتابعة — نظرة شاملة على الشحنات والضمانات والمهل والتسويات والدعم.
 */
import { overview, fmtDate, fmtNum, fmtQty, fmtEGP, fmtDays, daysKind, inboundStats } from '../calc.js';
import { icon, esc, pill, dataTable, bindRowClicks } from '../ui.js';
import { openDeadlineCalendar } from '../deadline-calendar.js';

function kpi({ label, value, sub, tone = '', iconName = 'chart' }) {
  return `<div class="kpi-card ${tone}">
    <div class="kpi-num">${value}</div>
    <div class="kpi-lbl">${esc(label)}</div>
    ${sub ? `<div class="kpi-sub">${sub}</div>` : ''}
  </div>`;
}

function alertRow(alert) {
  return `<a class="alert-item ${alert.severity}" href="${alert.href}">
    <span class="alert-dot"></span>
    <span class="alert-main">
      <span class="alert-title">${esc(alert.title)}</span>
      <span class="alert-meta">${esc(alert.group)}${alert.meta ? ' — ' + esc(alert.meta) : ''}</span>
    </span>
  </a>`;
}

export default {
  title: 'لوحة المتابعة',
  subtitle: (params, data) => `${data.settings.org || ''} — نظرة شاملة على الملفات والضمانات والمهل`,

  actions(params, data) {
    return `<button class="btn btn-ghost btn-sm" data-action="print">${icon('print', 16)} طباعة اللوحة</button>
      <a class="btn btn-primary btn-sm" href="#/shipments">${icon('plus', 16)} شحنة جديدة</a>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'print') window.print();
  },

  render(root, ctx) {
    const data = ctx.data;
    const o = overview(data);
    const alerts = o.alerts;
    const hasAny = o.totalShipments || data.inbounds.length || o.certsCount;

    const radarRows = (data.inbounds || [])
      .map((inb) => ({ inb, stats: inboundStats(data, inb.id) }))
      .filter((r) => r.stats && !r.stats.settled)
      .sort((a, b) => (a.stats.guaranteeDays ?? 9999) - (b.stats.guaranteeDays ?? 9999));

    root.innerHTML = `
      <div class="grid kpi" style="margin-bottom:14px">
        ${kpi({
          label: 'إجمالي الضمانات المعلقة',
          value: fmtNum(o.guaranteeRemaining),
          sub: `من إجمالي ${fmtEGP(o.guaranteeTotal)} — خطابات ${fmtNum(o.guaranteeLetter)} / نقدي ${fmtNum(o.guaranteeCash)}`,
          tone: 'warn'
        })}
        ${kpi({
          label: 'نسبة إنجاز التسويات',
          value: `${o.completion}%`,
          sub: `مُسوّى ${fmtQty(o.exportedQty)} طن من ${fmtQty(o.totalQty)} طن`,
          tone: 'ok'
        })}
        ${kpi({
          label: 'ضمانات قاربت على الانتهاء',
          value: `${o.expiring30 + o.expiring60}`,
          sub: `حرج أقل من 30 يوم: ${o.expiring30} — تنبيه 30-60 يوم: ${o.expiring60}`,
          tone: o.expiring30 ? 'danger' : ''
        })}
        ${kpi({
          label: 'شحنات نشطة',
          value: fmtNum(o.activeShipments, 0),
          sub: `من إجمالي ${fmtNum(o.totalShipments, 0)} شحنة${o.freeSoon ? ` — ${o.freeSoon} انتهت أو تنتهي فترة سماحها` : ''}`,
          tone: o.freeSoon ? 'warn' : ''
        })}
        ${kpi({
          label: 'عهد مفتوحة للتسوية',
          value: fmtNum(o.openCustodyCount, 0),
          sub: `إجمالي ${fmtEGP(o.openCustodyTotal)} — غرامات ${fmtEGP(o.penalties)}`,
          tone: o.openCustodyCount ? 'warn' : ''
        })}
        ${kpi({
          label: 'دعم صادرات مستحق',
          value: fmtNum(o.supportOutstanding),
          sub: `مستحق ${fmtEGP(o.supportTotal)} — محصل ${fmtEGP(o.collectedTotal)}`,
          tone: ''
        })}
      </div>

      ${!hasAny ? `<div class="card"><div class="card-body">
        <div class="notice" style="margin-bottom:12px">${icon('alert')}
          <div>البرنامج فاضي دلوقتي. ابدأ بإضافة شحنة، أو استورد نسخة احتياطية من إحدى الصفحات القديمة من <a href="#/settings">الإعدادات</a>.</div>
        </div>
        <div class="row">
          <a class="btn btn-primary" href="#/shipments">${icon('plus', 16)} تسجيل شحنة</a>
          <a class="btn btn-ghost" href="#/inbounds">${icon('inbound', 16)} شهادة وارد</a>
          <a class="btn btn-ghost" href="#/settings">${icon('upload', 16)} استيراد نسخة قديمة</a>
        </div>
      </div></div>` : ''}

      <div class="grid two">
        <div class="card">
          <div class="card-head">
            <h2>يحتاج انتباهك الآن</h2>
            <span class="hint">${alerts.length ? `${alerts.length} بند` : 'لا توجد تنبيهات'}</span>
          </div>
          <div class="card-body tight">
            ${alerts.length
              ? `<div class="alert-list">${alerts.slice(0, 14).map(alertRow).join('')}</div>
                 ${alerts.length > 14 ? `<div class="card-foot small muted">و${alerts.length - 14} بندًا آخر — راجع التقارير للتفاصيل.</div>` : ''}`
              : `<div class="empty"><div class="empty-icon">${icon('check', 32)}</div><h3>كل حاجة تحت السيطرة</h3><p class="muted small">مفيش مهل قاربت على الانتهاء ولا عهد معلقة.</p></div>`}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>رادار المهل الجمركية والضمانات</h2>
            <div class="row">
              <span class="hint">${radarRows.length} شهادة غير مسواة</span>
              <button class="btn btn-soft btn-sm no-print" type="button" data-deadline-calendar>${icon('download', 16)} تصدير المهل للتقويم</button>
            </div>
          </div>
          <div class="card-body tight" id="radar-table">
            ${dataTable({
              columns: [
                { label: 'رقم الشهادة', render: (r) => `<span class="strong">${esc(r.inb.certNo || '—')}</span>` },
                { label: 'الخامة', render: (r) => esc(r.inb.materialName || '—') },
                { label: 'نهاية المهلة', render: (r) => esc(fmtDate(r.stats.settlementDue)) },
                { label: 'المتبقي', align: 'end', render: (r) => `${fmtQty(r.stats.remainingQty)} طن` },
                { label: 'الضمان المعلق', align: 'end', render: (r) => fmtNum(r.stats.remainingTax) },
                { label: 'الأيام', render: (r) => pill(fmtDays(r.stats.guaranteeDays), daysKind(r.stats.guaranteeDays, 60)) }
              ],
              rows: radarRows,
              empty: 'لا توجد شهادات وارد غير مسواة'
            })}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>توزيع الشحنات على الحالات</h2></div>
        <div class="card-body">
          <div class="row">
            ${o.byStatus.map((s) => `<span class="pill ${s.count ? 'primary' : 'muted'}">${esc(s.status)}: ${s.count}</span>`).join('')}
          </div>
        </div>
      </div>
    `;

    root.querySelector('[data-deadline-calendar]').addEventListener('click', () => openDeadlineCalendar(ctx.store.state));
    const radar = root.querySelector('#radar-table');
    if (radar) {
      bindRowClicks(radar, radarRows, (r) => ctx.go(`#/inbounds/${r.inb.id}`));
    }
  }
};
