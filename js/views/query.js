/**
 * شاشة استعلام موحدة على الشهادات الجمركية: سنة، حالة، وبحث نصي، مع طباعة وتصدير.
 */
import {
  fmtDate, fmtNum, fmtQty, fmtDays, daysKind, daysUntil, parseNum,
  certSupportTotal, collectedNetForCert
} from '../calc.js';
import { SUBSIDY_STATUS } from '../schema.js';
import { icon, esc, pill, dash, dataTable, exportXLSX, printHTML, searchMatch, debounce } from '../ui.js';

const state = { year: '', status: '', q: '' };

function filtered(data) {
  return (data.subsidyCerts || []).filter((c) => {
    if (state.year && String(c.certYear) !== state.year) return false;
    if (state.status && c.status !== state.status) return false;
    if (state.q) {
      const hay = [c.certNo, c.fileNo, c.clientName, c.invNo, c.blNo, c.orderNo, c.destCountry, c.inwardNo, c.councilFormNo].join(' ');
      if (!searchMatch(hay, state.q)) return false;
    }
    return true;
  }).sort((a, b) => String(b.certDate || '').localeCompare(String(a.certDate || '')));
}

function totalsOf(rows, data) {
  return rows.reduce((acc, c) => {
    const support = certSupportTotal(c);
    const collected = collectedNetForCert(data.collections, c.certNo);
    acc.count += 1;
    acc.value += parseNum(c.totInvEGP);
    acc.tons += parseNum(c.totNetTon);
    acc.support += support;
    acc.collected += collected;
    return acc;
  }, { count: 0, value: 0, tons: 0, support: 0, collected: 0 });
}

function queryDocument(rows, data, t) {
  const settings = data.settings || {};
  return `
    <div class="print-doc">
      <header class="print-head">
        <div>
          <h1>${esc(settings.org || '')}</h1>
          <p>${esc(settings.dept || '')}</p>
        </div>
        <div class="print-meta">
          <div>نتيجة استعلام الشهادات الجمركية</div>
          <div>السنة: ${esc(state.year || 'كل السنوات')} — الحالة: ${esc(state.status || 'كل الحالات')}${state.q ? ` — بحث: ${esc(state.q)}` : ''}</div>
        </div>
      </header>
      <table class="data">
        <thead><tr>
          <th>م</th><th>رقم الشهادة</th><th>التاريخ</th><th>العميل</th><th>بلد التصدير</th><th>الفاتورة</th>
          <th>القيمة (ج.م)</th><th>الكمية (طن)</th><th>الدعم المستحق</th><th>المحصل</th><th>نهاية المهلة</th><th>الحالة</th>
        </tr></thead>
        <tbody>
          ${rows.length ? rows.map((c, i) => `<tr>
            <td>${i + 1}</td>
            <td>${esc(c.certNo || '')}</td>
            <td>${esc(fmtDate(c.certDate))}</td>
            <td>${esc(c.clientName || '')}</td>
            <td>${esc(c.destCountry || '')}</td>
            <td>${esc(c.invNo || '')}</td>
            <td class="num">${fmtNum(c.totInvEGP)}</td>
            <td class="num">${fmtQty(c.totNetTon)}</td>
            <td class="num">${fmtNum(certSupportTotal(c))}</td>
            <td class="num">${fmtNum(collectedNetForCert(data.collections, c.certNo))}</td>
            <td>${esc(fmtDate(c.deadlineDate))}</td>
            <td>${esc(c.status || '')}</td>
          </tr>`).join('') : `<tr><td colspan="12" style="text-align:center">لا توجد نتائج</td></tr>`}
        </tbody>
        <tfoot><tr>
          <td colspan="6">الإجماليات (${t.count} شهادة)</td>
          <td class="num">${fmtNum(t.value)}</td>
          <td class="num">${fmtQty(t.tons)}</td>
          <td class="num">${fmtNum(t.support)}</td>
          <td class="num">${fmtNum(t.collected)}</td>
          <td colspan="2"></td>
        </tr></tfoot>
      </table>
      <footer class="print-foot">
        <span>${esc(settings.org || '')}</span>
        <span>${esc(settings.dept || '')}</span>
      </footer>
    </div>`;
}

