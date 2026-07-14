// Claude RTL — content script for claude.ai
// Fixes right-to-left rendering for Arabic, Hebrew, Urdu, Persian and other RTL scripts.
//
// Detection engine adapted from shraga100/claude-desktop-rtl-patch (MIT).
// rtl-core.js is loaded before this file (see manifest.json) and provides:
//   isRTL, hasRTL, firstStrong, stripLeadingLTR, segmentText, cellDir,
//   tableDirFromCells, MATH_DIGIT_RE, MATH_OP_RE
'use strict';

(function () {
    if (typeof document === 'undefined') return;

    var WRITING_SEL = '[data-testid="chat-input"]';
    // Never mutate DOM a live editor owns: ProseMirror reverts foreign mutations
    // inside its subtree, which re-fires the observer -> infinite loop.
    var EDITOR_SEL = WRITING_SEL + ', [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], .ProseMirror, [role="textbox"]';

    var RTL_SPLIT_FLAG = 'data-rtl-split';
    var ISLAND_FLAG = 'data-rtl-island';
    var TABLE_FLAG = 'data-rtl-table';
    var STYLE_ID = 'claude-rtl-styles';
    var BR_OR_NL_SPLIT = /(<br\s*\/?>|\n)/i;

    // mode: 'auto' (detect per element) | 'force' (all prose RTL) | 'off'
    var mode = 'auto';
    var observer = null;
    var throttleTimer = null;
    var pendingMuts = [];

    // ------------------------------------------------------------------ utils

    function textWithoutCode(el) {
        var out = '';
        var nodes = el.childNodes;
        for (var i = 0; i < nodes.length; i++) {
            var n = nodes[i];
            if (n.nodeType === 3) { out += n.textContent; }
            else if (n.nodeType === 1 && n.tagName !== 'CODE' && n.tagName !== 'PRE') {
                out += textWithoutCode(n);
            }
        }
        return out;
    }

    function qsa(root, sel) {
        var base = root.querySelectorAll ? root : document;
        var els = Array.from(base.querySelectorAll(sel));
        if (root.matches && root.matches(sel)) els.unshift(root);
        return els;
    }

    function hasMultiScriptLines(el) {
        var src = el.textContent;
        if (!src) return false;
        if (!/[a-zA-Z]{2,}/.test(src)) return false;
        if (!hasRTL(src)) return false;
        return BR_OR_NL_SPLIT.test(el.innerHTML) || src.indexOf('\n') !== -1;
    }

    function splitToDirectionalSpans(el) {
        if (el.hasAttribute(RTL_SPLIT_FLAG)) return;
        el.setAttribute(RTL_SPLIT_FLAG, '1');
        if (el.hasAttribute('dir')) el.removeAttribute('dir');
        el.style.direction = '';
        el.style.textAlign = 'start';
        el.style.unicodeBidi = 'plaintext';
    }

    function resetDirOrPinLTR(el) {
        if (window.getComputedStyle(el).direction === 'rtl') {
            el.dir = 'ltr';
            el.style.direction = 'ltr';
            return;
        }
        if (el.hasAttribute('dir')) el.removeAttribute('dir');
        el.style.direction = '';
    }

    // ------------------------------------------------- direction detection

    function detectElDir(el) {
        var full = el.textContent || '';
        if (mode === 'force') return hasRTL(full) || full.trim().length ? 'rtl' : null;
        if (!hasRTL(full)) return null;
        var noCode = textWithoutCode(el);
        var d = firstStrong(noCode);
        if (d === 'rtl') return 'rtl';
        var stripped = stripLeadingLTR(noCode);
        d = firstStrong(stripped);
        if (d === 'rtl') return 'rtl';
        return 'rtl'; // RTL chars exist but hide behind code/filenames
    }

    function detectTextDir(text) {
        if (!text || !text.trim()) return null;
        var d = firstStrong(text);
        if (d === 'rtl') return 'rtl';
        if (!hasRTL(text)) return 'ltr';
        var stripped = stripLeadingLTR(text);
        d = firstStrong(stripped);
        if (d === 'rtl') return 'rtl';
        return 'rtl';
    }

    // --------------------------------------------------- element processing

    function forceCodeLTR(root) {
        qsa(root, 'pre, .code-block__code, .relative.group\\/copy').forEach(function (b) {
            if (b.closest(EDITOR_SEL)) return;
            b.dir = 'ltr'; b.style.textAlign = 'left'; b.style.unicodeBidi = 'embed';
        });
        qsa(root, 'code').forEach(function (c) {
            if (c.closest(EDITOR_SEL)) return;
            if (!c.closest('pre') && !c.closest('.code-block__code')) c.dir = 'ltr';
        });
        qsa(root, '.katex, .katex-display, mjx-container').forEach(function (m) {
            if (m.closest(EDITOR_SEL)) return;
            m.style.unicodeBidi = 'isolate'; m.style.direction = 'ltr';
        });
    }

    function isolateMath(root) {
        if (typeof document.createTreeWalker !== 'function') return;
        var host = (root && root.nodeType === 1) ? root : document.body;
        if (!host) return;
        var walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
            acceptNode: function (node) {
                var v = node.nodeValue;
                if (!v) return NodeFilter.FILTER_REJECT;
                var hasTex = v.indexOf('$') !== -1 || v.indexOf('\\') !== -1;
                var hasNum = MATH_DIGIT_RE.test(v) && MATH_OP_RE.test(v);
                if (!hasTex && !hasNum) return NodeFilter.FILTER_REJECT;
                var p = node.parentElement;
                if (!p) return NodeFilter.FILTER_REJECT;
                if (p.tagName === 'SCRIPT' || p.tagName === 'STYLE') return NodeFilter.FILTER_REJECT;
                if (p.closest('pre, code, .code-block__code, [' + ISLAND_FLAG + '], ' + EDITOR_SEL)) return NodeFilter.FILTER_REJECT;
                // claude.ai renders LaTeX via KaTeX — skip inside rendered math.
                if (p.closest('.katex, mjx-container')) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        var targets = [];
        var n;
        while ((n = walker.nextNode())) targets.push(n);
        targets.forEach(function (textNode) {
            var segs = segmentText(textNode.nodeValue);
            var hasMath = segs.some(function (s) { return s.type === 'math'; });
            if (!hasMath) return;
            var frag = document.createDocumentFragment();
            segs.forEach(function (s) {
                if (s.type === 'math') {
                    var span = document.createElement('span');
                    span.setAttribute(ISLAND_FLAG, '1');
                    span.style.unicodeBidi = 'isolate';
                    span.style.direction = 'ltr';
                    span.textContent = s.value;
                    frag.appendChild(span);
                } else {
                    frag.appendChild(document.createTextNode(s.value));
                }
            });
            if (textNode.parentNode) textNode.parentNode.replaceChild(frag, textNode);
        });
    }

    function processTables(root) {
        qsa(root, 'table').forEach(function (t) {
            if (t.getAttribute(TABLE_FLAG) === 'rtl') return;
            if (t.closest(EDITOR_SEL)) return;
            var headerCells = Array.from(t.querySelectorAll('thead th'));
            if (!headerCells.length) {
                var firstRow = t.querySelector('tr');
                if (firstRow) headerCells = Array.from(firstRow.querySelectorAll('th, td'));
            }
            var headerDirs = headerCells.map(function (c) { return cellDir(c.textContent || ''); });
            var rows = Array.from(t.querySelectorAll('tbody tr'));
            if (!rows.length) rows = Array.from(t.querySelectorAll('tr')).slice(1);
            var firstColDirs = rows.map(function (r) {
                var cell = r.querySelector('th, td');
                return cell ? cellDir(cell.textContent || '') : null;
            });
            if (tableDirFromCells(headerDirs, firstColDirs) === 'rtl') {
                t.setAttribute(TABLE_FLAG, 'rtl');
                t.dir = 'rtl';
                t.style.direction = 'rtl';
            }
        });
    }

    function processText(root) {
        qsa(root, 'p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, summary, label, dt, dd').forEach(function (el) {
            if (el.closest(EDITOR_SEL) || el.closest('pre') || el.closest('.code-block__code')) return;
            if (el.hasAttribute(RTL_SPLIT_FLAG)) return;
            var dir = detectElDir(el);
            if (dir) {
                if (dir === 'rtl' && mode !== 'force' && hasMultiScriptLines(el)) {
                    splitToDirectionalSpans(el);
                    return;
                }
                el.dir = dir;
                el.style.direction = dir;
                if (el.tagName === 'LI') {
                    el.style.listStylePosition = (dir === 'rtl') ? 'inside' : '';
                    var parentList = el.closest('ul, ol');
                    if (parentList && dir === 'rtl' && !parentList.hasAttribute('dir')) {
                        parentList.dir = 'rtl';
                        parentList.style.direction = 'rtl';
                        var pl = getComputedStyle(parentList).paddingLeft;
                        if (parseFloat(pl) > 0) { parentList.style.paddingRight = pl; parentList.style.paddingLeft = '0'; }
                    }
                }
            } else {
                resetDirOrPinLTR(el);
                if (el.tagName === 'LI') el.style.listStylePosition = '';
            }
        });

        qsa(root, 'ul, ol').forEach(function (el) {
            if (el.closest(EDITOR_SEL) || el.closest('pre')) return;
            var dir = detectElDir(el);
            if (dir === 'rtl') {
                el.dir = 'rtl';
                el.style.direction = 'rtl';
                var pl = getComputedStyle(el).paddingLeft;
                if (parseFloat(pl) > 0) { el.style.paddingRight = pl; el.style.paddingLeft = '0'; }
            } else {
                resetDirOrPinLTR(el);
                el.style.paddingRight = ''; el.style.paddingLeft = '';
            }
        });
    }

    function processContainers(root) {
        qsa(root, 'div, span, button, a, label').forEach(function (el) {
            if (el.closest('pre') || el.closest('code') || el.closest(EDITOR_SEL)) return;
            if (el.hasAttribute(RTL_SPLIT_FLAG)) return;
            if (el.hasAttribute(ISLAND_FLAG)) return;
            var parent = el.parentElement;
            if (parent && parent.hasAttribute(RTL_SPLIT_FLAG)) return;
            if (el.querySelector('p, div, ul, ol, h1, h2, h3, h4, h5, h6, pre, table')) return;
            if (/^(P|LI|H[1-6]|BLOCKQUOTE|TD|TH|UL|OL)$/.test(el.tagName)) return;
            var text = (el.textContent || '').trim();
            if (text.length < 2) return;
            if (hasRTL(text)) {
                if (hasMultiScriptLines(el)) {
                    splitToDirectionalSpans(el);
                } else {
                    el.dir = detectTextDir(text) || 'rtl';
                    el.style.textAlign = 'start';
                }
            } else if (el.hasAttribute('dir')) {
                el.removeAttribute('dir');
                el.style.textAlign = '';
            }
        });
    }

    function processInput() {
        document.querySelectorAll(WRITING_SEL).forEach(function (input) {
            var text = input.textContent || input.innerText || '';
            var dir = detectTextDir(text);
            if (dir === 'rtl') {
                input.style.direction = 'rtl'; input.style.textAlign = 'right';
            } else {
                input.style.direction = 'ltr'; input.style.textAlign = 'left';
            }
        });
    }

    function processAll() {
        isolateMath(document.body);
        processText(document);
        processContainers(document.body);
        processTables(document.body);
        processInput();
        forceCodeLTR(document.body);
    }

    // ------------------------------------------------------------- styles

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        var s = document.createElement('style');
        s.id = STYLE_ID;
        s.textContent = [
            'p:not([dir]),li:not([dir]),h1:not([dir]),h2:not([dir]),h3:not([dir]),h4:not([dir]),h5:not([dir]),h6:not([dir]),blockquote:not([dir]),td:not([dir]),th:not([dir]),summary:not([dir]),label:not([dir]),legend:not([dir]),dt:not([dir]),dd:not([dir]),figcaption:not([dir]),caption:not([dir]){unicode-bidi:plaintext!important;text-align:start!important}',
            'pre,.code-block__code,.relative.group\\/copy{unicode-bidi:embed!important;direction:ltr!important;text-align:left!important}',
            'code{unicode-bidi:isolate!important;direction:ltr!important}',
            '[data-rtl-island]{unicode-bidi:isolate!important;direction:ltr!important}',
            '.katex,.katex-display,mjx-container{unicode-bidi:isolate!important;direction:ltr!important}',
            'table[dir="rtl"]{direction:rtl!important}',
            '[dir]{text-align:start!important}[dir="rtl"]{direction:rtl!important}[dir="ltr"]{direction:ltr!important}',
            '[dir]>*:not([dir]):not(pre):not(code):not(.code-block__code){unicode-bidi:plaintext;text-align:start}',
            '[dir="rtl"][class*="mask-image:linear-gradient(to_right"]{-webkit-mask-image:linear-gradient(to left,hsl(var(--always-black)) 85%,transparent 99%)!important;mask-image:linear-gradient(to left,hsl(var(--always-black)) 85%,transparent 99%)!important}',
            '.group:hover [dir="rtl"][class*="mask-image:linear-gradient(to_right"],.group:focus-within [dir="rtl"][class*="mask-image:linear-gradient(to_right"],[data-menu-open="true"] [dir="rtl"][class*="mask-image:linear-gradient(to_right"]{-webkit-mask-image:linear-gradient(to left,hsl(var(--always-black)) 60%,transparent 78%)!important;mask-image:linear-gradient(to left,hsl(var(--always-black)) 60%,transparent 78%)!important}'
        ].join('');
        document.head.appendChild(s);
    }

    function removeStyles() {
        var s = document.getElementById(STYLE_ID);
        if (s) s.remove();
    }

    // Undo everything we changed (best-effort; math islands stay as harmless spans).
    function cleanup() {
        removeStyles();
        document.querySelectorAll('[dir], [' + RTL_SPLIT_FLAG + '], [' + TABLE_FLAG + ']').forEach(function (el) {
            if (el.closest(EDITOR_SEL)) return;
            el.removeAttribute(RTL_SPLIT_FLAG);
            el.removeAttribute(TABLE_FLAG);
            if (el.hasAttribute('dir')) el.removeAttribute('dir');
            el.style.direction = '';
            el.style.textAlign = '';
            el.style.unicodeBidi = '';
            el.style.paddingLeft = '';
            el.style.paddingRight = '';
            el.style.listStylePosition = '';
        });
        document.querySelectorAll('[' + ISLAND_FLAG + ']').forEach(function (span) {
            var text = document.createTextNode(span.textContent);
            if (span.parentNode) span.parentNode.replaceChild(text, span);
        });
    }

    // ---------------------------------------------------------- observer

    function mutInsideEditor(m) {
        var t = m.target;
        var el = (t && t.nodeType === 1) ? t : (t ? t.parentElement : null);
        return !!(el && el.closest && el.closest(EDITOR_SEL));
    }

    function startObserver() {
        if (observer) return;
        observer = new MutationObserver(function (muts) {
            var relevant = [];
            for (var i = 0; i < muts.length; i++) {
                var m = muts[i];
                if (m.addedNodes.length === 0 && m.type !== 'characterData') continue;
                if (mutInsideEditor(m)) continue;
                relevant.push(m);
            }
            if (!relevant.length) return;
            for (var j = 0; j < relevant.length; j++) pendingMuts.push(relevant[j]);
            if (throttleTimer) return;
            throttleTimer = setTimeout(function () {
                throttleTimer = null;
                var toProcess = pendingMuts;
                pendingMuts = [];
                var roots = new Set();
                toProcess.forEach(function (m) {
                    m.addedNodes.forEach(function (n) { if (n.nodeType === 1) roots.add(n); });
                    if (m.type === 'characterData' && m.target.parentElement) roots.add(m.target.parentElement);
                });
                var expanded = new Set(roots);
                roots.forEach(function (r) {
                    if (!r.closest) return;
                    var txt = r.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, summary, label, dt, dd');
                    if (txt) expanded.add(txt);
                    var list = r.closest('ul, ol');
                    if (list) expanded.add(list);
                    var tbl = r.closest('table');
                    if (tbl) expanded.add(tbl);
                });
                roots = expanded;
                if (roots.size > 0 && roots.size <= 30) {
                    roots.forEach(function (r) {
                        isolateMath(r);
                        processText(r);
                        processContainers(r);
                        processTables(r);
                        forceCodeLTR(r);
                    });
                    processInput();
                } else {
                    processAll();
                }
            }, 50);
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    function stopObserver() {
        if (observer) { observer.disconnect(); observer = null; }
        if (throttleTimer) { clearTimeout(throttleTimer); throttleTimer = null; }
        pendingMuts = [];
    }

    // ------------------------------------------------------- input events

    function onInput(e) {
        if (mode === 'off') return;
        var t = e.target;
        if (!t || !(t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) return;
        var text = t.textContent || t.innerText || t.value || '';
        var dir = detectTextDir(text);
        if (dir === 'rtl') {
            t.style.direction = 'rtl'; t.style.textAlign = 'right';
        } else {
            t.style.direction = 'ltr'; t.style.textAlign = 'left';
        }
    }

    // ------------------------------------------------------------ modes

    function applyMode(newMode) {
        mode = newMode || 'auto';
        if (mode === 'off') {
            stopObserver();
            cleanup();
            return;
        }
        injectStyles();
        processAll();
        startObserver();
    }

    function init() {
        try {
            chrome.storage.sync.get({ mode: 'auto' }, function (items) {
                applyMode(items.mode);
            });
            chrome.storage.onChanged.addListener(function (changes, area) {
                if (area === 'sync' && changes.mode) applyMode(changes.mode.newValue);
            });
            document.addEventListener('input', onInput, true);
        } catch (e) {
            console.error('[Claude RTL]', e);
            applyMode('auto');
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else { init(); }
})();
