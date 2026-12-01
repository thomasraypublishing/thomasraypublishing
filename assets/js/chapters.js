/* ========================================================================
   chapters.js — chapter palette state machine.
   Sections carry data-world="hero|pom|device|hhss|tools|social|editorial". As each
   enters the viewport center, the page's CSS custom properties tween to
   that chapter's undertone and the WebGL atmosphere is told to morph.
   Also drives the progress rail on the pages that have one (Play, Tools).
   ======================================================================== */

/* Subtle undertone shifts on the cosmic base — ink stays cream so body
   text contrast never drops below AA. The wing pages rest in their own
   palette from CSS (body[data-wing] in styles.css, same values), so a page
   where this module never boots (no JS, ?static=1, Reduce Motion, paused)
   still reads in its own colours. Keep the two in step. */
const PALETTES = {
  hero:      { '--paper': '#0F0C1F', '--paper-2': '#17122B', '--cream-hi': '#1B1632', '--chapter-accent': '#F5B07A' },
  pom:       { '--paper': '#181023', '--paper-2': '#201631', '--cream-hi': '#251A38', '--chapter-accent': '#F5B07A' },
  device:    { '--paper': '#0C0A26', '--paper-2': '#141133', '--cream-hi': '#1A163C', '--chapter-accent': '#8478D8' },
  hhss:      { '--paper': '#170D17', '--paper-2': '#211421', '--cream-hi': '#281A28', '--chapter-accent': '#E8869A' },
  editorial: { '--paper': '#0F0C1F', '--paper-2': '#17122B', '--cream-hi': '#1B1632', '--chapter-accent': '#F5B07A' },
  // Tools wing: cool and exact. A bluer paper, periwinkle accent.
  tools:     { '--paper': '#0B0E22', '--paper-2': '#121634', '--cream-hi': '#171C3E', '--chapter-accent': '#8FA8FF' },
  // Social wing: the channel. Dark plum, acid green (the Trade RC identity).
  social:    { '--paper': '#1F0A28', '--paper-2': '#2A1036', '--cream-hi': '#32143F', '--chapter-accent': '#7FFF6B' },
};

/* The world a page opens in: a wing page rests in its wing's palette. */
const WING_WORLD = { play: 'pom', tools: 'tools', social: 'social' };

export function initChapters({ atmosphere, motion }) {
  const motionOn = () => (typeof motion === 'function' ? motion() : Boolean(motion));
  // Palettes go on <body>: the cosmic theme defines its custom properties
  // there, so body-level values are what the cascade actually uses.
  const root = document.body;
  const sections = Array.from(
    document.querySelectorAll('header[data-world], article[data-world], section[data-world], footer[data-world]'));
  let current = WING_WORLD[root.dataset.wing] ?? 'hero';

  /* The rail has one link per anchor on the page (Play: Top, Apps, Books,
     Stickers; Tools: Top, Hush Hush Snap Snap, Colophon; the landing page and
     Social have none). A link is active when its target is the nearest
     ancestor-or-self of the innermost active section, so a card inside a
     shelf lights the shelf's entry and a sub-section lights its own. Declared
     before any ScrollTrigger exists: when the page loads already scrolled,
     onEnter fires synchronously inside ScrollTrigger.create and reaches
     syncRail immediately. A page without a rail makes all of this a no-op. */
  const rail = document.getElementById('chapter-rail');
  const railLinks = rail
    ? Array.from(rail.querySelectorAll('a[href^="#"]')).map((a) => ({
        a,
        target: document.getElementById(decodeURIComponent(a.hash.slice(1))),
      })).filter((entry) => entry.target)
    : [];
  function syncRail(el) {
    if (!railLinks.length) return;
    let active = null;
    for (let node = el; node && !active; node = node.parentElement) {
      active = railLinks.find((entry) => entry.target === node) ?? null;
    }
    // The active section has no rail target of its own. Inside main (the
    // wing shelf's padding between two cards) the answer depends on position
    // alone, never on which entry was lit before: light the LAST rail entry,
    // in document order, whose target's top is at or above the 55% trigger
    // line. Outside main (the footer) the rail clears.
    if (!active && el && el.closest('main')) {
      const line = window.innerHeight * 0.55;
      for (const entry of railLinks) {
        if (entry.target.getBoundingClientRect().top <= line) active = entry;
      }
    }
    railLinks.forEach((entry) => {
      const on = entry === active;
      entry.a.classList.toggle('active', on);
      if (on) entry.a.setAttribute('aria-current', 'location');
      else entry.a.removeAttribute('aria-current');
    });
  }

  function enter(world, el) {
    // The rail follows the element even when the palette is already right
    // (Books and Stickers share the editorial palette with About).
    syncRail(el);
    if (world === current || !PALETTES[world]) return;
    current = world;
    atmosphere?.setWorld(world);
    gsap.to(root, {
      ...PALETTES[world],
      duration: motionOn() ? 1.4 : 0,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  }

  // Initial state first, mapped exactly as the triggers map it, so it can
  // never overwrite what a trigger sets while being created: the first
  // section in the document is where a page opens.
  syncRail(sections[0]);

  /* Worlds nest (a card inside its wing). Leaving a card while still inside
     the wing fires nothing on the wing, which was never left, and a jump
     across several boundaries fires callbacks in an order we do not
     control. So every toggle re-resolves from trigger state: triggers are
     in document order, so the last active one is the innermost world. */
  const triggers = [];
  function resolve() {
    let hit = null;
    triggers.forEach((t) => { if (t.isActive) hit = t; });
    if (hit) enter(hit.trigger.dataset.world, hit.trigger);
  }
  sections.forEach((el) => {
    triggers.push(ScrollTrigger.create({
      id: 'chapter:' + el.dataset.world,
      trigger: el,
      start: 'top 55%',
      end: 'bottom 55%',
      onToggle: resolve,
    }));
  });
  // Toggles fired during creation saw a partial list.
  resolve();

  // Feed raw scroll position to the canvas for parallax.
  if (atmosphere) {
    ScrollTrigger.create({
      id: 'chapter:scroll',
      start: 0,
      end: 'max',
      onUpdate: (self) => atmosphere.setScroll(self.scroll()),
    });
  }

  return { getWorld: () => current };
}
