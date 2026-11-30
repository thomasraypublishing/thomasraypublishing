/* ========================================================================
   chapters.js — chapter palette state machine.
   Sections carry data-world="hero|pom|device|hhss|tools|social|editorial". As each
   enters the viewport center, the page's CSS custom properties tween to
   that chapter's undertone and the WebGL atmosphere is told to morph.
   Also drives the desktop progress rail.
   ======================================================================== */

/* Subtle undertone shifts on the cosmic base — ink stays cream so body
   text contrast never drops below AA. */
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

/* The progress rail has one entry per wing, keyed by data-world (hero, pom,
   hhss, social, editorial). Every other world folds into the wing it lives
   in: The Device sits in Play, the tools card in Tools. */
const RAIL_WORLD = { device: 'pom', tools: 'hhss' };
/* Books and Stickers carry the editorial palette but live inside the Play
   wing, so the wing the element sits in decides which rail entry lights. */
const WING_RAIL = { play: 'pom', tools: 'hhss', social: 'social' };
const railFor = (world, el) => WING_RAIL[el?.closest('.wing')?.id] ?? RAIL_WORLD[world] ?? world;

export function initChapters({ atmosphere, motion }) {
  const motionOn = () => (typeof motion === 'function' ? motion() : Boolean(motion));
  // Palettes go on <body>: the cosmic theme defines its custom properties
  // there, so body-level values are what the cascade actually uses.
  const root = document.body;
  const sections = Array.from(
    document.querySelectorAll('header[data-world], article[data-world], section[data-world], footer[data-world]'));
  let current = 'hero';

  // Declared before any ScrollTrigger exists: when the page loads already
  // scrolled (e.g. a reload mid-page), onEnter fires synchronously inside
  // ScrollTrigger.create and reaches syncRail immediately.
  const rail = document.getElementById('chapter-rail');
  function syncRail(world) {
    if (!rail) return;
    rail.querySelectorAll('a').forEach((a) => {
      const on = a.dataset.world === world;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    });
  }

  function enter(world, el) {
    // The rail follows the element even when the palette is already right
    // (Books and Stickers share the editorial palette with About).
    syncRail(railFor(world, el));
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
  // never overwrite what a trigger sets while being created.
  syncRail(railFor(current, null));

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
