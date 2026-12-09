"use client";

import { useEffect } from "react";

const SW_PATH = "/sw.js";
const DONE_KEY = "lizard:dev-sw-cleared";

function isLizardWorker(registration: ServiceWorkerRegistration): boolean {
  const worker = registration.active ?? registration.waiting ?? registration.installing;
  return !!worker && new URL(worker.scriptURL).pathname === SW_PATH;
}

async function unregisterLizardWorker(): Promise<void> {
  if (!("serviceWorker" in navigator) || sessionStorage.getItem(DONE_KEY)) return;
  sessionStorage.setItem(DONE_KEY, "1");
  const registrations = (await navigator.serviceWorker.getRegistrations()).filter(isLizardWorker);
  if (registrations.length === 0) return;
  await Promise.all(registrations.map((r) => r.unregister()));
  const keys = await caches.keys();
  await Promise.all(keys.map((k) => caches.delete(k)));
}

export function UnregisterServiceWorkers(): null {
  useEffect(() => {
    void unregisterLizardWorker();
  }, []);
  return null;
}
