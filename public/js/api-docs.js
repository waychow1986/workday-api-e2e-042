// @ts-check
// 查询接口说明（FR-042；原型 api.html）：“试一试”调用真实接口；返回示例为固定的格式说明。
import { $, api, esc, renderHeader } from './common.js';

/** @param {string} kind @param {string} a @param {string} b @param {string} n */
function url(kind, a, b, n) {
  const e = encodeURIComponent;
  if (kind === 'day') return '/api/days/' + e(a);
  if (kind === 'range') return `/api/days?start=${e(a)}&end=${e(b)}`;
  if (kind === 'next') return `/api/workdays/next?date=${e(a)}`;
  return `/api/workdays/nth?date=${e(a)}&n=${e(n)}`;
}

/** @param {number} status @param {unknown} body @param {string} u */
function show(status, body, u) {
  return `<div class="small muted" style="margin-bottom:6px">请求：<code>GET ${esc(u)}</code>　返回：<span class="tag ${status === 200 ? 'ok' : 'off'}">HTTP ${status}</span></div>`
    + `<pre>${esc(JSON.stringify(body, null, 2))}</pre>`;
}

function tUI() {
  const k = /** @type {HTMLSelectElement} */ ($('tKind')).value;
  $('tB').style.display = k === 'range' ? '' : 'none';
  $('tN').style.display = k === 'nth' ? '' : 'none';
}

/** @param {string} date @param {number} wd @param {string} type @param {string | null} name */
function day(date, wd, type, name) {
  const names = /** @type {Record<string, string>} */ ({ workday: '普通工作日', weekend: '周末', holiday: '节假日放假', adjusted_workday: '调休上班' });
  return { date, weekday: wd, weekdayName: ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][wd], isWorkday: type === 'workday' || type === 'adjusted_workday', type, typeName: names[type], holidayName: name };
}

/** @param {string} code @param {string} message @param {Record<string, unknown>} [extra] */
const err = (code, message, extra = {}) => ({ error: { code, message, ...extra } });

