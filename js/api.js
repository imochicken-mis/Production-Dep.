// Thin wrapper around the Google Apps Script Web App (QA System backend).

// ===================================================================
// In-memory cache
// ===================================================================
const _sheetCache = {};
const CACHE_TTL_MS = 60 * 1000;   // 60 තත්පර

// ===================================================================
// Request queue — Apps Script එකට එකවර 3කට වඩා යවන්නේ නැහැ
// ===================================================================
const _requestQueue = {
  active: 0,
  maxConcurrent: 3,
  waiting: [],
  async run(fn) {
    if (this.active >= this.maxConcurrent) {
      await new Promise(resolve => this.waiting.push(resolve));
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.waiting.shift();
      if (next) next();
    }
  },
};

const Api = {
  // =================================================================
  // list() — GET වලින් load කරනවා
  // =================================================================
  async list(sheet, opts = {}) {
    const isLegacyRetries = typeof opts === "number";
    const retries = isLegacyRetries ? opts : (opts.retries ?? 2);
    const force   = isLegacyRetries ? false : (opts.force === true);

    const now = Date.now();
    const cached = _sheetCache[sheet];
    if (!force && cached && (now - cached.timestamp) < CACHE_TTL_MS) {
      return cached.rows;
    }

    return await _requestQueue.run(async () => {
      const cachedNow = _sheetCache[sheet];
      if (!force && cachedNow && (Date.now() - cachedNow.timestamp) < CACHE_TTL_MS) {
        return cachedNow.rows;
      }

      const url = `${API_URL}?sheet=${encodeURIComponent(sheet)}&action=list`;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await fetch(url, { method: "GET" });
          if (!res.ok) throw new Error(`API error (${res.status})`);
          const data = await res.json();
          if (data.error) throw new Error(data.error);

          _sheetCache[sheet] = { rows: data, timestamp: Date.now() };
          return data;
        } catch (err) {
          if (attempt === retries) throw err;
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
    });
  },

  clearCache(sheet) {
    if (sheet) delete _sheetCache[sheet];
    else Object.keys(_sheetCache).forEach(k => delete _sheetCache[k]);
  },

  async _post(payload, retries = 0) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(API_URL, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload),
          redirect: "follow",
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`API error (${res.status})`);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        return data;
      } catch (err) {
        if (attempt === retries) throw err;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
  },

  login(username, password) {
    return this._post({ sheet: "Users", action: "login", data: { username, password } });
  },

  forgotPassword(username) {
    return this._post({ sheet: "Users", action: "forgotPassword", data: { username } });
  },

  resetPassword(username, code, newPassword) {
    return this._post({ sheet: "Users", action: "resetPassword", data: { username, code, newPassword } });
  },

  // 🆕 Append rows to a sheet
  append(sheetName, rows) {
    return this._post({
      action: "append",
      sheet: sheetName,
      rows: rows,
    }, 2);
  },

  // 🆕 Update a single row
  update(sheetName, rowIndex, data) {
    return this._post({
      action: "update",
      sheet: sheetName,
      rowIndex: rowIndex,
      data: data,
    }, 2);
  },

  // 🆕 Delete a row
  delete(sheetName, rowIndex) {
    return this._post({
      action: "delete",
      sheet: sheetName,
      rowIndex: rowIndex,
    }, 2);
  },

  // 🆕 Set Active/Inactive on EVERY month row of one KPI in KPI_Status
  setKpiStatus(kpiName, status) {
    return this._post({
      action: "setKpiStatus",
      kpiName: kpiName,
      status: status,
    }, 1);
  },
};

// ===================================================================
// Edit-button lock — every ✏️ (.btn-row-edit) in the Data Entry tables
// loads the entry from Google Sheets before the form opens. Without a
// lock, users click again and again while waiting. This shows a ⏳ on
// the clicked button and ignores further edit clicks until loading ends.
// ===================================================================
(function () {
  let inflight = 0;
  const setApiStatus_ = (txt) => {
    const el = document.getElementById("apiStatus");
    if (el) el.textContent = txt;
  };
  const origList = Api.list.bind(Api);
  Api.list = function (...args) {
    inflight++;
    return origList(...args)
      .then((rows) => { setApiStatus_("connected"); return rows; })
      .catch((err) => { setApiStatus_("not connected"); throw err; })
      .finally(() => { inflight--; });
  };

  let locked = false;

  document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest(".btn-row-edit");
    if (!btn) return;

    if (locked) {                       // already loading → ignore extra clicks
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }

    locked = true;
    const original = btn.innerHTML;
    btn.innerHTML = "⏳";
    btn.style.pointerEvents = "none";
    btn.title = "Loading...";
    document.body.classList.add("edit-loading");   // wait cursor (see style.css)

    const startedAt = Date.now();
    const release = () => {
      locked = false;
      document.body.classList.remove("edit-loading");
      if (btn.isConnected) {
        btn.innerHTML = original;
        btn.style.pointerEvents = "";
        btn.title = "Edit";
      }
    };

    // Handlers run after this capture listener, so wait for their API
    // calls to finish (max 20s safety timeout).
    const poll = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      if ((inflight === 0 && elapsed > 150) || elapsed > 20000) {
        clearInterval(poll);
        release();
      }
    }, 100);
  }, true);   // capture phase: runs before the table's own handlers
})();
