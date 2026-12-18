/* Local-only browser backend for 咔哒账本.
   It exposes the small slice of window.AiPhone.db the ledger uses and mirrors the
   phone host semantics: newest first, limit <= 500, stable business ids, and
   createdAt/updatedAt owned by the backend. Nothing leaves this origin. */
(function () {
  "use strict";
  const KEY = (window.KadaTheme && window.KadaTheme.STORAGE_KEY) || "kada-ledger-web-v1";
  const VERSION = 1;
  let persistent = true;
  let collections = {};
  let mirror = { theme: null };

  function clone(value) {
    if (value === undefined) return undefined;
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function cleanCollection(name, list) {
    if (!/^[a-z][a-z0-9_]*$/i.test(name) || !Array.isArray(list)) return [];
    return list.filter(row => row && typeof row === "object" && !Array.isArray(row)).map(row => clone(row));
  }

  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === VERSION && parsed.collections && typeof parsed.collections === "object") {
        Object.keys(parsed.collections).forEach(name => {
          collections[name] = cleanCollection(name, parsed.collections[name]);
        });
        if (parsed.meta && parsed.meta.theme) mirror = { theme: clone(parsed.meta.theme) };
      }
    }
  } catch (err) {
    persistent = false;
    collections = {};
  }

  function rows(name) {
    if (!collections[name]) collections[name] = [];
    return collections[name];
  }

  function themeMirror() {
    const settings = rows("ledger_meta").find(row => row.id === "settings");
    mirror = { theme: settings && settings.theme ? clone(settings.theme) : null };
  }

  function persist() {
    if (!persistent) return;
    themeMirror();
    try {
      localStorage.setItem(KEY, JSON.stringify({ version: VERSION, meta: mirror, collections }));
    } catch (err) {
      // Quota can happen after a write has already changed memory. Tell the app
      // clearly; the user's recovery route is backup → clear → retry.
      throw new Error("浏览器本机存储已满或不可用，请先导出备份；本次修改可能还没有保存。");
    }
  }

  function recordId(value) {
    const fromData = String(value == null ? "" : value).trim().slice(0, 120);
    return fromData || "rec_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function nowIso() { return new Date().toISOString(); }

  function create(name, data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("无效的记录");
    const list = rows(name);
    const id = recordId(data.id);
    if (list.some(row => row.id === id)) throw new Error("记录编号重复，请刷新页面再试。");
    const now = nowIso();
    const row = Object.assign(clone(data), { id, createdAt: now, updatedAt: now });
    list.unshift(row);
    persist();
    return clone(row);
  }

  function update(name, id, patch) {
    const list = rows(name);
    const at = list.findIndex(row => row.id === String(id));
    if (at < 0) return null;
    const next = Object.assign(clone(list[at]), patch && typeof patch === "object" ? clone(patch) : {}, { id: list[at].id, updatedAt: nowIso() });
    list[at] = next;
    persist();
    return clone(next);
  }

  function remove(name, id) {
    const list = rows(name);
    const at = list.findIndex(row => row.id === String(id));
    if (at < 0) return true;
    list.splice(at, 1);
    persist();
    return true;
  }

  const db = {
    async list(name, query) {
      const wanted = query && Number.isFinite(Number(query.limit)) ? Math.trunc(Number(query.limit)) : 100;
      const limit = Math.max(1, Math.min(500, wanted));
      return clone(rows(name).slice(0, limit));
    },
    async get(name, id) {
      const row = rows(name).find(item => item.id === String(id));
      return row ? clone(row) : null;
    },
    async create(name, data) { return create(name, data); },
    async update(name, id, patch) { return update(name, id, patch); },
    async delete(name, id) { return remove(name, id); }
  };

  window.AiPhone = { db, platform: "web" };
  window.KadaWebStore = {
    key: KEY,
    db,
    readOnly: false,
    persistent: function () { return persistent; },
    themeCache: function () { return mirror.theme ? clone(mirror.theme) : null; },
    raw: function () { return clone(collections); },
    resetForTests: function () { collections = {}; mirror = { theme: null }; try { localStorage.removeItem(KEY); } catch (err) {} }
  };
})();