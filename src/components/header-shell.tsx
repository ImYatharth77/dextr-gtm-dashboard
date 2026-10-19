"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./top-nav.module.css";

/**
 * The sticky header. On phones the tabs row tucks away while scrolling down
 * and comes back on the way up. Scroll anchoring is off on phones (see
 * globals.css): otherwise the header shrinking nudges the page, which reads
 * as scrolling up and brings the tabs straight back.
 */
export function HeaderShell({ children }: { children: React.ReactNode }) {
  const [tucked, setTucked] = useState(false);
  const last = useRef(0);
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last.current) < 8) return;
      setTucked(y > 80 && y > last.current);
      last.current = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <header className={styles.header} data-tucked={tucked}>
      {children}
    </header>
  );
}
