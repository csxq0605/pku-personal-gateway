'use strict';

const byId = id => document.getElementById(id);
const panelStore = 'wb-proxy-panel-token';
const fields = ['model', 'context', 'thinking', 'effort', 'system_mode', 'system', 'prefix', 'suffix'];
const effortLabels = new Map([
  ['minimal', '极低'], ['low', '低'], ['medium', '中'],
  ['high', '高'], ['xhigh', '很高'], ['max', '最高']
]);
const pageNames = ['models', 'access', 'usage'];
const integers = new Intl.NumberFormat('zh-CN');
const decimals = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2});

let token = sessionStorage.getItem(panelStore) || localStorage.getItem(panelStore) || '';
let data;
let scope = '';
let dirty = false;
let refreshSequence = 0;

async function request(path, body) {
  const options = {headers: {'X-Panel-Token': token}, cache: 'no-store'};
  if (body !== undefined) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const json = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== '/panel/login') showLogin();
    throw new Error(json.error?.message || '请求失败，请重试。');
  }
  return json;
}

function notice(message = '', isError = false) {
  const element = byId('notice');
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle('error', isError);
}

function showLogin(message = '') {
  sessionStorage.removeItem(panelStore);
  localStorage.removeItem(panelStore);
  token = '';
  byId('workspace').hidden = true;
  byId('logout').hidden = true;
  byId('login').hidden = false;
  byId('loginError').textContent = message;
  byId('loginError').hidden = !message;
  byId('hostStatus').textContent = '本机运行';
  byId('hostStatus').classList.remove('is-waiting', 'is-ready');
  hideIssuedKey();
  request('/panel/status').then(status => {
    byId('defaultPassword').hidden = !status.panel_password_is_default;
  }).catch(() => {
    byId('loginError').textContent = '无法连接网关，请检查本机服务。';
    byId('loginError').hidden = false;
  });
}

function currentPage() {
  const page = window.location.hash.slice(1);
  return pageNames.includes(page) ? page : 'models';
}

