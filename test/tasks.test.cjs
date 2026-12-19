'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInContext, createContext } = require('node:vm');

const pages = [
  { name: 'production', file: 'index.html', base: '/tasks/', sessionKey: 'tasks:session:v1' },
  { name: 'staging', file: 'staging/index.html', base: '/tasks/staging/', sessionKey: 'tasks:session:v1:staging' },
];
const CLIENT_ID = '728154182351-5ribj1diqcp8jpfo3rnqk9rei1aka98t.apps.googleusercontent.com';
const futureExpiry = () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
const storedSession = token => JSON.stringify({ sessionToken: token, expiresAt: futureExpiry() });

class El {
  constructor(tag, id) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.parent = null;
    this._text = '';
    this._classes = new Set();
    this._listeners = {};
    this.attributes = {};
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.dataset = {};
    const self = this;
    this.classList = {
      add: (...names) => names.forEach(n => self._classes.add(n)),
      remove: (...names) => names.forEach(n => self._classes.delete(n)),
      contains: name => self._classes.has(name),
      toggle: (name, force) => {
        const on = force === undefined ? !self._classes.has(name) : !!force;
        if (on) self._classes.add(name); else self._classes.delete(name);
        return on;
      },
    };
  }
  get className() { return [...this._classes].join(' '); }
  set className(value) { this._classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get textContent() {
    return this._text + this.children.map(c => c.textContent).join('');
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  replaceChildren(...nodes) {
    this.children = [];
    this._text = '';
    for (const node of nodes) this.appendChild(node);
  }
  remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter(c => c !== this);
      this.parent = null;
    }
  }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  async fire(type, event = {}) {
    const ev = { preventDefault() {}, stopPropagation() {}, ...event };
    for (const fn of this._listeners[type] || []) await fn(ev);
  }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  find(pred) {
    if (pred(this)) return this;
    for (const child of this.children) {
      const hit = child.find && child.find(pred);
      if (hit) return hit;
    }
    return null;
  }
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const child of this.children) child.findAll && child.findAll(pred, out);
    return out;
  }
}

function loadPage(page, { pathname, search = '', hash = '', storage = {}, fetchHandler, clipboard, execCommand, modelContext, navigatorModelContext } = {}) {
  const html = readFileSync(page.file, 'utf8');
  const byId = {};
  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) {
    byId[match[2]] = new El(match[1], match[2]);
  }
  // Initial hidden state from the markup.
  for (const match of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*\bhidden\b/g)) {
    byId[match[2]].hidden = true;
  }
  const store = new Map(Object.entries(storage));
  const location = {
    pathname: pathname || page.base,
    search,
    hash,
    origin: 'https://freddiefujiwara.com',
    href: 'https://freddiefujiwara.com' + (pathname || page.base),
    replacedTo: '',
    replace(url) { this.replacedTo = url; },
  };
  const applyLocation = url => {
    const parsed = new URL(url, location.origin);
    Object.assign(location, { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash, href: parsed.href });
  };
  const history = {
    state: null,
    calls: [],
    pushState(state, _title, url) { this.calls.push(['push', url]); this.state = state; if (url) applyLocation(url); },
    replaceState(state, _title, url) { this.calls.push(['replace', url]); this.state = state; if (url) applyLocation(url); },
  };
  const fetchCalls = [];
  const fetch = async (url, options = {}) => {
    fetchCalls.push({ url: String(url), options });
    return fetchHandler(String(url), options);
  };
  const gis = {
    config: null,
    button: null,
    initialize(config) { this.config = config; },
    renderButton(el, options) { this.button = { el, options }; },
  };
  const google = { accounts: { id: gis } };
  const documentElement = new El('html');
  const documentListeners = {};
  const document = {
    documentElement,
    getElementById: id => byId[id] || null,
    createElement: tag => new El(tag),
    addEventListener(type, fn) { (documentListeners[type] ||= []).push(fn); },
    execCommand,
    visibilityState: 'visible',
    ...(modelContext ? { modelContext } : {}),
  };
  const windowListeners = {};
  const context = createContext({
    document,
    localStorage: {
      getItem: key => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: key => store.delete(key),
    },
    location,
    history,
    fetch,
    URL,
    URLSearchParams,
    navigator: { clipboard, ...(navigatorModelContext ? { modelContext: navigatorModelContext } : {}) },
    google,
    AbortController,
    setTimeout: (fn, ms, ...args) => setTimeout(fn, Math.min(ms ?? 0, 5), ...args),
    clearTimeout,
    window: {
      addEventListener: (type, fn) => { (windowListeners[type] ||= []).push(fn); },
      google,
    },
    console,
  });
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  runInContext(script, context);
  return { byId, store, location, history, fetchCalls, windowListeners, documentListeners, gis, applyLocation };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 15));
const apiOk = data => ({
  ok: true, status: 200,
  json: async () => data,
  text: async () => JSON.stringify(data),
});
const pageHtml = sha => ({
  ok: true, status: 200,
  json: async () => ({}),
  text: async () => `<script>const appBuild = '${sha}';</` + 'script>',
});

function defaultHandler(api) {
  return (url, options) => {
    if (url.includes('script.google.com')) {
      const body = JSON.parse(options.body);
      return api(body);
    }
    return pageHtml('0'.repeat(40));
  };
}
const sampleLists = [
  { id: '@default', title: 'My Tasks' },
  { id: 'list-b', title: '買い物' },
];
const sampleTasks = [
  { id: 't1', title: '牛乳を買う', notes: 'メモ1\n2行目', status: 'needsAction', due: '2026-12-06T00:00:00.000Z', updated: null },
  { id: 't2', title: '掃除', notes: '', status: 'needsAction', due: null, updated: null },
];

