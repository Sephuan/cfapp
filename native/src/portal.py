"""Offscreen WebKitGTK renderer. Only the GPUI client owns a visible window.

stdin: JSON commands. stdout: JSON events; a frame header is followed by raw
BGRA pixels. Both are anonymous pipes; no socket, temporary frames or key log.
"""

import fcntl
import json
import os
import sys
import threading
from importlib import import_module
from urllib.parse import parse_qs, urlsplit

import cairo
import gi

gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
gi.require_version('WebKit2', '4.1')
GLib = import_module('gi.repository.GLib')
Gtk = import_module('gi.repository.Gtk')
Gdk = import_module('gi.repository.Gdk')
WebKit = import_module('gi.repository.WebKit2')

os.umask(0o077)
folder, inspector = sys.argv[1:]
try:
    os.makedirs(folder, mode=0o700, exist_ok=True)
    lock_fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(3)
except OSError:
    sys.exit(4)

manager = WebKit.WebsiteDataManager(base_data_directory=os.path.join(folder, 'data'),
                                    base_cache_directory=os.path.join(folder, 'cache'))
manager.get_cookie_manager().set_persistent_storage(
    os.path.join(folder, 'site.sqlite'), WebKit.CookiePersistentStorage.SQLITE)
context = WebKit.WebContext.new_with_website_data_manager(manager)
window = Gtk.OffscreenWindow()
# Wayland's client-side shadow otherwise subtracts 26 px at each edge
# from get_size(), shifting input relative to the GPUI surface.
window.set_decorated(False)
window.set_default_size(1080, 630)
window.show_all()


def emit(request, event, pixels=None, **fields):
    packet = json.dumps({'id': request, 'event': event, **fields}, ensure_ascii=False)
    try:
        sys.stdout.buffer.write(packet.encode() + b'\n')
        if pixels is not None:
            sys.stdout.buffer.write(pixels)
        sys.stdout.buffer.flush()
    except BrokenPipeError:
        Gtk.main_quit()


def official(url):
    parsed = urlsplit(url or '')
    return parsed.scheme == 'https' and parsed.netloc == 'codeforces.com'


def policy(_, decision, kind):
    if kind in (WebKit.PolicyDecisionType.NAVIGATION_ACTION, WebKit.PolicyDecisionType.NEW_WINDOW_ACTION):
        target = urlsplit(decision.get_navigation_action().get_request().get_uri())
        if target.scheme not in ('https', 'about', 'blob') or kind == WebKit.PolicyDecisionType.NEW_WINDOW_ACTION:
            decision.ignore()
            return True
    return False


KEYS = {'backspace': 'BackSpace', 'enter': 'Return', 'escape': 'Escape', 'tab': 'Tab',
        'pageup': 'Page_Up', 'pagedown': 'Page_Down', 'delete': 'Delete', 'space': 'space'}
EDIT = {'backspace': 'DeleteBackward', 'delete': 'DeleteForward', 'left': 'MoveLeft',
        'right': 'MoveRight', 'home': 'MoveToBeginningOfLine', 'end': 'MoveToEndOfLine'}
SHORTCUTS = {'a': 'SelectAll', 'c': 'Copy', 'x': 'Cut', 'z': 'Undo', 'y': 'Redo'}


