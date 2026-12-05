"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

/*
 * Home hero: a scroll story around the 3D model of Golden Square, Benghazi (ALQUDRA's office).
 * The scene itself (model, light, camera path) lives in golden-square-scene.ts.
 *   Scene 1  late afternoon, street corner -> what we do (the H1, server-rendered)
 *   Scene 2  night falls, LED lines draw  -> how we work
 *   Scene 3  the 4th floor lights up      -> where we work (pinned label)
 *   Scene 4  aerial, the ALQUDRA ring     -> the brand line
 * three.js is loaded only after the first paint; until then (and without WebGL) the poster shows.
 * Reduced motion: no scroll story, a single still frame with the first scene.
 */

export type HeroScene = { kicker: string; title: string; text: string };
export type HeroProps = {
  rtl: boolean;
  eyebrow: string;
  title: string;
  text: string;
  primary: { label: string; href: string };
  secondary: { label: string; href: string };
  scenes: [HeroScene, HeroScene, HeroScene]; // scenes 2, 3, 4
  finalButton: { label: string; href: string };
  floorLabel: string;
  modelNote: string;
  scrollLabel: string;
  poster: string;
  model: string;
};

// The bundled still exists in four crops, each the exact first frame of the 3D scene, so the fade between them is invisible.
// An image chosen in the dashboard is used as it is.
const STILL = "/images/hero-golden-square-v2.jpg";

/** "Every line, *set in place.*" -> the starred words in Patina. */
function Marked({ text }: { text: string }): ReactNode {
  const parts = text.split(/\*([^*]+)\*/g);
  return parts.map((part, i) => (i % 2 ? <em key={i} className="text-patina-400 not-italic">{part}</em> : part));
}

// Scene windows on the 0..1 scroll progress.
const BEATS: [number, number][] = [
  [0, 0.2],
  [0.24, 0.46],
  [0.5, 0.72],
  [0.78, 1.01],
];