function renderPage() {
  const page = currentPage();
  for (const name of pageNames) {
    byId('page-' + name).hidden = name !== page;
  }
  for (const button of document.querySelectorAll('[data-page]')) {
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function openPage(page) {
  if (page === currentPage()) return;
  notice();
  window.location.hash = page;
  renderPage();
}

function setOptions(select, entries, current) {
  select.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
  if (current && !entries.some(([value]) => value === current)) {
    select.add(new Option(current + '（已保存）', current));
  }
  select.value = current;
}

function activeKey() {
  return data.keys.find(key => key.id === scope);
}

function activeProfile() {
  const own = scope !== '' && Object.hasOwn(data.profiles, scope);
  return {own, profile: data.profiles[own ? scope : ''] || {}};
}

function catalogue() {
  const bound = activeKey()?.realm;
  const mainRealm = bound || data.realm;
  const regions = bound ? [bound] : [mainRealm, mainRealm === 'cn' ? 'intl' : 'cn'];
  const result = new Map();
  for (const region of regions) {
    for (const model of data.models[region] || []) {
      if (!result.has(model.id)) result.set(model.id, model);
    }
  }
  return result;
}

function promptDescription(profile) {
  const labels = {
    replace: '替换基础提示词',
    omit: '省略基础提示词',
  };
  const pieces = [labels[profile.system_mode] || '保留基础提示词'];
  if (profile.prefix) pieces.push('前缀');
  if (profile.suffix) pieces.push('后缀');
  return pieces.join(' · ');
}

function updatePromptFields() {
  const replacement = byId('system_mode').value === 'replace';
  byId('systemLabel').hidden = !replacement;
  byId('system').required = replacement;
  byId('promptSummary').textContent = promptDescription(readForm());
}

function updateModelControls(currentEffort = byId('effort').value) {
  const model = catalogue().get(byId('model').value);
  const thinking = byId('thinking');
  const allowed = model ? model.reasoning_efforts || [] : [...effortLabels.keys()];
  const windows = model?.context_window_labels || [];

  byId('windows').replaceChildren(...windows.map(value => new Option(value)));
  thinking.options[1].disabled = Boolean(model && !model.reasoning_can_enable);
  thinking.options[2].disabled = Boolean(model && !model.reasoning_can_disable);
  if (thinking.selectedOptions[0]?.disabled) thinking.value = '';

  const effortOptions = [['', '模型默认'], ...allowed.map(level => [
    level, (effortLabels.get(level) || level) + ' · ' + level
  ])];
  setOptions(byId('effort'), effortOptions, allowed.includes(currentEffort) ? currentEffort : '');
  byId('effort').disabled = thinking.value !== 'on' || allowed.length === 0;

  if (!model) {
    byId('modelInfo').textContent = '选择模型后可查看支持的窗口和思考档位。';
    return;
  }
  const details = [model.realm === 'cn' ? '国内目录' : '国际目录'];
  if (windows.length) details.push('可用窗口 ' + windows.join(' / '));
  if (model.reasoning_default_effort) details.push('默认思考 ' + model.reasoning_default_effort);
  byId('modelInfo').textContent = details.join(' · ');
}

function renderSaved() {
  const {own, profile} = activeProfile();
  const thinking = profile.thinking === 'off' ? '关闭' :
    profile.thinking === 'on' ? ('开启 · ' + (profile.effort || '模型默认')) : '跟随客户端';
  byId('savedScope').textContent = own ? activeKey()?.name || '密钥专用设置' : '全局默认';
  byId('savedModel').textContent = profile.model || '跟随客户端';
  byId('savedContext').textContent = profile.context || '随模型和请求';
  byId('savedThinking').textContent = thinking;
  byId('savedPrompt').textContent = promptDescription(profile);
}

function renderScopes() {
  setOptions(byId('scope'), [
    ['', '全局默认'],
    ...data.keys.map(key => [key.id, key.name + (key.enabled ? '' : '（已停用）')])
  ], scope);
}

function renderProfile() {
  const {own, profile} = activeProfile();
  const inherited = scope !== '' && !own;
  byId('scopeBadge').textContent = scope ? '密钥设置' : '全局默认';
  byId('inheritRow').hidden = scope === '';
  byId('inherit').checked = inherited;
  byId('controls').disabled = inherited;
  const models = [...catalogue().values()].filter(model => model.enabled !== false);
  setOptions(byId('model'), [['', '跟随客户端'], ...models.map(model => [model.id, model.id])],
    profile.model || '');
  for (const field of fields) {
    if (field !== 'model' && field !== 'effort') byId(field).value = profile[field] || '';
  }
  updateModelControls(profile.effort || '');
  updatePromptFields();
  byId('promptDetails').open = Boolean(profile.system_mode || profile.prefix || profile.suffix);
  renderSaved();
  setDirty(false);
}

function readForm() {
  const profile = Object.fromEntries(fields.map(field => [field, byId(field).value]));
  if (profile.thinking !== 'on') profile.effort = '';
  return profile;
}

function setDirty(value) {
  dirty = value;
  byId('saveState').textContent = value ? '有未保存的更改' : '修改后保存';
}

function changeScope(next) {
  if (next === scope) return true;
  if (dirty && !window.confirm('当前设置尚未保存。放弃更改并切换？')) {
    byId('scope').value = scope;
    return false;
  }
  scope = next;
  byId('scope').value = next;
  renderProfile();
  return true;
}

function renderAccountState() {
  const status = byId('hostStatus');
  const configured = data.account_count > 0;
  status.classList.toggle('is-ready', Boolean(data.has_active_account));
  status.classList.toggle('is-waiting', !data.has_active_account);
  status.textContent = data.has_active_account ? '已配置 Qoder 账号' : '待配置 Qoder 账号';
  byId('accountHint').hidden = Boolean(data.has_active_account);
  byId('accountTitle').textContent = configured ? 'Qoder 账号当前未启用' : '还未配置 Qoder 账号';
  byId('accountText').textContent = '本机密钥用于连接网关。调用模型会使用本人获授权的 Qoder 账号及其额度。';
}

function makeButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'quiet';
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

function renderKeys() {
  const enabled = data.keys.filter(key => key.enabled).length;
  byId('keyCount').textContent = data.keys.length ? integers.format(enabled) + ' 把启用' : '';
  byId('keyEmpty').hidden = data.keys.length > 0;
  byId('keyRows').replaceChildren(...data.keys.map(key => {
    const row = document.createElement('li');
    row.className = 'key-row';

    const heading = document.createElement('div');
    heading.className = 'key-name';
    const name = document.createElement('span');
    name.textContent = key.name;
    const status = document.createElement('span');
    status.className = 'subtle-pill ' + (key.enabled ? 'is-ready' : 'is-off');
    status.textContent = key.enabled ? '启用' : '停用';
    heading.append(name, status);

    const meta = document.createElement('p');
    meta.className = 'key-meta hint';
    const profile = data.profiles[key.id];
    meta.textContent = profile ? '独立设置 · ' + (profile.model || '跟随客户端') : '继承全局设置';

    const content = document.createElement('div');
    content.append(heading, meta);
    const actions = document.createElement('div');
    actions.className = 'key-actions';
    const edit = makeButton('模型设置', () => {
      if (changeScope(key.id)) openPage('models');
    });
    const toggle = makeButton(key.enabled ? '停用' : '启用', () => toggleKey(key, toggle));
    actions.append(edit, toggle);
    row.append(content, actions);
    return row;
  }));
}

async function toggleKey(key, button) {
  button.disabled = true;
  try {
    const state = await request('/admin/personal/key/state', {key_id: key.id, enabled: !key.enabled});
    key.enabled = state.enabled;
    renderKeys();
    renderScopes();
    notice(state.enabled ? '密钥已启用。' : '密钥已停用，新的 API 请求将被拒绝。');
  } catch (error) {
    notice(error.message, true);
    button.disabled = false;
  }
}

function renderUsage(rows) {
  byId('usageTotals').hidden = rows.length === 0;
  byId('usageEmpty').hidden = rows.length > 0;
  byId('usageTable').hidden = rows.length === 0;
  byId('usageTime').textContent = rows.length ? '已更新 ' +
    new Date().toLocaleTimeString('zh-CN', {hour: '2-digit', minute: '2-digit'}) : '';

  const totals = rows.reduce((sums, row) => ({
    requests: sums.requests + row.requests,
    credits: sums.credits + row.credit,
    input: sums.input + row.prompt_tokens,
    cache: sums.cache + row.cached_tokens,
  }), {requests: 0, credits: 0, input: 0, cache: 0});
  byId('totalRequests').textContent = integers.format(totals.requests);
  byId('totalCredits').textContent = decimals.format(totals.credits);
  byId('totalInput').textContent = integers.format(totals.input);
  byId('totalCache').textContent = integers.format(totals.cache);

  byId('usageRows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    const key = data.keys.find(item => item.id === row.key_id);
    const name = key?.name || (row.key_id === '(no-key)' ? '未标记密钥' : row.key_id);
    const values = [
      name, integers.format(row.requests), decimals.format(row.credit),
      integers.format(row.prompt_tokens), integers.format(row.cached_tokens),
      integers.format(row.completion_tokens), row.models.map(([model]) => model).join('、')
    ];
    for (const value of values) tr.insertCell().textContent = value;
    return tr;
  }));
}

