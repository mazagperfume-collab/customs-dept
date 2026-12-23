/**
 * مزامنة بين الأجهزة عبر مستودع GitHub خاص — ملف JSON لكل سجل.
 *
 * الفكرة: كل سجل يُكتب في ملف مستقل داخل مستودع خاص على حساب المستخدم،
 * فجهازان لا يستطيعان أن يطمس أحدهما سجل الآخر. القراءة الأولى تستخدم
 * git trees مرة واحدة لمعرفة الملفات وتنزّل المتغيّر فقط بعدها.
 *
 * المزامنة اختيارية تمامًا: بدون توكن يظل البرنامج يعمل على التخزين المحلي.
 * التوكن يُحفظ على الجهاز فقط (localStorage منفصل) ولا يدخل في البيانات
 * ولا في النسخ الاحتياطية ولا في أي مستودع.
 */

const CFG_KEY = 'customs_sync_cfg_v1';
const QUEUE_KEY = 'customs_sync_queue_v1';
const INDEX_KEY = 'customs_sync_index_v1';
const META_KEY = 'customs_sync_meta_v1';
const DOCQ_KEY = 'customs_sync_docq_v1';

const API = 'https://api.github.com';
const BATCH_MIN = 10;
const BATCH_MAX = 250;
const BATCH_BYTES = 1536 * 1024;
const WRITE_GAP_MS = 1150; // ~52 كتابة في الدقيقة، أقل من حد GitHub

function githubFailure(res, stage) {
  const status = res.status;
  const rateLimited = status === 429 || (status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')));
  const reasons = {
    401: 'GitHub لم يقبل التوكن. تأكد إنه كامل، ولسه صالح ومش ملغي.',
    403: 'GitHub رفض الوصول. راجع سياسة الحساب وصلاحية Contents للمستودع (Read and write للمزامنة).',
    404: 'GitHub لم يجد المورد أو التوكن لا يقدر يوصل له. راجع الحساب والمستودع والفرع واختيار المستودع في التوكن.',
    409: 'حصل تعارض في GitHub؛ أعد المزامنة.',
    422: 'GitHub رفض البيانات أو الفرع؛ راجع الإعدادات وحاول تاني.'
  };
  const reason = rateLimited ? 'GitHub وقّف الطلبات مؤقتًا بسبب عددها. استنى قبل المحاولة.' : reasons[status] || 'GitHub لم يقبل الطلب. أعد المحاولة لاحقًا.';
  return new Error(`${stage} (HTTP ${status}): ${reason}`);
}

/* ------------------------------- التهيئة -------------------------------- */

export function getSyncConfig() {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (!raw) return null;
    const cfg = JSON.parse(raw);
    if (!cfg || !cfg.token || !cfg.owner || !cfg.repo) return null;
    return { branch: 'main', ...cfg };
  } catch (err) {
    return null;
  }
}

export function saveSyncConfig(cfg) {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
}

export function clearSyncConfig() {
  localStorage.removeItem(CFG_KEY);
  localStorage.removeItem(QUEUE_KEY);
  localStorage.removeItem(INDEX_KEY);
  localStorage.removeItem(META_KEY);
}

export function maskToken(token) {
  if (!token) return '';
  return token.length <= 8 ? '••••' : `${token.slice(0, 4)}••••${token.slice(-4)}`;
}

/* -------------------------------- أدوات --------------------------------- */

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

function b64decode(b64) {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) { /* المخزن ممتلئ */ }
}

function pathOf(coll, id) {
  return `data/${coll}/${id}.json`;
}

