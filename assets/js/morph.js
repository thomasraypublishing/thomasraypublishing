/* morph.js — name the morph pair at activation time so exactly one element
   carries view-transition-name per navigation (keyboard Enter fires click
   too). Classic script, loaded at the end of <body> on the three wing pages
   (Play, Tools, Social), where the specimens, the Trade RC channel link, the
   Colophon card and the Ant Garden tile live. It used to be inline in the
   home page. */
(function () {
    'use strict';
    function clearStaleNames() {
        document.querySelectorAll('[style*="view-transition-name"]').forEach(function (n) { n.style.viewTransitionName = ''; });
    }
    // The name is set on THIS document and never cleared if that click
    // actually navigates — the transition plays out on the way out, and a
    // bfcache restore resumes this exact document instance with the name
    // still sitting inline. paw-reveal.js's pageswap handler reads that
    // leftover as "a hero-work morph is already in flight" and skips the
    // paw on the visitor's next, unrelated navigation. Clearing on every
    // click's capture phase (document, not just the specimens) catches
    // that next click before pageswap sees it; pageshow's persisted flag
    // catches the same restore with no click at all in between.
    document.addEventListener('click', clearStaleNames, true);
    window.addEventListener('pageshow', function (e) { if (e.persisted) { clearStaleNames(); } });
    // The wing pages sit one level down, so the app links read ../apps/... ;
    // match on the end of the href and the same list serves any depth.
    ['.spec-pom', '.spec-dev', '.spec-hhss', '.chan-link', '.card-more[href$="apps/colophon/"]', '.coming-tile__link[href$="ant-garden/"]'].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (!el) { return; }
        el.addEventListener('click', function (e) {
            if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) { return; }
            // The document-level capture listener above already cleared any
            // stale name (it runs first: capture reaches document before
            // this bubble-phase listener on the element itself).
            // Morph from the picture, not from a line of link text: the
            // specimen's stage, the coming tile, or the Colophon ledger.
            var target = el.querySelector('.stage') || el.closest('.coming-tile') ||
                (el.closest('#colophon') && document.querySelector('#colophon .ledger')) || el;
            target.style.viewTransitionName = 'hero-work';
            // The interactive specimens' own handlers run after this one and
            // preventDefault for a demo click; once dispatch has finished, a
            // click that did not navigate must not leave the name behind.
            setTimeout(function () {
                if (e.defaultPrevented) { target.style.viewTransitionName = ''; }
            }, 0);
        });
    });
})();
