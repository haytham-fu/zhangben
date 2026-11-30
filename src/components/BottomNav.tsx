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

const PAD_X = 3;
const PAD_Y = 3;

function rubberBand(overshoot: number, maxStretch = 38): number {
  const abs = Math.abs(overshoot);
  if (abs === 0) return 0;
  const damped = (1 - 1 / ((abs * 0.55) / maxStretch + 1)) * maxStretch;
  return overshoot < 0 ? -damped : damped;
}

/**
 * Apple iOS 26 Liquid Glass Floating Capsule Dock:
 * - Real-time 60/120fps dual-spring physics (asymmetric leading & trailing edges)
 *   so the crystal glass droplet stretches like liquid when sliding and settles
 *   with an authentic Q-bounce jelly wobble.
 * - Swells & lifts on touch/drag (never shrinks), rubber-bands at ends,
 *   and magnifies the icon underneath like an optical lens.
 */
export function BottomNav({ active, onChange }: Props) {
  const navRef = useRef<HTMLElement>(null);
  const blobRef = useRef<HTMLSpanElement>(null);
  const btnRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const [dragging, setDragging] = useState(false);
  const [pressing, setPressing] = useState(false);
  const [visualActive, setVisualActive] = useState<TabId>(active);

  const reduceMotion = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  // Dual-spring physics state (kept in ref for zero-rerender 120fps rAF updates)
  const phys = useRef({
    initialized: false,
    left: 0,
    leftV: 0,
    right: 0,
    rightV: 0,
    targetLeft: 0,
    targetRight: 0,
    top: PAD_Y,
    height: 46,
    baseWidth: 56,
    swell: 1,
    swellV: 0,
    targetSwell: 1,
    rafId: 0 as number,
    lastTs: 0,
  });

  const dragRef = useRef({
    pointerId: null as number | null,
    startX: 0,
    activeDrag: false,
    suppressNextClick: false,
  });

  useEffect(() => {
    setVisualActive(active);
  }, [active]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reduceMotion.current = mq.matches;
    const onMq = () => {
      reduceMotion.current = mq.matches;
    };
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);

  const measureTabBounds = useCallback((tabId: TabId) => {
    const nav = navRef.current;
    const btn = btnRefs.current[tabId];
    if (!nav || !btn) return null;
    const nr = nav.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const left = br.left - nr.left + PAD_X;
    const width = Math.max(24, br.width - PAD_X * 2);
    const height = Math.max(24, br.height - PAD_Y * 2);
    const top = br.top - nr.top + PAD_Y;
    return { left, right: left + width, width, height, top, navWidth: nr.width };
  }, []);

  const applyBlobStyle = useCallback(() => {
    const el = blobRef.current;
    const p = phys.current;
    if (!el || !p.initialized) return;

    const minW = Math.max(20, p.baseWidth * 0.78);
    const rawW = p.right - p.left;
    const w = Math.max(minW, Math.min(p.baseWidth * 1.42, rawW));
    const cx = (p.left + p.right) * 0.5;
    const drawLeft = cx - p.baseWidth * 0.5;

    // 100% GPU compositor-only transform (no per-frame layout width thrashing)
    const stretchRatio = Math.max(0.78, Math.min(1.42, w / Math.max(1, p.baseWidth)));
    const volumeScaleY = 1 / Math.pow(stretchRatio, 0.32);
    const finalScaleY = p.swell * volumeScaleY;
    const finalScaleX = stretchRatio * (1 + (p.swell - 1) * 0.45);

    // Subtle specular gloss shift driven by horizontal velocity
    const avgV = (p.leftV + p.rightV) * 0.5;
    const glossShift = Math.max(-18, Math.min(18, avgV * 0.014));

    el.style.opacity = '1';
    if (el.dataset.bw !== String(p.baseWidth)) {
      el.style.width = `${p.baseWidth.toFixed(2)}px`;
      el.style.height = `${p.height.toFixed(2)}px`;
      el.dataset.bw = String(p.baseWidth);
    }
    el.style.transform = `translate3d(${drawLeft.toFixed(2)}px, ${p.top.toFixed(2)}px, 0) scale(${finalScaleX.toFixed(4)}, ${finalScaleY.toFixed(4)})`;
    el.style.setProperty('--gloss-shift', `${glossShift.toFixed(1)}px`);
  }, []);

  const startLoop = useCallback(() => {
    const p = phys.current;
    if (p.rafId) return;
    p.lastTs = performance.now();

    const step = (ts: number) => {
      const dt = Math.min(0.032, Math.max(0.004, (ts - p.lastTs) / 1000));
      p.lastTs = ts;

      if (reduceMotion.current) {
        p.left = p.targetLeft;
        p.right = p.targetRight;
        p.leftV = 0;
        p.rightV = 0;
        p.swell = p.targetSwell;
        p.swellV = 0;
        applyBlobStyle();
        p.rafId = 0;
        return;
      }

      const movingRight = p.targetRight > p.right + 0.5;
      const movingLeft = p.targetLeft < p.left - 0.5;
      const isDragging = dragRef.current.activeDrag;

      // Asymmetric dual-spring constants (leading edge races ahead, trailing edge trails like liquid)
      const leadK = isDragging ? 520 : 420;
      const leadC = isDragging ? 24 : 18; // slightly underdamped for crisp Q-bounce
      const trailK = isDragging ? 230 : 215;
      const trailC = isDragging ? 17 : 13.5; // juicy liquid jelly catch-up & wobble
      const settleK = 340;
      const settleC = 15.5;

      const leftK = movingLeft ? leadK : movingRight ? trailK : settleK;
      const leftC = movingLeft ? leadC : movingRight ? trailC : settleC;
      const rightK = movingRight ? leadK : movingLeft ? trailK : settleK;
      const rightC = movingRight ? leadC : movingLeft ? trailC : settleC;

      // Semi-implicit Euler integration for left edge, right edge, and press swell
      const leftAcc = (p.targetLeft - p.left) * leftK - p.leftV * leftC;
      p.leftV += leftAcc * dt;
      p.left += p.leftV * dt;

      const rightAcc = (p.targetRight - p.right) * rightK - p.rightV * rightC;
      p.rightV += rightAcc * dt;
      p.right += p.rightV * dt;

      const swellAcc = (p.targetSwell - p.swell) * 380 - p.swellV * 17;
      p.swellV += swellAcc * dt;
      p.swell += p.swellV * dt;

      applyBlobStyle();

      const settled =
        !isDragging &&
        Math.abs(p.targetLeft - p.left) < 0.08 &&
        Math.abs(p.targetRight - p.right) < 0.08 &&
        Math.abs(p.leftV) < 0.4 &&
        Math.abs(p.rightV) < 0.4 &&
        Math.abs(p.targetSwell - p.swell) < 0.002 &&
        Math.abs(p.swellV) < 0.02;

      if (settled) {
        p.left = p.targetLeft;
        p.right = p.targetRight;
        p.leftV = 0;
        p.rightV = 0;
        p.swell = p.targetSwell;
        p.swellV = 0;
        applyBlobStyle();
        p.rafId = 0;
        return;
      }

      p.rafId = window.requestAnimationFrame(step);
    };

    p.rafId = window.requestAnimationFrame(step);
  }, [applyBlobStyle]);

  const syncToTab = useCallback(
    (tabId: TabId, instant = false) => {
      const bounds = measureTabBounds(tabId);
      if (!bounds) return;
      const p = phys.current;
      p.top = bounds.top;
      p.height = bounds.height;
      p.baseWidth = bounds.width;
      p.targetLeft = bounds.left;
      p.targetRight = bounds.right;

      if (!p.initialized || instant || reduceMotion.current) {
        p.left = bounds.left;
        p.right = bounds.right;
        p.leftV = 0;
        p.rightV = 0;
        p.initialized = true;
        applyBlobStyle();
      } else {
        // Give a gentle initial Q-bounce kick on tap jumps
        p.swellV += 1.4;
        startLoop();
      }
    },
    [measureTabBounds, applyBlobStyle, startLoop],
  );

  useLayoutEffect(() => {
    if (!dragRef.current.activeDrag) {
      syncToTab(active, !phys.current.initialized);
    }
  }, [active, syncToTab]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const onResize = () => {
      if (!dragRef.current.activeDrag) syncToTab(activeRef.current, true);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(nav);
    window.addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      if (phys.current.rafId) window.cancelAnimationFrame(phys.current.rafId);
    };
  }, [syncToTab]);

  const tabAtClientX = useCallback((clientX: number): TabId => {
    const nav = navRef.current;
    if (!nav) return activeRef.current;
    const nr = nav.getBoundingClientRect();
    const rel = Math.max(0, Math.min(nr.width - 1, clientX - nr.left));
    const idx = Math.min(TABS.length - 1, Math.max(0, Math.floor((rel / nr.width) * TABS.length)));
    return TABS[idx].id;
  }, []);

  function handlePointerDown(e: ReactPointerEvent<HTMLElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      activeDrag: false,
      suppressNextClick: false,
    };
    setPressing(true);
    // Apple Liquid Glass: swells & lifts immediately on touch
    phys.current.targetSwell = 1.15;
    startLoop();
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLElement>) {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    const nav = navRef.current;
    if (!nav) return;

    const dxFromStart = e.clientX - d.startX;
    if (!d.activeDrag) {
      if (Math.abs(dxFromStart) < 5) return;
      d.activeDrag = true;
      d.suppressNextClick = true;
      setDragging(true);
      document.documentElement.dataset.dockDragging = 'true';
      phys.current.targetSwell = 1.18;
      try {
        nav.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }

    const nr = nav.getBoundingClientRect();
    const itemWidth = nr.width / TABS.length;
    const pillWidth = Math.max(24, itemWidth - PAD_X * 2);
    const minLeft = PAD_X;
    const maxLeft = Math.max(minLeft, nr.width - pillWidth - PAD_X);

    const rawLeft = e.clientX - nr.left - pillWidth * 0.5;
    let targetLeft = rawLeft;
    if (rawLeft < minLeft) {
      targetLeft = minLeft + rubberBand(rawLeft - minLeft);
    } else if (rawLeft > maxLeft) {
      targetLeft = maxLeft + rubberBand(rawLeft - maxLeft);
    }

    phys.current.baseWidth = pillWidth;
    phys.current.targetLeft = targetLeft;
    phys.current.targetRight = targetLeft + pillWidth;
    startLoop();

    // Only update local icon highlight while dragging — defer heavy page switch to pointerup
    const hovered = tabAtClientX(e.clientX);
    setVisualActive((prev) => (prev === hovered ? prev : hovered));
  }

  function finishDrag(e: ReactPointerEvent<HTMLElement>) {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    const wasDragging = d.activeDrag;
    d.pointerId = null;
    d.activeDrag = false;
    setPressing(false);
    delete document.documentElement.dataset.dockDragging;

    const nav = navRef.current;
    if (nav && wasDragging) {
      try {
        if (nav.hasPointerCapture(e.pointerId)) nav.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }

    // Release swell back to 1.0 with spring bounce
    phys.current.targetSwell = 1;

    if (wasDragging) {
      const finalTab = tabAtClientX(e.clientX);
      setDragging(false);
      setVisualActive(finalTab);
      const bounds = measureTabBounds(finalTab);
      if (bounds) {
        phys.current.targetLeft = bounds.left;
        phys.current.targetRight = bounds.right;
      }
      // Subtle release bounce impulse
      phys.current.swellV -= 1.2;
      startLoop();

      // Commit the page switch ONCE on release, on the next frame so the spring kick never stalls
      if (finalTab !== activeRef.current) {
        window.requestAnimationFrame(() => onChange(finalTab));
      }

      window.setTimeout(() => {
        dragRef.current.suppressNextClick = false;
      }, 60);
    } else {
      startLoop();
    }
  }

  return (
    <nav
      ref={navRef}
      className={[
        'bottom-nav',
        'bottom-nav-7',
        'liquid-dock',
        dragging ? 'liquid-dock--dragging' : '',
        pressing ? 'liquid-dock--pressing' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label="主导航"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <span
        ref={blobRef}
        className={[
          'dock-liquid-blob',
          dragging ? 'dock-liquid-blob--dragging' : '',
          pressing ? 'dock-liquid-blob--pressing' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-hidden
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
            className={`nav-item ${isCurrent ? 'active' : ''}`}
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
