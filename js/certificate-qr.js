/** ملصقات الشهادات: الرابط لا يحتوي على رقم الشهادة أو اسم الجهة أو أي بيانات من السجل. */
import { esc, icon, openModal, printHTML, toast } from './ui.js';

// المسار الحالي — بيشتغل من الموقع ومن ملف واحد مفتوح مباشرة (file://).
const APP_URL = new URL('.', window.location.href.split('#')[0].split('?')[0]);
const CERTS = new Map([
  ['subsidy', { coll: 'subsidyCerts', name: 'شهادة جمركية', party: 'clientName', year: 'certYear', date: 'certDate' }],
  ['inbounds', { coll: 'inbounds', name: 'شهادة وارد', party: 'supplierName', year: 'year', date: 'releaseDate' }],
  ['outbounds', { coll: 'outbounds', name: 'شهادة صادر', party: 'customer', year: 'year', date: 'exportDate' }]
]);

export function certificateCollection(view, params) {
  return params.length === 1 && params[0] ? CERTS.get(view)?.coll : null;
}

export function certificateHash(view, id) {
  return `#/${view}/${encodeURIComponent(id)}`;
}

export function scanLink(text) {
  let url, id;
  try {
    url = new URL(text);
    if (url.username || url.password || url.origin !== APP_URL.origin || url.search ||
        ![APP_URL.pathname, `${APP_URL.pathname}index.html`].includes(url.pathname)) return null;
    const match = /^#\/([^/]+)\/([^/]+)$/.exec(url.hash);
    if (!match || !CERTS.has(match[1])) return null;
    id = decodeURIComponent(match[2]);
    if (!id || id.length > 256 || /[\x00-\x1f\x7f]/.test(id)) return null;
    return certificateHash(match[1], id);
  } catch (err) { return null; }
}

export function qrLabelButton() {
  return `<button class="btn btn-soft btn-sm no-print" type="button" data-cert-label>${icon('qr', 16)} ملصق QR</button>`;
}

function qrSVG(url) {
  const qr = window.qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const size = count + 8;
  let path = '';
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (qr.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
    }
  }
  return `<svg class="cert-qr-code" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"
    role="img" aria-label="رمز QR للشهادة" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path fill="#000" d="${path}"/></svg>`;
}

function makeLabel(view, row) {
  const type = CERTS.get(view);
  const url = new URL(certificateHash(view, row.id), APP_URL).href;
  const year = row[type.year] || /^\d{4}/.exec(row[type.date] || '')?.[0] || '—';
  return `<div class="cert-label" dir="rtl">${qrSVG(url)}
    <div class="cert-label-info">
      <div class="cert-label-type">${type.name}</div>
      <div class="cert-label-no"><bdi>${esc(row.certNo || '—')}</bdi></div>
      <div class="cert-label-year">السنة: <bdi>${esc(year)}</bdi></div>
      <div class="cert-label-party" dir="auto">${esc(row[type.party] || '—')}</div>
    </div>
  </div>`;
}

export function previewLabels(view, rows) {
  if (!rows.length || !CERTS.has(view)) return;
  let labels;
  try { labels = rows.map((row) => makeLabel(view, row)); }
  catch (err) { toast('تعذر إنشاء الملصقات. حاول مرة أخرى.', 'err'); return; }
  const pages = [];
  for (let i = 0; i < labels.length; i += 21) {
    pages.push(`<section class="cert-label-page">${labels.slice(i, i + 21).join('')}</section>`);
  }
  const { root } = openModal({
    title: labels.length === 1 ? 'ملصق QR للشهادة' : `ملصقات QR (${labels.length})`,
    wide: labels.length > 1,
    body: `<p class="small muted cert-label-help">مقاس الملصق ٦٠ × ٣٥ مم. عند الطباعة، اختر ورق A4 والحجم الفعلي (١٠٠٪) وألغِ الرؤوس والتذييلات.</p>
      <div class="cert-label-preview">${labels.join('')}</div>`,
    footer: `<button class="btn btn-primary" type="button" data-print-labels>${icon('print')} ${labels.length === 1 ? 'طباعة الملصق' : 'طباعة الملصقات'}</button>
      <button class="btn btn-ghost" type="button" data-close>إغلاق</button>`
  });
  root.querySelector('[data-print-labels]').addEventListener('click', () => {
    if (!document.body.classList.contains('is-printing')) printHTML(pages.join(''), 'ملصقات الشهادات');
  });
}

export function bulkLabels(view, data) {
  const collection = CERTS.get(view).coll;
  return { collection, preview(ids) {
    const chosen = new Set(ids);
    previewLabels(view, (data[collection] || []).filter((row) => chosen.has(String(row.id))));
  } };
}

export function bindLabelButton(root, view, row) {
  root.querySelector('[data-cert-label]').addEventListener('click', () => previewLabels(view, [row]));
}

