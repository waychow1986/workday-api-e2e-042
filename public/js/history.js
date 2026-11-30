// @ts-check
// 修改历史（FR-090–FR-093；原型 history.html）。
import { $, api, esc, ISO_WEEK, minute, renderHeader, showFatal, showLocked, typeTag } from './common.js';

const ACTION_TEXT = /** @type {Record<string, string>} */ ({ add: '新增', update: '修改', delete: '删除' });
const params = new URLSearchParams(location.search);
const f = { year: params.get('year') || '', date: params.get('date') || '', by: params.get('by') || '', action: params.get('action') || '' };
/** @type {Set<number>} */
const opened = new Set();
/** @type {any} */
let filtersCache = null;

/** @param {any} t */
function side(t) {
  return t ? typeTag(t.type, t.holidayName) : '<span class="muted">（无）</span>';
}

function query() {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
  return q.toString();
}

function shell() {
  $('main').innerHTML = '<div class="small muted crumb"><a href="/years">节假日安排</a> / 修改历史</div><h1>修改历史</h1>'
    + '<p class="muted">每次“保存并生效”记一笔：谁、什么时候、改了哪天、改之前和改之后是什么。只记已生效的改动，没保存的草稿不记。<br>'
    + '历史一直保留，任何人都不能修改或删除；只有维护人登录后能看。</p>'
    + '<div class="card"><div class="filters">'
    + '<select id="fYear" aria-label="按年份筛选"><option value="">全部年份</option></select>'
    + '<input id="fDate" type="date" aria-label="按日期筛选" title="只看某一天的历史">'
    + '<select id="fBy" aria-label="按修改人筛选"><option value="">全部修改人</option></select>'
    + '<select id="fAct" aria-label="按操作筛选"><option value="">全部操作</option><option value="add">新增</option><option value="update">修改</option><option value="delete">删除</option></select>'
    + '<a href="#" id="clearF">清除筛选</a><span class="grow"></span><span class="small muted" id="cnt" role="status"></span></div></div>'
    + '<div id="out"><div class="loading">加载中…</div></div>';
  const fYear = /** @type {HTMLSelectElement} */ ($('fYear'));
  const fDate = /** @type {HTMLInputElement} */ ($('fDate'));
  const fBy = /** @type {HTMLSelectElement} */ ($('fBy'));
  const fAct = /** @type {HTMLSelectElement} */ ($('fAct'));
  fDate.value = f.date;
  fAct.value = f.action;
  fYear.addEventListener('change', () => { f.year = fYear.value; void load(); });
  fDate.addEventListener('change', () => { f.date = fDate.value; void load(); });
  fBy.addEventListener('change', () => { f.by = fBy.value; void load(); });
  fAct.addEventListener('change', () => { f.action = fAct.value; void load(); });
  $('clearF').addEventListener('click', e => {
    e.preventDefault();
    f.year = f.date = f.by = f.action = '';
    fYear.value = fBy.value = fAct.value = fDate.value = '';
    void load();
  });
}

/** @param {any} filters */
function fillOptions(filters) {
  if (filtersCache && JSON.stringify(filtersCache) === JSON.stringify(filters)) return;
  filtersCache = filters;
  const fYear = /** @type {HTMLSelectElement} */ ($('fYear'));
  const fBy = /** @type {HTMLSelectElement} */ ($('fBy'));
  const years = [...filters.years];
  if (f.year && !years.includes(Number(f.year))) years.push(Number(f.year));
  fYear.innerHTML = '<option value="">全部年份</option>' + years.map(y => `<option value="${y}">${y} 年</option>`).join('');
  fYear.value = f.year;
  fBy.innerHTML = '<option value="">全部修改人</option>' + filters.people.map((/** @type {any} */ p) => `<option value="${esc(p.account)}">${esc(p.name)}</option>`).join('');
  fBy.value = f.by;
}

/** @param {any} h */
function render(h) {
  fillOptions(h.filters);
  const O = $('out');
  const filtered = !!(f.year || f.date || f.by || f.action);
  if (!h.filters.years.length) {
    $('cnt').textContent = '';
    O.innerHTML = '<div class="card empty"><div class="ico" aria-hidden="true">🕘</div><div style="color:#1f2329">还没有任何修改记录</div><p>维护人第一次“保存并生效”某一年的安排后，这里就会出现记录。</p></div>';
    return;
  }
  $('cnt').textContent = `共 ${h.matchedChangeCount} 条改动`;
  if (!h.batches.length) {
    O.innerHTML = '<div class="card empty">没有符合筛选条件的修改记录。' + (f.date ? `<br>${esc(f.date)} 从来没有被录入或修改过。` : '') + '</div>';
    return;
  }
  let out = '';
  for (const b of h.batches) {
    const rows = b.changes;
    const lim = opened.has(b.id) || f.date || rows.length <= 8 ? rows.length : 5;
    out += '<div class="card" style="padding:0"><div class="batch-head">'
      + `<b>${minute(b.savedAt)}</b><span>${esc(b.savedBy.name)}</span>`
      + `<span class="tag ${b.kind === 'update' ? 'work' : 'ok'}">${b.year} 年 · ${b.kind === 'update' ? '修改' : '首次保存并生效'}</span><span class="grow"></span>`
      + `<span class="small muted">这次共改 ${b.changeCount} 天${filtered && b.matchedCount < b.changeCount ? '，符合筛选 ' + b.matchedCount + ' 天' : ''}</span></div>`;
    if (!rows.length) {
      out += `<div style="padding:12px 16px" class="small muted">这次保存时 ${b.year} 年一条安排都没有，保存后该年所有周一至周五按工作日、周六日按周末算。</div></div>`;
      continue;
    }
    out += '<div class="table-wrap"><table><thead><tr><th style="width:150px">日期</th><th style="width:80px">操作</th><th style="width:35%">改之前</th><th style="width:35%">改之后</th></tr></thead><tbody>';
    for (const c of rows.slice(0, lim)) {
      out += `<tr><td>${c.date}（${ISO_WEEK[c.weekday]}）</td><td>${ACTION_TEXT[c.action]}</td><td>${side(c.before)}</td><td>${side(c.after)}</td></tr>`;
    }
    out += '</tbody></table></div>';
    if (lim < rows.length) out += `<div style="padding:10px 16px"><a href="#" data-open="${b.id}">展开其余 ${rows.length - lim} 天</a></div>`;
    out += '</div>';
  }
  O.innerHTML = out;
  O.querySelectorAll('[data-open]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    opened.add(Number(a.getAttribute('data-open')));
    render(h);
  }));
}

let seq = 0;
async function load() {
  const my = ++seq;
  const qs = query();
  history.replaceState(null, '', '/history' + (qs ? '?' + qs : ''));
  const r = await api('GET', '/admin/api/history' + (qs ? '?' + qs : ''));
  if (my !== seq) return;
  if (r.status === 401 || r.status === 403) return showLocked('查看修改历史', r);
  if (r.status !== 200) return showFatal(r);
  render(r.body);
}

async function init() {
  const me = await renderHeader('years');
  if (!me) {
    const r = await api('GET', '/admin/api/history');
    return showLocked('查看修改历史', r);
  }
  shell();
  await load();
}

void init();
