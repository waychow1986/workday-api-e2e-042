// @ts-check
import { $, api, esc, renderHeader } from './common.js';

const params = new URLSearchParams(location.search);

/** 只允许站内相对路径，防止被带到别的网站。 */
function nextUrl() {
  const n = params.get('next');
  return n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : '/years';
}

/** @param {string} html @param {'error' | 'info' | 'success'} kind */
function show(html, kind = 'error') {
  $('msg').innerHTML = html ? `<div class="alert ${kind}" role="${kind === 'error' ? 'alert' : 'status'}">${html}</div>` : '';
}

async function init() {
  const me = await renderHeader('');
  if (me) {
    location.replace(nextUrl());
    return;
  }
  if (params.get('loggedOut')) show('已退出登录。', 'info');
  const form = /** @type {HTMLFormElement} */ ($('loginForm'));
  const u = /** @type {HTMLInputElement} */ ($('u'));
  const p = /** @type {HTMLInputElement} */ ($('p'));
  const btn = /** @type {HTMLButtonElement} */ ($('loginBtn'));
  u.focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const account = u.value.trim();
    if (!account || !p.value) {
      show(!account ? '请填写账号。' : '请填写密码。');
      return;
    }
    btn.disabled = true;
    btn.textContent = '登录中…';
    const r = await api('POST', '/admin/api/session', { account, password: p.value });
    btn.disabled = false;
    btn.textContent = '登录';
    if (r.status === 200) {
      location.href = nextUrl();
      return;
    }
    p.value = '';
    const code = r.body && r.body.error ? r.body.error.code : '';
    if (code === 'INVALID_CREDENTIALS') show('账号或密码不对，请重新输入。');
    else if (code === 'NOT_MAINTAINER') show('你的账号不是指定的维护人，不能修改节假日安排。如需开通，请联系技术人员。');
    else show(esc(r.body && r.body.error ? r.body.error.message : '登录失败，请稍后再试。'));
    p.focus();
  });
}

void init();
