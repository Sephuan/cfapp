// Evaluated in the main WebKit frame. Return only the requested public fields,
// never credentials, URL parameters, form contents or the whole document.
// oxlint-disable-next-line no-unused-expressions -- the renderer invokes this expression
(mode, path, draft) => {
    if (location.origin !== 'https://codeforces.com' || window !== window.top) return {};
    if (mode === 'problem') {
        if (document.querySelector('#challenge-running, #challenge-stage, #challenge-form') || /just a moment/i.test(document.title)) return {state: 'verify'};
        if (location.pathname !== path) return {};
        const el = document.querySelector('.problem-statement')?.cloneNode(true);
        if (!el) return {};
        for (const math of el.querySelectorAll('.katex')) {
            const tex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
            if (tex) math.replaceWith(document.createTextNode(tex));
        }
        for (const source of el.querySelectorAll('script[type^="math/tex"]')) {
            source.replaceWith(document.createTextNode(source.textContent));
        }
        for (const node of el.querySelectorAll('.MathJax, .MathJax_Display, .MathJax_Preview, .MathJax_SVG, script, style, form, input, textarea, iframe')) node.remove();
        return {statement: el.outerHTML};
    }

    const valid = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(value);
    const profile = a => a.origin === location.origin && /^\/profile\/([A-Za-z0-9_.-]{1,64})\/?$/i.exec(a.pathname)?.[1];
    // CF also uses /logout/<suffix> and data-logout controls. Only consider
    // account chrome, not profile links in blogs, standings or the sidebar.
    const header = document.querySelector('#header') || document.querySelector('.lang-chooser') || document.querySelector('header');
    const links = [...(header?.querySelectorAll('a[href]') || [])].filter(a => a.origin === location.origin);
    const logout = links.find(a => /^\/logout(?:\/|$)/i.test(a.pathname) || /^(logout|log out|выйти|выход)$/i.test(a.textContent.trim())) || header?.querySelector('[data-logout], form[action^="/logout"]');
    const login = links.some(a => /^\/enter(?:\/|$)/.test(a.pathname)) || document.querySelector('input[name="handleOrEmail"]');
    if (login && !logout) return {state: 'guest'};
    const profiles = [...new Set(links.map(profile).filter(Boolean))];
    // On some pages the bootstrap variable is local to a ready callback.
    const bootstrap = [...document.scripts].filter(s => !s.src).map(s =>
        /\bvar\s+handle\s*=\s*["']([A-Za-z0-9_.-]{1,64})["']/.exec(s.textContent)?.[1]
    ).find(Boolean);
    const own = bootstrap || (valid(window.handle) ? window.handle : null);
    const neighbors = logout?.parentElement?.querySelectorAll('a[href]') || [];
    const nearby = [...new Set([...neighbors].map(profile).filter(Boolean))];
    const candidates = nearby.length === 1 ? nearby : profiles;
    const selected = candidates.length === 1 ? candidates[0] : null;
    const match = own && profiles.find(p => p.toLowerCase() === own.toLowerCase());
    if (bootstrap && selected && bootstrap.toLowerCase() !== selected.toLowerCase()) return {state: 'conflict'};
    const handle = selected || match || (profiles.length === 0 && own);
    if (!valid(handle) || (!logout && !match)) return {state: 'unrecognized'};
    if (mode === 'login') return {handle};
    if (mode === 'identity') return {state: 'signedIn', handle};
    if (mode === 'fill') {
        // Never submit, inspect tokens, or fall back to an arbitrary text field.
        if (!draft || !/^\/contest\/\d+\/submit$/.test(path) || location.pathname !== path) return {state: 'wrongPage'};
        const problem = document.querySelector('select[name="submittedProblemIndex"]');
        const form = problem?.form;
        if (!form) return {state: 'wrongPage'};
        try {
            const action = new URL(form.action);
            if (action.origin !== location.origin || action.pathname !== path) return {state: 'wrongPage'};
        } catch {
            return {state: 'wrongPage'};
        }
        const language = form.querySelector('select[name="programTypeId"]');
        const textarea = form.querySelector('textarea[name="source"], textarea#sourceCodeTextarea, textarea#sourceCodeTextArea');
        const ace = form.querySelector('.ace_editor');
        const cm = form.querySelector('.CodeMirror')?.CodeMirror;
        const available = (select, value) => select && !select.disabled && [...select.options].some(o => !o.disabled && o.value === String(value));
        if (!available(problem, draft.index)) return {state: 'wrongProblem'};
        if (!available(language, draft.language)) return {state: 'wrongLanguage'};
        if (!textarea && !cm && !(ace && window.ace)) return {state: 'noEditor'};
        const change = el => el.dispatchEvent(new Event('change', {bubbles: true}));
        problem.value = draft.index;
        change(problem);
        language.value = String(draft.language);
        change(language);
        if (problem.value !== draft.index || language.value !== String(draft.language)) return {state: 'wrongPage'};
        if (ace && window.ace) window.ace.edit(ace).setValue(draft.code, -1);
        if (cm) cm.setValue(draft.code);
        if (textarea) {
            textarea.value = draft.code;
            textarea.dispatchEvent(new Event('input', {bubbles: true}));
            change(textarea);
        }
        return {state: 'filled'};
    }
    if (mode === 'friends' && /^\/friends\/?$/.test(location.pathname)) {
        const rows = document.querySelectorAll('#pageContent .datatable tr, #pageContent table.tablesorter tr, #pageContent table.user-table tr');
        if (!rows.length) return {state: 'noTable'};
        const friends = Array.from(rows, r => [...r.querySelectorAll('a[href]')].map(profile).find(Boolean));
        return {handle, friends: [...new Set(friends.filter(x => x && x.toLowerCase() !== handle.toLowerCase()))]};
    }
    return {};
}
