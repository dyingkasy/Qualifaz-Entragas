import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

const shouldSuppressThirdPartyNoise = (message: string) => {
  const msg = String(message || '').trim();
  if (!msg) return false;
  return (
    msg.includes('No plugins has been initialized') ||
    msg.includes("reading 'experimentId'") ||
    msg.includes('Invalid event dimension type. Only boolean, number and string are allowed.') ||
    msg.includes('Client error on request to Faster') ||
    msg.includes('Failed to update Session')
  );
};

// Avoid breaking UX due to noisy third-party widget/telemetry errors.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'error',
    (event) => {
      const message = (event as any)?.message || (event as any)?.error?.message || '';
      if (shouldSuppressThirdPartyNoise(String(message))) {
        event.preventDefault();
      }
    },
    true
  );

  window.addEventListener(
    'unhandledrejection',
    (event) => {
      const reason = (event as PromiseRejectionEvent).reason;
      const message = (reason && (reason as any).message) ? (reason as any).message : String(reason || '');
      if (shouldSuppressThirdPartyNoise(message)) {
        event.preventDefault();
      }
    },
    true
  );

  const originalError = console.error.bind(console);
  console.error = (...args: any[]) => {
    const head =
      typeof args[0] === 'string'
        ? args[0]
        : args[0] && typeof args[0].message === 'string'
          ? args[0].message
          : '';
    if (shouldSuppressThirdPartyNoise(String(head))) return;
    originalError(...args);
  };
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <App />
);
