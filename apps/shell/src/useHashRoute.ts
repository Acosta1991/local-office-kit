import { useEffect, useState } from 'react';

/**
 * Minimal hash-based router. The shell uses it to pick which tool to mount
 * based on `window.location.hash`. Keeping this dependency-free means we
 * don't pull in react-router just for 2 routes.
 */
export function useHashRoute(): string {
  const [route, setRoute] = useState<string>(getHash());

  useEffect(() => {
    const onChange = () => setRoute(getHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return route;
}

function getHash(): string {
  const h = window.location.hash;
  return h.startsWith('#') ? h.slice(1) : h;
}