function report() {
  return request('/admin/personal?range=' + encodeURIComponent(byId('range').value));
}

async function start() {
  data = await report();
  scope = '';
  renderScopes();
  renderProfile();
  renderKeys();
  renderAccountState();
  renderUsage(data.usage);
  renderPage();
  byId('login').hidden = true;
  byId('workspace').hidden = false;
  byId('logout').hidden = false;
  notice();
}

async function refreshUsage() {
  const sequence = ++refreshSequence;
  try {
    const latest = await report();
    if (sequence === refreshSequence) renderUsage(latest.usage);
  } catch (error) {
    if (sequence === refreshSequence) notice(error.message, true);
  }
}

function hideIssuedKey() {
  byId('secret').textContent = '';
  byId('issued').hidden = true;
}

async function copyText(value, success) {
  try {
    await navigator.clipboard.writeText(value);
    notice(success);
  } catch {
    notice('无法访问剪贴板，请选中文本后手动复制。', true);
  }
}

for (const button of document.querySelectorAll('[data-page], [data-open-page]')) {
  button.addEventListener('click', () => openPage(button.dataset.page || button.dataset.openPage));
}
window.addEventListener('hashchange', renderPage);
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', () => copyText(byId(button.dataset.copy).textContent, '接入地址已复制。'));
}

