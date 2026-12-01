// @ts-check
// 年份列表（FR-060–FR-063、FR-079；原型 years.html）。
import { $, api, esc, minute, renderHeader, showFatal, showLocked } from './common.js';

/** @param {any[]} byHoliday */
function summary(byHoliday) {
  if (!byHoliday.length) return '<span class="muted">—</span>';
  return byHoliday.map(h => `<span style="white-space:nowrap">${esc(h.name)} 放 ${h.holidayDays}${h.adjustedWorkdays ? ' · 班 ' + h.adjustedWorkdays : ''}</span>`).join('　');
}

/** @param {any} y */
function row(y) {
  let st = y.status === 'recorded' ? '<span class="tag ok">已录入 · 查询已生效</span>' : '<span class="tag draft">草稿 · 未生效</span>';
  if (y.hasUnsavedChanges) st += '<br><span class="tag draft" style="margin-top:4px">有未保存的修改</span>';
  const cnt = `<div style="white-space:nowrap"><span class="tag off">节假日放假 <b>${y.holidayDays}</b> 天</span></div>`
    + `<div style="margin-top:4px;white-space:nowrap"><span class="tag work">调休上班 <b>${y.adjustedWorkdays}</b> 天</span></div>`
    + (y.countsIncludeDraft ? '<div class="small muted" style="margin-top:4px">含未保存的修改</div>' : '');
  const last = y.lastSavedBy ? `${esc(y.lastSavedBy)}<br>${minute(y.lastSavedAt)}` : '—';
  return `<tr><td><b>${y.year} 年</b></td><td>${st}</td><td>${cnt}</td><td class="small" style="line-height:1.8">${summary(y.byHoliday)}</td>`
    + `<td class="small">${last}</td><td style="white-space:nowrap"><a href="/years/${y.year}">${y.status === 'recorded' ? '查看 / 修改' : '继续录入'}</a><br>`
    + `<a href="/history?year=${y.year}">修改历史</a></td></tr>`;
}

async function init() {
  const me = await renderHeader('years');
  const res = await api('GET', '/admin/api/years');
  if (!me || res.status === 401 || res.status === 403) return showLocked('查看和修改节假日安排', res);
  if (res.status !== 200) return showFatal(res);
  const d = res.body;
  const ty = d.thisYear;
  const opts = d.creatableYears.map((/** @type {number} */ y) => `<option value="${y}"${y === ty + 1 ? ' selected' : ''}>${y} 年</option>`).join('');
  let h = '<div class="row page-head" style="flex-wrap:wrap"><h1 class="grow" style="margin:0">节假日安排 · 按年份</h1>'
    + `<select id="newY" aria-label="选择要新建的年份" style="width:120px"${opts ? '' : ' disabled'}>${opts || '<option>没有可新建的年份</option>'}</select>`
    + `<button class="btn primary" id="newBtn" type="button"${opts ? '' : ' disabled'}>新建该年安排</button>`
    + '<a class="btn" href="/history">全部修改历史</a></div>'
    + '<p class="muted">“按节日核对”里，“放”是节假日放假天数，“班”是调休上班天数，可以对着国务院办公厅公布的通知逐个节日核对有没有漏录。<br>'
    + '一年的安排保存后才算“已录入”，查询接口才会对这一年给出结论；没录入的年份，接口一律回答“该年安排未录入”。</p>'
    + '<div class="card" style="padding:0" id="box">';
  if (!d.years.length) {
    h += '<div class="empty"><div class="ico" aria-hidden="true">🗓️</div><div style="font-size:15px;color:#1f2329">还没有录入任何年份</div>'
      + `<p>现在查询接口对所有日期都会回答“该年安排未录入”。<br>建议先录入今年（${ty}）和明年（${ty + 1}）的安排。</p>`
      + `<a class="btn primary" href="/years/${ty}">录入 ${ty} 年安排</a></div>`;
  } else {
    h += '<div class="table-wrap"><table><thead><tr><th>年份</th><th>状态</th><th>录了多少天</th><th>按节日核对</th><th>最后修改</th><th>操作</th></tr></thead><tbody>';
    const next = ty + 1;
    const rows = [...d.years];
    if (!rows.some(y => y.year === next)) {
      // FR-061：明年未录入时显示为“未录入”并给出录入入口（按年份从新到旧插入）
      const idx = rows.findIndex(y => y.year < next);
      const unrec = `<tr><td><b>${next} 年</b></td><td><span class="tag none">未录入</span></td><td colspan="2" class="muted">—</td><td>—</td><td><a href="/years/${next}">录入</a></td></tr>`;
      const html = rows.map(row);
      html.splice(idx === -1 ? html.length : idx, 0, unrec);
      h += html.join('');
    } else {
      h += rows.map(row).join('');
    }
    h += '</tbody></table></div><p class="small muted" style="padding:0 12px">已录入的年份不能整年撤销为“未录入”，只能逐条修改或删除。</p>';
  }
  h += '</div>';
  $('main').innerHTML = h;
  const btn = document.getElementById('newBtn');
  if (btn) btn.addEventListener('click', () => {
    const v = /** @type {HTMLSelectElement} */ ($('newY')).value;
    if (/^\d{4}$/.test(v)) location.href = '/years/' + v;
  });
}

void init();
