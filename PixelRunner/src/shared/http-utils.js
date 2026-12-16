/** @param {string} text */
export function parseJsonSafe(text) {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/**
 * Keep the timer active through readResponse when the caller also needs a body deadline.
 * @template [T=Response]
 * @param {string} url
 * @param {RequestInit & { timeoutMs?: number }} options
 * @param {{ timeoutMs: number, timeoutMessage: string, controllers?: Set<AbortController>,
 *   readResponse?: (response: Response) => Promise<T> }} config
 */
export async function fetchWithTimeout(url, options, { timeoutMs, timeoutMessage, controllers, readResponse }) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      controller?.abort();
    } catch { /* Some UXP runtimes cannot abort a pending request. */ }
  }, timeoutMs);
  try {
    if (controller) controllers?.add(controller);
    const response = await fetch(url, controller ? { ...options, signal: controller.signal } : options);
    return readResponse ? await readResponse(response) : response;
  } catch (error) {
    if (timedOut) throw new Error(timeoutMessage);
    throw error;
  } finally {
    clearTimeout(timer);
    if (controller) controllers?.delete(controller);
  }
}
