/**
 * The lifecycle stage (components/home/Lifecycle.astro), scrubbed by the scroll with GSAP
 * ScrollTrigger. The stage is CSS-sticky inside a tall track; one timeline maps the track's
 * scroll to five beats: the opening line, then research, document, query and track.
 *
 * Motion rules (from the HyperFrames motion notes): words arrive with a blur, never a slide;
 * exits are shorter than entrances and overlap them; a landed line holds dead still; the
 * camera (the dial and the orb) eases both ways, the words land on a long tail.
 *
 * The stage runs only where it fits: a desktop window at least 600px tall, or a phone or
 * tablet at least 600px tall, without reduced motion. Elsewhere the section stays a list.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { driveOrb } from './orbs';

gsap.registerPlugin(ScrollTrigger);

const STAGED =
  '(prefers-reduced-motion: no-preference) and (min-width: 961px) and (min-height: 600px), ' +
  '(prefers-reduced-motion: no-preference) and (max-width: 960px) and (min-height: 600px)';

export function mountLifecycle(root: HTMLElement): void {
  const q = <T extends Element = HTMLElement>(s: string) => [...root.querySelectorAll<T>(s)];
  const track = root.querySelector<HTMLElement>('.track')!;
  const orb = root.querySelector<HTMLElement>('.orb')!;
  const panels = q('[data-panel]');
  const nodes = q<SVGGElement>('.node');
  const fills = q('.rail .fill');
  const buttons = q<HTMLButtonElement>('[data-goto]');
  const callouts = (i: number) => q(`[data-callout="${i}"]`);
  const beats = panels.length; // 5: the opening, then one per pillar

  const mm = gsap.matchMedia();
  mm.add(STAGED, () => {
    root.classList.add('is-staged');
    const desk = matchMedia('(min-width: 961px)').matches;
    const state = { pos: 0 };
    driveOrb(orb, 0);

    // Where everything stands on the opening beat.
    gsap.set(panels.slice(1), { autoAlpha: 0 });
    gsap.set(q('.wheel'), { svgOrigin: '300 300', rotation: 45 });
    gsap.set(q('.node text'), { transformOrigin: '50% 50%', rotation: -45 });
    gsap.set(q('.ring'), { strokeDashoffset: 1 });
    gsap.set(q('.ticks line'), { opacity: 0 });

    // The dial draws itself once, as the stage comes up.
    gsap.timeline({ scrollTrigger: { trigger: root, start: 'top 75%', once: true } })
      .to(q('.ring'), { strokeDashoffset: 0, duration: 1.8, ease: 'expo.out' })
      .to(q('.ticks line'), { opacity: 1, duration: 0.4, stagger: { each: 0.008, from: 'start' }, ease: 'power2.out' }, 0.2);

    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: {
        trigger: track,
        start: 'top top+=64',
        end: 'bottom bottom',
        scrub: 0.6,
        onUpdate: (st) => {
          const beat = Math.min(beats - 1, Math.floor(st.progress * beats + 0.0001));
          buttons.forEach((b, i) => b.classList.toggle('is-on', i + 1 === beat));
        },
      },
    });

    for (let b = 0; b < beats - 1; b++) {
      const t = b + 0.58; // the beat holds for its first 58%, then hands over
      const out = panels[b], inn = panels[b + 1];
      const outLines = out.querySelectorAll('.w, [data-line], [data-pop], .part');

      // Exit: blur out word by word, quicker than the entrance.
      tl.to(outLines, { opacity: 0, filter: 'blur(8px)', duration: 0.12, stagger: 0.004, ease: 'power3.in' }, t)
        .set(out, { autoAlpha: 0 }, t + 0.2);
      if (b > 0) {
        tl.to(callouts(b - 1).filter((e) => e.matches('.co')), { opacity: 0, filter: 'blur(6px)', duration: 0.1, ease: 'power3.in' }, t)
          .to(callouts(b - 1).flatMap((g) => [...g.querySelectorAll('path')]), { strokeDashoffset: -1, duration: 0.14, ease: 'power3.in' }, t)
          .set(callouts(b - 1), { autoAlpha: 0 }, t + 0.16);
      }

      // The camera: the dial turns the next pillar's node to the top, the orb dips and returns.
      const rot = -90 * b;
      tl.to(q('.wheel'), { rotation: rot, duration: 0.38, ease: 'power3.inOut' }, t)
        .to(q('.node text'), { rotation: -rot, duration: 0.38, ease: 'power3.inOut' }, t)
        .to(state, { pos: b + 1, duration: 0.38, ease: 'power2.inOut', onUpdate: () => driveOrb(orb, state.pos) }, t)
        .to(orb, { scale: 0.93, duration: 0.19, ease: 'power2.in' }, t)
        .to(orb, { scale: 1, duration: 0.24, ease: 'expo.out' }, t + 0.19)
        .to(q('.arc'), { attr: { 'stroke-dashoffset': 1 - b / 4 }, duration: 0.38, ease: 'power2.inOut' }, t);
      nodes.forEach((n, i) => {
        const c = n.querySelector('circle');
        if (i === b) tl.to(c, { attr: { r: 10 }, fill: '#ff5a2a', stroke: '#ff5a2a', duration: 0.2, ease: 'expo.out' }, t + 0.2);
        if (i === b - 1) tl.to(c, { attr: { r: 6 }, fill: '#0b0a09', duration: 0.12, ease: 'power2.out' }, t);
      });

      // Entrance: the next panel's words land with a blur, then its line, then its two products.
      tl.set(inn, { autoAlpha: 1 }, t + 0.1)
        .fromTo(inn.querySelectorAll('.num'), { opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.12, ease: 'expo.out' }, t + 0.12)
        .fromTo(inn.querySelectorAll('.w'), { opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.16, stagger: 0.014, ease: 'expo.out' }, t + 0.15)
        .fromTo(inn.querySelectorAll('.line, .lead'), { opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.18, ease: 'power4.out' }, t + 0.26)
        // The parts: hairlines draw across, pills and lines land, each check ticks in turn.
        .fromTo(inn.querySelectorAll('.part'), { borderTopColor: 'rgba(241,238,224,0)' }, { borderTopColor: 'rgba(241,238,224,0.12)', duration: 0.12 }, t + 0.3)
        .fromTo(inn.querySelectorAll('[data-pop]'), { opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.12, stagger: 0.022, ease: 'expo.out' }, t + 0.32)
        .fromTo(inn.querySelectorAll('.checks path'), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.08, stagger: 0.022, ease: 'power3.out' }, t + 0.36);
      if (desk) {
        const leads = callouts(b).filter((e) => e.matches('.lead-line'));
        const labels = callouts(b).filter((e) => e.matches('.co'));
        tl.set([...leads, ...labels], { autoAlpha: 1 }, t + 0.22)
          .fromTo(leads.flatMap((g) => [...g.querySelectorAll('path')]), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.2, stagger: 0.05, ease: 'power3.out' }, t + 0.24)
          .fromTo(leads.flatMap((g) => [...g.querySelectorAll('circle')]), { scale: 0, transformOrigin: '50% 50%' }, { scale: 1, duration: 0.08, stagger: 0.05, ease: 'back.out(1.4)' }, t + 0.22)
          .fromTo(labels, { opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.14, stagger: 0.05, ease: 'expo.out' }, t + 0.34);
      }
      // The rail fills through the pillar's own beat.
      if (fills[b]) tl.fromTo(fills[b], { scaleX: 0 }, { scaleX: 1, duration: 1, ease: 'none' }, b + 1);
    }
    tl.to({}, { duration: 0.001 }, beats); // the last pillar holds to the end of the track

    // The rail jumps to a pillar, just after its words have landed.
    const go = (e: Event) => {
      const i = Number((e.currentTarget as HTMLElement).dataset.goto);
      const st = tl.scrollTrigger!;
      const y = st.start + ((i - 1 + 0.98) / beats) * (st.end - st.start);
      const lenis = (window as unknown as { alphaLenis?: { scrollTo: (y: number, o?: object) => void } }).alphaLenis;
      if (lenis) lenis.scrollTo(y, { duration: 1.2 }); else window.scrollTo({ top: y, behavior: 'smooth' });
    };
    buttons.forEach((b) => b.addEventListener('click', go));

    return () => {
      buttons.forEach((b) => b.removeEventListener('click', go));
      root.classList.remove('is-staged');
      driveOrb(orb, null);
    };
  });

  // Fonts and the orb's canvas settle the layout late; measure again once they have.
  document.fonts?.ready.then(() => ScrollTrigger.refresh());
}
