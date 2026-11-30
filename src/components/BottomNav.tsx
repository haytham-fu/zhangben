import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { NavCuteIcon, type NavIconId } from './CuteIcons';

export type TabId = 'home' | 'calendar' | 'add' | 'wallets' | 'pantry' | 'list' | 'settings';

const TABS: { id: TabId; icon: NavIconId; label: string }[] = [
  { id: 'home', icon: 'home', label: '总览' },
  { id: 'calendar', icon: 'calendar', label: '日历' },
  { id: 'add', icon: 'add', label: '记账' },
  { id: 'wallets', icon: 'wallets', label: '小荷包' },
  { id: 'pantry', icon: 'pantry', label: '冰箱' },
  { id: 'list', icon: 'list', label: '流水' },
  { id: 'settings', icon: 'settings', label: '设置' },
];

interface Props {
  active: TabId;
  onChange: (tab: TabId) => void;
}

interface BlobRect {
  left: number;
  width: number;
  height: number;
  top: number;
}

const PAD_X = 2;
const PAD_Y = 2;

function rectForButton(nav: HTMLElement, btn: HTMLElement): BlobRect {
  const nr = nav.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  return {
    left: br.left - nr.left + PAD_X,
    width: Math.max(0, br.width - PAD_X * 2),
    height: Math.max(0, br.height - PAD_Y * 2),
    top: br.top - nr.top + PAD_Y,
  };
}

/**
 * Floating Liquid Glass Capsule Dock (inspired by Apple iOS 26 / Breeze):
 * - Supports both crisp tap switching AND silky finger-slide scrubbing on mobile.
 * - Translucent specular glass droplet stretches elastically with velocity and snaps with Q-bounce spring.
 */
