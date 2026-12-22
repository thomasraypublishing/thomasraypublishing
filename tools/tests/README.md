# Site verification suite (W13)

A pinned, repo-tracked test suite for the static site at the repo root. It
never touches production files — it only reads them, serves them from a
throwaway local static server, and drives a real Chromium against that
local copy. Nothing here can change how any public page renders.

## Running it

```
npm install                              # once, or after pulling a devDependency change
npx playwright install chromium          # once, only if you don't have Google Chrome
npm test                                 # everything
```

**Browser choice.** Locally the suite drives your installed **Google
Chrome** by default (`channel: 'chrome'`), matching the
`Research/reviews/2026-09-05/scripts/` probes this suite was ported from.
Set `TRP_BROWSER=chromium` to use Playwright's own bundled Chromium instead
(after `npx playwright install chromium`) — useful if you don't have Chrome,
or want the exact browser build CI uses. In CI (`CI=true`, which GitHub
Actions sets automatically) it always uses the bundled Chromium, since CI
runners don't have Chrome installed.

**Individual files**, once you've run `npm install`:

```
npm run test:routes      # tools/tests/routes.test.js
npm run test:behavior    # tools/tests/behavior.test.js and motion.test.js
npm run test:links       # tools/tests/links.test.js
npm run test:cta         # tools/tests/cta.test.js
npm run test:modules     # tools/tests/modules.test.js

# No dedicated npm script for these two — run them directly:
node --test tools/tests/reset.test.js
node --test tools/tests/game.test.js
```

**`npm run serve`** starts the same static server the tests use
(`tools/tests/lib/server.js`) on a free port, so you can poke at the site
by hand under the same MIME/routing rules the tests run under. Ctrl+C to
stop it.

## What each file asserts

