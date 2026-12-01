// @ts-check
// 年度安排编辑（FR-070–FR-080；原型 year.html）。数据全部来自 /admin/api/years/{year}。
import {
  $, api, closeModal, esc, ISO_WEEK, isWeekendDate, minute, openModal, renderHeader, showFatal, showLocked, toast, TYPE_TEXT, WEEK, weekdayOf,
} from './common.js';

const Y = (location.pathname.match(/^\/years\/(\d{4})\/?$/) || [])[1] || '';
/** @type {any} */
let view = null;
/** 修改中的日期（新增时为 null） @type {string | null} */
let editing = null;
/** @type {string | null} */
let delDate = null;
let saveRev = 0;
let discardRev = 0;
let saveConfirmEmpty = false;
let notice = '';
const filter = { type: '', name: '' };

const today = (() => {
  const d = new Date(Date.now() + 8 * 3600_000);
  return d.toISOString().slice(0, 10);
})();

/** @param {string} ds */
const wk = ds => '周' + WEEK[weekdayOf(ds)];

/** 当前草稿（不含“已删除，未保存”的行） */
function liveEntries() {
  return view.entries.filter((/** @type {any} */ e) => e.draftState !== 'deleted');
}

/** @param {string} ds */
function liveEntry(ds) {
  return liveEntries().find((/** @type {any} */ e) => e.date === ds) || null;
}

function statusTag() {
  if (view.status === 'recorded') return '<span class="tag ok">已录入 · 查询已生效</span>';
  if (view.status === 'draft') return '<span class="tag draft">草稿 · 未生效</span>';
  return '<span class="tag none">未录入</span>';
}

function banner() {
  const last = `${esc(view.lastSavedBy)} · ${minute(view.lastSavedAt)}`;
  if (view.status !== 'recorded') {
    return `<div class="alert warn" role="status"><b>${Y} 年还没有录入。</b>现在查询 ${Y} 年的任何日期，接口都回答“该年安排未录入”。按国务院办公厅公布的放假安排录完全年后，点右上角“保存并生效”。</div>`;
  }
  if (view.pendingChangeCount > 0) {
    return `<div class="alert warn" role="status"><b>有 ${view.pendingChangeCount} 处修改还没保存。</b>查询接口现在仍按上次保存的安排返回（${last}）。点“保存并生效”后立即按新安排返回，不需要改程序或重新发布。保存后，每一处改动都会记进修改历史。</div>`;
  }
  return `<div class="alert success" role="status">查询接口正在按这份安排返回。最后保存：${last}　<a href="/history?year=${Y}">查看修改历史</a></div>`;
}

function renderPage() {
  const saveDisabled = view.status === 'recorded' && view.pendingChangeCount === 0;
  $('main').innerHTML = `<div class="small muted crumb"><a href="/years">节假日安排</a> / <span>${Y} 年</span></div>`
    + '<div class="row page-head" style="margin-bottom:12px;flex-wrap:wrap">'
    + `<h1 class="grow" style="margin:0">${Y} 年节假日安排 ${statusTag()}</h1>`
    + '<div class="actions"><a class="btn" href="/years">返回</a>'
    + `<a class="btn" href="/history?year=${Y}">修改历史</a>`
    + (view.hasDraft ? '<button class="btn" type="button" id="discardBtn">放弃修改</button>' : '')
    + '<button class="btn" type="button" id="addBtn">＋ 新增</button>'
    + `<button class="btn primary" type="button" id="saveBtn"${saveDisabled ? ' disabled title="没有未保存的修改"' : ''}>保存并生效</button></div></div>`
    + `<div id="notice">${notice}</div><div id="banner">${banner()}</div>`
    + '<div class="card"><div class="row" style="margin-bottom:10px;flex-wrap:wrap"><b class="grow">全年日历</b>'
    + '<span class="legend"><span><i style="background:#ffece8;border:1px solid #cb2634"></i>节假日放假</span><span><i style="background:#e8f3ff;border:1px solid #1664ff"></i>调休上班</span><span><i style="background:#f2f3f5"></i>周末（灰字）</span></span></div>'
    + '<div class="cal" id="cal"></div><p class="small muted" style="margin:10px 0 0">点日历里的某一天可以直接录入或修改这一天。</p></div>'
    + '<div class="card"><div class="list-head"><b class="grow">安排明细（<span id="cnt"></span>）</b>'
    + '<select id="fType" aria-label="按类型筛选" style="width:140px"><option value="">全部类型</option><option value="holiday">节假日放假</option><option value="adjusted_workday">调休上班</option></select>'
    + '<input id="fName" aria-label="按节日名称筛选" style="width:180px" placeholder="按节日名称筛选"></div>'
    + '<div id="list"></div></div>';
  const fType = /** @type {HTMLSelectElement} */ ($('fType'));
  const fName = /** @type {HTMLInputElement} */ ($('fName'));
  fType.value = filter.type;
  fName.value = filter.name;
  fType.addEventListener('change', () => { filter.type = fType.value; renderList(); });
  fName.addEventListener('input', () => { filter.name = fName.value; renderList(); });
  $('addBtn').addEventListener('click', () => openEdit(null, null));
  $('saveBtn').addEventListener('click', openSave);
  const db = document.getElementById('discardBtn');
  if (db) db.addEventListener('click', openDiscard);
  renderCal();
  renderList();
}