export function BottomNav({ active, onChange }: Props) {
  const navRef = useRef<HTMLElement>(null);
  const btnRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const [blob, setBlob] = useState<BlobRect>({ left: 0, width: 0, height: 0, top: 0 });
  const [ready, setReady] = useState(false);
  const [bump, setBump] = useState(false);
  const [stretchX, setStretchX] = useState(1);
  const [stretchY, setStretchY] = useState(1);
  const [travelDir, setTravelDir] = useState<1 | -1 | 0>(0);
  const [dragging, setDragging] = useState(false);
  const [dragHoverTab, setDragHoverTab] = useState<TabId | null>(null);

  const reduceMotion = useRef(false);
  const prevActive = useRef(active);
  const dragRef = useRef<{
    pointerId: number | null;
    startX: number;
    lastX: number;
    lastTime: number;
    activeDrag: boolean;
    suppressNextClick: boolean;
  }>({
    pointerId: null,
    startX: 0,
    lastX: 0,
    lastTime: 0,
    activeDrag: false,
    suppressNextClick: false,
  });

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reduceMotion.current = mq.matches;
    const onMq = () => {
      reduceMotion.current = mq.matches;
    };
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);

  const measureTab = useCallback((tabId: TabId) => {
    const nav = navRef.current;
    const btn = btnRefs.current[tabId];
    if (!nav || !btn) return null;
    return rectForButton(nav, btn);
  }, []);

  const measureActive = useCallback(() => {
    const r = measureTab(active);
    if (!r) return;
    setBlob(r);
    setReady(true);
  }, [active, measureTab]);

  useLayoutEffect(() => {
    if (!dragRef.current.activeDrag) {
      measureActive();
    }
  }, [measureActive, active]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const ro = new ResizeObserver(() => {
      if (!dragRef.current.activeDrag) measureActive();
    });
    ro.observe(nav);
    window.addEventListener('resize', measureActive);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measureActive);
    };
  }, [measureActive]);

  // Q-bounce stretch animation when switching tabs via tap
  useEffect(() => {
    if (reduceMotion.current || dragRef.current.activeDrag) {
      setBump(false);
      if (!dragRef.current.activeDrag) {
        setStretchX(1);
        setStretchY(1);
        setTravelDir(0);
      }
      prevActive.current = active;
      return;
    }
    const prev = prevActive.current;
    prevActive.current = active;
    if (prev === active) return;

    const prevIdx = TABS.findIndex((t) => t.id === prev);
    const nextIdx = TABS.findIndex((t) => t.id === active);
    const dir: 1 | -1 | 0 =
      prevIdx < 0 || nextIdx < 0 ? 0 : nextIdx > prevIdx ? 1 : nextIdx < prevIdx ? -1 : 0;
    const dist = Math.min(3, Math.abs(nextIdx - prevIdx));
    setTravelDir(dir);
    setStretchX(1 + 0.08 + dist * 0.035);
    setStretchY(0.95);
    setBump(false);
    const raf = window.requestAnimationFrame(() => setBump(true));
    const settle = window.setTimeout(() => {
      setStretchX(1);
      setStretchY(1);
      setTravelDir(0);
    }, 170);
    const clearBump = window.setTimeout(() => setBump(false), 380);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      window.clearTimeout(clearBump);
    };
  }, [active]);

  const tabAtClientX = useCallback((clientX: number): TabId => {
    const nav = navRef.current;
    if (!nav) return active;
    const nr = nav.getBoundingClientRect();
    const rel = Math.max(0, Math.min(nr.width - 1, clientX - nr.left));
    const idx = Math.min(TABS.length - 1, Math.max(0, Math.floor((rel / nr.width) * TABS.length)));
    return TABS[idx].id;
  }, [active]);

  function handlePointerDown(e: ReactPointerEvent<HTMLElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      lastX: e.clientX,
      lastTime: performance.now(),
      activeDrag: false,
      suppressNextClick: false,
    };
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLElement>) {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    const nav = navRef.current;
    if (!nav) return;

    const dxFromStart = e.clientX - d.startX;
    if (!d.activeDrag) {
      if (Math.abs(dxFromStart) < 7) return;
      d.activeDrag = true;
      d.suppressNextClick = true;
      setDragging(true);
      try {
        nav.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }

    const nr = nav.getBoundingClientRect();
    const itemWidth = nr.width / TABS.length;
    const pillWidth = Math.max(0, itemWidth - PAD_X * 2);
    const minLeft = PAD_X;
    const maxLeft = Math.max(minLeft, nr.width - pillWidth - PAD_X);
    const targetLeft = Math.max(minLeft, Math.min(maxLeft, e.clientX - nr.left - pillWidth / 2));

    const now = performance.now();
    const dt = Math.max(8, now - d.lastTime);
    const vx = (e.clientX - d.lastX) / dt; // px per ms
    d.lastX = e.clientX;
    d.lastTime = now;

    if (!reduceMotion.current) {
      const speed = Math.min(1.6, Math.abs(vx));
      setStretchX(1 + 0.05 + speed * 0.14);
      setStretchY(1.04 - speed * 0.06);
      setTravelDir(vx > 0.03 ? 1 : vx < -0.03 ? -1 : 0);
    }

    setBlob((prev) => ({
      ...prev,
      left: targetLeft,
      width: pillWidth,
    }));

    const hovered = tabAtClientX(e.clientX);
    setDragHoverTab(hovered);
    if (hovered !== active) {
      prevActive.current = hovered;
      onChange(hovered);
    }
  }

  function finishDrag(e: ReactPointerEvent<HTMLElement>) {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    const wasDragging = d.activeDrag;
    d.pointerId = null;
    d.activeDrag = false;

    const nav = navRef.current;
    if (nav && wasDragging) {
      try {
        if (nav.hasPointerCapture(e.pointerId)) nav.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }

    if (wasDragging) {
      const finalTab = tabAtClientX(e.clientX);
      setDragging(false);
      setDragHoverTab(null);
      setStretchX(1);
      setStretchY(1);
      setTravelDir(0);
      if (finalTab !== active) {
        onChange(finalTab);
      }
      const r = measureTab(finalTab);
      if (r) setBlob(r);
      if (!reduceMotion.current) {
        setBump(true);
        window.setTimeout(() => setBump(false), 320);
      }
      window.setTimeout(() => {
        dragRef.current.suppressNextClick = false;
      }, 60);
    }
  }

  const origin =
    travelDir > 0 ? 'left center' : travelDir < 0 ? 'right center' : 'center center';
  const visualActive = dragging && dragHoverTab ? dragHoverTab : active;

  return (
    <nav
      ref={navRef}
      className={`bottom-nav bottom-nav-7 liquid-dock ${dragging ? 'liquid-dock--dragging' : ''}`}
      aria-label="主导航"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <span
        className={[
          'dock-liquid-blob',
          ready ? 'dock-liquid-blob--ready' : '',
          dragging ? 'dock-liquid-blob--dragging' : '',
          bump ? 'dock-liquid-blob--bump' : '',
          stretchX > 1.03 ? 'dock-liquid-blob--morph' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-hidden
        style={{
          transform: `translate3d(${blob.left}px, ${blob.top}px, 0) scaleX(${stretchX}) scaleY(${stretchY})`,
          width: blob.width,
          height: blob.height,
          transformOrigin: origin,
        }}
      />
      {TABS.map((t) => {
        const isCurrent = visualActive === t.id;
        return (
          <button
            key={t.id}
            type="button"
            ref={(el) => {
              btnRefs.current[t.id] = el;
            }}
            className={`nav-item ${isCurrent ? 'active' : ''} ${
              isCurrent && bump ? 'nav-item--pop' : ''
            }`}
            onClick={() => {
              if (dragRef.current.suppressNextClick) return;
              onChange(t.id);
            }}
          >
            <span className="nav-icon">
              <NavCuteIcon id={t.icon} size={23} />
            </span>
            <span className="nav-label">{t.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