byId('login').addEventListener('submit', async event => {
  event.preventDefault();
  byId('loginError').hidden = true;
  try {
    token = (await request('/panel/login', {password: byId('password').value})).token;
    sessionStorage.setItem(panelStore, token);
    byId('password').value = '';
    await start();
  } catch (error) {
    byId('loginError').textContent = error.message;
    byId('loginError').hidden = false;
  }
});

byId('logout').addEventListener('click', async () => {
  try {
    await request('/panel/logout', {});
    showLogin();
  } catch (error) {
    notice(error.message, true);
  }
});

byId('scope').addEventListener('change', event => changeScope(event.target.value));
byId('controls').addEventListener('input', () => {
  setDirty(true);
  updatePromptFields();
});
for (const field of ['model', 'thinking']) {
  byId(field).addEventListener('change', () => updateModelControls());
}
byId('system_mode').addEventListener('change', updatePromptFields);
byId('inherit').addEventListener('change', event => {
  byId('controls').disabled = event.target.checked;
  setDirty(true);
});

byId('profileForm').addEventListener('submit', async event => {
  event.preventDefault();
  const key = scope;
  const profile = byId('inherit').checked ? null : readForm();
  for (const id of ['scope', 'save', 'inherit', 'controls']) byId(id).disabled = true;
  try {
    const result = await request('/admin/personal/profile', {key_id: key, profile});
    if (result.profile === null) delete data.profiles[key];
    else data.profiles[key] = result.profile;
    renderProfile();
    renderKeys();
    byId('saveState').textContent = '已保存，下一次请求生效';
    notice('已保存设置。');
  } catch (error) {
    notice(error.message, true);
  } finally {
    for (const id of ['scope', 'save', 'inherit']) byId(id).disabled = false;
    byId('controls').disabled = byId('inherit').checked;
  }
});

byId('newKey').addEventListener('click', () => {
  byId('keyForm').hidden = false;
  byId('keyName').focus();
});
byId('cancelKey').addEventListener('click', () => {
  byId('keyForm').hidden = true;
  byId('newKey').focus();
});
byId('keyForm').addEventListener('submit', async event => {
  event.preventDefault();
  byId('issue').disabled = true;
  try {
    const {key, ...entry} = await request('/admin/personal/key', {name: byId('keyName').value});
    data.keys.push(entry);
    renderScopes();
    renderKeys();
    byId('secret').textContent = key;
    byId('issued').hidden = false;
    byId('keyForm').hidden = true;
    byId('keyName').value = '';
    byId('copy').focus();
    notice('已创建本机密钥。');
  } catch (error) {
    notice(error.message, true);
  } finally {
    byId('issue').disabled = false;
  }
});
byId('copy').addEventListener('click', () => copyText(byId('secret').textContent, '密钥已复制。'));
byId('hide').addEventListener('click', hideIssuedKey);
byId('range').addEventListener('change', refreshUsage);
byId('refresh').addEventListener('click', refreshUsage);

byId('openai').textContent = window.location.origin + '/v1';
byId('anthropic').textContent = window.location.origin;
if (token) start().catch(error => showLogin(error.message));
else showLogin();