def key_input(view, cmd):
    key = cmd['key']
    if cmd['ctrl'] and key in SHORTCUTS:
        view.execute_editing_command(SHORTCUTS[key])
        return
    if cmd['text'] and not cmd['ctrl']:
        view.execute_editing_command_with_argument('InsertText', cmd['text'])
        return
    if key in EDIT and not cmd['shift']:
        view.execute_editing_command(EDIT[key])
        return
    keyval = Gdk.keyval_from_name(KEYS.get(key, key.title()))
    display = view.get_display()
    found, keys = Gdk.Keymap.get_for_display(display).get_entries_for_keyval(keyval)
    if not found:
        return
    for kind in (Gdk.EventType.KEY_PRESS, Gdk.EventType.KEY_RELEASE):
        event = Gdk.Event.new(kind)
        event.window = view.get_window()
        event.set_device(display.get_default_seat().get_keyboard())
        event.keyval = keyval
        event.hardware_keycode = keys[0].keycode
        event.state = (Gdk.ModifierType.SHIFT_MASK if cmd['shift'] else 0) | (Gdk.ModifierType.CONTROL_MASK if cmd['ctrl'] else 0)
        event.time = (GLib.get_monotonic_time() // 1000) & 0xffffffff
        view.event(event)


def pointer_input(view, cmd):
    op = cmd['op']
    kind = {'down': Gdk.EventType.BUTTON_PRESS, 'up': Gdk.EventType.BUTTON_RELEASE,
            'move': Gdk.EventType.MOTION_NOTIFY, 'wheel': Gdk.EventType.SCROLL}[op]
    event = Gdk.Event.new(kind)
    event.window = view.get_window()
    event.set_device(view.get_display().get_default_seat().get_pointer())
    event.x = cmd['x']
    event.y = cmd['y']
    event.time = (GLib.get_monotonic_time() // 1000) & 0xffffffff
    if op == 'wheel':
        event.direction = Gdk.ScrollDirection.SMOOTH
        event.delta_x = -cmd['dx'] / 40
        event.delta_y = -cmd['dy'] / 40
    elif op in ('down', 'up'):
        event.button = 1
    if cmd.get('held') or op == 'up':
        event.state = Gdk.ModifierType.BUTTON1_MASK
    view.event(event)


class Browser:
    def __init__(self):
        self.view = None
        self.mode = ''
        self.target = ''
        self.request = 0
        self.visible = False
        self.queued = False
        self.menu = None
        window.connect('damage-event', self.damage)

    def damage(self, *_):
        if self.visible and not self.queued:
            self.queued = True
            GLib.timeout_add(40, self.draw)
        return False

    def draw(self):
        self.queued = False
        if not self.visible or self.view is None:
            return False
        src = window.get_surface()
        w, h = window.get_size()
        if src and 0 < w <= 4096 and 0 < h <= 3072:
            target = cairo.ImageSurface(cairo.FORMAT_ARGB32, w, h)
            cr = cairo.Context(target)
            cr.set_source_surface(src, 0, 0)
            cr.paint()
            target.flush()
            emit(self.request, 'frame', target.get_data(), width=w, height=h)
        return False

    def close(self):
        self.visible = False
        self.menu = None
        if self.view is not None:
            old, self.view = self.view, None
            old.stop_loading()
            old.destroy()

    def open(self, cmd):
        self.close()
        self.request = cmd['id']
        self.mode = cmd['mode']
        self.target = cmd['url']
        if self.mode == 'logout':
            manager.clear(WebKit.WebsiteDataTypes.ALL, 0, None, self.cleared, self.request)
            return
        if not official(self.target):
            emit(self.request, 'error', message='仅允许打开 Codeforces 官方链接')
            return
        self.visible = cmd['visible']
        self.login_redirected = False
        self.return_after_login = False
        # Opening the original for reading must not immediately dismiss it.
        self.capture = self.mode == 'problem' and not self.visible
        if self.capture:
            GLib.timeout_add_seconds(35, self.timeout, self.request)
        view = WebKit.WebView.new_with_context(context)
        self.view = view
        view.get_settings().set_hardware_acceleration_policy(WebKit.HardwareAccelerationPolicy.NEVER)
        view.connect('decide-policy', policy)
        view.connect('load-changed', self.loaded)
        view.connect('load-failed', self.failed)
        view.connect('show-option-menu', self.options)
        view.connect('context-menu', lambda *_: True)
        view.connect('web-process-terminated', self.terminated)
        window.add(view)
        window.show_all()
        view.grab_focus()
        focus = Gdk.Event.new(Gdk.EventType.FOCUS_CHANGE)
        focus.window = view.get_window()
        focus.in_ = True
        view.send_focus_change(focus)
        view.load_uri(self.target)

    def cleared(self, data, result, request):
        try:
            emit(request, 'result', data={'cleared': data.clear_finish(result)})
        except GLib.Error:
            emit(request, 'error', message='清理网站数据失败，请重试')

    def terminated(self, web, _):
        if web is self.view:
            emit(self.request, 'error', message='网页进程已退出，请重新加载')

    def timeout(self, request):
        if self.request == request and self.view and not self.visible and self.view.is_loading():
            emit(request, 'error', message='官网题面加载超时')
            self.close()
        return False

    def failed(self, web, _event, _url, error):
        if web is self.view and not error.matches(WebKit.network_error_quark(), WebKit.NetworkError.CANCELLED):
            emit(self.request, 'status' if self.visible else 'error', message='官网连接失败，请检查网络后重新加载')
        return False

    def options(self, _web, menu, _event, _rectangle):
        self.menu = menu
        emit(self.request, 'options', options=[menu.get_item(i).get_label() or '' for i in range(menu.get_n_items())])
        return True

    def loaded(self, web, event):
        if web is not self.view:
            return
        if event == WebKit.LoadEvent.COMMITTED:
            parsed = urlsplit(web.get_uri() or '')
            emit(self.request, 'location', message=f'{parsed.scheme}://{parsed.hostname or ""}')
        if event == WebKit.LoadEvent.FINISHED:
            self.damage()
            if self.mode in ('login', 'submit', 'friends') or self.capture:
                self.check(True)

    def check(self, automatic=False, draft=None, retry=False):
        if not self.view or not official(self.view.get_uri()):
            emit(self.request, 'status', message='请返回 https://codeforces.com 后再试')
            return
        target = urlsplit(self.target)
        # Check the session without importing friends until explicitly requested.
        mode = 'identity' if automatic and self.mode in ('friends', 'submit') else self.mode
        if draft is not None:
            if (mode != 'submit' or urlsplit(self.view.get_uri()).path != target.path
                    or parse_qs(target.query).get('problemIndex') != [draft.get('index')]):
                emit(self.request, 'status', message='请先登录并返回本题的官网提交表单，再填入草稿')
                return
            mode = 'fill'
        args = json.dumps([mode, target.path, draft])
        script = f'({inspector})(...{args})'
        self.view.evaluate_javascript(script, -1, None, None, None, self.checked, (automatic, retry))

    def confirm_after_input(self, web):
        if web is self.view:
            self.check(retry=True)
        return False

    def checked(self, web, result, flags):
        automatic, retry = flags
        if web is not self.view or not official(web.get_uri()):
            return
        try:
            data = json.loads(web.evaluate_javascript_finish(result).to_json(0))
        except (GLib.Error, ValueError, TypeError):
            data = None
        if not isinstance(data, dict):
            emit(self.request, 'status', message='无法识别当前页面，请刷新官网后重试')
            return
        state = data.get('state')
        # WebKit may still be processing the preceding button release. Recheck
        # the current DOM once; never replay an input, a navigation or a form.
        if self.mode == 'login' and not automatic and not retry and state in ('guest', 'unrecognized'):
            GLib.timeout_add(300, self.confirm_after_input, web)
            return
        if state == 'guest':
            emit(self.request, 'identity', handle=None)
        if automatic and self.mode in ('submit', 'friends') and self.redirect_login(web, data):
            return
        if data and state is None and self.mode != 'submit':
            emit(self.request, 'result', data=data)
            self.close()
        elif not automatic or self.mode in ('problem', 'submit'):
            message = {'guest': '请在当前网页完成登录', 'unrecognized': '未识别到账户，请重新加载官网',
                       'conflict': '页头与页面账户不一致，请重新加载后确认',
                       'verify': '官网需要验证，请在内置网页中完成验证',
                       'filled': '已填入草稿，尚未提交。请核对题目、语言与代码后手动提交。',
                       'wrongPage': '请重新加载本题的官网提交表单',
                       'wrongProblem': '官网表单中没有对应题号，请手动核对。',
                       'wrongLanguage': '官网没有匹配的编译器，请手动选择并粘贴代码。',
                       'noEditor': '未识别到官网代码框，请复制后手动粘贴。',
                       'noTable': '尚未找到好友表格'}.get(str(state), '页面尚未就绪，请等待网页加载或完成验证')
            emit(self.request, 'status', message=message)

    def redirect_login(self, web, data):
        # A logged-out CF submit URL can redirect to the front page. Only
        # redirect once, and never replay a submission or an import.
        if data.get('state') == 'guest' and not self.login_redirected:
            self.login_redirected = self.return_after_login = True
            if urlsplit(web.get_uri()).path != '/enter':
                web.load_uri('https://codeforces.com/enter')
            return True
        if data.get('state') != 'signedIn':
            return False
        emit(self.request, 'identity', handle=data.get('handle'))
        if self.return_after_login:
            self.return_after_login = False
            if urlsplit(web.get_uri()).path != urlsplit(self.target).path:
                web.load_uri(self.target)
        return True

    def command(self, cmd):
        op = cmd['op']
        if op == 'open':
            self.open(cmd)
        elif cmd['id'] != self.request or self.view is None:
            return False
        elif op == 'close':
            self.close()
        elif op == 'resize':
            self.visible = True
            # CF's desktop layout has a minimum width around 1,000 CSS px.
            self.view.set_zoom_level(max(0.65, min(1.0, cmd['width'] / 1000)))
            window.set_default_size(cmd['width'], cmd['height'])
            self.view.set_size_request(cmd['width'], cmd['height'])
            window.queue_resize()
            self.damage()
        elif op == 'reload':
            self.view.load_uri(self.target)
        elif op == 'check':
            self.check()
        elif op == 'fill' and self.mode == 'submit':
            self.check(draft=cmd['draft'])
        elif op == 'select' and self.menu is not None:
            if 0 <= cmd['index'] < self.menu.get_n_items():
                self.menu.activate_item(cmd['index'])
            self.menu.close()
            self.menu = None
        elif op == 'key':
            key_input(self.view, cmd)
        elif op in ('down', 'up', 'move', 'wheel'):
            pointer_input(self.view, cmd)
        return False


def receive(browser):
    try:
        for line in sys.stdin.buffer:
            GLib.idle_add(browser.command, json.loads(line))
    except (OSError, ValueError):
        GLib.idle_add(Gtk.main_quit)
        return
    GLib.idle_add(Gtk.main_quit)


browser = Browser()
threading.Thread(target=receive, args=(browser,), daemon=True).start()
Gtk.main()
