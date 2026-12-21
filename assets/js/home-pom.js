/* home-pom.js — where the Pomeranian on the home page looks: at the door
   that is pointed at, focused or pressed, whose moon lights and, for Play,
   sets her tail wagging. It only sets two classes and three custom
   properties; assets/css/home-pom.css decides what moves, so the motion
   policy (motion.js) applies without any work here. No animation loop. */

const hero = document.querySelector('.hero--landing');
const scene = hero?.querySelector('.pomscene');
const pom = scene?.querySelector('.pom');

if (pom) {
  const doors = [...hero.querySelectorAll('.door')];
  const moons = scene.querySelectorAll('.moon');
  const clamp = (v) => Math.max(-1, Math.min(1, v)).toFixed(2);

  const look = (door) => {
    const key = door ? /door--(\w+)/.exec(door.className)?.[1] : null;
    moons.forEach((m) => m.classList.toggle('on', m.classList.contains(`moon--${key}`)));
    pom.classList.toggle('wag', key === 'play');

    const from = pom.getBoundingClientRect();
    if (!door || !from.width) {
      ['--gx', '--gy', '--tilt'].forEach((p) => pom.style.removeProperty(p));
      return;
    }
    const to = door.getBoundingClientRect();
    pom.style.setProperty('--gx', clamp((to.left + to.width / 2 - (from.left + from.width / 2)) / 300));
    pom.style.setProperty('--gy', clamp((to.top + to.height / 2 - (from.top + from.height * 0.42)) / 260));
    pom.style.setProperty('--tilt', key === 'social' ? '8' : '0');
  };

  // Leaving one door hands her back to the one the keyboard is still on.
  const keyboardDoor = () => doors.find((d) => d.matches(':focus-visible'));

  doors.forEach((door) => {
    ['pointerenter', 'pointerdown', 'focus'].forEach((type) => door.addEventListener(type, () => look(door)));
    door.addEventListener('pointerleave', () => look(keyboardDoor()));
    door.addEventListener('blur', () => look(doors.find((d) => d.matches(':hover'))));
  });
  // Back from a wing page can restore this page mid-look.
  window.addEventListener('pageshow', (e) => { if (e.persisted) look(keyboardDoor()); });

  // Nothing animates while the header is out of sight.
  new IntersectionObserver(([entry]) => scene.classList.toggle('is-off', !entry.isIntersecting)).observe(hero);
}
