/* Grizzly Edit → 🤖 ИИ-помощник.
   Веб (телефон/ПК): чат идёт напрямую в Groq с ВАШИМ ключом (хранится только на этом устройстве).
     ИИ видит открытый файл и файлы редактора; если редактор открыт из Telegram-бота — ещё и ресурсы сервера
     (через тот же Worker, что и ⇪) и знания GRIZZLY AI (grizzly_ai/knowledge.json).
     Правки ИИ — карточки с diff: «Применить» пишет в редактор, на сервер — только вашей кнопкой ⇪.
   В игре (MTA, окно GRIZZLY AI → «Редактор»): чат идёт в серверный GRIZZLY AI (ключ на сервере, все его знания
     и инструменты, правки — через «Сделать» с бэкапом и откатом). */
(function () {
  "use strict";
  var MTA = typeof window.mta !== "undefined" && window.mta && typeof window.mta.triggerEvent === "function";
  var API = "https://grizzly.kuzea1945.workers.dev";
  var tg = window.Telegram && window.Telegram.WebApp;
  var LS = { key: "gzai-key", model: "gzai-model", url: "gzai-url" };
  var DEFAULT_URL = "https://api.groq.com/openai/v1/chat/completions";
  var DEFAULT_MODEL = "llama-3.3-70b-versatile";
  var MAX_ROUNDS = 10;

  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k) || ""; if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return ""; } }
  function initData() { return window.GZServer ? "mta" : (tg && tg.initData ? tg.initData : ""); }
  function parts(t) { var a = []; for (var i = 0; i < t.length; i += 15000) a.push(t.slice(i, i + 15000)); return a.length ? a : [""]; }
  async function serverCall(req) {
    if (window.GZServer) return window.GZServer.call(req);
    var ac = new AbortController(), timer = setTimeout(function () { ac.abort(); }, 30000);
    try {
      var r = await fetch(API, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ initData: initData(), req: req }), signal: ac.signal });
      var txt = await r.text();
      try { return JSON.parse(txt); } catch (e) { return { ok: false, err: "HTTP " + r.status }; }
    } catch (e) { return { ok: false, err: e.name === "AbortError" ? "сервер не ответил за 30 с" : "нет связи с сервером" }; }
    finally { clearTimeout(timer); }
  }

  // ---------------------------------------------------------------- скрытие паролей/токенов перед отправкой в облако
  var SECRET_WORDS = ["pass", "token", "secret", "apikey", "api_key", "dbconnect", "authorization", "bearer", "webhook"];
  var secrets = [], secretOf = {};
  function redact(text) {
    return String(text || "").split("\n").map(function (line) {
      var low = line.toLowerCase();
      if (!SECRET_WORDS.some(function (w) { return low.indexOf(w) >= 0; })) return line;
      return line.replace(/(["'])((?:(?!\1).){3,}?)\1/g, function (m, q, inner) {
        var ph = secretOf[inner];
        if (!ph) { secrets.push(inner); ph = "__S" + secrets.length + "__"; secretOf[inner] = ph; }
        return q + ph + q;
      });
    }).join("\n");
  }
  function restore(text) {
    var bad = null;
    var out = String(text || "").replace(/__S(\d+)__/g, function (m, n) { var v = secrets[+n - 1]; if (v === undefined) { bad = m; return m; } return v; });
    if (bad) throw new Error("неизвестная заглушка " + bad);
    return out;
  }

  // ---------------------------------------------------------------- интерфейс
  var css = document.createElement("style");
  css.textContent =
    "#gza-back{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9998;display:none;align-items:flex-end;justify-content:center}" +
    "#gza-back.show{display:flex}" +
    "#gza{width:100%;max-width:720px;height:86vh;background:#121416;color:#eee;border-top:2px solid #ff8a00;border-radius:14px 14px 0 0;display:flex;flex-direction:column;font:15px system-ui,sans-serif}" +
    "#gza header{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #24272b}" +
    "#gza header h2{flex:1;margin:0;font-size:17px;color:#ff8a00}" +
    "#gza header button{background:#25282c;color:#eee;border:0;border-radius:8px;padding:8px 10px;font-size:14px}" +
    "#gza-log{flex:1;overflow:auto;padding:12px 14px}" +
    ".gza-m{margin:0 0 10px;white-space:pre-wrap;word-break:break-word;line-height:1.4}" +
    ".gza-m.me{color:#ffb766}.gza-m.me:before{content:'Вы: ';font-weight:700}" +
    ".gza-m.ai:before{content:'ИИ: ';font-weight:700;color:#ff8a00}" +
    ".gza-m.sys{color:#9aa0a6;font-size:13px}" +
    ".gza-card{border:1px solid #ff8a00;border-radius:10px;margin:0 0 12px;overflow:hidden;background:#16181b}" +
    ".gza-card h3{margin:0;padding:8px 10px;font-size:14px;background:#1f1a12;color:#ffb766;word-break:break-all}" +
    ".gza-diff{margin:0;padding:8px 10px;font:12px/1.45 ui-monospace,Consolas,monospace;max-height:260px;overflow:auto;white-space:pre}" +
    ".gza-diff .a{color:#7be08a}.gza-diff .d{color:#ff7b7b}.gza-diff .c{color:#777}" +
    ".gza-card .row{display:flex;gap:8px;padding:8px 10px}.gza-card .row button{flex:1;border:0;border-radius:8px;padding:10px;font-size:14px;background:#25282c;color:#eee}" +
    ".gza-card .row button.go{background:#ff8a00;color:#111;font-weight:700}.gza-card .note{padding:0 10px 8px;font-size:13px}" +
    ".gza-card .note.ok{color:#7be08a}.gza-card .note.err{color:#ff7b7b}.gza-card .note.warn{color:#ffc061}" +
    "#gza-foot{display:flex;gap:8px;padding:10px 14px calc(10px + env(safe-area-inset-bottom));border-top:1px solid #24272b}" +
    "#gza-in{flex:1;min-height:44px;max-height:140px;resize:vertical;background:#0e0f11;color:#eee;border:1px solid #333;border-radius:8px;padding:10px;font:15px system-ui,sans-serif}" +
    "#gza-send{background:#ff8a00;color:#111;border:0;border-radius:8px;padding:0 16px;font-weight:700;font-size:15px}#gza-send:disabled{opacity:.45}" +
    "#gza-setup{padding:14px}#gza-setup input{width:100%;box-sizing:border-box;background:#0e0f11;color:#eee;border:1px solid #333;border-radius:8px;padding:10px;font-size:15px;margin:6px 0 10px}" +
    "#gza-setup button{background:#ff8a00;color:#111;border:0;border-radius:8px;padding:12px;font-weight:700;width:100%}#gza-setup a{color:#ff8a00}" +
    "#btn-ai{background:#25282c;color:#ff8a00;font-weight:700}";
  document.head.appendChild(css);

  var back = document.createElement("div");
  back.id = "gza-back";
  back.innerHTML =
    '<div id="gza"><header><h2>🤖 ИИ-помощник' + (MTA ? " · сервер" : "") + '</h2>' +
    '<button id="gza-new" title="Новый разговор">Новый</button>' + (MTA ? "" : '<button id="gza-key" title="Ключ и модель">⚙</button>') +
    '<button id="gza-close">✕</button></header>' +
    '<div id="gza-setup" style="display:none"></div><div id="gza-log"></div>' +
    '<div id="gza-foot"><textarea id="gza-in" placeholder="Например: «сделай ресурс ежедневной награды как в grizzly_bank» или «найди ошибку в этом файле»"></textarea>' +
    '<button id="gza-send">➤</button></div></div>';
  document.body.appendChild(back);
  var $ = function (id) { return document.getElementById(id); };
  var log = $("gza-log"), input = $("gza-in"), btnSend = $("gza-send"), setup = $("gza-setup");

  function scroll() { log.scrollTop = log.scrollHeight; }
  function msg(role, text) {
    var d = document.createElement("div");
    d.className = "gza-m " + role;
    d.textContent = text;
    log.appendChild(d); scroll();
    return d;
  }
  var busy = false, thinking = null;
  function setBusy(b) {
    busy = b; btnSend.disabled = b;
    if (b && !thinking) thinking = msg("sys", "думаю…");
    if (!b && thinking) { thinking.remove(); thinking = null; }
  }

  // ---------------------------------------------------------------- diff
  function diffLines(oldText, newText) {
    var a = (oldText || "").split("\n"), b = (newText || "").split("\n");
    var p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    var s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    var out = [];
    for (var i = Math.max(0, p - 2); i < p; i++) out.push({ k: "c", t: "  " + (i + 1) + "  " + a[i] });
    var del = a.slice(p, a.length - s), add = b.slice(p, b.length - s);
    del.forEach(function (l, i) { out.push({ k: "d", t: "− " + (p + i + 1) + "  " + l }); });
    add.forEach(function (l, i) { out.push({ k: "a", t: "+ " + (p + i + 1) + "  " + l }); });
    for (var j = b.length - s; j < Math.min(b.length, b.length - s + 2); j++) out.push({ k: "c", t: "  " + (j + 1) + "  " + b[j] });
    return { lines: out, add: add.length, del: del.length };
  }
  function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]; }); }

  function card(title, oldText, newText, onApply) {
    var d = diffLines(oldText, newText);
    var el = document.createElement("div");
    el.className = "gza-card";
    var shown = d.lines.slice(0, 160);
    el.innerHTML = "<h3>" + esc(title) + " · +" + d.add + " −" + d.del + "</h3><pre class='gza-diff'>" +
      shown.map(function (l) { return "<span class='" + l.k + "'>" + esc(l.t) + "</span>"; }).join("\n") +
      (d.lines.length > shown.length ? "\n<span class='c'>…ещё " + (d.lines.length - shown.length) + " строк</span>" : "") +
      "</pre><div class='row'><button class='no'>Отклонить</button><button class='go'>Применить</button></div><div class='note'></div>";
    var note = el.querySelector(".note"), row = el.querySelector(".row");
    el.querySelector(".no").onclick = function () { row.remove(); note.className = "note"; note.textContent = "Отклонено"; };
    el.querySelector(".go").onclick = async function () {
      row.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
      try { var r = await onApply(); row.remove(); note.className = "note ok"; note.textContent = r || "Применено"; }
      catch (e) { note.className = "note err"; note.textContent = "❌ " + (e.message || e); row.querySelectorAll("button").forEach(function (b) { b.disabled = false; }); }
    };
    log.appendChild(el); scroll();
  }

  // ================================================================ ВЕБ: Groq + инструменты в браузере
  var history = [];
  var knowledgeCache = null;
  var proposals = {};

  function jsonOk(o) { return JSON.stringify(o).slice(0, 14000); }
  function numbered(text, from, to) {
    var lines = text.split("\n"), out = [];
    from = Math.max(1, from || 1); to = Math.min(lines.length, to || from + 199, from + 199);
    for (var i = from; i <= to; i++) out.push(i + "| " + lines[i - 1]);
    return { lines_total: lines.length, shown: from + "-" + to, code: out.join("\n") };
  }
  async function readLocal(name) {
    if (!window.GZEdit) throw new Error("редактор ещё не готов");
    var t = await window.GZEdit.read(name);
    if (t === null) throw new Error("нет файла " + name);
    return t;
  }
  async function lintLua(name, text) {
    if (!/\.lua$/i.test(name) || !window.GZEdit || !window.GZEdit.checkLua) return [];
    return await window.GZEdit.checkLua(name, text);
  }

  var S = { type: "string" }, I = { type: "integer" };
  function obj(props, req) { return { type: "object", properties: props || {}, required: req || [] }; }
  var TOOLS = {
    editor_files: { d: "Файлы в редакторе (локальные): имя, размер. Открытый сейчас — отмечен.", p: obj(), run: async function () {
      var list = await window.GZEdit.list(), cur = window.GZEdit.current();
      return list.map(function (f) { return f.name + " (" + f.size + " симв.)" + (cur && cur.name === f.name ? " ← открыт" : ""); });
    } },
    read_editor_file: { d: "Прочитать файл редактора с номерами строк (до 200 строк за раз).", p: obj({ name: S, from: I, to: I }, ["name"]), run: async function (a) {
      return numbered(redact(await readLocal(a.name)), a.from, a.to);
    } },
    propose_file: { d: "Предложить файл целиком (новый или полная замена). Пользователь увидит diff и нажмёт «Применить».", p: obj({ name: S, content: S }, ["name", "content"]), run: async function (a) {
      var content = restore(a.content), old = null;
      try { old = await window.GZEdit.read(a.name); } catch (e) {}
      var warns;
      try { warns = await lintLua(a.name, content); } catch (e) { return { error: "синтаксис: " + e.message + " — исправь и предложи снова" }; }
      card((old === null ? "🆕 " : "✎ ") + a.name, old || "", content, async function () {
        var r = await window.GZEdit.write(a.name, content);
        return "Записано в редактор: " + r.name + " — на сервер отправьте кнопкой ⇪";
      });
      return { ok: true, shown_to_user: true, warnings: warns };
    } },
    propose_edit: { d: "Предложить точечную правку файла редактора: find — точный фрагмент (без номеров строк), встречается один раз.", p: obj({ name: S, find: S, replace: S }, ["name", "find", "replace"]), run: async function (a) {
      var base = await readLocal(a.name), find = restore(a.find), rep = restore(a.replace);
      var i = base.indexOf(find);
      if (!find || i < 0) return { error: "find не найден — перечитай файл и скопируй фрагмент точно" };
      if (base.indexOf(find, i + find.length) >= 0) return { error: "find встречается несколько раз — возьми фрагмент длиннее" };
      var content = base.slice(0, i) + rep + base.slice(i + find.length);
      var warns;
      try { warns = await lintLua(a.name, content); } catch (e) { return { error: "после правки синтаксис: " + e.message + " — исправь" }; }
      card("✎ " + a.name, base, content, async function () {
        var now = await window.GZEdit.read(a.name);
        if (now !== base) throw new Error("файл изменился после предложения — попросите ИИ повторить");
        await window.GZEdit.write(a.name, content);
        return "Применено — на сервер отправьте кнопкой ⇪";
      });
      return { ok: true, shown_to_user: true, warnings: warns };
    } },
    server_resources: { srv: true, d: "Ресурсы MTA-сервера и их состояние.", p: obj(), run: async function () {
      var d = await serverCall({ a: "ed_res" }); if (!d.ok) return { error: d.err || "ошибка" };
      return d.res.map(function (r) { return r.n + (r.s === "running" ? "" : " (" + r.s + ")"); });
    } },
    server_files: { srv: true, d: "Файлы ресурса на сервере.", p: obj({ resource: S }, ["resource"]), run: async function (a) {
      var d = await serverCall({ a: "ed_files", res: a.resource }); if (!d.ok) return { error: d.err || "ошибка" };
      return d.files.map(function (f) { return f.p + (f.t ? " (" + f.t + ")" : ""); });
    } },
    read_server_file: { srv: true, d: "Прочитать файл ресурса с сервера (с номерами строк, до 200 строк за раз).", p: obj({ resource: S, path: S, from: I, to: I }, ["resource", "path"]), run: async function (a) {
      var d = await serverCall({ a: "ed_open", res: a.resource, rel: a.path }); if (!d.ok) return { error: d.err || "ошибка" };
      var text = typeof d.text === "string" ? d.text : (d.text || []).join("");
      return numbered(redact(text), a.from, a.to);
    } },
    copy_server_file_to_editor: { srv: true, d: "Скопировать файл с сервера в редактор (чтобы править его через propose_edit).", p: obj({ resource: S, path: S, name: S }, ["resource", "path"]), run: async function (a) {
      var d = await serverCall({ a: "ed_open", res: a.resource, rel: a.path }); if (!d.ok) return { error: d.err || "ошибка" };
      var text = typeof d.text === "string" ? d.text : (d.text || []).join("");
      var name = a.name || (a.resource + "_" + a.path.split("/").pop());
      var r = await window.GZEdit.write(name, text);
      return { ok: true, editor_name: r.name, lines: text.split("\n").length };
    } },
    server_knowledge: { srv: true, d: "Что GRIZZLY AI выучил о ресурсах сервера: назначение, за что отвечает каждая функция, события, экспорты, БД, стиль. Без resource — краткая карта всех.", p: obj({ resource: S }), run: async function (a) {
      if (!knowledgeCache) {
        var d = await serverCall({ a: "ed_open", res: "grizzly_ai", rel: "knowledge.json" });
        if (!d.ok) return { error: "знаний нет — в игре в окне GRIZZLY AI напишите «изучи сервер»" };
        try { knowledgeCache = JSON.parse(typeof d.text === "string" ? d.text : (d.text || []).join("")); } catch (e) { return { error: "knowledge.json не читается" }; }
      }
      if (a.resource) return knowledgeCache[a.resource] || { error: "о ресурсе " + a.resource + " знаний нет" };
      return Object.keys(knowledgeCache).sort().map(function (k) { return k + ": " + String(knowledgeCache[k].summary || "").slice(0, 160); });
    } },
  };

  function specs() {
    var srv = !!initData();
    return Object.keys(TOOLS).filter(function (k) { return srv || !TOOLS[k].srv; }).map(function (k) {
      return { type: "function", "function": { name: k, description: TOOLS[k].d, parameters: TOOLS[k].p } };
    });
  }
  async function systemPrompt() {
    var cur = window.GZEdit && window.GZEdit.current();
    return "Ты — ИИ-помощник разработчика MTA:SA-сервера GRIZZLY (Hard RP) внутри редактора Grizzly Edit. Отвечай по-русски, кратко. " +
      "Пишешь Lua 5.1 для MTA:SA: серверный код — server.lua, клиентский — client.lua, meta.xml с <script type=\"server|client\">. " +
      "Не доверяй данным от клиента: в серверных событиях проверяй client. " +
      (initData() ? "Есть доступ к серверу: сначала server_knowledge (карта ресурсов), затем read_server_file похожих ресурсов — пиши в ТОМ ЖЕ стиле " +
        "(их экспорты, БД, события). Чтобы править серверный файл — copy_server_file_to_editor, потом propose_edit. " :
        "Доступа к серверу сейчас нет (редактор открыт не из бота) — работай с файлами редактора. ") +
      "Код меняй только через propose_file / propose_edit: пользователь увидит diff и сам нажмёт «Применить»; на сервер он отправит кнопкой ⇪. " +
      "Строки __S1__ — скрытые пароли/токены, оставляй как есть. " +
      (cur ? "Сейчас открыт файл: " + cur.name + "." : "Файл сейчас не открыт.");
  }

  function compact() {
    var total = 0, tools = 0;
    history.forEach(function (m) { total += (m.content || "").length; });
    for (var i = history.length - 1; i >= 0; i--) {
      var m = history[i];
      if (m.role === "tool" && ++tools > 3 && total > 28000 && m.content.length > 300) { total -= m.content.length - 300; m.content = m.content.slice(0, 280) + "…[сокращено]"; }
    }
    while (history.length > 40) { history.shift(); while (history.length && history[0].role !== "user") history.shift(); }
  }

  async function askGroq(round) {
    if (round > MAX_ROUNDS) return msg("sys", "Слишком много шагов — уточните задачу.");
    compact();
    var body = { model: ls(LS.model) || DEFAULT_MODEL, temperature: 0.2, max_tokens: 4096, tool_choice: "auto", tools: specs(),
      messages: [{ role: "system", content: await systemPrompt() }].concat(history) };
    var r, data;
    try {
      r = await fetch(ls(LS.url) || DEFAULT_URL, { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + ls(LS.key) }, body: JSON.stringify(body) });
      data = await r.json().catch(function () { return null; });
    } catch (e) { return msg("sys", "Нет связи с ИИ: " + e.message); }
    if (r.status === 429) { msg("sys", "Лимит бесплатного тарифа — жду 20 с…"); await new Promise(function (res) { setTimeout(res, 20000); }); return askGroq(round); }
    if (r.status === 401) { msg("sys", "Ключ не подошёл — ⚙ → новый ключ."); return; }
    if (!r.ok || !data || !data.choices) return msg("sys", "ИИ: ошибка " + r.status + (data && data.error ? " — " + (data.error.message || "") : ""));
    var m = data.choices[0].message || {};
    var stored = { role: "assistant", content: m.content || "" };
    if (m.tool_calls && m.tool_calls.length) stored.tool_calls = m.tool_calls;
    history.push(stored);
    if (m.content) msg("ai", m.content);
    if (!stored.tool_calls) return;
    for (var i = 0; i < m.tool_calls.length; i++) {
      var tc = m.tool_calls[i], fn = tc["function"] || {}, t = TOOLS[fn.name], res;
      var args = {}; try { args = JSON.parse(fn.arguments || "{}"); } catch (e) {}
      if (!t || (t.srv && !initData())) res = { error: "нет такого инструмента" };
      else { try { res = await t.run(args); } catch (e) { res = { error: e.message || String(e) }; } }
      history.push({ role: "tool", tool_call_id: tc.id, content: jsonOk(res) });
    }
    return askGroq(round + 1);
  }

  // ================================================================ ИГРА: чат идёт в серверный GRIZZLY AI
  window.gzAI = {
    receive: function (role, text) { msg(role === "code" ? "sys" : role, text); },
    busy: function (b) { setBusy(!!b); },
    card: function (key, text) {
      var el = document.createElement("div");
      el.className = "gza-card";
      el.innerHTML = "<h3>Подтвердите</h3><div class='note warn' style='padding:8px 10px'>" + esc(text) + "</div>" +
        "<div class='row'><button class='no'>Не делать</button><button class='go'>Сделать</button></div>";
      el.querySelector(".go").onclick = function () { window.mta.triggerEvent("gzAI:confirm", key, true); el.querySelector(".row").remove(); };
      el.querySelector(".no").onclick = function () { window.mta.triggerEvent("gzAI:confirm", key, false); el.querySelector(".row").remove(); };
      log.appendChild(el); scroll();
    },
  };

  // ================================================================ отправка
  async function send() {
    var text = input.value.trim();
    if (!text || busy) return;
    input.value = "";
    msg("me", text);
    if (MTA) {
      var cur = window.GZEdit && window.GZEdit.current();
      window.mta.triggerEvent("gzAI:ask", text, cur ? cur.name : "");
      return;
    }
    if (!ls(LS.key)) { showSetup(); return; }
    history.push({ role: "user", content: text });
    setBusy(true);
    try { await askGroq(1); } finally { setBusy(false); }
  }

  function showSetup() {
    setup.style.display = "";
    setup.innerHTML = "<p>Нужен бесплатный ключ ИИ: <a href='https://console.groq.com/keys' target='_blank' rel='noopener'>console.groq.com/keys</a> → Create API Key. " +
      "Ключ хранится только на этом устройстве и уходит только в Groq.</p>" +
      "<input id='gza-k' type='password' placeholder='gsk_…' autocomplete='off'>" +
      "<input id='gza-mod' type='text' placeholder='Модель (по умолчанию " + DEFAULT_MODEL + ")' value='" + esc(ls(LS.model)) + "'>" +
      "<button id='gza-ksave'>Сохранить</button> <p id='gza-kmsg' class='gza-m sys'></p>";
    $("gza-ksave").onclick = async function () {
      var k = $("gza-k").value.trim(), kmsg = $("gza-kmsg");
      if (!k) { if (ls(LS.key)) { ls(LS.model, $("gza-mod").value.trim() || null); setup.style.display = "none"; } return; }
      kmsg.textContent = "Проверяю ключ…";
      try {
        var r = await fetch((ls(LS.url) || DEFAULT_URL).replace(/\/chat\/completions$/, "/models"), { headers: { Authorization: "Bearer " + k } });
        if (r.status === 401 || r.status === 403) { kmsg.textContent = "Ключ не подошёл"; return; }
      } catch (e) { kmsg.textContent = "Проверить не вышло (нет связи) — сохраняю как есть"; }
      ls(LS.key, k); ls(LS.model, $("gza-mod").value.trim() || null);
      setup.style.display = "none";
      msg("sys", "Ключ сохранён на этом устройстве. Пишите задачу.");
    };
  }

  function open() {
    back.classList.add("show");
    if (!log.childElementCount) {
      msg("sys", MTA ? "Это серверный GRIZZLY AI: он знает все ресурсы сервера и меняет их только после «Сделать» (с бэкапом и откатом). " +
        "Открытый в редакторе файл он видит по имени; «изучи сервер» — обновить знания."
        : initData() ? "Вижу ресурсы сервера и знания GRIZZLY AI. Правки покажу как diff — «Применить» пишет в редактор, на сервер — кнопкой ⇪."
        : "Работаю с файлами редактора. Чтобы я видел ресурсы сервера — откройте редактор из Telegram-бота (/edit).");
    }
    if (!MTA && !ls(LS.key)) showSetup();
    setTimeout(function () { input.focus(); }, 50);
  }
  function close() { back.classList.remove("show"); }

  btnSend.onclick = send;
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey || !e.shiftKey && window.innerWidth > 700)) { e.preventDefault(); send(); } });
  $("gza-close").onclick = close;
  $("gza-new").onclick = function () {
    history = []; knowledgeCache = null; log.innerHTML = "";
    if (MTA) window.mta.triggerEvent("gzAI:ask", "/new", "");
    open();
  };
  if ($("gza-key")) $("gza-key").onclick = showSetup;
  back.addEventListener("click", function (e) { if (e.target === back) close(); });

  function addButtons() {
    [["btn-save", "btn-ai"], ["btn-new", "btn-ai-list"]].forEach(function (pair) {
      var anchor = document.getElementById(pair[0]);
      if (!anchor || document.getElementById(pair[1])) return;
      var b = document.createElement("button");
      b.type = "button"; b.id = pair[1]; b.textContent = "🤖"; b.title = "ИИ-помощник";
      if (pair[1] === "btn-ai-list") b.style.cssText = "background:#25282c;color:#ff8a00;font-weight:700";
      b.addEventListener("click", open);
      anchor.parentNode.insertBefore(b, anchor);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButtons); else addButtons();
  window.GZAI = { open: open, _tools: TOOLS, _history: function () { return history; }, _redact: redact, _restore: restore };
})();