/** @type {Array<[string, string, string, number, unknown]>} */
const EXAMPLES = [
  ['single-work', '单日 · 普通工作日', '/api/days/2026-12-01', 200, day('2026-12-01', 2, 'workday', null)],
  ['single-weekend', '单日 · 周末', '/api/days/2026-12-05', 200, day('2026-12-05', 6, 'weekend', null)],
  ['single-holiday', '单日 · 节假日放假', '/api/days/2026-10-01', 200, day('2026-10-01', 4, 'holiday', '国庆节')],
  ['single-adjust', '单日 · 调休上班', '/api/days/2026-10-10', 200, day('2026-10-10', 6, 'adjusted_workday', '国庆节')],
  ['single-missing', '单日 · 该年安排未录入（不按周末规则猜）', '/api/days/2027-01-04', 404, err('YEAR_NOT_RECORDED', '2027 年安排未录入，无法判断 2027-01-04 是不是工作日。', { years: [2027] })],
  ['single-invalid', '单日 · 日期不存在', '/api/days/2026-02-30', 400, err('INVALID_DATE', '日期不存在：2026-02-30。', { field: 'date', value: '2026-02-30' })],
  ['single-invalid2', '单日 · 不是日期', '/api/days/明天', 400, err('INVALID_DATE', '日期格式不对：“明天”。请用 YYYY-MM-DD，例如 2026-10-01。', { field: 'date', value: '明天' })],
  ['range', '区间查询 · 国庆前后（每天结果与单日查询一致）', '/api/days?start=2026-09-30&end=2026-10-02', 200,
    { start: '2026-09-30', end: '2026-10-02', count: 3, workdayCount: 1, days: [day('2026-09-30', 3, 'workday', null), day('2026-10-01', 4, 'holiday', '国庆节'), day('2026-10-02', 5, 'holiday', '国庆节')] }],
  ['range-missing', '区间查询 · 跨到未录入的年份', '/api/days?start=2026-12-28&end=2027-01-05', 404, err('YEAR_NOT_RECORDED', '区间里有 2027 年的日期，该年安排未录入，本次不返回任何一天的结果。', { years: [2027] })],
  ['range-invalid', '区间查询 · 超过 366 天', '/api/days?start=2026-01-01&end=2027-03-01', 400, err('RANGE_TOO_LONG', '区间共 425 天，单次最多查 366 天。', { days: 425, maxDays: 366 })],
  ['range-invalid2', '区间查询 · 开始晚于结束', '/api/days?start=2026-10-11&end=2026-10-01', 400, err('START_AFTER_END', '开始日期 2026-10-11 晚于结束日期 2026-10-01。', { start: '2026-10-11', end: '2026-10-01' })],
  ['next', '下一个工作日 · 放假前最后一个工作日 → 放假后第一个工作日', '/api/workdays/next?date=2026-09-30', 200,
    { from: '2026-09-30', result: '2026-10-08', resultDay: day('2026-10-08', 4, 'workday', null), skippedNonWorkdays: 7 }],
  ['nth', '第 N 个工作日 · 普通周的周一，N=3 → 同周周四', '/api/workdays/nth?date=2026-11-30&n=3', 200,
    { from: '2026-11-30', n: 3, result: '2026-12-03', resultDay: day('2026-12-03', 4, 'workday', null), skippedNonWorkdays: 0 }],
  ['nth1', '第 N 个工作日 · N=1，与“下一个工作日”相同', '/api/workdays/nth?date=2026-11-30&n=1', 200,
    { from: '2026-11-30', n: 1, result: '2026-12-01', resultDay: day('2026-12-01', 2, 'workday', null), skippedNonWorkdays: 0 }],
  ['nth-holiday', '第 N 个工作日 · 跨国庆，跳过放假、计入调休上班', '/api/workdays/nth?date=2026-09-30&n=3', 200,
    { from: '2026-09-30', n: 3, result: '2026-10-10', resultDay: day('2026-10-10', 6, 'adjusted_workday', '国庆节'), skippedNonWorkdays: 7 }],
  ['nth-missing', '推算 · 推到未录入的 2027 年', '/api/workdays/nth?date=2026-12-28&n=5', 404, err('YEAR_NOT_RECORDED', '推算要用到 2027 年的日期，该年安排未录入，无法给出结果。', { years: [2027] })],
  ['nth-invalid', '推算 · N 不合法', '/api/workdays/nth?date=2026-11-30&n=0', 400, err('INVALID_N', 'N 必须是 1 到 366 之间的整数，收到：“0”。', { value: '0', min: 1, max: 366 })],
];

async function init() {
  await renderHeader('api');
  $('baseEx').textContent = location.origin + '/api/days/2026-10-01';
  const kind = /** @type {HTMLSelectElement} */ ($('tKind'));
  kind.addEventListener('change', tUI);
  tUI();
  const tA = /** @type {HTMLInputElement} */ ($('tA'));
  if (!tA.value) {
    const d = new Date(Date.now() + 8 * 3600_000);
    tA.value = d.toISOString().slice(0, 10);
  }
  $('tryForm').addEventListener('submit', async e => {
    e.preventDefault();
    const k = kind.value;
    const u = url(k, tA.value.trim(), /** @type {HTMLInputElement} */ ($('tB')).value.trim(), /** @type {HTMLInputElement} */ ($('tN')).value.trim());
    $('tOut').innerHTML = '<div class="muted small">查询中…</div>';
    const r = await api('GET', u);
    $('tOut').innerHTML = show(r.status, r.body, u);
  });
  $('examples').innerHTML = EXAMPLES.map(([id, title, u, status, body]) =>
    `<div class="card" id="${id}"><div class="row" style="margin-bottom:10px"><b class="grow">${esc(title)}</b><span class="small muted">示例</span></div>${show(status, body, u)}</div>`).join('');
  if (location.hash) {
    const t = document.querySelector(location.hash);
    if (t) t.scrollIntoView();
  }
}

void init();
