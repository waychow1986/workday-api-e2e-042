// @ts-check
// 页面公共部分：顶栏、接口调用、转义、弹窗、提示、未登录画面。

/** @typedef {{ status: number, body: any }} ApiResult */

export const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
export const ISO_WEEK = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
export const TYPE_TEXT = /** @type {Record<string, string>} */ ({ holiday: '节假日放假', adjusted_workday: '调休上班' });

/** @param {unknown} s */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** @param {string} id */
export function $(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error('missing #' + id);
  return el;
}

/**
 * @param {string} method
 * @param {string} url
 * @param {unknown} [body]
 * @returns {Promise<ApiResult>}
 */
export async function api(method, url, body) {
  /** @type {RequestInit} */
  const init = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' };
  if (body !== undefined) {
    init.headers = { ...init.headers, 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch {
    return { status: 0, body: { error: { code: 'NETWORK', message: '连不上服务，请检查网络后重试。' } } };
  }
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  return { status: res.status, body: parsed };
}

/** ISO 8601 时间（+08:00）→ “YYYY-MM-DD HH:mm”（S4：北京时间显示到分钟） @param {string | null} iso */
export function minute(iso) {
  return iso ? iso.slice(0, 10) + ' ' + iso.slice(11, 16) : '';
}

/** @param {string} ds */
export function weekdayOf(ds) {
  return new Date(ds + 'T00:00:00Z').getUTCDay();
}

/** @param {string} ds */
export function isWeekendDate(ds) {
  const w = weekdayOf(ds);
  return w === 0 || w === 6;
}

/** @param {string} type @param {string} name */
export function typeTag(type, name) {
  const cls = type === 'holiday' ? 'off' : 'work';
  return `<span class="tag ${cls}">${TYPE_TEXT[type] ?? esc(type)}</span>` + (name !== undefined ? ' ' + esc(name) : '');
}

/** @type {{account: string, name: string} | null} */
export let currentUser = null;

/**
 * 顶栏。返回当前登录的维护人（未登录为 null）。
 * @param {'years' | 'api' | ''} active
 * @param {{ checkSession?: boolean }} [opts]
 */
export async function renderHeader(active, opts = {}) {
  const host = $('topbar');
  const draw = () => {
    host.innerHTML = '<span class="logo">📅 工作日查询服务</span><nav aria-label="主导航">'
      + `<a href="/years" class="${active === 'years' ? 'on' : ''}"${active === 'years' ? ' aria-current="page"' : ''}>节假日安排维护</a>`
      + `<a href="/api-docs" class="${active === 'api' ? 'on' : ''}"${active === 'api' ? ' aria-current="page"' : ''}>查询接口说明</a>`
      + '</nav><span class="user" id="userArea">'
      + (currentUser ? `维护人：${esc(currentUser.name)} · <a href="#" id="logoutLink">退出</a>` : '<a href="/login">维护人登录</a>')
      + '</span>';
    const lo = document.getElementById('logoutLink');
    if (lo) lo.addEventListener('click', async e => {
      e.preventDefault();
      await api('DELETE', '/admin/api/session');
      location.href = '/login?loggedOut=1';
    });
  };
  if (opts.checkSession !== false) {
    const r = await api('GET', '/admin/api/session');
    currentUser = r.status === 200 ? r.body : null;
  }
  draw();
  return currentUser;
}

/**
 * 未登录 / 非维护人：只显示锁形提示（FR-052、LF-010）。
 * @param {string} what 例如“查看和修改节假日安排”
 * @param {ApiResult} [res]
 */
export function showLocked(what, res) {
  const notMaintainer = res && res.status === 403;
  const next = encodeURIComponent(location.pathname + location.search);
  $('main').innerHTML = '<div class="login-wrap"><div class="card empty"><div class="ico" aria-hidden="true">🔒</div>'
    + '<h1 style="color:#1f2329;font-size:15px;font-weight:normal;margin:0">请先登录</h1>'
    + `<p>${notMaintainer ? '你的账号不是指定的维护人，不能' + esc(what) + '。如需开通，请联系技术人员。' : '只有指定的维护人登录后才能' + esc(what) + '。'}</p>`
    + `<a class="btn primary" href="/login?next=${next}">去登录</a></div></div>`;
}

/** 接口出错时在主区域显示（网络错误或 500）。 @param {ApiResult} res */
export function showFatal(res) {
  const msg = res.body && res.body.error ? res.body.error.message : '服务出错了，请稍后再试。';
  $('main').innerHTML = `<div class="card empty"><div class="ico" aria-hidden="true">⚠️</div><div style="color:#1f2329">${esc(msg)}</div>`
    + '<p><a href="" class="btn">重新加载</a></p></div>';
}

/** @param {string} msg 已转义的 HTML */
export function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.innerHTML = msg;
  t.style.display = 'block';
  const el = /** @type {HTMLElement & { _h?: number }} */ (t);
  clearTimeout(el._h);
  el._h = window.setTimeout(() => { el.style.display = 'none'; }, 3200);
}

/** @type {HTMLElement | null} */
let lastFocus = null;

/** 打开弹窗（role=dialog），Esc 关闭，焦点移入。 @param {string} id */
export function openModal(id) {
  lastFocus = /** @type {HTMLElement | null} */ (document.activeElement);
  const m = $(id);
  m.classList.add('show');
  const first = /** @type {HTMLElement | null} */ (m.querySelector('input:not([disabled]),select,button.primary,button'));
  if (first) first.focus();
}

/** @param {string} id */
export function closeModal(id) {
  $(id).classList.remove('show');
  if (lastFocus && document.body.contains(lastFocus)) lastFocus.focus();
}

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const open = document.querySelector('.mask.show');
  if (open) closeModal(open.id);
});