export default {
  title: 'استعلام',
  subtitle: 'بحث في الشهادات الجمركية بالسنة والحالة والنص',

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="print">${icon('print', 16)} طباعة / PDF</button>
      <button class="btn btn-primary btn-sm" data-action="excel">${icon('download', 16)} تصدير Excel</button>`;
  },

  onAction(action, btn, ctx) {
    const rows = filtered(ctx.data);
    const t = totalsOf(rows, ctx.data);
    if (action === 'print') {
      printHTML(queryDocument(rows, ctx.data, t), 'نتيجة استعلام الشهادات الجمركية');
    }
    if (action === 'excel') {
      const sheet = [['م', 'رقم الشهادة', 'التاريخ', 'العميل', 'بلد التصدير', 'الفاتورة', 'القيمة (ج.م)', 'الكمية (طن)', 'الدعم المستحق', 'المحصل', 'نهاية المهلة', 'الحالة']];
      rows.forEach((c, i) => sheet.push([i + 1, c.certNo, fmtDate(c.certDate), c.clientName, c.destCountry, c.invNo,
        parseNum(c.totInvEGP), parseNum(c.totNetTon), certSupportTotal(c),
        collectedNetForCert(ctx.data.collections, c.certNo), fmtDate(c.deadlineDate), c.status]));
      sheet.push(['', 'الإجماليات', '', '', '', '', t.value, t.tons, t.support, t.collected, '', '']);
      exportXLSX('نتيجة_الاستعلام.xlsx', [{ name: 'استعلام', rows: sheet }]);
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const rows = filtered(data);
    const t = totalsOf(rows, data);
    const years = [...new Set((data.subsidyCerts || []).map((c) => String(c.certYear || '')))].filter(Boolean).sort();

    root.innerHTML = `
      <div class="card no-print">
        <div class="card-body">
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="q-text" type="search" placeholder="رقم الشهادة، التسلسل، العميل، الفاتورة، البوليصة" value="${esc(state.q)}">
            </div>
            <select id="q-year"><option value="">كل السنوات</option>
              ${years.map((y) => `<option value="${esc(y)}" ${state.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
            </select>
            <select id="q-status"><option value="">كل الحالات</option>
              ${SUBSIDY_STATUS.map((s) => `<option value="${esc(s)}" ${state.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>

      <div class="grid kpi" style="margin-bottom:14px">
        <div class="kpi-card"><div class="kpi-num">${t.count}</div><div class="kpi-lbl">شهادة مطابقة</div></div>
        <div class="kpi-card"><div class="kpi-num">${fmtNum(t.value)}</div><div class="kpi-lbl">إجمالي القيمة (ج.م)</div></div>
        <div class="kpi-card ok"><div class="kpi-num">${fmtNum(t.support)}</div><div class="kpi-lbl">إجمالي الدعم المستحق</div></div>
        <div class="kpi-card warn"><div class="kpi-num">${fmtNum(Math.max(0, t.support - t.collected))}</div><div class="kpi-lbl">المتبقي للتحصيل</div></div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>نتيجة الاستعلام</h2>
          <span class="hint">${t.count} شهادة — ${fmtQty(t.tons)} طن</span>
        </div>
        <div class="card-body tight" id="q-table"></div>
      </div>`;

    const host = root.querySelector('#q-table');
    host.innerHTML = dataTable({
      columns: [
        { label: 'م', render: (r, i) => i + 1 },
        { label: 'رقم الشهادة', render: (r) => `<span class="strong">${esc(r.certNo || '—')}</span>` },
        { label: 'التاريخ', render: (r) => esc(fmtDate(r.certDate)) },
        { label: 'العميل', render: (r) => esc(r.clientName || '—') },
        { label: 'بلد التصدير', render: (r) => esc(r.destCountry || '—') },
        { label: 'الفاتورة', render: (r) => dash(r.invNo) },
        { label: 'القيمة (ج.م)', align: 'end', render: (r) => fmtNum(r.totInvEGP) },
        { label: 'الكمية (طن)', align: 'end', render: (r) => fmtQty(r.totNetTon) },
        { label: 'الدعم المستحق', align: 'end', render: (r) => fmtNum(certSupportTotal(r)) },
        { label: 'المحصل', align: 'end', render: (r) => fmtNum(collectedNetForCert(data.collections, r.certNo)) },
        { label: 'نهاية المهلة', render: (r) => `${esc(fmtDate(r.deadlineDate))}<div class="small">${pill(fmtDays(daysUntil(r.deadlineDate)), daysKind(daysUntil(r.deadlineDate), 30))}</div>` },
        { label: 'الحالة', render: (r) => pill(r.status || '—', 'info') }
      ],
      rows,
      empty: 'لا توجد شهادات مطابقة للبحث'
    });

    const q = root.querySelector('#q-text');
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); this.render(root, ctx); }, 220));
    root.querySelector('#q-year').addEventListener('change', (e) => { state.year = e.target.value; this.render(root, ctx); });
    root.querySelector('#q-status').addEventListener('change', (e) => { state.status = e.target.value; this.render(root, ctx); });
  }
};
