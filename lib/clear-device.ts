// Browser-side: after an account is deleted, forget what this device kept about it: saved choices and drafts,
// the GPS trip, the pages public/sw.js keeps for offline use, and the push subscription.
export async function clearThisDevice() {
  const steps = [
    () => localStorage.clear(),
    () => sessionStorage.clear(),
    async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k.startsWith("pages-")).map((k) => caches.delete(k)))
    },
    async () => {
      const reg = await navigator.serviceWorker?.getRegistration("/")
      await (await reg?.pushManager?.getSubscription())?.unsubscribe()
    },
  ]
  for (const step of steps) {
    try {
      await step()
    } catch {
      // Blocked or missing on this device: nothing was stored there.
    }
  }
}