export function GoldenSquareHero(props: HeroProps) {
  const { rtl, eyebrow, title, text, primary, secondary, scenes, finalButton, floorLabel, modelNote, scrollLabel, poster, model } = props;
  const storyRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  const [beat, setBeat] = useState(0);
  const [ready, setReady] = useState(false);
  const [pinOn, setPinOn] = useState(false);
  const [noGL, setNoGL] = useState(false);
  const still = noGL; // no WebGL / model

  useEffect(() => {
    // Reduced motion: keep the scroll story, drop the ambient animation (LED shimmer, mouse sway).
    const ambient = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const canvas = canvasRef.current!;
      const stage = stageRef.current!;
      const story = storyRef.current!;
      const { createGoldenSquareScene } = await import("./golden-square-scene");
      const small = window.matchMedia("(max-width: 760px)").matches;
      const view = await createGoldenSquareScene(canvas, { model, small, rtl, cancelled: () => disposed }).catch(() => {
        if (!disposed) setNoGL(true); // no WebGL, or the model did not load: the still image stays
        return null;
      });
      if (!view) return;
      if (disposed) return view.dispose();

      const clamp = (x: number) => Math.min(1, Math.max(0, x));
      let target = 0;
      let prog = 0;
      let last = performance.now();
      let mx = 0;
      let my = 0;
      let pmx = 0;
      let pmy = 0;
      let lastBeat = -1;
      let lastPin = false;

      const readScroll = () => {
        const r = story.getBoundingClientRect();
        target = clamp(-r.top / Math.max(1, r.height - window.innerHeight));
      };
      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== "mouse") return;
        mx = e.clientX / window.innerWidth - 0.5;
        my = e.clientY / window.innerHeight - 0.5;
      };
      const resize = () => view.resize(stage.clientWidth, stage.clientHeight);

      const draw = (p: number, time: number) => {
        const { focus, pin } = view.render(p, time, pmx, pmy);
        const b = BEATS.findIndex(([a, z]) => p >= a && p < z);
        if (b !== lastBeat) {
          lastBeat = b;
          setBeat(b);
        }
        if (focus > 0.05 && pinRef.current) pinRef.current.style.transform = `translate(${pin.x}px, ${pin.y}px)`;
        const on = focus > 0.6;
        if (on !== lastPin) {
          lastPin = on;
          setPinOn(on);
        }
        if (ringRef.current) ringRef.current.style.strokeDashoffset = (113.1 * (1 - p)).toFixed(1);
      };

      let visible = true;
      let raf = 0;
      let idle = 0;
      const frame = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        prog += (target - prog) * (1 - Math.exp(-dt * 7));
        pmx += (mx - pmx) * (1 - Math.exp(-dt * 3));
        pmy += (my - pmy) * (1 - Math.exp(-dt * 3));
        // Nothing moving: by day draw nothing at all; after dark every 3rd frame is enough for the slow LED shimmer.
        const moving = Math.abs(target - prog) > 2e-4 || Math.abs(mx - pmx) + Math.abs(my - pmy) > 2e-3;
        idle = moving ? 0 : idle + 1;
        if (idle < 8 || (ambient && prog > 0.14 && idle % 3 === 0)) draw(prog, ambient ? now : 0);
        if (visible) raf = requestAnimationFrame(frame);
      };

      const onResize = () => {
        resize();
        idle = 0;
      };
      resize();
      readScroll();
      prog = target;
      window.addEventListener("scroll", readScroll, { passive: true });
      if (ambient) window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("resize", onResize);
      const io = new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        if (visible) {
          last = performance.now();
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(frame);
        }
      });
      io.observe(stage);
      draw(prog, performance.now());
      setReady(true);

      cleanup = () => {
        cancelAnimationFrame(raf);
        io.disconnect();
        window.removeEventListener("scroll", readScroll);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("resize", onResize);
        view.dispose();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [model, rtl]);

  const scenesAll = [{ kicker: eyebrow, title, text }, ...scenes];
  const activeBeat = still ? 0 : beat;

  return (
    <section ref={storyRef} aria-label={eyebrow} className={`aq-scroll-story relative bg-navy-900 text-paper ${still ? "" : "h-[520vh]"}`}>
      <div ref={stageRef} className="on-dark sticky top-0 h-svh overflow-hidden">
        {/* The still image is only the fallback for devices without 3D. Where 3D works the stage opens on
            the dark background and the scene fades in, so the load never flashes pale or jumps. */}
        {still && (
          <picture>
            {poster === STILL && <source media="(orientation: portrait)" srcSet={STILL.replace(".jpg", rtl ? "-phone-ar.jpg" : "-phone.jpg")} />}
            <img src={poster === STILL && rtl ? STILL.replace(".jpg", "-ar.jpg") : poster} alt="" fetchPriority="high" className="absolute inset-0 size-full object-cover" />
          </picture>
        )}
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 size-full transition-opacity duration-[1200ms] ease-settle ${ready && !still ? "opacity-100" : "opacity-0"}`}
          aria-hidden
        />
        {/* Copy side shade (start side) + bottom shade on phones */}
        <div
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgb(8_21_33/0.74)_0%,rgb(8_21_33/0.3)_42%,transparent_65%),linear-gradient(0deg,rgb(8_21_33/0.6),transparent_30%)] rtl:bg-[linear-gradient(270deg,rgb(8_21_33/0.74)_0%,rgb(8_21_33/0.3)_42%,transparent_65%),linear-gradient(0deg,rgb(8_21_33/0.6),transparent_30%)] max-md:bg-[linear-gradient(0deg,rgb(8_21_33/0.92)_0%,rgb(8_21_33/0.6)_40%,transparent_64%)] portrait:bg-[linear-gradient(0deg,rgb(8_21_33/0.92)_0%,rgb(8_21_33/0.6)_40%,transparent_64%)] rtl:portrait:bg-[linear-gradient(0deg,rgb(8_21_33/0.92)_0%,rgb(8_21_33/0.6)_40%,transparent_64%)] rtl:max-md:bg-[linear-gradient(0deg,rgb(8_21_33/0.92)_0%,rgb(8_21_33/0.6)_40%,transparent_64%)] short:bg-[linear-gradient(90deg,rgb(8_21_33/0.8)_0%,rgb(8_21_33/0.35)_46%,transparent_66%)] rtl:short:bg-[linear-gradient(270deg,rgb(8_21_33/0.8)_0%,rgb(8_21_33/0.35)_46%,transparent_66%)]"
          aria-hidden
        />

        <div className="container-x relative h-full">
          {scenesAll.map((s, i) => {
            const on = activeBeat === i;
            const Heading = i === 0 ? "h1" : "h2";
            return (
              <div
                key={i}
                aria-hidden={!on}
                data-on={on}
                className={`aq-scene absolute inset-x-4 max-w-[36rem] sm:inset-x-8 xl:inset-x-10 max-md:bottom-24 md:top-1/2 md:-translate-y-1/2 short:top-[calc(50%+1.75rem)] short:bottom-auto short:max-w-[46%] short:-translate-y-1/2 ${
                  on ? "opacity-100" : "pointer-events-none translate-y-4 opacity-0 md:-translate-y-[calc(50%-16px)] short:-translate-y-[calc(50%-16px)]"
                }`}
              >
                <p className="label-mono flex items-center gap-4 text-white/65 short:text-[10px]">
                  <span className="h-px w-10 bg-white/40" aria-hidden />
                  {s.kicker}
                </p>
                <Heading className={`mt-6 font-display font-bold tracking-[-0.035em] text-balance text-white rtl:tracking-normal short:mt-3 ${i === 0 ? "text-[2.15rem] leading-[1.08] sm:text-5xl lg:text-[3.6rem] rtl:leading-[1.35]" : "display"} short:text-[clamp(1.3rem,3.3vw,1.75rem)] short:leading-[1.08]`}>
                  <Marked text={s.title} />
                </Heading>
                <p className="mt-5 max-w-[44ch] text-base leading-relaxed text-steel-200 sm:text-lg short:mt-2.5 short:line-clamp-2 short:text-[13px] short:leading-snug">{s.text}</p>
                {i === 0 && (
                  <div className="mt-8 flex flex-wrap gap-3 short:mt-3.5">
                    <Link href={primary.href} tabIndex={on ? 0 : -1} className="btn-light">
                      {primary.label}
                      <ArrowRight className="flip-rtl size-4" aria-hidden />
                    </Link>
                    <Link href={secondary.href} tabIndex={on ? 0 : -1} className="btn-ghost short:hidden">
                      {secondary.label}
                    </Link>
                  </div>
                )}
                {i === 3 && (
                  <Link href={finalButton.href} tabIndex={on ? 0 : -1} className="btn-light mt-8 short:mt-3.5">
                    {finalButton.label}
                    <ArrowRight className="flip-rtl size-4" aria-hidden />
                  </Link>
                )}
              </div>
            );
          })}
        </div>

        {/* The 4th-floor pin follows the building */}
        <div ref={pinRef} dir="ltr" className={`pointer-events-none absolute top-0 left-0 transition-opacity duration-[280ms] ${pinOn ? "opacity-100" : "opacity-0"}`} aria-hidden>
          <span className="absolute -mt-[7px] -ml-[7px] size-3.5 rounded-full bg-patina-400 shadow-[0_0_0_6px_rgb(111_193_182/0.25),0_0_24px_rgb(111_193_182/0.9)]" />
          <span className="absolute -top-px h-px w-16 bg-patina-400" />
          <span className="absolute -top-7 left-16 rounded-[2px] border border-patina-400/50 bg-navy-900/85 px-3.5 py-2 whitespace-nowrap backdrop-blur-sm">
            <span className="block font-mono text-[11px] tracking-[0.12em] text-patina-400 uppercase" dir="auto">{floorLabel}</span>
            <b className="block text-[15px] tracking-wide">ALQUDRA</b>
          </span>
        </div>

        {/* Bottom bar: honesty label, scroll hint, progress ring */}
        <div className="container-x pointer-events-none absolute inset-x-0 bottom-6 flex items-end justify-between gap-4">
          <p className="label-mono text-[11px] text-steel-300/80 max-md:hidden">{modelNote}</p>
          {!still && (
            <p className={`label-mono flex flex-col items-center gap-2 text-[11px] text-steel-300 transition-opacity duration-[280ms] max-md:hidden ${activeBeat <= 0 ? "opacity-100" : "opacity-0"}`} aria-hidden>
              {scrollLabel}
              <span className="block h-7 w-px bg-gradient-to-b from-steel-300 to-transparent" />
            </p>
          )}
          {!still && (
            <div className="flex items-center gap-3 font-mono text-[11px] tracking-[0.14em] text-steel-300" aria-hidden>
              <span dir="ltr">0{Math.max(0, activeBeat)} / 03</span>
              <svg viewBox="0 0 44 44" className="size-10 -rotate-90">
                <circle cx="22" cy="22" r="18" fill="none" stroke="rgb(243 240 232 / 0.15)" strokeWidth="3" />
                <circle ref={ringRef} cx="22" cy="22" r="18" fill="none" stroke="var(--color-patina-400)" strokeWidth="3" strokeDasharray="113.1" strokeDashoffset="113.1" />
              </svg>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
