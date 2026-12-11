import { Globe } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WebsiteFaviconLoader } from './websiteFaviconLoader.js';

export function BrowserQuickLinkIcon({ url, loader }: { url: string; loader: WebsiteFaviconLoader | null }) {
  const element = useRef<HTMLSpanElement>(null);
  const cached = loader?.peek(url);
  const [loaded, setLoaded] = useState(() => ({ url, loader, icon: cached }));
  const localIcon = loaded.url === url && loaded.loader === loader ? loaded.icon : null;
  const icon = cached === undefined ? localIcon : cached;
  const needsLoad = cached === undefined && !icon;

  useEffect(() => {
    if (!needsLoad || !loader || !element.current) return;
    let observing = true;
    let unsubscribe: (() => void) | undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!observing || !entries.some((entry) => entry.isIntersecting)) return;
      observing = false;
      observer.disconnect();
      unsubscribe = loader.load(url, icon => setLoaded({ url, loader, icon }));
    });
    observer.observe(element.current);
    return () => { observing = false; observer.disconnect(); unsubscribe?.(); };
  }, [loader, url, needsLoad]);

  return <span ref={element} className="browser-quick-links__icon" aria-hidden="true">
    {icon
      ? <img src={icon} alt="" draggable={false} onError={() => {
          loader?.reportDecodeFailure(url, icon);
          setLoaded({ url, loader, icon: null });
        }} />
      : <Globe size={20} />}
  </span>;
}
