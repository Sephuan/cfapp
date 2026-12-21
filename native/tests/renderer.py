"""Offline integration test for the actual WebKit renderer and pipe protocol.

Only the URL loader is replaced, inside the test subprocess. No fixture path,
synthetic identity or network override is present in the packaged app.
"""
import json
import queue
import runpy
import subprocess
import sys
import tempfile
import threading
import time
from importlib import import_module
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

SRC = Path(__file__).resolve().parents[1] / 'src'
ORIGIN = 'https://codeforces.com'
LOGIN = '''<body style="margin:0;background:#ff0000"><div id="header">
<button style="width:150px;height:70px" onclick="localStorage.setItem('fixture','yes');setTimeout(update, 80)">Test login</button>
<a href="/enter">Enter</a></div>
<input style="position:fixed;right:6px;bottom:6px;width:90px;height:30px"
       onfocus="document.body.style.background='#ffff00'"
       oninput="if(this.value==='X') document.body.style.background='#0000ff'">
<script>
function update() {
    if (localStorage.getItem('fixture')) {
        document.body.style.background = '#00ff00';
        document.getElementById('header').innerHTML =
            '<a href="/profile/Fixture_User">Fixture_User</a> | <a href="/logout/example">Logout</a>';
    }
}
update();
</script></body>'''


def fixture():
    import gi
    gi.require_version('Gtk', '3.0')
    gi.require_version('WebKit2', '4.1')
    webkit = import_module('gi.repository.WebKit2')

    def local_page(view, url):
        path = urlsplit(url).path
        if path == '/contest/42/problem/A':
            text = '<div class="problem-statement"><p>A test statement</p></div>'
        elif path == '/contest/42/submit':
            text = LOGIN + '''<form action="/contest/42/submit" onsubmit="return false">
            <select name="submittedProblemIndex"><option>A</option><option>B</option></select>
            <select name="programTypeId"><option value="89">C++</option></select>
            <textarea name="source"></textarea></form>'''
        else:
            text = LOGIN
        view.load_html(text, url)

    sys.argv = ['portal.py', sys.argv[2], (SRC / 'site.js').read_text()]
    with patch.object(webkit.WebView, 'load_uri', local_page):
        runpy.run_path(str(SRC / 'portal.py'), run_name='__main__')


def test_renderer(proc):
    events = queue.Queue()
    frames = queue.Queue()

    def read_events():
        for line in proc.stdout:
            event = json.loads(line)
            if event['event'] == 'frame':
                size = 4 * event['width'] * event['height']
                pixels = proc.stdout.read(size)
                assert len(pixels) == size
                width, height = event['width'], event['height']
                sample = ((height // 2) * width + width // 2) * 4
                frames.put((event['id'], width, height, pixels[sample:sample + 4].hex()))
            events.put(event)
        events.put({'event': 'exit'})

    threading.Thread(target=read_events, daemon=True).start()

    def send(request, op, **fields):
        proc.stdin.write(json.dumps(dict(id=request, op=op, **fields)).encode() + b'\n')
        proc.stdin.flush()

    def expect_frame(request, width, height, color='0000ffff'):
        deadline = time.monotonic() + 6
        rendered = set()
        while time.monotonic() < deadline:
            try:
                frame = frames.get(timeout=1)
            except queue.Empty:
                continue
            if frame == (request, width, height, color):
                return
            rendered.add(frame)
        raise AssertionError(f'Missing {width}×{height} {color}; painted: {rendered}')

    def expect(request, kind):
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            event = events.get(timeout=12)
            assert event['event'] not in ('error', 'exit'), event
            if event['id'] != request:
                continue
            if event['event'] == kind:
                return event
            assert event['event'] in ('frame', 'location'), event
        raise AssertionError(f'No {kind} for {request}')

    send(1, 'open', mode='login', visible=True, url=ORIGIN + '/enter')
    send(1, 'resize', width=856, height=520)
    assert expect(1, 'identity')['handle'] is None
    send(1, 'check')
    assert expect(1, 'identity')['handle'] is None
    assert '登录' in expect(1, 'status')['message']
    # The header changes in place without a navigation. The user's manual
    # confirmation must work even when FINISHED does not fire again.
    expect_frame(1, 856, 520)
    for op in ('move', 'down', 'up'):
        send(1, op, x=34, y=22)
    # Deliberately confirm immediately, before the next frame is painted.
    send(1, 'check')
    assert expect(1, 'result')['data'] == {'handle': 'Fixture_User'}
    # A second view in the same context sees the fixture marker. Automatic
    # confirmation must work with no check command and reject stale commands.
    send(2, 'open', mode='login', visible=True, url=ORIGIN + '/enter')
    send(1, 'close')
    assert expect(2, 'result')['data'] == {'handle': 'Fixture_User'}
    send(3, 'open', mode='problem', visible=False, url=ORIGIN + '/contest/42/problem/A')
    assert 'A test statement' in expect(3, 'result')['data']['statement']
    send(4, 'open', mode='submit', visible=True, url=ORIGIN + '/contest/42/submit?contestId=42&problemIndex=A')
    assert expect(4, 'identity')['handle'] == 'Fixture_User'
    send(4, 'fill', draft={'index': 'B', 'language': 89, 'code': 'wrong problem'})
    assert '本题' in expect(4, 'status')['message']
    send(4, 'fill', draft={'index': 'A', 'language': 89, 'code': 'int main() {}'})
    assert '尚未提交' in expect(4, 'status')['message']
    send(4, 'close')
    send(5, 'open', mode='logout', visible=False, url='')
    assert expect(5, 'result')['data'] == {'cleared': True}
    send(6, 'open', mode='login', visible=True, url=ORIGIN + '/enter')
    assert expect(6, 'identity')['handle'] is None
    for width, height in [(1091, 607), (754, 400)]:
        send(6, 'resize', width=width, height=height)
        expect_frame(6, width, height)
    # Focus the fixture's bottom-right input after growing and shrinking.
    for op in ('move', 'down', 'up'):
        send(6, op, x=721, y=377)
    expect_frame(6, 754, 400, '00ffffff')
    send(6, 'key', key='x', text='X', shift=True, ctrl=False)
    expect_frame(6, 754, 400, 'ff0000ff')
    send(6, 'close')
    proc.stdin.close()
    assert proc.wait(timeout=8) == 0


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--fixture':
        fixture()
    else:
        with (
            tempfile.TemporaryDirectory() as folder,
            subprocess.Popen([sys.executable, '-I', __file__, '--fixture', folder],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child,
        ):
            try:
                test_renderer(child)
            finally:
                if child.poll() is None:
                    child.kill()
        print('WebKit login, shared profile, background capture, draft fill, logout, resize and input passed')
