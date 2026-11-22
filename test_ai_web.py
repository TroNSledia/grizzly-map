"""Проверка ИИ в Grizzly Edit (edit/ai.js) в настоящем Chrome: Groq и Worker сервера подменены.
pip install playwright   ·   python test_ai_web.py
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "edit")
ok = True


def check(name, cond, extra=""):
    global ok
    ok &= bool(cond)
    print(f"- [{'x' if cond else ' '}] {name}" + (f" — {extra}" if extra and not cond else ""))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


handler = functools.partial(Quiet, directory=ROOT)
srv = socketserver.TCPServer(("127.0.0.1", 0), handler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

KEY = "gsk_test_key_1234567890abcdef"
groq_bodies, script = [], []


def tc(name, args, cid):
    return {"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [
        {"id": cid, "type": "function", "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}]}}]}


def say(text):
    return {"choices": [{"message": {"role": "assistant", "content": text}}]}


def groq(route):
    req = route.request
    if req.url.endswith("/models"):
        return route.fulfill(status=200 if KEY in (req.headers.get("authorization") or "") else 401, json={"data": []})
    body = json.loads(req.post_data)
    groq_bodies.append((req.headers.get("authorization"), body))
    route.fulfill(status=200, json=script.pop(0) if script else say("ок"))


SERVER = {"grizzly_bank/server.lua": 'local db = dbConnect("mysql", "dbname=g", "root", "SuperSecret123")\nfunction getBalance(p) return 100 end\n',
          "grizzly_ai/knowledge.json": json.dumps({"grizzly_bank": {"summary": "Банк: счета игроков", "functions": {"getBalance": "баланс"}}}, ensure_ascii=False)}
worker_reqs = []


def worker(route):
    body = json.loads(route.request.post_data)
    req = body["req"]
    worker_reqs.append(req)
    if req["a"] == "ed_res":
        return route.fulfill(json={"ok": True, "res": [{"n": "grizzly_bank", "s": "running"}, {"n": "grizzly_ai", "s": "running"}]})
    if req["a"] == "ed_files":
        return route.fulfill(json={"ok": True, "files": [{"p": "server.lua", "t": "server"}]})
    if req["a"] == "ed_open":
        t = SERVER.get(req["res"] + "/" + req["rel"])
        return route.fulfill(json={"ok": True, "text": t} if t else {"ok": False, "err": "нет файла"})
    route.fulfill(json={"ok": False, "err": "?"})


with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 420, "height": 860}, service_workers="block")
    page = ctx.new_page()
    page.route("**/telegram.org/**", lambda r: r.fulfill(body="window.Telegram={WebApp:{initData:'query_id=test',HapticFeedback:{notificationOccurred(){}}}};",
                                                         content_type="application/javascript"))
    page.route("**/api.groq.com/**", groq)
    page.route("**/grizzly.kuzea1945.workers.dev/**", worker)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"http://127.0.0.1:{port}/index.html")
    page.wait_for_function("window.GZEdit && window.GZEdit.list && window.GZAI")

    print("## Запуск")
    errors = [e for e in errors if "serviceWorker" not in e]   # в тесте service worker отключён намеренно
    check("редактор и ИИ загрузились без ошибок", not errors, errors)
    check("кнопка 🤖 на экране файлов", page.locator("#btn-ai-list").is_visible())
    page.evaluate("GZEdit.write('server.lua', 'function hello()\\n  return 1\\nend\\n')")
    page.evaluate("GZEdit.open('server.lua')")
    page.wait_for_selector("#btn-ai", state="visible")
    check("кнопка 🤖 в редакторе", page.locator("#btn-ai").is_visible())

    print("## Ключ")
    page.click("#btn-ai")
    page.wait_for_selector("#gza-k")
    page.fill("#gza-k", "gsk_wrong_key_000000000000")
    page.click("#gza-ksave")
    page.wait_for_function("document.getElementById('gza-kmsg').textContent.includes('не подошёл')")
    check("неверный ключ отклонён", True)
    page.fill("#gza-k", KEY)
    page.click("#gza-ksave")
    page.wait_for_function("document.getElementById('gza-setup').style.display === 'none'")
    check("ключ сохранён только на устройстве (localStorage)", page.evaluate("localStorage.getItem('gzai-key')") == KEY)

    print("## Правка открытого файла")
    script += [tc("read_editor_file", {"name": "server.lua"}, "r1"),
               tc("propose_edit", {"name": "server.lua", "find": "  return 1", "replace": "  return 2 -- исправлено"}, "e1"),
               say("Готово: заменил возврат на 2.")]
    page.fill("#gza-in", "исправь hello чтобы возвращала 2")
    page.click("#gza-send")
    page.wait_for_selector(".gza-card .go")
    auth, body0 = groq_bodies[-3]
    check("запрос в Groq с ключом пользователя", auth == f"Bearer {KEY}")
    check("ИИ знает, какой файл открыт", "открыт файл: server.lua" in body0["messages"][0]["content"])
    tools = {t["function"]["name"] for t in body0["tools"]}
    check("из бота — есть инструменты сервера", {"server_knowledge", "read_server_file", "propose_edit"} <= tools, tools)
    check("в карточке diff: −старое +новое", "− 2  " in page.inner_text(".gza-diff") and "+ 2    return 2 -- исправлено" in page.inner_text(".gza-diff"),
          page.inner_text(".gza-diff"))
    check("до «Применить» файл не тронут", "return 1" in page.evaluate("GZEdit.read('server.lua')"))
    page.click(".gza-card .go")
    page.wait_for_function("document.querySelector('.gza-card .note').textContent.includes('Применено')")
    check("после «Применить» правка в редакторе", "return 2 -- исправлено" in page.evaluate("GZEdit.read('server.lua')"))
    check("ответ ИИ показан", "Готово: заменил" in page.inner_text("#gza-log"))

    print("## Сломанный Lua не предлагается")
    script += [tc("propose_file", {"name": "bad.lua", "content": "function x( end"}, "b1"), say("Понял, исправлю.")]
    page.fill("#gza-in", "сделай bad.lua")
    page.click("#gza-send")
    page.wait_for_function("document.getElementById('gza-log').textContent.includes('Понял, исправлю')")
    last_tool = [m for m in groq_bodies[-1][1]["messages"] if m["role"] == "tool"][-1]["content"]
    check("синтаксическая ошибка вернулась ИИ, карточки нет", "синтаксис" in last_tool and page.locator(".gza-card").count() == 1, last_tool)

    print("## Сервер и знания GRIZZLY AI")
    script += [tc("server_knowledge", {}, "k1"), tc("read_server_file", {"resource": "grizzly_bank", "path": "server.lua"}, "s1"),
               tc("propose_file", {"name": "daily_server.lua", "content": 'local db = dbConnect("__S1__", "__S2__", "__S3__", "__S4__")\naddCommandHandler("daily", function(p) end)\n'}, "n1"),
               say("Сделал daily_server.lua в стиле grizzly_bank.")]
    page.fill("#gza-in", "сделай ежедневную награду как в банке")
    page.click("#gza-send")
    page.wait_for_function("document.getElementById('gza-log').textContent.includes('Сделал daily_server.lua')")
    msgs = groq_bodies[-1][1]["messages"]
    tool_out = " ".join(m["content"] for m in msgs if m["role"] == "tool")
    check("ИИ получил знания о ресурсах", "Банк: счета игроков" in tool_out)
    check("код сервера прочитан, пароль БД скрыт", "getBalance" in tool_out and "SuperSecret123" not in json.dumps(groq_bodies, ensure_ascii=False))
    page.locator(".gza-card .go").last.click()
    page.wait_for_function("document.querySelectorAll('.gza-card .note.ok').length >= 2")
    newf = page.evaluate("GZEdit.read('daily_server.lua')")
    check("новый файл записан, пароль подставлен настоящий", newf and 'dbConnect("mysql", "dbname=g", "root", "SuperSecret123")' in newf and "__S" not in newf, newf)
    check("на сервер ИИ сам ничего не отправлял", not any(r["a"] == "ed_save" for r in worker_reqs))

    print("## Без Telegram — только файлы редактора")
    page2 = b.new_context(service_workers="block").new_page()
    page2.route("**/telegram.org/**", lambda r: r.fulfill(body="", content_type="application/javascript"))
    page2.route("**/api.groq.com/**", groq)
    page2.goto(f"http://127.0.0.1:{port}/index.html")
    page2.wait_for_function("window.GZAI")
    page2.evaluate("localStorage.setItem('gzai-key', '%s')" % KEY)
    script += [say("ок")]
    page2.click("#btn-ai-list")
    page2.fill("#gza-in", "привет")
    page2.click("#gza-send")
    page2.wait_for_function("document.getElementById('gza-log').textContent.includes('ИИ: ') || document.querySelectorAll('.gza-m.ai').length")
    tools2 = {t["function"]["name"] for t in groq_bodies[-1][1]["tools"]}
    check("без бота инструментов сервера нет", "read_server_file" not in tools2 and "propose_file" in tools2, tools2)

    page.screenshot(path="/tmp/gza.png")
    b.close()
srv.shutdown()
print("\n## Итог: " + ("всё прошло" if ok else "ЕСТЬ ОШИБКИ"))
sys.exit(0 if ok else 1)