- **`routes.test.js`** — for every route in `routes.json`, at 1280px, 375px,
  and 320px (loaded with `?static=1` for the routes flagged `static`, plain
  otherwise): no page or console error, no horizontal overflow
  (`document.documentElement.scrollWidth` at most 1px over the viewport —
  a fractional-device-scale rounding allowance, not real reflow slack), a
  settled motion state (0 running Web Animations), and an axe-core scan
  across `wcag2a`/`wcag2aa`/`wcag21aa`/`wcag22aa`/`best-practice` with 0
  violations at *any* impact level — the current tree is clean, so nothing
  here is grandfathered in. It also runs a JS-disabled pass at 375px for
  every `sharedNav` route, asserting the primary nav links
  (`nav.top .navlinks a`) are visible and `#menu-btn` is not (that's
  `assets/nojs.css`'s job — no JS, nothing should be pretending to be a
  disclosure button). Finally, a coverage test walks `git ls-files
  '*.html'` (falling back to a filesystem walk if git isn't available) and
  fails the build if any tracked `*.html` file besides `tools/og-card.html`
  is missing from `routes.json` — a new page can't ship uncovered.

  This absorbs and generalizes probe.cjs's `static`, `nojs`, and part of
  its `reflow` sections. It deliberately does **not** port the 320px /
  doubled-root-font stress variant of `reflow`: that check currently fails
  against two residual overflows (Trade RC, the Pomagotchi privacy/terms
  table headers) that STATUS.md records as accepted by design ("keep whole
  words by design"), so porting it verbatim would make every CI run red
  for a decision that's already been made, not a regression. If that
  decision changes, that stress test belongs back in this file.

- **`behavior.test.js`** — the interactive assertions: probe.cjs's
  `blocked` and `menu` sections and the page features added since:
  - *blocked*: the mobile menu still opens (and nothing throws) with
    `three.module.min.js`, `ScrollTrigger.min.js`, or `gsap.min.js`
    aborted.
  - *menu*: on `index.html`, Tab focus never leaves the open dialog's own
    controls, `role="dialog"`/`aria-modal="true"` are set, background
    content is marked `inert` while open and un-marked on close, Escape
    closes it and returns focus to `#menu-btn`, and choosing the Play
    link navigates to `play/` (the home page's wings are pages now, so the
    old `#books` / `#play` hash assertion became a navigation assertion).
    **Note:** this checks the invariant (a focus trap that never leaks
    focus outside the dialog), not a hardcoded element-by-element Tab
    sequence. `assets/js/nav.js` grew a dedicated in-dialog Close button
    partway through this suite's own build (a real, concurrent
    accessibility improvement, not something this ticket asked for) —
    the invariant-based check is correct before and after a change like
    that; a hardcoded sequence would not have been.
  - *transfer hush* (W24): the live demo in the Snappy Kit card on the Hush
    Hush Snap Snap page, which plays real Transfer Hush codes so a
    visitor's iPhone can receive a photograph from the screen. Nothing
    moves and `images/transfer-hush/frames.bin` is not fetched until the
    button is pressed; once pressed it draws two codes a second on a 375px
    canvas at the 80%-contrast grey; Stop, Pause motion, a hidden tab,
    narrowing below the desktop breakpoint, and three complete loops each
    stop it; under `?static=1`, Reduce Motion, and a stored pause it shows
    the still code and a sentence with no button, and even a scripted
    click fetches and draws nothing; it is not rendered at 375px. The
    frame data and the still are held to the hashes in
    `tools/transfer-hush/manifest.json`. The frames were rendered by the
    camera app's own encoder and proven against its decoder before they
    were committed; the tool that does that links the private app repo and
    is not in this repo, so a new photograph means regenerating the frames
    there and updating the manifest. **Not covered, and not coverable
    here:** a real iPhone receiving the photograph off a real screen.
  - *pinned masthead* (W21): on Pomagotchi, The Device and Hush Hush Snap
    Snap the existing masthead is `position: sticky` from 48em wide and
    30em tall. At 1280 and 900px wide it stays at the top after scrolling,
    is one row, and "Get the app" is the element actually hit at its own
    centre; an in-page jump and a focus move both land below the bar
    (`scroll-padding-top`), and that test fails if the padding is removed;
    at 375px and in a short window the bar scrolls away as before.
    Pomagotchi's bar is checked for contrast at full motion, with the
    Pause control visible, in all four times of day. Trade RC is not
    pinned: its masthead has no download control.
  - *compare tables* (W22): the collapsed "Compare plans" / "Compare
    tiers" tables on Hush Hush Snap Snap and Trade RC. `routes.test.js`
    only scans them closed, so this opens each one and checks axe, page
    overflow at 375 and 320px, the labelled focusable scroll region, the
    row counts, and that Left/Right arrow keys scroll the table instead
    of being taken by the page's own key handler.
  - *resize*: Trade RC loaded at 1280px and then resized to 375, back to
    1280, and to 375 again without a reload never overflows horizontally,
    and the stacked query pane (`#query-scene .q-dm`) sheds the 44px
    slide-in offset it carries in the side-by-side layout.
    `routes.test.js` only measures fresh loads, which never caught this.
  - *deep links*: arriving at `play/#the-device`, `play/#books`,
    `play/#apps-shelf` and `tools/#hush-hush-snap-snap` (the first shelf of
    each wing; the wing tops themselves have nothing to scroll to), and at
    `thedevice/index.html#instruments`, under full
    motion at 1366px, lands on the section (scrolled, and the target's top
    within 16px of the page's `scroll-padding-top`) on three fresh loads
    each, with each page's eager images (and two stylesheet-referenced
    fonts) held 400ms so `load` fires late. Every delayed arrival asserts
    that something was held and that `load` really fired after the hold, so
    a hold that matches nothing fails instead of passing vacuously. That
    delay made the old code fail: Chromium animated the arrival jump and
    ScrollTrigger's start-up refresh cancelled it, leaving the page at the
    top. No stylesheet asks for smooth scrolling any more, so an arrival
    never glides. It also checks that an arrival leaves no scroll-behavior
    on the page, that a rail link on `play/` still glides on a click
    (`paw-reveal.js` asks for it for that one jump), and that `?static=1`
    lands the same way.
  - *split: landing doors, wing pages, and old-link forwarding*: the home
    page was split into a doors-only landing page plus `play/`, `tools/` and
    `social/`. The three doors sit fully inside the first screen with no
    scrolling at 1366x768 and 375x812 (full motion and `?static=1`), live
    inside `main#main`, and each opens its page. The inline forwarder in
    `index.html` sends the old `#books`, `#the-device`, `#colophon` (and
    every other old id) to the page that holds it, under full motion with a
    delayed load, three arrivals each, landing precisely (the same
    scroll-padding-top check as a direct arrival); `#social` ends on `/social/` with no hash,
    `?static=1` survives the forward, `#about` stays on the landing page,
    and the old URL is replaced rather than pushed (Back leaves the site).
    Each wing page rests in its own palette with JavaScript off, under
    `?static=1`, under Reduce Motion and when paused; makes zero failed
    same-origin requests (a wrong `../`) and zero console errors in full
    motion; marks its own nav link `aria-current="page"` exactly once in
    the bar and once in the menu with a visible underline; and its moved
    specimens still work (the Device fortune on `play/`, the Hush Hush
    polaroid on `tools/`). The chapter-rail and wing-palette checks sit in
    the *wings* group, on `play/` and `tools/` (the rail exists only there).

- **`motion.test.js`** — the motion-policy assertions: probe.cjs's `gate`,
  `live`, `paused` and `quiet` sections, plus the craft pass's `cat menu`,
  `paw` and `craft` additions. `live` and `quiet` run on every route
  flagged `motion` in `routes.json`:
  - *cat menu*: opening `#menu-btn` under full motion shows `#menu-overlay`,
    focuses its first link, and marks the background `inert`; under
    Reduce Motion the overlay is visible immediately with zero running
    `document.getAnimations()` targeting it (nav.js's `setOpen()` calls
    `settleFullyOpen()` synchronously instead of animating in that case).
  - *paw*: the cross-document paw-print reveal (`assets/js/paw-head.js` +
    `assets/js/paw-reveal.js`) arms on a push navigation under full
    motion (the *control* case — proves the four negative cases below
    aren't vacuous), and never under `?static=1`, Reduce Motion, a stored
    `trp-motion=paused`, or a back/forward (traverse) navigation;
    `sessionStorage['trp-paw-origin']` is empty after every arrival. Every
    case here runs against its own dedicated server started with
    `{ cacheControl: 'max-age=600' }` (`tools/tests/lib/server.js`), not
    this file's shared no-store one: measured (installed Google Chrome,
    channel `'chrome'`, 153.0.8010.53), Chrome does not grant a
    cross-document view-transition opt-in for a document served
    `no-store`/`no-cache` — no-store 1/8, no-cache 0/8, max-age=600 8/8 —
    and the live site sends `max-age=600` (`curl -I
    https://thomasraypublishing.com/privacy.html`). Without that fix the
    four negative cases were passing vacuously: against `no-store`,
    Chrome rarely offered a transition to skip in the first place, so "no
    paw type" proved nothing. **Note on the assertion technique:** a
    `pagereveal` capture listener (installed before any page script, via
    `context.addInitScript`) must read `event.viewTransition.types` only
    *after* `event.viewTransition.ready` settles, not synchronously and
    not just after a microtask — confirmed empirically that reading it
    too early races paw-head.js's own (later-registered) listener,
    intermittently observing an empty set even though
    `.types.add('paw')` ran and threw nothing. A known-benign Chromium
    diagnostic ("...ViewTransition opt-in disabled", the same no-store
    cause above) is filtered out of the "no console errors" assertions
    rather than failing a test on an expected line — it shouldn't fire at
    all now that these tests run against `max-age=600`, but the filter is
    kept as a defensive backstop.
  - *craft*: a pressable control (`#menu-btn`) keeps `scale` at `none` on
    `:active` under Reduce Motion, and shrinks under full motion, which
    proves the check can fail.
  - *gate*: on the Hush Hush Snap Snap page, the ring/capture/hero
    animations only run when `html[data-motion="full"]`; every other value
    (absent, `static`, `reduced`, `paused`) settles. `scroll-behavior` is
    `auto` in every state.
  - *live*: emulating `prefers-reduced-motion: reduce` on each landing
    (the home page and the Play, Tools and Social pages included; no reload)
    lands on `data-motion="reduced"` and 0 running animations.
  - *paused*: seeding `localStorage.trp-motion=paused` before first paint
    (on `index.html`, `play/`, `tools/`, `social/`, the Hush Hush Snap Snap
    page, The Device, Ant Garden and Colophon) settles the page before any
    content ever moves.
  - *quiet*: the "Pause motion" / "Play motion" control — present and
    labeled correctly, pauses and resumes site-wide, survives a reload,
    hides under `?static=1` and under Reduce Motion (nothing left to
    pause), and meets the 44×44px minimum target at 375 and 320px.

- **`reset.test.js`** (TRC-1703): `reset-password.html` never leaks a
  recovery token, code or link-error text, however the link is shaped or
  however the password update turns out. The page is owned by the Trade RC
  app repo (`docs/reset-password.html` there); this copy must stay
  byte-identical to it, because the page's Content-Security-Policy pins its
  one inline script by sha256. It serves both Supabase projects (staging and
  production) from one URL, choosing the backend from the recovery token's
  `iss` claim against a two-entry allowlist, and talks to them with plain
  `fetch` (no supabase-js), so this suite stubs the NETWORK, not an SDK:
  Playwright routes answer for the two project origins, every other
  cross-origin request is aborted and counted, and tokens are synthetic and
  unsigned. The CSP is enforced in every test and a `securitypolicyviolation`
  listener fails any test the page violates its own policy in; "a stale
  sha256 pin is caught" proves that against a tampered copy of the page.
  Covered: each backend's token unlocks and updates against its own origin
  only; an unknown or look-alike issuer, a malformed, expired or non-recovery
  token, no token, a `?code=` link and a link error each lock the form with
  zero requests; update rejections (weak password with its reasons, same
  password, session gone, unrecognised) show fixed copy and never the
  server's text; a network failure and a 30 s timeout show Try again, and
  retry works; success shows the return link and ends the recovery session;
  Show/Hide (focus, value, no submit, locked-field reset, 44px targets);
  the 8-character hint; the fixed `mailto:` contact line (failure states
  only, nothing from the URL); the framed page; the no-JavaScript page. For
  every scenario the token, its payload, the code and the error text never
  reach the DOM or console, and the address bar is scrubbed. `routes.test.js`
  scans the page with axe too: axe is injected through the DevTools evaluate
  path (`lib/browser.js` `injectAxe`), not a script element, so the CSP is not
  bypassed there either.

- **`game.test.js`** — ported from `game-race.cjs`. Restarting The Device's
  memory challenge (mid-playback, inside the 900ms success delay, inside
  the 1000ms retry delay, or five rapid clicks) always yields exactly one
  "watch" and one "your turn" announcement, exactly 3 lit stones, nothing
  stuck lit, and every stone re-enabled. Runs in both `?static=1` and
  normal timing. Each test opens its own page and waits for "your turn",
  then watches 1.5 s more for a second round, so a slow runner cannot
  fail it.

- **`w56.test.js`** — the Pomeranian on her planet in the home page's header, in Chromium and WebKit: a silent picture with one button beside it, clear of the headline, introduction and doors at every width and text size, the pointed-at door's moon, still under every still state. The button is pressed by finger, mouse and keyboard at real places on the screen. A press plays one of three motions at random, so a test names the one it needs (`wants`) and the page's next two random numbers are chosen to match; one test leaves chance alone and presses 480 times. Each motion must leave everything exactly as it was, stop at once on Pause or off screen, and move nothing where motion is off. The planet's day and night colours are read from screenshots, with the visitor's clock set by the test.

- **`links.test.js`** — every internal `href`/`src`/`srcset` on every
  route in `routes.json` resolves to a file git tracks, in the same upper
  and lower case (`lib/site-files.js`; a Mac disk forgives both mistakes,
  GitHub Pages does not), and every same-page or cross-page `#fragment` exists on its target page. Pure
  filesystem + string parsing (no server, no browser). Resolution mirrors
  what a browser does when it resolves a relative URL against the page
  it's on, plus one rule specific to this site's production host: a path
  with no matching file or directory falls back to `<path>.html` — e.g.
  `pomagotchi/terms.html` links to
  `https://thomasraypublishing.com/pomagotchi/terms` (no extension), which
  is exactly how GitHub Pages serves that page live. That fallback is a
  resolution rule in this file only — `tools/tests/lib/server.js`
  deliberately does not implement it, because nothing in this suite ever
  navigates a browser straight to an extensionless route.
  Excluded, by design: external URLs, `mailto:`, `tel:`, and `traderc://`.

- **`cta.test.js`** — every App Store call-to-action points at the right
  product. On each page `products.json` names, every apps.apple.com link
  inside that product's listed CSS container(s) must equal its canonical
  URL exactly. Sitewide, every tracked `*.html` file is scanned as text for
  any `apps.apple.com/.../<slug>/id...` URL whose slug is one of the three
  products' slugs, wherever it appears (an `href`, a JSON-LD `installUrl`
  string) — it must match that product's canonical URL exactly, catching a
  wrong id or a country/locale drift anywhere on the site. Out of scope on
  purpose: the three iMessage sticker packs on `play/index.html` (different Apple
  apps entirely) and Apple's own generic destinations
  (`apps.apple.com/redeem`, `apps.apple.com/account/subscriptions`) — see
  the comment at the top of `products.json`.

  It also covers the W20 QR codes (the "scan with your iPhone" code beside
  each final App Store link, shown at desktop widths only). The codes are
  written by `tools/qr/build.swift` (macOS: Core Image encodes, Vision
  reads each file back and the build fails unless it decodes to the
  product's canonical URL), which records each file's URL and SHA-256 in
  `tools/qr/manifest.json`. No QR decoder runs in this suite; the test
  holds the committed SVG to that hash and the manifest's URL to
  `products.json`, then checks in a browser that the code is visible and
  loaded at 1280px, sits in the same block as the App Store link, names
  the product in its alt text, and takes no space at 375px. If a store URL
  changes, or a new product is added, rerun `swift tools/qr/build.swift`
  from the repo root and commit the SVGs and the manifest together.

- **`modules.test.js`** — every first-party ES module (listed explicitly —
  see the file) parses as one, using `vm.SourceTextModule` under
  `--experimental-vm-modules` (`node --check` treats a bare `.js` file as
  CommonJS, so it can't catch an ES-module-only syntax error). Ported from
  `check-esm.cjs`, plus `assets/js/quiet.js` — the "Pause motion" module,
  which `main.js`/`pomagotchi.js`/`thedevice.js`/`trade-rc.js`/`hhss.js`
  all `import`, and which that seed script's hand-written file list had
  missed — and `assets/js/paw-reveal.js` + `assets/js/craft.js`, added
  when the craft pass wired them into every public page. A second test
  fails if any page loads a module that is not on the list.

- **`w31.test.js`** — the sticker packs: the cards on `play/index.html`, the search data, the four pages that say how many there are and the home page figure all agree; addresses that have gone stay gone; and the cards make one row under the headline.
- **`w40.test.js`** — the page itself scrolls smoothly only after a click on an in-page link under full motion: never from a stylesheet, an arrival, Back, Pause or Reduce Motion.

- **`w41.test.js`** — Trade RC in Chromium and WebKit: no overflow at 320px with doubled text, no dithered portrait after Pause, the typing demo's text stays readable once, and no label on a plain `div` or `span`.

- **`site-rules.test.js`** — rules for the whole site, read from the files
  in under a second. The visit-counter tag, its one token and both CSP
  entries are on every public page and never on `reset-password.html` or
  `email-confirmed.html`; every JSON-LD block parses; `sitemap.xml` lists
  exactly the pages search engines may index; every share image exists;
  every address in `llms.txt` and the feed resolves; contact@ is the only
  address; and no wording in `retired.json` comes back. When a statement
  about an app is corrected, add a distinctive phrase from the old one to
  `retired.json`.

- **`email-confirmed.test.js`** — the sign-up page takes the token out of
  the address and the history entry, stores and shows none of it, asks the
  network for nothing, and picks the right message for an expired or
  failed link.

- **`blog.test.js`** — the Gazette's bookkeeping, from the files: every
  post is in the index, the feed, `sitemap.xml` and `routes.json`, in the
  same order, with its dates and search data in agreement.

- **`w49.test.js`** — the sky's clock never goes back, a paused sky is redrawn after a resize, a page restored by Back reads the stored motion choice (or keeps its own when the browser stores nothing), and card tilt returns after Play.
- **`w65.test.js`** (W65): Pomagotchi's Hide & Seek, the rules without a browser and the card in Chromium and WebKit on a paused clock.
- **`w66.test.js`** (W66): The Device's memory game and the reading it ends in, in Chromium and WebKit on a paused clock.
- **`w67.test.js`** (W67): Aunt Martha's Feed the Colony, the rules without a browser and the card in Chromium and WebKit on a paused clock.
- **`w73.test.js`** (W73): the top bar settles wherever the page stops, in Chromium and WebKit.
- **`w74.test.js`** (W74): turning Reduce Motion on or off always reaches the page, in Chromium and WebKit.

- **`w55.test.js`** — in Chromium and WebKit: nothing loops on a page whose scripts failed to load, and every page that loops shows its Pause button. A loop is frozen on its first frame until then, so nothing jumps when it starts. Every looping rule in a stylesheet must end with `animation-play-state: var(--loops, paused)`.

- **`craft.test.js`** — in Chromium and WebKit: scroll reveals settle and
  clean up after themselves, press and hover feedback really moves, the paw
  reveal and the page's own reveal never run together, and every transition
  the site had before the craft pass still runs with the same timing
  (`fixtures/transitions-baseline.json`). Also a size limit on the four
  craft files. Baseline selectors name the nearest id and
  then classes. Change a selector when an element moves, never a timing,
  and delete an entry only when its element or fade was removed on purpose.

- **`w44.test.js`** — The Device's stars stop on Pause; its stones and the Hush Hush Snap Snap demo button keep keyboard focus and their look while unavailable; the trophy label; Ant Garden never hides painted content.

## Adding a route or a product

- **New page:** add an entry to `routes.json` (`path`, and the `static` /
  `sharedNav` / `motion` flags for whatever the page actually has —
  see the comment at the top of the file for what each flag means). If you
  don't, `routes.test.js`'s coverage test fails the build the next time
  `npm test` runs, naming the missing path.
- **New blog post:** follow the steps at the top of
  `fixtures/blog-post-template.txt`. A post is listed by hand in
  `blog/index.html`, `blog/feed.xml`, `sitemap.xml` and `routes.json`;
  `blog.test.js` fails the build, naming the gap, if any of the four is
  missed, and it keeps `/blog/` out of search and the sitemap while the
  blog has no posts.
- **New product / App Store listing:** add an entry to `products.json`
  with its `slug` (the path segment right before `/id...` in its App Store
  URL), `appStoreId`, `canonicalUrl`, and the CSS container selector(s) on
  each page that carries its CTA. `cta.test.js` picks it up automatically —
  both the per-page container check and the sitewide slug-based scan.
- **New first-party ES module:** add its repo-relative path to the
  `MODULES` array at the top of `modules.test.js`.
- **New file of any kind:** `git add` it before running the suite. The link
  and site-rules tests only see what git tracks.

## The rule this suite follows

Everything under `tools/tests/`, plus `package.json`, `package-lock.json`,
the `node_modules/` line in `.gitignore`, `.github/workflows/ci.yml`, and
`lighthouserc.json`, is the full set of files this suite is allowed to
touch. It never edits any HTML/CSS/JS under the repo root or the app
folders — if a test run turns up a real defect in the site itself, that's
a finding to report and fix as its own change, not something to patch from
inside this suite.
