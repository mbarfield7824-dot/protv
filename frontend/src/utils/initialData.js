// Data the server embedded in the page for its first screen (see backend/src/catalog/initialData.js).
// It is used only on the address it was made for, so an in-app navigation never shows another page's data.
export function initialData(key, { doc = globalThis.document, location = globalThis.location } = {}) {
  const element = doc?.getElementById?.('protv-initial-data');
  if (!element || !location) return null;
  try {
    const data = JSON.parse(element.textContent);
    return data?.path === location.pathname ? data[key] ?? null : null;
  } catch {
    return null;
  }
}
