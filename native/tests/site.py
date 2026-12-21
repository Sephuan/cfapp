"""Offline regression checks in real WebKit. Run with a display or xvfb-run."""

import json
from importlib import import_module
from pathlib import Path

import gi

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
Gtk = import_module('gi.repository.Gtk')
GLib = import_module('gi.repository.GLib')
WebKit = import_module('gi.repository.WebKit2')

try:
    source = (Path(__file__).resolve().parents[1] / 'src/site.js').read_text()
except OSError as exc:
    raise SystemExit(str(exc)) from exc

origin = 'https://codeforces.com'
menu = '''<div id="header"><div class="lang-chooser"><div>
<a href="/profile/Example_1">Example_1</a> | <a href="/logout/suffix">Logout</a>
</div></div></div>'''
sidebar = '<aside><a href="/profile/stranger">stranger</a></aside>' * 3
form = menu + '''<form action="/contest/42/submit" onsubmit="window.didSubmit=true;return false">
<select name="submittedProblemIndex"><option>A</option><option>D2</option></select>
<select name="programTypeId"><option value="89">C++</option><option value="98">Rust</option></select>
<textarea name="source"></textarea><input type="submit"></form>'''
draft = {'index': 'D2', 'language': 98, 'code': 'fn main() {\n println!("你好\\n");\n}'}
cases = [
    ('identity', origin, menu, {'state': 'signedIn', 'handle': 'Example_1'}),
    ('fill', origin, form, {'state': 'filled'}),
    ('fill', origin, form.replace('>D2<', '>D1<'), {'state': 'wrongProblem'}),
    ('fill', origin, form.replace('"98"', '"75"'), {'state': 'wrongLanguage'}),
    ('fill', origin, form.replace('/contest/42', '/contest/41'), {'state': 'wrongPage'}),
    ('fill', origin, form.replace('/contest/', 'https://example.org/contest/'), {'state': 'wrongPage'}),
    ('fill', 'https://example.org', form, {}),
    ('problem', origin, '<title>Just a moment...</title>', {'state': 'verify'}),
    ('problem', origin, '<div class="problem-statement">Sample<form><input></form><script></script></div>', {'statement': '<div class="problem-statement">Sample</div>'}),
    ('problem', 'https://example.org', '<div class="problem-statement">Sample</div>', {}),
    ('login', origin, menu + sidebar, {'handle': 'Example_1'}),
    ('login', origin, menu + '<script>var handle="Other";</script>', {'state': 'conflict'}),
    ('login', origin, menu + '<script>var handle="example_1";</script>', {'handle': 'Example_1'}),
    ('login', origin, menu.replace(' | ', '<a href="/profile/Other">Other</a>'), {'state': 'unrecognized'}),
    ('login', origin, '<script>var handle=""</script>' + sidebar, {'state': 'unrecognized'}),
    ('login', origin, '<div id="header"><a href="/profile/TestUser">TestUser</a></div><script>var handle="TestUser";</script>', {'handle': 'TestUser'}),
    ('login', origin, menu.replace('/logout/suffix', '/logout?foo=1'), {'handle': 'Example_1'}),
    ('login', origin, menu.replace('/logout/suffix', '#'), {'handle': 'Example_1'}),
    ('login', origin, '<script>(() => {var handle = "Alice";})();</script><header><button data-logout>Exit</button></header>' + sidebar, {'handle': 'Alice'}),
    ('login', origin, '<div class="lang-chooser"><a href="/enter">Enter</a></div>' + sidebar, {'state': 'guest'}),
    ('login', origin, sidebar, {'state': 'unrecognized'}),
    ('login', 'https://codeforces.com.example.org', menu, {}),
    ('friends', origin, menu + '<div id="pageContent"><table class="datatable"><tr><td><a href="/profile/Rival">Rival</a></td></tr></table></div>', {'handle': 'Example_1', 'friends': ['Rival']}),
]
view = WebKit.WebView.new_with_context(WebKit.WebContext.new_ephemeral())
loop = GLib.MainLoop()
errors = []


def check(web, result, expected):
    try:
        actual = json.loads(web.evaluate_javascript_finish(result).to_json(0))
        if actual != expected:
            errors.append(f'expected {expected}, got {actual}')
    except Exception as exc:
        errors.append(str(exc))
    loop.quit()


def loaded(web, event, mode, expected):
    if event == WebKit.LoadEvent.FINISHED:
        path = '/contest/42/submit' if mode == 'fill' else '/problem'
        script = f'({source})(...{json.dumps([mode, path, draft])})'
        if mode == 'fill':
            script = f'''(() => {{
                const result = {script};
                const [problem, language] = document.querySelectorAll('select');
                const filled = result.state === 'filled';
                if (window.didSubmit || problem.value !== (filled ? 'D2' : 'A') ||
                    language.value !== (filled ? '98' : '89') ||
                    document.querySelector('textarea').value !== (filled ? {json.dumps(draft['code'])} : ''))
                    return {{state: 'unexpected form change'}};
                return result;
            }})()'''
        web.evaluate_javascript(script, -1, None, None, None, check, expected)


def timeout():
    errors.append('WebKit test timed out')
    loop.quit()
    return False


for mode, host, html, expected in cases:
    handler = view.connect('load-changed', loaded, mode, expected)
    view.load_html(html, host + ('/contest/42/submit' if mode == 'fill' else f'/{mode}'))
    timer = GLib.timeout_add_seconds(10, timeout)
    loop.run()
    if errors:
        raise SystemExit(errors[0])
    GLib.source_remove(timer)
    view.disconnect(handler)
print(f'{len(cases)} WebKit fixture checks passed')
