import { useEffect, useState, type ReactNode } from 'react';

/** The "nothing here" box of a list: with `late`, only once the last row's dust has settled (D-234). */
export function AfterDust({ late, children }: { late: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(!late);
  useEffect(() => {
    if (shown) return;
    const id = window.setTimeout(() => setShown(true), 800);
    return () => window.clearTimeout(id);
  }, [shown]);
  return shown ? children : null;
}