for (const page of pages) {
  test(`${page.name}: sign-in gate shows first, then Google sign-in opens the task list`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'auth') {
        assert.equal(body.idToken, 'id-token-1');
        return apiOk({ ok: true, sessionToken: 'sess-1', expiresAt: futureExpiry() });
      }
      assert.equal(body.token, 'sess-1');
      return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
    };
    const { byId, store, gis } = loadPage(page, { fetchHandler: defaultHandler(api) });
    assert.equal(byId['gate'].hidden, false);
    assert.equal(byId['app'].hidden, true);
    assert.equal(gis.config.client_id, CLIENT_ID);
    assert.equal(gis.button.el, byId['google-button']);
    await gis.config.callback({ credential: 'id-token-1' });
    await tick();
    const stored = JSON.parse(store.get(page.sessionKey));
    assert.equal(stored.sessionToken, 'sess-1');
    assert.ok(Date.parse(stored.expiresAt) > Date.now());
    assert.equal(byId['gate'].hidden, true);
    assert.equal(byId['app'].hidden, false);
    assert.equal(byId['list-title'].textContent, 'My Tasks');
    assert.equal(byId['tasks'].children.length, 2);
    assert.equal(byId['tasks'].children[0].find(el => el.className === 'task-title').textContent, '牛乳を買う');
    assert.match(byId['tasks'].children[0].find(el => el.className === 'task-notes').textContent, /メモ1/);
    assert.equal(byId['tasks'].children[0].find(el => el.className === 'task-due').textContent, '12月6日');
    assert.equal(byId['empty'].hidden, true);
    assert.ok(seen.some(b => b.action === 'list'));
  });

  test(`${page.name}: the gate hides the Google button and shows loading while signing in`, async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const api = async body => {
      if (body.action === 'auth') {
        await gate;
        return apiOk({ ok: true, sessionToken: 'sess-2', expiresAt: futureExpiry() });
      }
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    const { byId, gis } = loadPage(page, { fetchHandler: defaultHandler(api) });
    assert.equal(byId['google-button'].hidden, false);
    assert.equal(byId['gate-loading'].hidden, true);
    const pending = gis.config.callback({ credential: 'id-token-2' });
    await tick();
    assert.equal(byId['google-button'].hidden, true);
    assert.equal(byId['gate-loading'].hidden, false);
    release();
    await pending;
    await tick();
    assert.equal(byId['gate'].hidden, true);
  });

  test(`${page.name}: the gate shows the button again after a rejected sign-in`, async () => {
    const api = async () => apiOk({ ok: false, error: 'unauthorized' });
    const { byId, gis } = loadPage(page, { fetchHandler: defaultHandler(api) });
    await gis.config.callback({ credential: 'id-token-bad' });
    await tick();
    assert.equal(byId['google-button'].hidden, false);
    assert.equal(byId['gate-loading'].hidden, true);
  });

  test(`${page.name}: a share link shows loading, not the Google button, while it is checked`, async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const api = async body => {
      if (body.action === 'validate_share') {
        await gate;
        return apiOk({ ok: true, sessionToken: 'sess-3', expiresAt: futureExpiry() });
      }
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    const { byId } = loadPage(page, { hash: '#share=' + 'a'.repeat(64), fetchHandler: defaultHandler(api) });
    await tick();
    assert.equal(byId['google-button'].hidden, true);
    assert.equal(byId['gate-loading'].hidden, false);
    release();
    await tick();
    assert.equal(byId['gate'].hidden, true);
  });

  test(`${page.name}: a rejected sign-in stays on the gate`, async () => {
    const api = async () => apiOk({ ok: false, error: 'unauthorized' });
    const { byId, store, gis } = loadPage(page, { fetchHandler: defaultHandler(api) });
    await gis.config.callback({ credential: 'id-token-bad' });
    await tick();
    assert.equal(byId['gate'].hidden, false);
    assert.equal(byId['app'].hidden, true);
    assert.equal(store.get(page.sessionKey), undefined);
    assert.match(byId['gate-status'].textContent, /拒否しました/);
  });

  test(`${page.name}: a stored session enters directly`, async () => {
    const api = async body => {
      assert.equal(body.token, 'sess-9');
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess-9') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    assert.equal(byId['gate'].hidden, true);
    assert.equal(byId['app'].hidden, false);
    assert.equal(byId['empty'].hidden, false);
  });

  test(`${page.name}: an expired stored session is dropped and the gate shows`, async () => {
    const api = async () => apiOk({ ok: true, lists: sampleLists, tasks: [] });
    const expired = JSON.stringify({
      sessionToken: 'sess-old',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    const { byId, store } = loadPage(page, {
      storage: { [page.sessionKey]: expired },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    assert.equal(byId['gate'].hidden, false);
    assert.equal(byId['app'].hidden, true);
    assert.equal(store.get(page.sessionKey), undefined);
  });

  test(`${page.name}: completing a task posts complete and removes the row`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true, task: { ...sampleTasks[0], status: 'completed' } });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const row = byId['tasks'].children[0];
    const check = row.find(el => el.className === 'check');
    await check.fire('click');
    const call = seen.find(b => b.action === 'complete');
    assert.deepEqual(
      { taskId: call.taskId, listId: call.listId },
      { taskId: 't1', listId: '@default' });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(byId['tasks'].children.length, 1);
    assert.equal(byId['toast'].textContent, '完了しました');
  });

  test(`${page.name}: delete needs a confirming second tap`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const row = byId['tasks'].children[1];
    const del = row.find(el => el.classList.contains('del'));
    await del.fire('click');
    assert.equal(seen.some(b => b.action === 'delete'), false);
    assert.equal(del.textContent, '削除を確定');
    await del.fire('click');
    await tick();
    const call = seen.find(b => b.action === 'delete');
    assert.equal(call.taskId, 't2');
    assert.equal(byId['tasks'].children.length, 1);
  });

  test(`${page.name}: cancel and re-open keep the task, confirmed delete survives reload`, async () => {
    const items = new Map(sampleTasks.map(item => [item.id, item]));
    const storage = { [page.sessionKey]: storedSession('sess') };
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: [...items.values()] });
      if (body.action === 'delete' && body.listId === '@default') {
        return apiOk({ ok: items.delete(body.taskId) });
      }
      return apiOk({ ok: false, error: 'unexpected action' });
    };
    const boot = () => loadPage(page, { storage, fetchHandler: defaultHandler(api) });
    const first = boot();
    await tick();
    const button = first.byId['tasks'].children[1].find(el => el.classList.contains('del'));
    await button.fire('click');
    assert.equal(button.getAttribute('aria-label'), '削除を確定: ' + sampleTasks[1].title);
    for (const fn of first.documentListeners.keydown) fn({ key: 'Escape', preventDefault() {} });
    assert.equal(button.getAttribute('aria-label'), '削除');
    assert.equal(seen.filter(item => item.action === 'delete').length, 0);
    const second = boot();
    await tick();
    assert.equal(second.byId['tasks'].children.length, 2);
    const confirm = second.byId['tasks'].children[1].find(el => el.classList.contains('del'));
    await confirm.fire('click');
    await confirm.fire('click');
    const third = boot();
    await tick();
    assert.equal(third.byId['tasks'].children.length, 1);
    assert.equal(third.byId['tasks'].children[0].find(el => el.className === 'task-title').textContent, sampleTasks[0].title);
    assert.deepEqual(seen.filter(item => item.action === 'delete').map(item => item.taskId), ['t2']);
  });

  test(`${page.name}: a pending or denied delete cannot remove the row or send a duplicate request`, async () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    let deleteCalls = 0;
    const api = async body => {
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      if (body.action === 'delete') { deleteCalls++; return pending; }
      return apiOk({ ok: false, error: 'unexpected action' });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const button = byId['tasks'].children[0].find(el => el.classList.contains('del'));
    await button.fire('click');
    const attempt = button.fire('click');
    assert.equal(button.disabled, true);
    assert.equal(button.textContent, '削除中…');
    await button.fire('click');
    assert.equal(deleteCalls, 1);
    finish(apiOk({ ok: false, error: 'backend rejected delete' }));
    await attempt;
    assert.equal(byId['tasks'].children.length, 2);
    assert.equal(byId['status'].textContent, '削除に失敗しました。');
    assert.equal(byId['toast'].textContent, '');
    assert.equal(button.disabled, false);
  });

  test(`${page.name}: delete confirmation is keyed by task ID, not by row position`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const delOf = index => byId['tasks'].children[index].find(el => el.classList.contains('del'));
    // Arm the second row (t2): only t2's button shows the confirmation.
    await delOf(1).fire('click');
    assert.equal(delOf(1).textContent, '削除を確定');
    assert.equal(delOf(0).textContent, '×');
    // Arming another row moves the confirmation to that task and
    // disarms the first one — the state follows the task ID.
    await delOf(0).fire('click');
    assert.equal(delOf(0).textContent, '削除を確定');
    assert.equal(delOf(1).textContent, '×');
    assert.equal(seen.some(b => b.action === 'delete'), false);
    // The confirming tap deletes the armed task (t1), never t2.
    await delOf(0).fire('click');
    await tick();
    const deletes = seen.filter(b => b.action === 'delete');
    assert.equal(deletes.length, 1);
    assert.equal(deletes[0].taskId, 't1');
  });

  test(`${page.name}: reloading the list clears the delete confirmation instead of moving it to another task`, async () => {
    const seen = [];
    let added = false;
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') {
        const tasks = added
          ? [{ id: 't3', title: '新しいタスク', notes: '', status: 'needsAction', due: null, updated: null }, ...sampleTasks]
          : sampleTasks;
        return apiOk({ ok: true, lists: sampleLists, tasks });
      }
      if (body.action === 'add') {
        added = true;
        return apiOk({ ok: true, task: { id: 't3' } });
      }
      return apiOk({ ok: true });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const delOf = index => byId['tasks'].children[index].find(el => el.classList.contains('del'));
    // Arm t2's delete (second row), then force a reload by adding a
    // task: the list re-renders with t3 first, so t1 takes over t2's
    // old position and t2 moves to the third row.
    await delOf(1).fire('click');
    assert.equal(delOf(1).textContent, '削除を確定');
    await byId['add-open'].fire('click');
    byId['editor-title'].value = '新しいタスク';
    await byId['editor'].fire('submit');
    await tick();
    assert.equal(byId['tasks'].children.length, 3);
    // No row kept the confirmation: not the row now at t2's old
    // position (t1), and not t2's own new row either.
    for (let i = 0; i < 3; i++) {
      assert.equal(delOf(i).textContent, '×');
      assert.equal(delOf(i).classList.contains('confirm'), false);
    }
    assert.equal(seen.some(b => b.action === 'delete'), false);
    // A single tap on the row that took over the position only arms
    // it — it must not delete that task.
    await delOf(1).fire('click');
    assert.equal(seen.some(b => b.action === 'delete'), false);
    assert.equal(delOf(1).textContent, '削除を確定');
  });

  test(`${page.name}: no delete confirmation survives a completed delete`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const delOf = index => byId['tasks'].children[index].find(el => el.classList.contains('del'));
    // Delete t1 with the two-tap flow; t2's row slides up into t1's
    // old position.
    await delOf(0).fire('click');
    await delOf(0).fire('click');
    await tick();
    assert.equal(seen.filter(b => b.action === 'delete').length, 1);
    assert.equal(byId['tasks'].children.length, 1);
    // The row that moved up must not show the confirmation...
    assert.equal(delOf(0).textContent, '×');
    assert.equal(delOf(0).classList.contains('confirm'), false);
    // ...and a single tap on it only arms it, deleting nothing more.
    await delOf(0).fire('click');
    assert.equal(seen.filter(b => b.action === 'delete').length, 1);
    assert.equal(delOf(0).textContent, '削除を確定');
  });

  test(`${page.name}: the detail delete confirmation belongs to the open task only`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const openDetailAt = async index => {
      await byId['tasks'].children[index].find(el => el.className === 'task-main').fire('click');
    };
    // Arm the delete in t1's detail, then leave without confirming.
    await openDetailAt(0);
    await byId['detail-del'].fire('click');
    assert.equal(byId['detail-del'].textContent, '削除を確定');
    await byId['detail-back'].fire('click');
    // In t2's detail the button starts disarmed...
    await openDetailAt(1);
    assert.equal(byId['detail-del'].textContent, '×');
    assert.equal(byId['detail-del'].classList.contains('confirm'), false);
    // ...the first tap only arms it, and the second deletes t2 —
    // never the previously armed t1.
    await byId['detail-del'].fire('click');
    assert.equal(seen.some(b => b.action === 'delete'), false);
    await byId['detail-del'].fire('click');
    await tick();
    const deletes = seen.filter(b => b.action === 'delete');
    assert.equal(deletes.length, 1);
    assert.equal(deletes[0].taskId, 't2');
  });

  test(`${page.name}: adding a task posts add and reloads the list`, async () => {
    const seen = [];
    let listsServed = 0;
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') {
        listsServed++;
        return apiOk({ ok: true, lists: sampleLists, tasks: listsServed > 1 ? sampleTasks : [] });
      }
      return apiOk({ ok: true, task: sampleTasks[0] });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['add-open'].fire('click');
    assert.equal(byId['editor'].hidden, false);
    byId['editor-title'].value = '牛乳を買う';
    byId['editor-notes'].value = 'メモ1';
    await byId['editor'].fire('submit');
    await tick();
    const call = seen.find(b => b.action === 'add');
    assert.deepEqual(
      { title: call.title, notes: call.notes, listId: call.listId },
      { title: '牛乳を買う', notes: 'メモ1', listId: '@default' });
    assert.equal(byId['editor'].hidden, true);
    assert.equal(byId['tasks'].children.length, 2);
  });

  test(`${page.name}: switching lists reloads and pushes the route`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    const { byId, history } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['list-button'].fire('click');
    assert.equal(byId['lists-panel'].hidden, false);
    const items = byId['lists-panel'].findAll(el => el.classList.contains('list-item'));
    assert.equal(items.length, 3);
    await items[1].fire('click');
    await tick();
    const listCalls = seen.filter(b => b.action === 'list');
    assert.equal(listCalls[listCalls.length - 1].listId, 'list-b');
    assert.deepEqual(history.calls[history.calls.length - 1],
      ['push', page.base + encodeURIComponent('買い物')]);
    assert.equal(byId['list-title'].textContent, '買い物');
  });

  test(`${page.name}: a deep link selects its list`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    loadPage(page, {
      pathname: page.base + 'l/list-b',
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    assert.equal(seen[0].listId, 'list-b');
  });

  test(`${page.name}: an unauthorized response returns to the sign-in gate`, async () => {
    let calls = 0;
    const api = async () => {
      calls++;
      return calls === 1
        ? apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks })
        : apiOk({ ok: false, error: 'unauthorized' });
    };
    const { byId, store } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const check = byId['tasks'].children[0].find(el => el.className === 'check');
    await check.fire('click');
    assert.equal(byId['gate'].hidden, false);
    assert.equal(store.get(page.sessionKey), undefined);
  });

  test(`${page.name}: sign-out clears the session and returns to the gate`, async () => {
    const api = async () => apiOk({ ok: true, lists: sampleLists, tasks: [] });
    const { byId, store } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    assert.equal(byId['app'].hidden, false);
    await byId['sign-out'].fire('click');
    assert.equal(byId['gate'].hidden, false);
    assert.equal(byId['app'].hidden, true);
    assert.equal(store.get(page.sessionKey), undefined);
  });

  test(`${page.name}: a newer build shows the update bar`, async () => {
    const api = async () => apiOk({ ok: true, lists: sampleLists, tasks: [] });
    const handler = url => url.includes('script.google.com')
      ? api() : pageHtml('a'.repeat(40));
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: handler,
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(byId['update-bar'].classList.contains('show'), true);
  });

  test(`${page.name}: tapping a task opens the detail view with its fields`, async () => {
    const api = async body => {
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    const main = byId['tasks'].children[0].find(el => el.className === 'task-main');
    await main.fire('click');
    assert.equal(byId['detail'].hidden, false);
    assert.equal(byId['app'].hidden, true);
    assert.equal(byId['add-bar'].hidden, true);
    assert.equal(byId['detail-title'].value, '牛乳を買う');
    assert.equal(byId['detail-notes'].value, 'メモ1\n2行目');
    assert.equal(byId['detail-due'].value, '2026-12-06');
    assert.equal(byId['detail-due-clear'].hidden, false);
    assert.equal(byId['detail-list'].textContent, 'My Tasks');
  });

  test(`${page.name}: editing and going back saves via update and returns to the list`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true, task: { ...sampleTasks[0], title: '新しいタイトル', notes: '新しいメモ' } });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['tasks'].children[0].find(el => el.className === 'task-main').fire('click');
    byId['detail-title'].value = '新しいタイトル';
    byId['detail-notes'].value = '新しいメモ';
    await byId['detail-back'].fire('click');
    await tick();
    const call = seen.find(b => b.action === 'update');
    assert.ok(call);
    assert.equal(call.taskId, 't1');
    assert.equal(call.listId, '@default');
    assert.equal(call.title, '新しいタイトル');
    assert.equal(call.notes, '新しいメモ');
    assert.equal('due' in call, false);
    assert.equal(byId['detail'].hidden, true);
    assert.equal(byId['app'].hidden, false);
    assert.equal(byId['toast'].textContent, '保存しました');
  });

  test(`${page.name}: going back without changes does not call update`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['tasks'].children[0].find(el => el.className === 'task-main').fire('click');
    await byId['detail-back'].fire('click');
    await tick();
    assert.equal(seen.some(b => b.action === 'update'), false);
    assert.equal(byId['detail'].hidden, true);
    assert.equal(byId['app'].hidden, false);
  });

  test(`${page.name}: setting a due date in detail sends it as an RFC3339 timestamp`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true, task: { ...sampleTasks[1], due: '2026-12-20T00:00:00.000Z' } });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    // t2 has no due date yet.
    await byId['tasks'].children[1].find(el => el.className === 'task-main').fire('click');
    assert.equal(byId['detail-due'].value, '');
    byId['detail-due'].value = '2026-12-20';
    await byId['detail-back'].fire('click');
    await tick();
    const call = seen.find(b => b.action === 'update');
    assert.ok(call);
    assert.equal(call.taskId, 't2');
    assert.equal(call.due, '2026-12-20T00:00:00.000Z');
  });

  test(`${page.name}: clearing the due date in detail sends an empty due`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true, task: { ...sampleTasks[0], due: null } });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['tasks'].children[0].find(el => el.className === 'task-main').fire('click');
    await byId['detail-due-clear'].fire('click');
    assert.equal(byId['detail-due'].value, '');
    await byId['detail-back'].fire('click');
    await tick();
    const call = seen.find(b => b.action === 'update');
    assert.ok(call);
    assert.equal(call.taskId, 't1');
    assert.equal(call.due, '');
  });

  test(`${page.name}: the detail check completes the task`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: true, task: { ...sampleTasks[0], status: 'completed' } });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['tasks'].children[0].find(el => el.className === 'task-main').fire('click');
    await byId['detail-check'].fire('click');
    await tick();
    const call = seen.find(b => b.action === 'complete');
    assert.ok(call);
    assert.equal(call.taskId, 't1');
    assert.equal(byId['detail'].hidden, true);
    assert.equal(byId['app'].hidden, false);
  });

  test(`${page.name}: a share link signs in without Google and stores the exchanged session`, async () => {
    const shareToken = 'a'.repeat(64);
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'validate_share') {
        assert.equal(body.share_token, shareToken);
        return apiOk({ ok: true, sessionToken: 'sess-share', expiresAt: futureExpiry() });
      }
      assert.equal(body.token, 'sess-share');
      return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
    };
    const { byId, store, history } = loadPage(page, {
      hash: '#share=' + shareToken,
      fetchHandler: defaultHandler(api),
    });
    await tick();
    assert.equal(byId['gate'].hidden, true);
    assert.equal(byId['app'].hidden, false);
    assert.equal(byId['tasks'].children.length, 2);
    const stored = JSON.parse(store.get(page.sessionKey));
    assert.equal(stored.sessionToken, 'sess-share');
    // The fragment is stripped from the URL after the exchange.
    assert.ok(history.calls.some(([kind, url]) => kind === 'replace' && !String(url).includes('#')));
    // A share session is a normal session: the owner UI (share
    // link button included) is available, as in /gmail.
    assert.equal(byId['share-open'].hidden, false);
  });

  test(`${page.name}: an invalid share link falls back to the gate with an error`, async () => {
    const api = async () => apiOk({ ok: false, error: 'unauthorized' });
    const { byId, store } = loadPage(page, {
      hash: '#share=' + 'b'.repeat(64),
      fetchHandler: defaultHandler(api),
    });
    await tick();
    assert.equal(byId['gate'].hidden, false);
    assert.equal(byId['app'].hidden, true);
    assert.equal(store.get(page.sessionKey), undefined);
    assert.match(byId['gate-status'].textContent, /共有リンクが無効か、期限が切れています/);
  });

  test(`${page.name}: a malformed share fragment is ignored`, async () => {
    const seen = [];
    const api = async body => {
      seen.push(body);
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    const { byId } = loadPage(page, {
      hash: '#share=not-a-token',
      fetchHandler: defaultHandler(api),
    });
    await tick();
    assert.equal(seen.some(b => b.action === 'validate_share'), false);
    assert.equal(byId['gate'].hidden, false);
    assert.equal(byId['gate-status'].textContent, '');
  });

  test(`${page.name}: the owner issues a share link from the share panel`, async () => {
    const issuedToken = 'c'.repeat(64);
    const seen = [];
    const api = async body => {
      seen.push(body);
      if (body.action === 'issue_share_link') {
        assert.equal(body.token, 'sess');
        return apiOk({ ok: true, token: issuedToken, expiresAt: futureExpiry() });
      }
      return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    assert.equal(byId['share-open'].hidden, false);
    await byId['share-open'].fire('click');
    assert.equal(byId['share'].hidden, false);
    assert.equal(byId['app'].hidden, true);
    await byId['share-issue'].fire('click');
    await tick();
    assert.equal(
      byId['share-url'].value,
      'https://freddiefujiwara.com' + page.base + 'My%20Tasks#share=' + issuedToken);
    assert.match(byId['share-status'].textContent, /発行しました。有効期限は/);
    await byId['share-close'].fire('click');
    assert.equal(byId['share'].hidden, true);
    assert.equal(byId['app'].hidden, false);
  });

  test(`${page.name}: a failed issue reports an error in the share panel`, async () => {
    const api = async body => {
      if (body.action === 'issue_share_link') return apiOk({ ok: false, error: 'unauthorized' });
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['share-open'].fire('click');
    await byId['share-issue'].fire('click');
    await tick();
    assert.equal(byId['share-url'].value, '');
    assert.match(byId['share-status'].textContent, /発行できませんでした/);
    assert.equal(byId['share-status'].classList.contains('error'), true);
  });

  test(`${page.name}: sign-out hides the share UI and clears the panel`, async () => {
    const api = async () => apiOk({ ok: true, lists: sampleLists, tasks: [] });
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['share-open'].fire('click');
    byId['share-url'].value = 'https://example.invalid/#share=x';
    await byId['share-close'].fire('click');
    await byId['sign-out'].fire('click');
    assert.equal(byId['gate'].hidden, false);
    assert.equal(byId['share-open'].hidden, true);
    assert.equal(byId['share'].hidden, true);
    assert.equal(byId['share-url'].value, '');
  });

  test(`${page.name}: a failed save stays on the detail view with an error`, async () => {
    const api = async body => {
      if (body.action === 'list') return apiOk({ ok: true, lists: sampleLists, tasks: sampleTasks });
      return apiOk({ ok: false, error: 'boom' });
    };
    const { byId } = loadPage(page, {
      storage: { [page.sessionKey]: storedSession('sess') },
      fetchHandler: defaultHandler(api),
    });
    await tick();
    await byId['tasks'].children[0].find(el => el.className === 'task-main').fire('click');
    byId['detail-title'].value = '変わるはず';
    await byId['detail-back'].fire('click');
    await tick();
    assert.equal(byId['detail'].hidden, false);
    assert.equal(byId['detail-title'].value, '変わるはず');
    assert.match(byId['detail-status'].textContent, /保存に失敗しました/);
  });
}

test('icon and manifest files are wired in both pages', () => {
  for (const page of pages) {
    const html = readFileSync(page.file, 'utf8');
    assert.match(html, new RegExp(`href="${page.base}manifest\\.webmanifest"`));
    assert.match(html, new RegExp(`href="${page.base}icon-180\\.png"`));
    assert.match(html, /const appBuild = '__BUILD_SHA__'/);
  }
  const manifest = JSON.parse(readFileSync('manifest.webmanifest', 'utf8'));
  assert.equal(manifest.name, 'タスク');
  const svg = readFileSync('favicon.svg', 'utf8');
  assert.match(svg, /務/);
});

test('both pages use Google Sign-In and keep no token gate', () => {
  for (const page of pages) {
    const html = readFileSync(page.file, 'utf8');
    assert.match(html, /accounts\.google\.com\/gsi\/client/);
    assert.match(html, /id="google-button"/);
    assert.doesNotMatch(html, /gate-token|tasks:token/);
    assert.match(html, new RegExp(`const sessionKey = '${page.sessionKey}'`));
  }
});

test('404.html preserves named URLs, query and private fragment in each environment', () => {
  const html = readFileSync('404.html', 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const page of pages) {
    const pathname = page.base + 'My%20Tasks/t1';
    const search = '?v=2&mode=test';
    const hash = '#share=' + 'a'.repeat(64);
    let replaced;
    runInContext(script, createContext({ location: { pathname, search, hash, replace: url => { replaced = url; } } }));
    const bounced = new URL(replaced, 'https://freddiefujiwara.com');
    assert.equal(bounced.pathname, page.base);
    assert.equal(bounced.searchParams.get('_task_route'), pathname + search);
    assert.equal(bounced.hash, hash);
    assert.equal(bounced.search.includes(hash.slice(1)), false);
  }
  for (const pathname of ['/outside/path', '/tasks/', '/tasks/staging/', '/tasks/staging']) {
    runInContext(script, createContext({ location: { pathname, replace: () => assert.fail('redirect loop') } }));
  }
});

for (const page of pages) {
  const realLists = [
    { id: 'secondary', title: '買い物 / 食材' },
    { id: 'default-real', title: 'My Tasks' },
    { id: 'dup-a', title: '同じ' },
    { id: 'dup-b', title: '同じ' },
    { id: 'reserved', title: 'staging' },
  ];
  const realTasks = [{ ...sampleTasks[0], id: 'task-id-1' }];
  const auth = { [page.sessionKey]: storedSession('sess') };
  const handler = (seen = [], extra = () => undefined) => defaultHandler(body => {
    seen.push(body);
    return extra(body) || apiOk({
      ok: true, listId: body.listId === '@default' ? 'default-real' : body.listId, lists: realLists, tasks: realTasks,
    });
  });

  test(`${page.name}: named task URLs reload directly and list/card navigation tracks history`, async () => {
    const root = page.base + 'My%20Tasks';
    const deep = root + '/task-id-1';
    const env = loadPage(page, { pathname: deep, storage: auth, fetchHandler: handler() });
    await tick();
    assert.equal(env.byId['detail'].hidden, false);
    assert.equal(env.byId['detail-title'].value, realTasks[0].title);
    await env.byId['detail-back'].fire('click');
    assert.equal(env.location.pathname, root);
    const row = env.byId['tasks'].children[0].find(el => el.className === 'task-main');
    assert.equal(row.getAttribute('href'), deep);
    await row.fire('click');
    assert.equal(env.location.pathname, deep);
    env.applyLocation(root);
    await env.windowListeners.popstate[0]();
    assert.equal(env.byId['app'].hidden, false);
    env.applyLocation(deep);
    await env.windowListeners.popstate[0]();
    assert.equal(env.byId['detail'].hidden, false);
    assert.equal(env.byId['detail-title'].value, realTasks[0].title);
  });

  test(`${page.name}: browser Back saves edits and failed saves retain the draft and detail URL`, async () => {
    const seen = [];
    let fail = true;
    const root = page.base + 'My%20Tasks';
    const deep = root + '/task-id-1';
    const env = loadPage(page, {
      pathname: deep, storage: auth, fetchHandler: handler(seen, body =>
        body.action === 'update' ? apiOk({ ok: !fail, error: fail ? 'temporary failure' : undefined }) : undefined),
    });
    await tick();
    env.byId['detail-notes'].value = '新しいメモ';
    env.applyLocation(root);
    await env.windowListeners.popstate[0]();
    assert.equal(env.location.pathname, deep);
    assert.equal(env.byId['detail-notes'].value, '新しいメモ');
    assert.equal(env.byId['detail'].hidden, false);
    fail = false;
    env.applyLocation(root);
    await env.windowListeners.popstate[0]();
    assert.equal(env.byId['detail'].hidden, true);
    assert.equal(env.byId['tasks'].children[0].find(el => el.className === 'task-notes').textContent, '新しいメモ');
    assert.deepEqual(seen.filter(call => call.action === 'update').map(call => call.taskId), ['task-id-1','task-id-1']);
  });

  test(`${page.name}: named Unicode and legacy list IDs resolve to the same destination`, async () => {
    for (const route of ['l/secondary', encodeURIComponent('買い物 / 食材')]) {
      const seen = [];
      const env = loadPage(page, { pathname: page.base + route, storage: auth, fetchHandler: handler(seen) });
      await tick();
      assert.equal(env.byId['list-title'].textContent, '買い物 / 食材');
      assert.equal(env.location.pathname, page.base + encodeURIComponent('買い物 / 食材'));
      assert.ok(seen.some(body => body.action === 'list' && body.listId === 'secondary'));
    }
  });

  test(`${page.name}: reserved or duplicate titles keep ID links without selecting the wrong list`, async () => {
    for (const id of ['dup-a','dup-b','reserved']) {
      const env = loadPage(page, { pathname: page.base + 'l/' + id + '/task-id-1', storage: auth, fetchHandler: handler() });
      await tick();
      assert.equal(env.location.pathname, page.base + 'l/' + id + '/task-id-1');
      assert.equal(env.byId['detail'].hidden, false);
    }
    for (const invalid of ['%E0%A4%A', encodeURIComponent('同じ'), 'Unknown']) {
      const env = loadPage(page, { pathname: page.base + invalid, storage: auth, fetchHandler: handler() });
      await tick();
      assert.match(env.byId['status'].textContent, /リストが見つかりません/);
      assert.equal(env.byId['add-bar'].hidden, true);
    }
  });

  test(`${page.name}: add and share screens reload, and an issued task link opens the original detail`, async () => {
    const root = page.base + 'My%20Tasks';
    const deep = root + '/task-id-1';
    const token = 'c'.repeat(64);
    const env = loadPage(page, { pathname: root + '/-/new', storage: auth, fetchHandler: handler() });
    await tick();
    assert.equal(env.byId['editor'].hidden, false);
    await env.byId['editor-cancel'].fire('click');
    assert.equal(env.location.pathname, root);

    const share = loadPage(page, { pathname: root + '/-/share/task-id-1', storage: auth, fetchHandler: handler([], body =>
      body.action === 'issue_share_link' ? apiOk({ ok: true, token, expiresAt: futureExpiry() }) : undefined),
    });
    await tick();
    assert.equal(share.byId['share'].hidden, false);
    await share.byId['share-issue'].fire('click');
    assert.equal(share.byId['share-url'].value, share.location.origin + deep + '#share=' + token);
    assert.equal(share.location.hash, '');
    await share.byId['share-close'].fire('click');
    assert.equal(share.location.pathname, deep);
    assert.equal(share.byId['detail'].hidden, false);
    assert.equal(share.byId['share-url'].value, '');
    const calls = [];
    const recipient = loadPage(page, {
      search: '?_task_route=' + encodeURIComponent(deep),
      hash: '#share=' + token,
      fetchHandler: handler(calls, body => body.action === 'validate_share'
        ? apiOk({ ok: true, sessionToken: 'recipient', expiresAt: futureExpiry() }) : undefined),
    });
    await tick();
    assert.equal(calls[0].action, 'validate_share');
    assert.equal(calls[0].share_token, token);
    assert.equal(calls[1].token, 'recipient');
    assert.equal(recipient.location.pathname, deep);
    assert.equal(recipient.location.hash, '');
    assert.equal(recipient.byId['detail-title'].value, realTasks[0].title);
  });

  test(`${page.name}: when a completed task is absent from the list, fetch only that authorized detail`, async () => {
    const seen = [];
    const completed = { ...realTasks[0], id: 'completed-id', status: 'completed' };
    const env = loadPage(page, {
      pathname: page.base + 'My%20Tasks/completed-id', storage: auth,
      fetchHandler: handler(seen, body => body.action === 'get' ? apiOk({ ok: true, task: completed }) : undefined),
    });
    await tick();
    assert.equal(env.byId['detail'].hidden, false);
    assert.equal(env.byId['detail-check'].disabled, false);
    assert.equal(env.byId['detail-check'].getAttribute('aria-label'), '未完了にする');
    assert.equal(seen.filter(body => body.action === 'get').length, 1);
    assert.equal(seen.at(-1).taskId, 'completed-id');
  });

  test(`${page.name}: an invalid initial link does not retain the bearer in the address`, async () => {
    const env = loadPage(page, {
      pathname: page.base + 'My%20Tasks/task-id-1', hash: '#share=' + 'b'.repeat(64),
      fetchHandler: handler([], body => body.action === 'validate_share' ? apiOk({ ok: false, error: 'unauthorized' }) : undefined),
    });
    await tick();
    assert.equal(env.location.hash, '');
    assert.equal(env.byId['detail'].hidden, true);
    assert.match(env.byId['gate-status'].textContent, /無効か、期限/);
  });
}

for (const page of pages) {
  const root = page.base + 'My%20Tasks';
  const nested = root + '/-/completed';
  const finished = { id: 'finished', title: '完了済みの項目', status: 'completed', notes: 'そのままのメモ' };
  const storage = { [page.sessionKey]: storedSession('sess-completed') };
  function completedApi(seen, { fail = false, paged = false } = {}) {
    let done = true;
    return defaultHandler(body => {
      seen.push(body);
      if (body.action === 'completed') {
        if (paged && !body.pageToken) return apiOk({ ok: true, tasks: [], nextPageToken: 'next' });
        return apiOk({ ok: true, tasks: done ? [finished] : [], nextPageToken: '' });
      }
      if (body.action === 'get') return apiOk({ ok: true, task: finished });
      if (body.action === 'reopen') {
        if (fail) return apiOk({ ok: false, error: 'temporary failure' });
        done = false;
        return apiOk({ ok: true, task: { ...finished, status: 'needsAction' } });
      }
      return apiOk({
        ok: true, listId: '@default', lists: sampleLists,
        tasks: done ? sampleTasks : [...sampleTasks, { ...finished, status: 'needsAction' }],
      });
    });
  }

  test(`${page.name}: Completed is initially folded, expands in the same list, and reopens via the checkmark`, async () => {
    const seen = [];
    const { byId, location, applyLocation, windowListeners } = loadPage(page, {
      pathname: root, storage, fetchHandler: completedApi(seen),
    });
    await tick();
    assert.equal(byId['completed-toggle'].getAttribute('aria-expanded'), 'false');
    assert.equal(byId['completed-panel'].hidden, true);
    assert.equal(seen.some(body => body.action === 'completed'), false);
    await byId['completed-toggle'].fire('click');
    await tick();
    assert.equal(location.pathname, nested);
    assert.equal(byId['app'].hidden, false);
    assert.equal(byId['completed-panel'].hidden, false);
    assert.equal(byId['completed-toggle'].getAttribute('aria-expanded'), 'true');
    assert.equal(byId['completed-label'].textContent, '完了（1）');
    const doneRow = byId['completed-tasks'].children[0];
    assert.equal(doneRow.classList.contains('completed'), true);
    const check = doneRow.find(el => el.getAttribute('aria-label') === '未完了にする');
    assert.equal(check.textContent, '✓');
    await check.fire('click');
    await tick();
    assert.equal(location.pathname, nested);
    assert.equal(byId['completed-tasks'].children.length, 0);
    assert.ok(byId['tasks'].children.some(el => el.textContent.includes(finished.title)));
    assert.equal(seen.filter(body => body.action === 'reopen').length, 1);
    assert.equal(seen.find(body => body.action === 'reopen').taskId, finished.id);
    assert.equal(seen.find(body => body.action === 'reopen').listId, '@default');
    applyLocation(root);
    await windowListeners.popstate[0]();
    assert.equal(byId['completed-panel'].hidden, true);
  });

  test(`${page.name}: the Completed URL loads later result pages without removing active tasks`, async () => {
    const seen = [];
    const { byId, location } = loadPage(page, {
      pathname: nested, storage, fetchHandler: completedApi(seen, { paged: true }),
    });
    await tick();
    assert.equal(location.pathname, nested);
    assert.equal(byId['tasks'].children.length, 2);
    assert.equal(byId['completed-more'].hidden, false);
    assert.equal(byId['completed-tasks'].children.length, 0);
    await byId['completed-more'].fire('click');
    assert.equal(seen.filter(body => body.action === 'completed').at(-1).pageToken, 'next');
    assert.equal(byId['completed-tasks'].children.length, 1);
    assert.equal(byId['completed-more'].hidden, true);
  });

  test(`${page.name}: a failed reopen keeps the task checked in Completed and can be retried`, async () => {
    const seen = [];
    const { byId } = loadPage(page, { pathname: nested, storage, fetchHandler: completedApi(seen, { fail: true }) });
    await tick();
    const doneRow = byId['completed-tasks'].children[0];
    const check = doneRow.find(el => el.getAttribute('aria-label') === '未完了にする');
    await check.fire('click');
    assert.equal(check.textContent, '✓');
    assert.equal(check.disabled, false);
    assert.equal(byId['completed-tasks'].children.length, 1);
    assert.equal(byId['tasks'].children.length, 2);
    assert.match(byId['completed-status'].textContent, /戻せません/);
  });

  test(`${page.name}: detail checkmark uncompletes and returns to the expanded Completed list`, async () => {
    const seen = [];
    const { byId, location } = loadPage(page, { pathname: nested, storage, fetchHandler: completedApi(seen) });
    await tick();
    await byId['completed-tasks'].children[0].find(el => el.className === 'task-main').fire('click');
    await tick();
    assert.equal(location.pathname, root + '/' + finished.id);
    assert.equal(byId['detail-check'].getAttribute('aria-label'), '未完了にする');
    assert.equal(byId['detail-check'].textContent, '✓');
    assert.equal(byId['detail-notes'].value, finished.notes);
    await byId['detail-check'].fire('click');
    await tick();
    assert.equal(location.pathname, nested);
    assert.equal(byId['completed-panel'].hidden, false);
    assert.equal(seen.filter(body => body.action === 'reopen').length, 1);
    assert.ok(byId['tasks'].children.some(el => el.textContent.includes(finished.title)));
  });
}

for (const page of pages) {
  const storage = { [page.sessionKey]: storedSession('list-create-session') };
  const root = page.base + 'My%20Tasks';
  const newListUrl = root + '/-/new-list';
  const chooseCreate = async ({ byId }) => {
    await byId['list-button'].fire('click');
    await byId['lists-panel'].find(el => el.classList.contains('list-new-action')).fire('click');
  };

  test(`${page.name}: create a list from the picker, then open the returned list directly`, async () => {
    const seen = [];
    const title = '仕事 / QA';
    const created = { id: 'list-new', title };
    let hasCreated = false;
    const env = loadPage(page, { pathname: root, storage, fetchHandler: defaultHandler(body => {
      seen.push(body);
      if (body.action === 'create_list') {
        hasCreated = true;
        return apiOk({ ok: true, list: created });
      }
      return apiOk({ ok: true, listId: '@default', lists: hasCreated ? [...sampleLists, created] : sampleLists, tasks: [] });
    }) });
    await tick();
    await chooseCreate(env);
    assert.equal(env.location.pathname, newListUrl);
    assert.equal(env.byId['list-create'].hidden, false);
    assert.equal(env.byId['app'].hidden, true);
    assert.equal(env.byId['list-create-submit'].disabled, true);
    env.byId['list-create-name'].value = '  ' + title + '  ';
    await env.byId['list-create-name'].fire('input');
    assert.equal(env.byId['list-create-submit'].disabled, false);
    await env.byId['list-create-form'].fire('submit');
    assert.deepEqual(seen.filter(b => b.action === 'create_list'), [{ token: 'list-create-session', action: 'create_list', title }]);
    assert.equal(seen.at(-1).listId, created.id);
    assert.equal(env.location.pathname, page.base + encodeURIComponent(title));
    assert.equal(env.byId['list-title'].textContent, title);
    assert.equal(env.byId['list-create'].hidden, true);
    assert.equal(env.byId['empty'].hidden, false);
  });

  test(`${page.name}: direct create URL and cancel return to the originating list without a write`, async () => {
    const seen = [];
    const parent = page.base + encodeURIComponent('買い物');
    const env = loadPage(page, { pathname: parent + '/-/new-list', storage, fetchHandler: defaultHandler(body => {
      seen.push(body);
      return apiOk({ ok: true, listId: body.listId, lists: sampleLists, tasks: [] });
    }) });
    await tick();
    assert.equal(env.byId['list-create'].hidden, false);
    await env.byId['list-create-back'].fire('click');
    assert.equal(env.location.pathname, parent);
    assert.equal(env.byId['list-title'].textContent, '買い物');
    assert.equal(seen.some(body => body.action === 'create_list'), false);
  });

  test(`${page.name}: duplicate titles open the exact new list by ID and ignore repeated submits`, async () => {
    const seen = [];
    let resolveCreate;
    const pending = new Promise(resolve => { resolveCreate = resolve; });
    const created = { id: 'duplicate-new', title: 'My Tasks' };
    let createdNow = false;
    const env = loadPage(page, { pathname: newListUrl, storage, fetchHandler: defaultHandler(body => {
      seen.push(body);
      if (body.action === 'create_list') return pending;
      return apiOk({ ok: true, listId: body.listId, lists: createdNow ? [...sampleLists, created] : sampleLists, tasks: [] });
    }) });
    await tick();
    env.byId['list-create-name'].value = created.title;
    const first = env.byId['list-create-form'].fire('submit');
    assert.equal(env.byId['list-create-submit'].disabled, true);
    await env.byId['list-create-form'].fire('submit');
    assert.equal(seen.filter(body => body.action === 'create_list').length, 1);
    createdNow = true;
    resolveCreate(apiOk({ ok: true, list: created }));
    await first;
    assert.equal(env.location.pathname, page.base + 'l/' + created.id);
    assert.equal(seen.at(-1).listId, created.id);
  });

  test(`${page.name}: blank/long drafts do not write; an uncertain request keeps the name for review`, async () => {
    const seen = [];
    const env = loadPage(page, { pathname: newListUrl, storage, fetchHandler: defaultHandler(body => {
      seen.push(body);
      if (body.action === 'create_list') return apiOk({ ok: false, error: 'temporary' });
      return apiOk({ ok: true, listId: body.listId, lists: sampleLists, tasks: [] });
    }) });
    await tick();
    for (const bad of ['　 ', 'a'.repeat(1025)]) {
      env.byId['list-create-name'].value = bad;
      await env.byId['list-create-form'].fire('submit');
    }
    assert.equal(seen.filter(body => body.action === 'create_list').length, 0);
    env.byId['list-create-name'].value = '保存したい名前';
    await env.byId['list-create-form'].fire('submit');
    assert.equal(env.byId['list-create-name'].value, '保存したい名前');
    assert.equal(env.location.pathname, newListUrl);
    assert.match(env.byId['list-create-status'].textContent, /リスト一覧を確認/);
    assert.equal(env.byId['list-create-submit'].disabled, false);
  });
}

for (const page of pages) {
  const root = page.base + 'My%20Tasks';
  const deep = root + '/t1';
  const token = 'd'.repeat(64);
  const storage = { [page.sessionKey]: storedSession('sess-share-ui') };
  const fakeApi = seen => defaultHandler(body => {
    seen.push(body);
    return apiOk(body.action === 'issue_share_link' ? { ok: true, token, expiresAt: futureExpiry() }
      : { ok: true, listId: '@default', lists: sampleLists, tasks: sampleTasks });
  });

  test(`${page.name}: copy page address without credentials or issuing a magic link`, async () => {
    const copied = [], seen = [];
    const env = loadPage(page, { pathname: root, storage, clipboard: { writeText: async value => copied.push(value) },
      fetchHandler: fakeApi(seen) });
    await tick();
    env.applyLocation(root + '?v=123#not-for-copy');
    await env.byId['list-copy-link'].fire('click');
    await env.byId['tasks'].children[0].find(el => el.className === 'task-main').fire('click');
    env.applyLocation(deep + '?v=456#not-for-copy');
    await env.byId['detail-copy-link'].fire('click');
    assert.deepEqual(copied, [env.location.origin + root, env.location.origin + deep]);
    assert.equal(seen.some(body => body.action === 'issue_share_link'), false);
    assert.equal(env.byId['toast'].textContent, 'URLをコピーしました');
  });

  test(`${page.name}: copy only the issued link, without automatically issuing or reissuing`, async () => {
    const copied = [], seen = [];
    const env = loadPage(page, { pathname: deep, storage, clipboard: { writeText: async value => copied.push(value) },
      fetchHandler: fakeApi(seen) });
    await tick();
    await env.byId['detail-share'].fire('click');
    assert.equal(env.byId['share-issued'].hidden, true);
    await env.byId['share-copy'].fire('click');
    assert.deepEqual(copied, []);
    await env.byId['share-issue'].fire('click');
    assert.equal(env.byId['share-issued'].hidden, false);
    assert.match(env.byId['share-expiry'].textContent, /有効期限/);
    await env.byId['share-copy'].fire('click');
    assert.deepEqual(copied, [env.location.origin + deep + '#share=' + token]);
    assert.equal(seen.filter(body => body.action === 'issue_share_link').length, 1);
    await env.byId['share-close'].fire('click');
    assert.equal(env.byId['share-issued'].hidden, true);
    assert.equal(env.byId['share-url'].value, '');
  });

  test(`${page.name}: unsupported clipboard selects the issued URL and reports a copy failure`, async () => {
    const seen = [];
    let attempts = 0;
    const env = loadPage(page, { pathname: root, storage, clipboard: { writeText: async () => { throw Error('blocked'); } },
      execCommand: command => { assert.equal(command, 'copy'); attempts++; return false; }, fetchHandler: fakeApi(seen) });
    await tick();
    await env.byId['share-open'].fire('click');
    await env.byId['share-issue'].fire('click');
    await env.byId['share-copy'].fire('click');
    assert.equal(attempts, 1);
    assert.equal(env.byId['share-url'].selected, true);
    assert.match(env.byId['share-status'].textContent, /長押し/);
  });
}

for (const page of pages) {
  const task = (id, parent = null, position = null, status = 'needsAction') => ({
    id, title: id, parent, position, status,
  });
  const options = api => ({
    storage: { [page.sessionKey]: storedSession('sess-1') },
    fetchHandler: defaultHandler(api),
  });
  const list = tasks => apiOk({ ok: true, supportsSubtasks: true, lists: sampleLists, tasks });
  const titleOf = row => row.find(el => el.className === 'task-title').textContent;
  const open = row => row.find(el => el.className === 'task-main').fire('click');

  test(`${page.name}: groups 12 children under their parent and sorts siblings by position`, async () => {
    const items = Array.from({ length: 12 }, (_, i) =>
      task('child-' + (12 - i), 'parent', String(12 - i).padStart(2, '0')));
    items.push(task('orphan', 'missing', '04'), task('parent', null, '02'), task('other', null, '03'));
    const { byId } = loadPage(page, options(() => list(items)));
    await tick();
    const rows = byId.tasks.children;
    assert.deepEqual(rows.map(titleOf), [
      'parent', ...Array.from({ length: 12 }, (_, i) => 'child-' + (i + 1)), 'other', 'orphan',
    ]);
    assert.ok(rows.slice(1, 13).every(row => row.classList.contains('subtask')));
    assert.equal(rows.at(-1).classList.contains('subtask'), false);
    await open(rows[1]);
    assert.equal(byId['detail-parent'].textContent, 'parent');
    assert.match(byId['detail-parent'].children[0].getAttribute('href'), /\/parent$/);
    assert.equal(byId['detail-subtask-form'].hidden, true);
  });

  test(`${page.name}: adds, moves, and promotes a subtask without changing its detail URL`, async () => {
    const calls = [];
    let items = [task('parent', null, '01'), task('other', null, '02')];
    const { byId, location } = loadPage(page, options(body => {
      calls.push(body);
      if (body.action === 'add') items.push(task(body.title, body.parent, '01'));
      if (body.action === 'move') items = items.map(item => item.id === body.taskId ? { ...item, parent: body.parent } : item);
      return list(items);
    }));
    await tick();
    await open(byId.tasks.children[0]);
    assert.equal(byId['detail-subtask-form'].hidden, false);
    byId['detail-subtask-title'].value = 'new-child';
    await byId['detail-subtask-form'].fire('submit');
    assert.equal(calls.find(body => body.action === 'add').parent, 'parent');
    assert.equal(byId['detail-subtask-children'].textContent, 'new-child');
    await byId['detail-subtask-children'].children[0].children[0].fire('click');
    const childUrl = location.pathname;
    const select = byId['detail-move-parent'];
    select.value = 'other';
    await select.fire('change');
    await byId['detail-move-form'].fire('submit');
    assert.equal(byId['detail-parent'].textContent, 'other');
    assert.equal(location.pathname, childUrl);
    select.value = '';
    await select.fire('change');
    await byId['detail-move-form'].fire('submit');
    assert.equal(byId['detail-parent-row'].hidden, true);
    assert.equal(location.pathname, childUrl);
    assert.deepEqual(calls.filter(b => b.action === 'move').map(b => [b.taskId, b.parent]), [
      ['new-child', 'other'], ['new-child', null],
    ]);
  });

  test(`${page.name}: reads completed parent by ID and keeps recovered children visible`, async () => {
    const calls = [];
    const child = task('child', 'done-parent');
    const { byId } = loadPage(page, {
      ...options(body => {
        calls.push(body);
        if (body.action === 'get') return apiOk({ ok: true, task: task('done-parent', null, null, 'completed') });
        return list([child]);
      }),
      pathname: page.base + 'My%20Tasks/child',
    });
    await tick();
    assert.equal(byId.tasks.children[0].classList.contains('subtask'), false);
    assert.equal(byId['detail-parent'].textContent, 'done-parent');
    assert.deepEqual(calls.filter(b => b.action === 'get').map(b => b.taskId), ['done-parent']);
  });

  test(`${page.name}: refreshes related tasks after completing the parent`, async () => {
    let items = [task('parent'), task('child', 'parent')];
    const { byId } = loadPage(page, options(body => {
      if (body.action === 'complete') items = items.filter(t => t.id !== body.taskId);
      return list(items);
    }));
    await tick();
    await byId.tasks.children[0].find(el => el.className === 'check').fire('click');
    assert.deepEqual(byId.tasks.children.map(titleOf), ['child']);
    assert.equal(byId.tasks.children[0].classList.contains('subtask'), false);
  });

  test(`${page.name}: does not expose writes when the backend lacks subtask support`, async () => {
    const { byId } = loadPage(page, options(() =>
      apiOk({ ok: true, lists: sampleLists, tasks: [task('parent'), task('other')] })));
    await tick();
    await open(byId.tasks.children[0]);
    assert.equal(byId['detail-subtask-form'].hidden, true);
    assert.equal(byId['detail-move-form'].hidden, true);
  });
}

for (const page of pages) {
  test(`${page.name}: a completed child remains visible until its parent arrives on a later page`, async () => {
    const child = { id: 'child', title: 'Child', status: 'completed', parent: 'parent', position: '02' };
    const parent = { id: 'parent', title: 'Parent', status: 'completed', position: '01' };
    const { byId } = loadPage(page, {
      pathname: page.base + 'My%20Tasks/-/completed',
      storage: { [page.sessionKey]: storedSession('sess-1') },
      fetchHandler: defaultHandler(body => {
        if (body.action !== 'completed') return apiOk({ ok: true, lists: sampleLists, tasks: [] });
        return apiOk(body.pageToken ? { ok: true, tasks: [parent] }
          : { ok: true, tasks: [child], nextPageToken: 'later' });
      }),
    });
    await tick();
    const rows = byId['completed-tasks'];
    assert.equal(rows.children.length, 1);
    assert.equal(rows.children[0].classList.contains('subtask'), false);
    await byId['completed-more'].fire('click');
    assert.deepEqual(rows.children.map(r => r.find(e => e.className === 'task-title').textContent), ['Parent', 'Child']);
    assert.equal(rows.children[1].classList.contains('subtask'), true);
  });
}

// WebMCP: tools for AI agents in the browser.
function fakeModelContext() {
  return {
    tools: [],
    options: [],
    registerTool(tool, options) { this.tools.push(tool); this.options.push(options); },
  };
}
function loadWebMcpHelper(page) {
  const html = readFileSync(page.file, 'utf8');
  const source = html.match(/\/\/ webmcp:helper:start([\s\S]*?)\/\/ webmcp:helper:end/)[1];
  const warnings = [];
  const context = createContext({ AbortController, console: { warn: (...args) => warnings.push(args) } });
  const helper = runInContext(`${source}\n;({ getModelContext, registerWebMcpTools })`, context);
  return { ...helper, warnings };
}
// Results come from the page's vm realm; compare them as plain JSON.
const plain = value => JSON.parse(JSON.stringify(value));
const toolNames = ['list_task_lists', 'list_tasks', 'get_task', 'list_completed_tasks'];
const writeToolNames = ['add_task', 'update_task', 'complete_task', 'reopen_task', 'delete_task', 'create_list'];
const writeActions = ['add', 'update', 'complete', 'reopen', 'delete', 'create_list', 'move'];

for (const page of pages) {
  test(`${page.name}: WebMCP helper does nothing when the browser has no modelContext`, () => {
    const { getModelContext, registerWebMcpTools } = loadWebMcpHelper(page);
    assert.equal(getModelContext({ document: {}, navigator: {} }), null);
    assert.equal(getModelContext({ document: { modelContext: {} } }), null);
    assert.equal(registerWebMcpTools([{ name: 'x' }], { scope: { document: {}, navigator: {} } }), null);
  });

  test(`${page.name}: WebMCP helper prefers document.modelContext, then navigator`, () => {
    const { getModelContext } = loadWebMcpHelper(page);
    const fromDocument = fakeModelContext();
    const fromNavigator = fakeModelContext();
    assert.equal(getModelContext({ document: { modelContext: fromDocument }, navigator: { modelContext: fromNavigator } }), fromDocument);
    assert.equal(getModelContext({ document: {}, navigator: { modelContext: fromNavigator } }), fromNavigator);
  });

  test(`${page.name}: WebMCP helper registers every tool and unregisters through abort`, () => {
    const { registerWebMcpTools, warnings } = loadWebMcpHelper(page);
    const mc = fakeModelContext();
    const outer = new AbortController();
    const failing = { name: 'bad' };
    mc.registerTool = function (tool, options) {
      if (tool === failing) throw new Error('nope');
      this.tools.push(tool); this.options.push(options);
    };
    const controller = registerWebMcpTools([{ name: 'a' }, failing, { name: 'b' }], { scope: { document: { modelContext: mc } }, signal: outer.signal });
    assert.deepEqual(mc.tools.map(t => t.name), ['a', 'b']);
    assert.equal(warnings.length, 1);
    assert.equal(mc.options[0].signal.aborted, false);
    outer.abort();
    assert.equal(controller.signal.aborted, true);
    assert.equal(mc.options[1].signal.aborted, true);
    const already = new AbortController();
    already.abort();
    const mc2 = fakeModelContext();
    assert.equal(registerWebMcpTools([{ name: 'c' }], { scope: { navigator: { modelContext: mc2 } }, signal: already.signal }).signal.aborted, true);
  });

  test(`${page.name}: WebMCP helper logs a rejected async registration`, async () => {
    const { registerWebMcpTools, warnings } = loadWebMcpHelper(page);
    const mc = { registerTool: () => Promise.reject(new Error('later')) };
    registerWebMcpTools([{ name: 'a' }], { scope: { document: { modelContext: mc } } });
    await tick();
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][1], 'a');
  });

  test(`${page.name}: the page registers read and write WebMCP tools on startup`, async () => {
    const mc = fakeModelContext();
    loadPage(page, { modelContext: mc, fetchHandler: defaultHandler(async () => apiOk({ ok: true, lists: [], tasks: [] })) });
    assert.deepEqual(mc.tools.map(t => t.name), [...toolNames, ...writeToolNames]);
    for (const tool of mc.tools) {
      assert.equal(tool.annotations.readOnlyHint, toolNames.includes(tool.name));
      assert.equal(tool.annotations.destructiveHint === true, tool.name === 'delete_task');
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(typeof tool.description, 'string');
    }
    const fromNavigator = fakeModelContext();
    loadPage(page, { navigatorModelContext: fromNavigator, fetchHandler: defaultHandler(async () => apiOk({ ok: true })) });
    assert.equal(fromNavigator.tools.length, toolNames.length + writeToolNames.length);
  });

  test(`${page.name}: WebMCP tools return an error when not signed in`, async () => {
    const mc = fakeModelContext();
    const { fetchCalls } = loadPage(page, { modelContext: mc, fetchHandler: defaultHandler(async () => apiOk({ ok: true })) });
    for (const tool of mc.tools) {
      const result = await tool.execute({ task_id: 't1', title: 'x', notes: 'y' });
      assert.match(result.error, /Not signed in/);
    }
    assert.equal(fetchCalls.filter(c => c.url.includes('script.google.com')).length, 0);
  });

  test(`${page.name}: WebMCP tools read lists, tasks, one task and completed tasks without writing`, async () => {
    const mc = fakeModelContext();
    const seen = [];
    const longNotes = 'x'.repeat(1500);
    const api = async body => {
      seen.push(body);
      assert.equal(body.token, 'sess-1');
      if (body.action === 'list') {
        return apiOk({
          ok: true, listId: 'real-default', lists: [{ id: 'real-default', title: 'My Tasks' }, { id: 'list-b', title: '買い物' }],
          tasks: body.listId === 'list-b'
            ? [{ id: 'b1', title: '卵', notes: longNotes, status: 'needsAction', parent: 'b0' }]
            : [...sampleTasks, ...Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, title: `Task ${i}`, status: 'needsAction' }))],
        });
      }
      if (body.action === 'get') {
        return apiOk({ ok: true, task: body.taskId === 't9' ? { id: 't9', title: '古い', status: 'completed', completed: '2026-12-01T00:00:00.000Z' } : null });
      }
      if (body.action === 'completed') {
        return apiOk({ ok: true, tasks: [{ id: 'c1', title: '済', status: 'completed' }, { id: 'c2', title: 'not done', status: 'needsAction' }], nextPageToken: body.pageToken ? '' : 'p2' });
      }
      throw new Error('unexpected action ' + body.action);
    };
    loadPage(page, { modelContext: mc, storage: { [page.sessionKey]: storedSession('sess-1') }, fetchHandler: defaultHandler(api) });
    await tick();
    const tool = name => mc.tools.find(t => t.name === name);

    const lists = plain(await tool('list_task_lists').execute({}));
    assert.equal(lists.default_list_id, 'real-default');
    assert.deepEqual(lists.lists, [
      { id: 'real-default', title: 'My Tasks', is_default: true },
      { id: 'list-b', title: '買い物', is_default: false },
    ]);

    const all = plain(await tool('list_tasks').execute({}));
    assert.equal(all.list_id, 'real-default');
    assert.equal(all.list_title, 'My Tasks');
    assert.equal(all.total, 32);
    assert.equal(all.tasks.length, 20);
    assert.deepEqual(all.tasks[0], { id: 't1', title: '牛乳を買う', status: 'needsAction', notes: 'メモ1\n2行目', due: '2026-12-06T00:00:00.000Z' });
    assert.equal((await tool('list_tasks').execute({ limit: 500 })).tasks.length, 32);
    assert.equal((await tool('list_tasks').execute({ limit: 3 })).tasks.length, 3);
    const filtered = await tool('list_tasks').execute({ query: 'メモ1' });
    assert.deepEqual(filtered.tasks.map(t => t.id), ['t1']);
    const other = await tool('list_tasks').execute({ list_id: 'list-b' });
    assert.equal(other.list_title, '買い物');
    assert.equal(other.tasks[0].parent_id, 'b0');
    assert.equal(other.tasks[0].notes.length, 1001);

    const one = plain(await tool('get_task').execute({ task_id: 't9' }));
    assert.deepEqual(one.task, { id: 't9', title: '古い', status: 'completed', completed: '2026-12-01T00:00:00.000Z' });
    assert.match((await tool('get_task').execute({ task_id: 'missing' })).error, /not found/);
    assert.match((await tool('get_task').execute({})).error, /task_id/);

    const done = plain(await tool('list_completed_tasks').execute({ list_id: 'list-b' }));
    assert.deepEqual(done, { tasks: [{ id: 'c1', title: '済', status: 'completed' }], next_page_token: 'p2' });
    const more = await tool('list_completed_tasks').execute({ page_token: 'p2' });
    assert.equal(more.next_page_token, null);

    const writes = seen.filter(b => !['list', 'get', 'completed'].includes(b.action));
    assert.deepEqual(writes, []);
    assert.ok(seen.some(b => b.action === 'completed' && b.listId === 'list-b'));
    assert.ok(seen.some(b => b.action === 'completed' && b.pageToken === 'p2'));
  });

  test(`${page.name}: WebMCP tools report expired sessions and failures as errors`, async () => {
    const mc = fakeModelContext();
    let mode = 'ok';
    const api = async () => {
      if (mode === 'unauthorized') return apiOk({ ok: false, error: 'unauthorized' });
      if (mode === 'broken') return apiOk({ ok: false, error: 'boom' });
      return apiOk({ ok: true, lists: sampleLists, tasks: [] });
    };
    loadPage(page, { modelContext: mc, storage: { [page.sessionKey]: storedSession('sess-1') }, fetchHandler: defaultHandler(api) });
    await tick();
    const input = { task_id: 't1', title: 'x' };
    mode = 'unauthorized';
    for (const tool of mc.tools) assert.match((await tool.execute(input)).error, /expired/);
    mode = 'broken';
    for (const tool of mc.tools) assert.match((await tool.execute(input)).error, /boom/);
  });

  test(`${page.name}: WebMCP write tools add, update, complete, reopen and delete tasks and create lists`, async () => {
    const mc = fakeModelContext();
    const seen = [];
    const api = async body => {
      seen.push(body);
      assert.equal(body.token, 'sess-1');
      if (body.action === 'add') return apiOk({ ok: true, task: { id: 'new-1' } });
      if (body.action === 'create_list') return apiOk({ ok: true, list: { id: 'list-c', title: '旅行' } });
      return apiOk({ ok: true, listId: '@default', lists: sampleLists, tasks: sampleTasks });
    };
    loadPage(page, { modelContext: mc, storage: { [page.sessionKey]: storedSession('sess-1') }, fetchHandler: defaultHandler(api) });
    await tick();
    const tool = name => mc.tools.find(t => t.name === name);
    const writes = () => seen.filter(b => writeActions.includes(b.action)).map(({ token, ...rest }) => rest);

    seen.length = 0;
    const added = plain(await tool('add_task').execute({ title: ' 牛乳 ', notes: ' 2本 ', due: '2026-12-31', list_id: 'list-b', parent_id: 'p1' }));
    assert.deepEqual(added, { ok: true, task: { id: 'new-1', title: '牛乳', notes: '2本', parent_id: 'p1', due: '2026-12-31T00:00:00.000Z' }, list_id: 'list-b' });
    assert.deepEqual(writes(), [
      { action: 'add', title: '牛乳', notes: '2本', listId: 'list-b', parent: 'p1' },
      { action: 'update', taskId: 'new-1', listId: 'list-b', due: '2026-12-31T00:00:00.000Z' },
    ]);

    seen.length = 0;
    const plainAdd = plain(await tool('add_task').execute({ title: 'Duetが作業中' }));
    assert.deepEqual(plainAdd, { ok: true, task: { id: 'new-1', title: 'Duetが作業中' }, list_id: '@default' });
    assert.deepEqual(writes(), [{ action: 'add', title: 'Duetが作業中', listId: '@default' }]);

    seen.length = 0;
    assert.match((await tool('add_task').execute({ title: '  ' })).error, /title/);
    assert.match((await tool('add_task').execute({ title: 'x', due: '12/31' })).error, /due/);
    assert.match((await tool('add_task').execute({ title: 'x', due: '2026-02-30' })).error, /due/);
    assert.match((await tool('update_task').execute({ task_id: 't1', title: ' ' })).error, /empty/);
    assert.match((await tool('update_task').execute({ task_id: 't1' })).error, /at least one/);
    assert.match((await tool('update_task').execute({ title: 'x' })).error, /task_id/);
    for (const name of ['complete_task', 'reopen_task', 'delete_task']) {
      assert.match((await tool(name).execute({})).error, /task_id/);
    }
    assert.match((await tool('create_list').execute({ title: '' })).error, /title/);
    assert.deepEqual(writes(), []);

    const updated = plain(await tool('update_task').execute({ task_id: 't1', title: '新しい題', notes: '', due: '' }));
    assert.deepEqual(updated, { ok: true, updated: 't1', list_id: '@default', changed: ['title', 'notes', 'due'] });
    assert.deepEqual(plain(await tool('complete_task').execute({ task_id: 't2' })), { ok: true, completed: 't2', list_id: '@default' });
    assert.deepEqual(plain(await tool('reopen_task').execute({ task_id: 't9', list_id: 'list-b' })), { ok: true, reopened: 't9', list_id: 'list-b' });
    assert.deepEqual(plain(await tool('delete_task').execute({ task_id: 't2' })), { ok: true, deleted: 't2', list_id: '@default' });
    assert.deepEqual(plain(await tool('create_list').execute({ title: ' 旅行 ' })), { ok: true, list: { id: 'list-c', title: '旅行' } });
    assert.deepEqual(writes(), [
      { action: 'update', taskId: 't1', listId: '@default', title: '新しい題', notes: '', due: '' },
      { action: 'complete', taskId: 't2', listId: '@default' },
      { action: 'reopen', taskId: 't9', listId: 'list-b' },
      { action: 'delete', taskId: 't2', listId: '@default' },
      { action: 'create_list', title: '旅行' },
    ]);
    // The open list is reloaded so the screen shows the change.
    await tick();
    assert.ok(seen.some(b => b.action === 'list'));
  });

  test(`${page.name}: WebMCP write tools only write with the session saved on this device`, async () => {
    const mc = fakeModelContext();
    const seen = [];
    let switchAfterAdd = false;
    let env;
    const api = async body => {
      seen.push(body);
      if (body.action === 'add') {
        if (switchAfterAdd) env.store.set(page.sessionKey, storedSession('someone-else'));
        return apiOk({ ok: true, task: { id: 'new-1' } });
      }
      return apiOk({ ok: true, listId: '@default', lists: sampleLists, tasks: [] });
    };
    env = loadPage(page, { modelContext: mc, storage: { [page.sessionKey]: storedSession('sess-1') }, fetchHandler: defaultHandler(api) });
    await tick();
    const tool = name => mc.tools.find(t => t.name === name);
    const writes = () => seen.filter(b => writeActions.includes(b.action));
    const input = { task_id: 't1', title: 'x' };

    // Another session was saved on this device (for example another share link in another tab).
    env.store.set(page.sessionKey, storedSession('sess-2'));
    for (const name of writeToolNames) assert.match((await tool(name).execute(input)).error, /session changed or ended/);
    // The saved session has expired.
    env.store.set(page.sessionKey, JSON.stringify({ sessionToken: 'sess-1', expiresAt: new Date(Date.now() - 1000).toISOString() }));
    for (const name of writeToolNames) assert.match((await tool(name).execute(input)).error, /session changed or ended/);
    // Signed out elsewhere: nothing saved any more.
    env.store.delete(page.sessionKey);
    for (const name of writeToolNames) assert.match((await tool(name).execute(input)).error, /session changed or ended/);
    assert.deepEqual(writes(), []);

    // The session changes while add_task waits: the due date is not written with it.
    env.store.set(page.sessionKey, storedSession('sess-1'));
    switchAfterAdd = true;
    const result = plain(await tool('add_task').execute({ title: 'x', due: '2026-12-31' }));
    assert.equal(result.ok, true);
    assert.match(result.warning, /session changed/);
    assert.deepEqual(writes().map(b => [b.action, b.token]), [['add', 'sess-1']]);
  });
}