export function scanCertificate(go) {
  let cleanup = () => {};
  const modal = openModal({
    title: 'مسح QR للشهادة',
    body: `<video class="cert-qr-camera" playsinline muted hidden></video>
      <p class="small" role="status" data-scan-status>جارٍ فتح الكاميرا…</p>
      <div class="field cert-qr-image"><label for="cert-qr-file">أو اختر صورة فيها رمز QR</label>
      <input id="cert-qr-file" type="file" accept="image/*"></div>`,
    footer: `<button class="btn btn-soft" type="button" data-scan-retry hidden>${icon('camera')} فتح الكاميرا</button>
      <button class="btn btn-ghost" type="button" data-close>إغلاق</button>`,
    onClose: () => cleanup()
  });
  const video = modal.root.querySelector('video');
  const status = modal.root.querySelector('[data-scan-status]');
  const retry = modal.root.querySelector('[data-scan-retry]');
  const file = modal.root.querySelector('#cert-qr-file');
  const canvas = document.createElement('canvas');
  const pixels = canvas.getContext('2d', { willReadFrequently: true });
  let stream, frame, lastScan = 0, session = 0;
  const cameraSupported = Boolean(navigator.mediaDevices?.getUserMedia);
  const decoderAvailable = typeof window.jsQR === 'function' && Boolean(pixels);

  function stopCamera() {
    session++;
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    video.hidden = true;
  }
  function closeForNavigation() { modal.close(); }
  function onVisibility() {
    if (document.hidden && !video.hidden) {
      stopCamera();
      retry.hidden = false;
      status.textContent = 'تم إيقاف الكاميرا. اضغط فتح الكاميرا لاستكمال المسح.';
    }
  }
  cleanup = () => {
    stopCamera();
    window.removeEventListener('hashchange', closeForNavigation);
    window.removeEventListener('pagehide', closeForNavigation);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  window.addEventListener('hashchange', closeForNavigation);
  window.addEventListener('pagehide', closeForNavigation);
  document.addEventListener('visibilitychange', onVisibility);

  function decode(source, width, height) {
    const scale = Math.min(1, 960 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    pixels.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = pixels.getImageData(0, 0, canvas.width, canvas.height);
    return window.jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
  }

  function showResult(result) {
    const hash = scanLink(result.data);
    if (!hash) {
      stopCamera();
      retry.hidden = !cameraSupported;
      status.textContent = 'الرمز ده مش ملصق شهادة من النظام.';
      return;
    }
    modal.close();
    go(hash);
  }

  function scanFrame(now) {
    if (!stream) return;
    if (now - lastScan >= 170 && video.readyState >= 2 && video.videoWidth) {
      lastScan = now;
      try {
        const result = decode(video, video.videoWidth, video.videoHeight);
        if (result) { showResult(result); return; }
      } catch (err) {
        stopCamera();
        retry.hidden = false;
        status.textContent = 'تعذرت قراءة الكاميرا. جرّب فتحها مرة أخرى أو اختر صورة.';
        return;
      }
    }
    frame = requestAnimationFrame(scanFrame);
  }

  async function openCamera() {
    retry.hidden = true;
    if (!decoderAvailable) {
      status.textContent = 'قارئ QR غير متاح الآن. أعد تحميل التطبيق وأعد المحاولة.';
      return;
    }
    if (!cameraSupported) {
      status.textContent = 'المتصفح ده لا يدعم فتح الكاميرا. تقدر تختار صورة للرمز بدلًا منها.';
      return;
    }
    stopCamera();
    file.value = '';
    const attempt = session;
    status.textContent = 'جارٍ فتح الكاميرا…';
    try {
      const captured = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }
      } });
      if (!modal.root.isConnected || session !== attempt || document.hidden) {
        captured.getTracks().forEach((track) => track.stop());
        if (modal.root.isConnected && session === attempt) {
          retry.hidden = false;
          status.textContent = 'تم إيقاف الكاميرا. اضغط فتح الكاميرا لاستكمال المسح.';
        }
        return;
      }
      stream = captured;
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (!modal.root.isConnected || session !== attempt) return;
      status.textContent = 'وجّه الكاميرا ناحية رمز QR على الشهادة.';
      frame = requestAnimationFrame(scanFrame);
    } catch (err) {
      if (!modal.root.isConnected || session !== attempt) return;
      stopCamera();
      retry.hidden = false;
      status.textContent = err.name === 'NotAllowedError' ? 'لم يتم السماح باستخدام الكاميرا. فعّل إذن الكاميرا أو اختر صورة.' :
        err.name === 'NotFoundError' ? 'لا توجد كاميرا متاحة على الجهاز. تقدر تختار صورة للرمز.' :
        'تعذر فتح الكاميرا. جرّب مرة أخرى أو اختر صورة للرمز.';
    }
  }

  retry.addEventListener('click', openCamera);
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    if (!selected || !decoderAvailable) return;
    stopCamera();
    file.value = '';
    const attempt = session;
    retry.hidden = !cameraSupported;
    const image = new Image();
    const objectUrl = URL.createObjectURL(selected);
    try {
      image.src = objectUrl;
      await image.decode();
      if (!modal.root.isConnected || session !== attempt) return;
      const result = decode(image, image.naturalWidth, image.naturalHeight);
      if (result) showResult(result);
      else status.textContent = 'لم يظهر رمز QR في الصورة. جرّب صورة أوضح للملصق.';
    } catch (err) {
      if (modal.root.isConnected && session === attempt) status.textContent = 'تعذر قراءة الصورة. اختر صورة أخرى.';
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  });
  if (!decoderAvailable) file.disabled = true;
  openCamera();
}
