const MAPS_URL = 'https://osmsdataexplorer.com/data/api/v1/maps.json';
let catalog;
let pending;

function mapKey(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function indexMapLabels(records) {
  const labels = new Map();
  for (const record of records) {
    if (typeof record?.name !== 'string') continue;
    const name = record.name.trim();
    if (!name) continue;
    const street = typeof record.street_name === 'string' ? record.street_name.trim() : '';
    const label = street && street !== name ? `${street} · ${name}` : name;
    const key = mapKey(label);
    if (key) labels.set(key, !labels.has(key) || labels.get(key) === label ? label : null);
  }
  return labels;
}

export function loadMapCatalog() {
  if (catalog || pending) return pending;
  pending = fetch(MAPS_URL, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000) })
    .then(response => response.ok ? response.json() : null)
    .then(records => {
      if (!Array.isArray(records)) return;
      const labels = indexMapLabels(records);
      if (labels.size) catalog = labels;
    })
    .catch(() => { /* Capture can continue using the OCR text. */ })
    .finally(() => { pending = null; });
  return pending;
}

export function canonicalMapLabel(names, labels = catalog) {
  if (!labels || !names.length) return undefined;
  const text = names.join(' ');
  const key = mapKey(text);
  if (labels.has(key)) return labels.get(key) || undefined;

  // Accept a short stray prefix only if the remaining full label is in the catalog.
  const withoutIcon = text.replace(/^[\p{L}\p{N}]{1,2}[)\]|¦]*\s+/u, '');
  if (withoutIcon === text) return undefined;
  const match = labels.get(mapKey(withoutIcon));
  return match?.includes(' · ') ? match : undefined;
}
