let loaderPromise: Promise<boolean> | null = null;

type GoogleWindow = typeof window & {
  google?: any;
};

export const loadGoogleMaps = async (): Promise<boolean> => {
  if (loaderPromise) return loaderPromise;

  loaderPromise = (async () => {
    const w = window as GoogleWindow;
    if (w.google?.maps?.places) return true;

    const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
    if (!apiKey) return false;

    const language = (import.meta.env.VITE_GOOGLE_MAPS_LANGUAGE as string | undefined) || 'pt-BR';
    const region = (import.meta.env.VITE_GOOGLE_MAPS_REGION as string | undefined) || 'BR';

    const src =
      `https://maps.googleapis.com/maps/api/js` +
      `?key=${encodeURIComponent(apiKey)}` +
      `&libraries=places` +
      `&language=${encodeURIComponent(language)}` +
      `&region=${encodeURIComponent(region)}`;

    await new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-google-maps-loader="true"]');
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('Failed to load Google Maps script')), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.defer = true;
      script.dataset.googleMapsLoader = 'true';
      script.addEventListener('load', () => resolve(), { once: true });
      script.addEventListener('error', () => reject(new Error('Failed to load Google Maps script')), { once: true });
      document.head.appendChild(script);
    });

    return !!w.google?.maps;
  })().catch((err) => {
    console.error('[google-maps] load failed', err);
    return false;
  });

  return loaderPromise;
};