function parsePath(path) {
  const m = /^data\/([^/]+)\/(.+)\.json$/.exec(path);
  return m ? { coll: m[1], id: m[2] } : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------- ملفات المستندات (bin) ------------------------- */

function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** مسار المستند في المستودع الخاص: data/inbound-docs/<certId>/<docId>.<ext> */
export function docPathOf(certId, doc) {
  const ext = String((doc && (doc.ext || (doc.name || '').split('.').pop())) || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  return `data/inbound-docs/${certId}/${doc.id}.${ext}`;
}

/* ------------------------------- المحرك --------------------------------- */

export class GitHubSync {
  constructor({ store, onStatus = null, onApplied = null } = {}) {
    this.store = store;
    this.onStatus = onStatus;
    this.onApplied = onApplied;
    this.applying = false;
    this.syncing = false;
    this.activeSync = null;
    this.queue = readJSON(QUEUE_KEY, []);
    this.index = readJSON(INDEX_KEY, {});
    this.meta = readJSON(META_KEY, { lastSync: '', error: '', progress: '' });
    this.timer = null;
    this.retryTimer = null;
  }

  get cfg() { return getSyncConfig(); }
  get configured() { return Boolean(this.cfg); }

  status() {
    return {
      configured: this.configured,
      syncing: this.syncing,
      pending: this.queue.length,
      lastSync: this.meta.lastSync || '',
      error: this.meta.error || '',
      progress: this.meta.progress || ''
    };
  }

  report(patch = {}) {
    Object.assign(this.meta, patch);
    writeJSON(META_KEY, this.meta);
    if (this.onStatus) this.onStatus(this.status());
  }

  saveQueue() {
    writeJSON(QUEUE_KEY, this.queue);
    if (this.onStatus) this.onStatus(this.status());
  }

  saveIndex() { writeJSON(INDEX_KEY, this.index); }

  /* ----------------------------- طابور الكتابة ---------------------------- */

  enqueuePut(coll, record) {
    if (this.applying || !record || !record.id) return;
    const path = pathOf(coll, record.id);
    this.queue = this.queue.filter((op) => op.path !== path);
    this.queue.push({ op: 'put', path, coll, id: record.id, updatedAt: record.updatedAt || new Date().toISOString() });
    this.saveQueue();
  }

  enqueueDelete(coll, id) {
    if (this.applying) return;
    const path = pathOf(coll, id);
    this.queue = this.queue.filter((op) => op.path !== path);
    this.queue.push({ op: 'del', path, coll, id });
    this.saveQueue();
  }

  enqueueManyDeletes(coll, ids) {
    if (this.applying || !ids.length) return;
    const paths = new Set(ids.map((id) => pathOf(coll,id)));
    this.queue = this.queue.filter((op) => !paths.has(op.path));
    this.queue.push(...ids.map((id) => ({ op: 'del', path: pathOf(coll,id), coll, id })));
    this.saveQueue();
  }

  hasPending(path) {
    return this.queue.some((op) => op.path === path);
  }

  enqueueManyPuts(coll, records) {
    if (this.applying || !records.length) return;
    const next = new Map();
    for (const row of records) {
      if (!row?.id) continue;
      const path = pathOf(coll, row.id);
      next.set(path, { op: 'put', path, coll, id: row.id, updatedAt: row.updatedAt || new Date().toISOString() });
    }
    this.queue = this.queue.filter((op) => !next.has(op.path)).concat([...next.values()]);
    this.saveQueue();
  }

  /* -------------------------------- الشبكة -------------------------------- */

  async api(pathname, options = {}, cfg = this.cfg) {
    if (!cfg) throw new Error('لم يتم ربط المزامنة بعد');
    const method = options.method || 'GET';
    const stage = options.stage || (method === 'GET' ? 'قراءة بيانات المزامنة' : 'كتابة بيانات المزامنة');
    const { stage: unusedStage, ...requestOptions } = options;
    let res;
    try {
      res = await fetch(`${API}${pathname}`, {
        cache: 'no-store', ...requestOptions,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {})
        }
      });
    } catch (err) {
      throw new Error(`${stage}: لم يصل رد HTTP من GitHub. اتأكد من الإنترنت؛ المتصفح أو الشبكة ممكن يمنعوا الطلب.`);
    }
    return res;
  }

  async verify(cfg) {
    const stage = 'التحقق من المستودع';
    const res = await this.api(`/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`, { stage }, cfg);
    if (!res.ok) throw githubFailure(res, stage);
    const repo = await res.json();
    if (!repo.private) throw new Error('التحقق من المستودع (HTTP 200): المستودع ليس خاصًا، ومفيش بيانات اترفعت.');
    return repo;
  }

  async listTree() {
    const cfg = this.cfg;
    // كسر الكاش: GitHub يسمح بتخزين ردود الـ API لدقيقة، وقد يعطي قائمة قديمة
    const res = await this.api(`/repos/${cfg.owner}/${cfg.repo}/git/trees/${encodeURIComponent(cfg.branch)}?recursive=1&t=${Date.now()}`);
    if (res.status === 409) return { files: {}, empty: true };
    if (!res.ok) throw githubFailure(res, 'قراءة قائمة الملفات');
    const body = await res.json();
    if (body.truncated) throw new Error('GitHub لم يرجع قائمة كاملة بملفات المزامنة.');
    const files = {};
    (body.tree || []).forEach((node) => {
      if (node.type === 'blob' && parsePath(node.path)) files[node.path] = node.sha;
    });
    return { files, empty: !(body.tree || []).length };
  }

  async readBlob(sha) {
    const cfg = this.cfg;
    const res = await this.api(`/repos/${cfg.owner}/${cfg.repo}/git/blobs/${sha}`);
    if (!res.ok) throw githubFailure(res, 'تنزيل ملف');
    const body = await res.json();
    return b64decode(body.content || '');
  }

  async readFile(path) {
    const cfg = this.cfg;
    const res = await this.api(`/repos/${cfg.owner}/${cfg.repo}/contents/${encodeURI(path)}?ref=${encodeURIComponent(cfg.branch)}`);
    if (!res.ok) return null;
    const body = await res.json();
    return { sha: body.sha, text: b64decode(body.content || '') };
  }

  async writeFile(path, text, sha, message) {
    const cfg = this.cfg;
    const res = await this.api(`/repos/${cfg.owner}/${cfg.repo}/contents/${encodeURI(path)}`, {
      method: 'PUT',
      body: JSON.stringify({ message: message || `تحديث ${path}`, content: b64encode(text), branch: cfg.branch, ...(sha ? { sha } : {}) })
    });
    if (res.ok) {
      const body = await res.json();
      return { ok: true, sha: body.content && body.content.sha };
    }
    return { ok: false, status: res.status, error: githubFailure(res, 'الكتابة في المستودع') };
  }

  async deleteFile(path, sha, message) {
    const cfg = this.cfg;
    const res = await this.api(`/repos/${cfg.owner}/${cfg.repo}/contents/${encodeURI(path)}`, {
      method: 'DELETE',
      body: JSON.stringify({ message: message || `حذف ${path}`, sha, branch: cfg.branch })
    });
    if (res.ok) return { ok: true };
    return { ok: false, status: res.status, error: githubFailure(res, 'الكتابة في المستودع') };
  }

  /* ---------------------------- مستندات (ملفات) --------------------------- */

  loadDocQueue() {
    this.docQueue = readJSON(DOCQ_KEY, []);
    return this.docQueue;
  }

  saveDocQueue() {
    writeJSON(DOCQ_KEY, this.docQueue);
  }

  /** يضيف مستندًا لطابور الرفع (الملف نفسه في IndexedDB، مش هنا). */
  queueDocUpload(certId, doc) {
    if (!certId || !doc || !doc.id || doc.kind === 'link') return;
    this.loadDocQueue();
    this.docQueue = this.docQueue.filter((item) => item.docId !== doc.id);
    this.docQueue.push({ certId, docId: doc.id, name: doc.name || 'مستند', mime: doc.mime || 'application/octet-stream', path: docPathOf(certId, doc) });
    this.saveDocQueue();
  }

  queueDocDelete(certId, doc) {
    if (!doc || !doc.path) return;
    this.loadDocQueue();
    this.docQueue = this.docQueue.filter((item) => item.path !== doc.path);
    this.saveDocQueue();
    this.pendingDocDeletes = (this.pendingDocDeletes || []).concat([{ path: doc.path, sha: doc.sha || '' }]);
    writeJSON(`${DOCQ_KEY}_del`, this.pendingDocDeletes);
  }

  /** يرفع ملفات المستندات اللي في الطابور. getBlob(docId) بترجّع Blob من IndexedDB. */
  async pushDocs(getBlob, onDocUploaded) {
    if (!this.configured) return { uploaded: 0 };
    this.loadDocQueue();
    if (!this.docQueue.length) return { uploaded: 0 };
    const cfg = this.cfg;
    const repo = `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
    let uploaded = 0;
    for (const item of [...this.docQueue]) {
      const blob = await getBlob(item.docId);
      if (!blob) { this.docQueue = this.docQueue.filter((x) => x !== item); this.saveDocQueue(); continue; }
      const content = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
      const res = await this.api(`${repo}/contents/${encodeURI(item.path)}`, {
        method: 'PUT',
        stage: 'رفع مستند',
        body: JSON.stringify({ message: `مستند ${item.name}`, content, branch: cfg.branch })
      });
      if (!res.ok) throw githubFailure(res, 'رفع مستند');
      const body = await res.json();
      const sha = body.content && body.content.sha;
      this.docQueue = this.docQueue.filter((x) => x !== item);
      this.saveDocQueue();
      uploaded += 1;
      if (onDocUploaded) await onDocUploaded(item, sha);
      await sleep(WRITE_GAP_MS);
    }
    return { uploaded };
  }

  /** ينزّل ملف مستند من المستودع (بالـ sha) ويرجّع Blob. */
  async fetchDocBlob(doc) {
    if (!this.configured || !doc || !doc.sha) return null;
    const cfg = this.cfg;
    const res = await this.api(`/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/blobs/${doc.sha}`, { stage: 'تنزيل مستند' });
    if (!res.ok) return null;
    const body = await res.json();
    const bytes = base64ToBytes(body.content || '');
    return new Blob([bytes], { type: doc.mime || 'application/octet-stream' });
  }

  /* --------------------------------- الرفع -------------------------------- */

  // Git tree يدعم محتوى الملف مباشرة: GitHub ينشئ blobs في طلب واحد دون أي تغيير في تنسيق الملفات.
  async pushBatch(verified) {
    const cfg = this.cfg;
    const ops = this.queue.slice(0, BATCH_MAX);
    if (!cfg || ops.length < BATCH_MIN || !globalThis.crypto?.subtle) return false;
    const textEncoder = new TextEncoder();
    const candidates = [];
    let bytes = 0;
    for (const op of ops) {
      if (op.op === 'del') { candidates.push({ op }); continue; }
      const record = this.findLocal(op.coll, op.id);
      if (!record) continue;
      const content = JSON.stringify(record, null, 1);
      const size = textEncoder.encode(content).length;
      if (bytes + size > BATCH_BYTES) break;
      bytes += size;
      candidates.push({ op, record, content, size });
    }
    if (candidates.length < BATCH_MIN) return false;
    const repo = `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
    const branch = cfg.branch.split('/').map(encodeURIComponent).join('/');
    const unchanged = () => {
      const current = this.cfg;
      return current?.owner === cfg.owner && current?.repo === cfg.repo && current?.branch === cfg.branch && current?.token === cfg.token;
    };
    const check = () => { if (!unchanged()) throw new Error('إعدادات المزامنة اتغيرت؛ أعد المحاولة.'); };
    const api = (path, opts) => { check(); return this.api(`${repo}${path}`, opts, cfg); };
    if (!verified.has(repo) || verified.get(repo) !== cfg.token) {
      await this.verify(cfg);
      verified.set(repo, cfg.token);
    }
    const json = async (path, opts) => {
      const res = await api(path, opts);
      if (!res.ok) throw githubFailure(res, 'رفع دفعة المزامنة');
      return res.json();
    };
    const body = (method, data) => ({ method, body: JSON.stringify(data) });
    const ref = await api(`/git/ref/heads/${branch}`);
    if (ref.status === 404 || ref.status === 409) return false; // ينشئ الرفع الفردي أول commit في المستودع الفارغ
    if (!ref.ok) throw githubFailure(ref, 'قراءة فرع المزامنة');
    const head = (await ref.json()).object?.sha;
    if (!head) throw new Error('فرع المزامنة ليس له مرجع صالح.');
    const base = (await json(`/git/commits/${head}`)).tree?.sha;
    if (!base) throw new Error('تعذر قراءة محتويات فرع المزامنة.');
    const remoteTree = await json(`/git/trees/${base}?recursive=1`);
    if (remoteTree.truncated || !Array.isArray(remoteTree.tree)) throw new Error('GitHub لم يرجع قائمة كاملة؛ لن نكتب فوق بيانات غير مؤكدة.');
    const files = new Map(remoteTree.tree.filter((node) => node.type === 'blob').map((node) => [node.path, node.sha]));
    const completed = [], writes = [];
    for (const item of candidates) {
      const path = item.op.path;
      const remoteSha = files.get(path);
      if (item.op.op === 'del') {
        if (remoteSha) writes.push({ path, mode: '100644', type: 'blob', sha: null });
        completed.push(item);
        continue;
      }
      if (remoteSha && remoteSha !== this.index[path]) {
        // نفس سياسة التعارض: النسخة الأحدث تفوز. لا نتجاوز كتابة حصلت على جهاز تاني.
        const raw = await json(`/git/blobs/${remoteSha}`);
        const remote = safeParse(b64decode(raw.content || ''));
        if (!remote) throw new Error('تعذر قراءة سجل متعارض؛ لم يُرفع هذا الجزء.');
        if (String(remote.updatedAt || '') >= String(item.record.updatedAt || '')) {
          completed.push({ ...item, sha: remoteSha, remote });
          continue;
        }
      }
      const hash = await crypto.subtle.digest('SHA-1', textEncoder.encode(`blob ${item.size}\0${item.content}`));
      const sha = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
      if (sha !== remoteSha) writes.push({ path, mode: '100644', type: 'blob', content: item.content });
      completed.push({ ...item, sha });
    }
    if (writes.length) {
      const tree = await json('/git/trees', body('POST', { base_tree: base, tree: writes }));
      if (!tree.sha) throw new Error('تعذر تجهيز دفعة المزامنة.');
      const commit = await json('/git/commits', body('POST', { message: `مزامنة ${writes.length} سجل`, tree: tree.sha, parents: [head] }));
      if (!commit.sha) throw new Error('تعذر إنشاء تحديث المزامنة.');
      const updated = await api(`/git/refs/heads/${branch}`, body('PATCH', { sha: commit.sha, force: false }));
      if (!updated.ok) {
        const failure = githubFailure(updated, 'تحديث فرع المزامنة');
        throw new Error(`${failure.message} التغييرات محفوظة في الطابور.`);
      }
    }
    check();
    // قد يصل تعديل محلي جديد أثناء انتظار GitHub؛ نحذف من الطابور العمليات التي رفعناها فقط.
    const sent = new Set();
    const pending = new Set(this.queue);
    let applied = 0;
    for (const item of completed) {
      if (item.remote && pending.has(item.op) && this.applyRemote(item.op.coll, item.op.id, item.remote)) applied++;
      if (item.op.op === 'del') delete this.index[item.op.path];
      else this.index[item.op.path] = item.sha;
      sent.add(item.op);
    }
    this.queue = this.queue.filter((op) => !sent.has(op));
    this.saveIndex();
    this.saveQueue();
    if (applied) {
      await this.afterApply();
      if (this.onApplied) this.onApplied(applied);
    }
    return true;
  }

  async pushQueue(onProgress = null) {
    if (!this.configured) return;
    const verified = new Map();
    while (this.queue.length) {
      if (await this.pushBatch(verified)) {
        if (onProgress) onProgress(this.queue.length);
        continue;
      }
      const op = this.queue[0];
      const record = op.op === 'put' ? this.findLocal(op.coll, op.id) : null;
      if (op.op === 'put' && !record) {
        this.queue.shift();
        this.saveQueue();
        continue;
      }
      const started = Date.now();
      let result;
      if (op.op === 'put') {
        result = await this.writeFile(op.path, JSON.stringify(record, null, 1), this.index[op.path], `تحديث ${op.coll}/${op.id}`);
      } else {
        const sha = this.index[op.path];
        if (!sha) {
          this.queue.shift();
          this.saveQueue();
          continue;
        }
        result = await this.deleteFile(op.path, sha, `حذف ${op.coll}/${op.id}`);
      }

      if (result.ok) {
        if (op.op === 'put') this.index[op.path] = result.sha;
        else delete this.index[op.path];
        this.saveIndex();
        this.queue.shift();
        this.saveQueue();
        if (onProgress) onProgress(this.queue.length);
      } else if (result.status === 409 || result.status === 422) {
        // تغيّر الملف على الجهاز الآخر بين القراءة والكتابة: الأحدث يفوز
        const remote = await this.readFile(op.path);
        if (remote) {
          const remoteRec = safeParse(remote.text);
          this.index[op.path] = remote.sha;
          this.saveIndex();
          const localTime = String(record && record.updatedAt || '');
          const remoteTime = String(remoteRec && remoteRec.updatedAt || '');
          if (op.op === 'del') {
            // الملف تغيّر بعد أن حذفناه محليًا: نحذفه بالـ sha الجديد
            const again = await this.deleteFile(op.path, remote.sha, `حذف ${op.coll}/${op.id}`);
            if (again.ok) { delete this.index[op.path]; this.saveIndex(); this.queue.shift(); this.saveQueue(); }
            else throw new Error(`تعذر حذف ${op.path}`);
          } else if (remoteTime >= localTime) {
            // نسخة الجهاز الآخر أحدث: نأخذها ونترك تعديلنا (يمكن استرجاعه من تاريخ المستودع)
            this.applyRemote(op.coll, op.id, remoteRec);
            this.queue.shift();
            this.saveQueue();
          } else {
            const retry = await this.writeFile(op.path, JSON.stringify(record, null, 1), remote.sha, `تحديث ${op.coll}/${op.id}`);
            if (!retry.ok) throw new Error(`تعذر رفع ${op.path}`);
            this.index[op.path] = retry.sha;
            this.saveIndex();
            this.queue.shift();
            this.saveQueue();
          }
        } else {
          // الملف لم يعد موجودًا: نرفعه من جديد بدون sha
          const retry = await this.writeFile(op.path, JSON.stringify(record, null, 1), null, `تحديث ${op.coll}/${op.id}`);
          if (!retry.ok) throw new Error(`تعذر رفع ${op.path}`);
          this.index[op.path] = retry.sha;
          this.saveIndex();
          this.queue.shift();
          this.saveQueue();
        }
      } else {
        throw result.error;
      }

      const wait = WRITE_GAP_MS - (Date.now() - started);
      if (wait > 0) await sleep(wait);
    }
  }

  /* -------------------------------- التنزيل ------------------------------- */

  async pull() {
    const { files } = await this.listTree();
    const changed = Object.keys(files).filter((path) => this.index[path] !== files[path]);
    const removed = Object.keys(this.index).filter((path) => !files[path]);
    let applied = 0;
    const failed = [];
    let failureReason = '';

    // تنزيل المتغيّر فقط، 6 في المرة
    const concurrency = 6;
    for (let i = 0; i < changed.length; i += concurrency) {
      const slice = changed.slice(i, i + concurrency);
      const texts = await Promise.all(slice.map(async (path) => {
        try { return { path, text: await this.readBlob(files[path]) }; } catch (err) { return { path, text: null, error: err.message }; }
      }));
      texts.forEach(({ path, text, error }) => {
        if (!text) { failed.push(path); if (!failureReason && error) failureReason = error; return; }
        const target = parsePath(path);
        const rec = safeParse(text);
        if (!target || !rec) return;
        if (this.hasPending(path)) return; // تعديل محلي لم يُرفع بعد
        if (this.applyRemote(target.coll, target.id, rec)) applied += 1;
        this.index[path] = files[path];
      });
      this.report({ progress: `تنزيل ${Math.min(i + concurrency, changed.length)} من ${changed.length}` });
    }

    removed.forEach((path) => {
      const target = parsePath(path);
      if (!target) { delete this.index[path]; return; }
      if (this.hasPending(path)) return;
      if (this.removeLocal(target.coll, target.id)) applied += 1;
      delete this.index[path];
    });

    this.saveIndex();
    this.lastPull = { changed: changed.length, applied, failed };
    if (applied) {
      await this.afterApply();
      if (this.onApplied) this.onApplied(applied);
    }
    if (failed.length) throw new Error(`تعذر تنزيل ${failed.length} ملف. ${failureReason}`.trim());
    return applied;
  }

  findLocal(coll, id) {
    if (coll === 'settings') return this.store.state.settings;
    return (this.store.state[coll] || []).find((row) => row.id === id) || null;
  }

  applyRemote(coll, id, rec) {
    this.applying = true;
    try {
      if (coll === 'settings') {
        this.store.state.settings = { ...this.store.state.settings, ...rec };
        return true;
      }
      const list = this.store.state[coll];
      if (!Array.isArray(list)) return false;
      const idx = list.findIndex((row) => row.id === id);
      if (idx === -1) {
        list.push(rec);
        return true;
      }
      if (JSON.stringify(list[idx]) === JSON.stringify(rec)) return false;
      list[idx] = rec;
      return true;
    } finally {
      this.applying = false;
    }
  }

  removeLocal(coll, id) {
    this.applying = true;
    try {
      const list = this.store.state[coll];
      if (!Array.isArray(list)) return false;
      const next = list.filter((row) => row.id !== id);
      if (next.length === list.length) return false;
      this.store.state[coll] = next;
      return true;
    } finally {
      this.applying = false;
    }
  }

  /** بعد تطبيق تغييرات من الأجهزة الأخرى: إعادة حساب التسويات وحفظ الحالة. */
  async afterApply() {
    try {
      const { recalcFIFO } = await import('./calc.js');
      const before = JSON.stringify((this.store.state.outbounds || []).map((o) => o.allocations));
      const recalculated = recalcFIFO(this.store.state);
      const after = JSON.stringify(recalculated.outbounds.map((o) => o.allocations));
      if (before !== after) {
        this.applying = true;
        this.store.state.outbounds = recalculated.outbounds;
        this.applying = false;
      }
      await this.store.persist();
    } catch (err) {
      console.warn('تعذر إعادة الحساب بعد المزامنة', err);
    }
  }

  /* -------------------------------- الدورة -------------------------------- */

  async syncNow() {
    if (!this.configured || this.syncing) return this.status();
    this.activeSync = this.runSync();
    return this.activeSync;
  }

  waitForSync() {
    return this.activeSync || this.syncNow();
  }

  async runSync() {
    this.syncing = true;
    this.report({ error: '', progress: 'جارٍ المزامنة…' });
    try {
      await this.pushQueue((left) => this.report({ progress: `باقي ${left} تغيير للرفع…` }));
      await this.pull();
      this.report({ lastSync: new Date().toISOString(), progress: '' });
      this.meta.error = '';
    } catch (err) {
      const msg = err && err.message ? err.message : 'تعذر إتمام المزامنة';
      this.report({ error: msg, progress: '' });
      this.scheduleRetry();
    } finally {
      this.syncing = false;
      this.activeSync = null;
      this.report({});
    }
    return this.status();
  }

  scheduleRetry() {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.configured && navigator.onLine) this.syncNow();
    }, 30000);
  }

  /** أول ربط: تحقّق من المستودع ثم ارفع ما على الجهاز ونزّل ما عليه. */
  async connect(cfg) {
    cfg = { ...cfg, token: String(cfg.token || '').trim() };
    if (/\s/.test(cfg.token)) throw new Error('فيه مسافة أو سطر داخل التوكن. الصقه كاملًا من GitHub بدون فواصل.');
    await this.verify(cfg);
    saveSyncConfig(cfg);
    this.index = {};
    this.saveIndex();
    this.seedQueueFromLocal();
    const status = await this.syncNow();
    return status;
  }

  /** يضع كل السجلات المحلية في الطابور (يُستخدم عند أول ربط أو عند إعادة الربط). */
  seedQueueFromLocal() {
    const seen = new Set();
    Object.keys(this.store.state).forEach((coll) => {
      const list = this.store.state[coll];
      if (!Array.isArray(list)) return;
      list.forEach((row) => {
        if (!row || !row.id) return;
        const path = pathOf(coll, row.id);
        if (seen.has(path)) return;
        seen.add(path);
        this.queue.push({ op: 'put', path, coll, id: row.id, updatedAt: row.updatedAt || '' });
      });
    });
    const settings = this.store.state.settings;
    if (settings) this.queue.push({ op: 'put', path: pathOf('settings', 'main'), coll: 'settings', id: 'main' });
    this.saveQueue();
  }

  startAuto({ intervalMs = 60000 } = {}) {
    this.stopAuto();
    if (!this.configured) return;
    this.timer = setInterval(() => {
      if (navigator.onLine && !this.syncing) this.syncNow();
    }, intervalMs);
    window.addEventListener('online', this.onOnline = () => this.syncNow());
    document.addEventListener('visibilitychange', this.onVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) this.syncNow();
    });
    setTimeout(() => this.syncNow(), 1500);
  }

  stopAuto() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.onOnline) window.removeEventListener('online', this.onOnline);
    if (this.onVisible) document.removeEventListener('visibilitychange', this.onVisible);
  }

  disconnect() {
    this.stopAuto();
    clearSyncConfig();
    this.queue = [];
    this.index = {};
    this.meta = { lastSync: '', error: '', progress: '' };
    if (this.onStatus) this.onStatus(this.status());
  }
}

function safeParse(text) {
  try { return JSON.parse(text); } catch (err) { return null; }
}