function renderCal() {
  /** @type {Record<string, any>} */
  const map = {};
  for (const e of liveEntries()) map[e.date] = e;
  const y = Number(Y);
  let h = '';
  for (let m = 0; m < 12; m++) {
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    h += `<div class="month"><div class="t">${m + 1} 月</div><div class="g">`;
    for (const w of WEEK) h += `<span class="h" aria-hidden="true">${w}</span>`;
    for (let i = 0; i < first; i++) h += '<span></span>';
    for (let d = 1; d <= days; d++) {
      const ds = `${Y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const e = map[ds];
      const w = (first + d - 1) % 7;
      let c = e ? (e.type === 'holiday' ? 'rest' : 'wk') : (w === 0 || w === 6 ? 'we' : '');
      if (e && e.draftState) c += ' pend';
      if (ds === today) c += ' today';
      const label = ds + (e ? ` ${TYPE_TEXT[e.type]} · ${e.holidayName}` : '');
      h += `<button type="button" class="${c}" data-d="${ds}" aria-label="${esc(label)}" title="${esc(label)}">${d}</button>`;
    }
    h += '</div></div>';
  }
  const cal = $('cal');
  cal.innerHTML = h;
  cal.addEventListener('click', ev => {
    const b = /** @type {HTMLElement} */ (ev.target).closest('button[data-d]');
    if (!b) return;
    const ds = /** @type {string} */ (b.getAttribute('data-d'));
    if (liveEntry(ds)) openEdit(ds, null);
    else openEdit(null, ds);
  });
}

function renderList() {
  const all = liveEntries();
  const hol = all.filter((/** @type {any} */ e) => e.type === 'holiday').length;
  $('cnt').textContent = `共 ${all.length} 天：节假日放假 ${hol} 天，调休上班 ${all.length - hol} 天`;
  const L = $('list');
  if (!view.entries.length) {
    L.innerHTML = '<div class="empty"><div class="ico" aria-hidden="true">📝</div><div style="color:#1f2329">还没有录入任何日期</div>'
      + '<p>点“＋ 新增”或直接点日历上的日期开始录入。<br>只需要录节假日放假和调休上班的日子，其余周一至周五自动算工作日、周六日自动算周末。</p>'
      + '<button class="btn primary" type="button" id="emptyAdd">＋ 新增</button></div>';
    $('emptyAdd').addEventListener('click', () => openEdit(null, null));
    return;
  }
  const fn = filter.name.trim();
  const rows = view.entries.filter((/** @type {any} */ e) => (!filter.type || e.type === filter.type) && (!fn || e.holidayName.includes(fn)));
  if (!rows.length) {
    L.innerHTML = '<div class="empty">没有符合筛选条件的日期。<a href="#" id="clearF">清除筛选</a></div>';
    $('clearF').addEventListener('click', e => { e.preventDefault(); filter.type = ''; filter.name = ''; renderPage(); });
    return;
  }
  let h = '<div class="table-wrap"><table><thead><tr><th>日期</th><th>星期</th><th>类型</th><th>节日名称</th><th><span class="muted small">草稿</span></th><th>操作</th></tr></thead><tbody>';
  for (const e of rows) {
    const tag = e.type === 'holiday' ? '<span class="tag off">节假日放假</span>' : '<span class="tag work">调休上班</span>';
    if (e.draftState === 'deleted') {
      h += `<tr class="deleted"><td><s>${e.date}</s></td><td>${ISO_WEEK[e.weekday]}</td><td><s>${TYPE_TEXT[e.type]}</s></td><td><s>${esc(e.holidayName)}</s></td>`
        + '<td><span class="tag draft">已删除，未保存</span></td><td></td></tr>';
      continue;
    }
    const st = e.draftState === 'added' ? '<span class="tag draft">新增，未保存</span>'
      : e.draftState === 'modified' ? `<span class="tag draft" title="原为：${esc(TYPE_TEXT[e.published.type] + ' · ' + e.published.holidayName)}">已修改，未保存</span>` : '';
    h += `<tr><td>${e.date}</td><td>${ISO_WEEK[e.weekday]}</td><td>${tag}</td><td>${esc(e.holidayName)}</td><td>${st}</td>`
      + `<td style="white-space:nowrap"><button class="btn link" type="button" data-edit="${e.date}" aria-label="修改 ${e.date}">修改</button>`
      + `<a class="btn link" href="/history?date=${e.date}" aria-label="查看 ${e.date} 的历史">历史</a>`
      + `<button class="btn link danger" type="button" data-del="${e.date}" aria-label="删除 ${e.date}">删除</button></td></tr>`;
  }
  L.innerHTML = h + '</tbody></table></div>';
  L.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openEdit(/** @type {string} */ (b.getAttribute('data-edit')), null)));
  L.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => openDel(/** @type {string} */ (b.getAttribute('data-del')))));
}

/** @param {any} v */
function setView(v) {
  view = v;
  renderPage();
}

// —— 录入框 ——
const eFrom = /** @type {HTMLInputElement} */ ($('eFrom'));
const eTo = /** @type {HTMLInputElement} */ ($('eTo'));
const eName = /** @type {HTMLInputElement} */ ($('eName'));
const eOk = /** @type {HTMLButtonElement} */ ($('eOk'));

/** @param {string | null} ds 修改的日期 @param {string | null} preset 新增时预填的日期 */
function openEdit(ds, preset) {
  const e = ds ? liveEntry(ds) : null;
  editing = e ? ds : null;
  $('mEditTitle').textContent = e && ds ? `修改 ${ds}（${wk(ds)}）` : '新增安排';
  $('mEditErr').innerHTML = '';
  eFrom.min = eTo.min = `${Y}-01-01`;
  eFrom.max = eTo.max = `${Y}-12-31`;
  eFrom.value = e ? e.date : (preset || '');
  eTo.value = '';
  eTo.disabled = !!e;
  $('eDateHint').textContent = e ? '修改只改这一天，可以改成本年度内的另一天。' : '只录一天时“至”留空。日期必须在本年度内。';
  const t = e ? e.type : (preset && isWeekendDate(preset) ? 'adjusted_workday' : 'holiday');
  /** @type {HTMLInputElement} */ (document.querySelector(`input[name=eType][value=${t}]`)).checked = true;
  eName.value = e ? e.holidayName : '';
  openModal('mEdit');
  (preset || e ? eName : eFrom).focus();
}

/** @param {any[]} problems */
function showProblems(problems) {
  $('mEditErr').innerHTML = '<div class="alert error" role="alert">' + problems.map(p => esc(p.message)).join('<br>') + '</div>';
}

$('editForm').addEventListener('submit', async ev => {
  ev.preventDefault();
  const type = /** @type {HTMLInputElement} */ (document.querySelector('input[name=eType]:checked')).value;
  eOk.disabled = true;
  let r;
  if (editing) {
    r = await api('PUT', `/admin/api/years/${Y}/draft/entries/${editing}`, { date: eFrom.value, type, holidayName: eName.value });
  } else {
    r = await api('POST', `/admin/api/years/${Y}/draft/entries`, { start: eFrom.value, end: eTo.value || null, type, holidayName: eName.value });
  }
  eOk.disabled = false;
  if (r.status === 200) {
    const was = editing;
    const n = was ? 1 : countDays(eFrom.value, eTo.value);
    closeModal('mEdit');
    notice = '';
    setView(r.body);
    toast(was ? `已修改草稿：${esc(was)}。点“保存并生效”后查询才会变。` : `已加入草稿：${n} 天。点“保存并生效”后查询才会变。`);
    return;
  }
  if (r.status === 422) return showProblems(r.body.error.problems);
  if (r.status === 401 || r.status === 403) { closeModal('mEdit'); return showLocked('查看和修改节假日安排', r); }
  showProblems([{ message: r.body && r.body.error ? r.body.error.message : '保存草稿失败，请稍后再试。' }]);
  if (r.status === 404) await reload();
});
$('eCancel').addEventListener('click', () => closeModal('mEdit'));

/** @param {string} a @param {string} b */
function countDays(a, b) {
  if (!b) return 1;
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
}

// —— 删除 ——
/** @param {string} ds */
function openDel(ds) {
  const e = liveEntry(ds);
  if (!e) return;
  delDate = ds;
  const after = isWeekendDate(ds) ? '周末（不是工作日）' : '普通工作日（是工作日）';
  $('mDelTxt').innerHTML = `${ds}（${wk(ds)}）${TYPE_TEXT[e.type]} · ${esc(e.holidayName)}<br><span class="muted small">删除并保存后，这一天按默认规则算：${after}。</span>`;
  openModal('mDel');
}
$('dCancel').addEventListener('click', () => closeModal('mDel'));
$('dOk').addEventListener('click', async () => {
  const ds = delDate;
  const r = await api('DELETE', `/admin/api/years/${Y}/draft/entries/${ds}`);
  closeModal('mDel');
  if (r.status === 200) {
    notice = '';
    setView(r.body);
    toast(`已从草稿删除 ${esc(ds)}。`);
  } else if (r.status === 401 || r.status === 403) showLocked('查看和修改节假日安排', r);
  else {
    toast(esc(r.body && r.body.error ? r.body.error.message : '删除失败，请稍后再试。'));
    await reload();
  }
});

// —— 保存并生效 ——
function openSave() {
  const first = view.status !== 'recorded';
  const c = view.counts;
  saveRev = view.draftRevision;
  saveConfirmEmpty = first && c.total === 0;
  let h;
  if (first) {
    h = `<p>保存后，${Y} 年变为“已录入”，查询接口立即按这份安排回答 ${Y} 年的所有日期。</p>`
      + `<p>共 ${c.total} 天：节假日放假 ${c.holidayDays} 天，调休上班 ${c.adjustedWorkdays} 天。</p>`;
    if (c.total === 0) {
      h += `<div class="alert warn" role="alert">这一年一条都没有录。保存后，${Y} 年所有周一至周五都会被当作工作日、周六日都当作周末。确定这一年没有任何放假和调休吗？</div>`;
    }
    h += '<p class="small muted">本次录入的每一天会以你的名字和当前时间记进修改历史，之后不能修改或删除。</p>';
  } else {
    const n = view.pendingChangeCount;
    h = `<p>共 ${n} 处修改。保存后查询接口立即按新安排返回，不需要改程序或重新发布。</p>`
      + `<p class="small muted">这 ${n} 处改动会以你的名字和当前时间记进修改历史，之后不能修改或删除。</p>`;
  }
  $('mSaveTxt').innerHTML = h;
  $('mSaveErr').innerHTML = '';
  openModal('mSave');
}
$('sCancel').addEventListener('click', () => closeModal('mSave'));
$('sOk').addEventListener('click', async () => {
  const btn = /** @type {HTMLButtonElement} */ ($('sOk'));
  btn.disabled = true;
  const r = await api('POST', `/admin/api/years/${Y}/publish`, { draftRevision: saveRev, confirmEmpty: saveConfirmEmpty });
  btn.disabled = false;
  if (r.status === 200) {
    closeModal('mSave');
    notice = '';
    setView(r.body.year);
    toast(`✅ 已保存并生效，已记入修改历史（${r.body.changeCount} 处）。查询 ${Y} 年的日期现在按这份安排返回。`);
    return;
  }
  if (r.status === 401 || r.status === 403) { closeModal('mSave'); return showLocked('查看和修改节假日安排', r); }
  const err = r.body && r.body.error ? r.body.error : { message: '保存失败，请稍后再试。' };
  if (err.code === 'DRAFT_CHANGED') {
    closeModal('mSave');
    notice = `<div class="alert error" role="alert">${esc(err.message)}</div>`;
    setView(err.year);
    return;
  }
  $('mSaveErr').innerHTML = `<div class="alert error" role="alert">${esc(err.message)}</div>`;
});

// —— 放弃修改 ——
function openDiscard() {
  discardRev = view.draftRevision;
  const n = view.pendingChangeCount;
  const what = view.status === 'recorded'
    ? `${n ? `草稿里的 ${n} 处修改会被丢弃，` : ''}${Y} 年恢复到上次保存的样子。`
    : `已录入草稿的 ${view.counts.total} 天会被丢弃，${Y} 年回到“未录入”。`;
  $('mDiscardTxt').innerHTML = `<p>${what}</p><p class="small muted">查询结果不受影响；放弃的草稿不记入修改历史。</p>`;
  openModal('mDiscard');
}
$('xCancel').addEventListener('click', () => closeModal('mDiscard'));
$('xOk').addEventListener('click', async () => {
  const r = await api('DELETE', `/admin/api/years/${Y}/draft?draftRevision=${discardRev}`);
  closeModal('mDiscard');
  if (r.status === 200) {
    if (r.body.status === 'unrecorded') {
      location.href = '/years';
      return;
    }
    notice = '';
    setView(r.body);
    toast('已放弃未保存的修改。');
    return;
  }
  if (r.status === 401 || r.status === 403) return showLocked('查看和修改节假日安排', r);
  const err = r.body && r.body.error ? r.body.error : { message: '放弃失败，请稍后再试。' };
  if (err.code === 'DRAFT_CHANGED') {
    notice = `<div class="alert error" role="alert">这份草稿刚被其他维护人改过，请看一下最新内容后再决定是否放弃。</div>`;
    setView(err.year);
    return;
  }
  toast(esc(err.message));
});

async function reload() {
  const r = await api('GET', `/admin/api/years/${Y}`);
  if (r.status === 200) setView(r.body);
}

async function init() {
  const me = await renderHeader('years');
  if (!Y) {
    $('main').innerHTML = '<div class="card empty"><div style="color:#1f2329">年份不对。</div><p><a class="btn" href="/years">返回年份列表</a></p></div>';
    return;
  }
  document.title = `${Y} 年节假日安排 · 工作日查询服务`;
  const r = await api('GET', `/admin/api/years/${Y}`);
  if (!me || r.status === 401 || r.status === 403) return showLocked('查看和修改节假日安排', r);
  if (r.status !== 200) return showFatal(r);
  if (!r.body.creatable && r.body.status === 'unrecorded') {
    $('main').innerHTML = `<div class="small muted crumb"><a href="/years">节假日安排</a> / <span>${Y} 年</span></div>`
      + `<h1>${Y} 年节假日安排 <span class="tag none">未录入</span></h1>`
      + `<div class="alert warn" role="status">${Y} 年还没有录入，也不在可新建的范围内（今年的前一年至后两年）。现在查询 ${Y} 年的任何日期，接口都回答“该年安排未录入”。</div>`
      + '<p><a class="btn" href="/years">返回年份列表</a></p>';
    return;
  }
  setView(r.body);
}

void init();
