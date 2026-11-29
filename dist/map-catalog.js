import { MAP_LABELS } from './map-labels.js?v=0.8.10';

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

const catalog = indexMapLabels(MAP_LABELS);

export function canonicalMapLabel(names, labels = catalog) {
  if (!labels || !names.length) return undefined;
  const text = names.join(' ');
  const key = mapKey(text);
  if (labels.has(key)) return labels.get(key) || undefined;

  // The icon can be read as several characters, a separate line or a prefix
  // attached to the street. Keep only an unambiguous match on both labels.
  const matches = new Set();
  for (let cut = 1; cut <= 12 && cut < key.length; cut += 1) {
    const match = labels.get(key.slice(cut).trimStart());
    if (match?.includes(' · ')) matches.add(match);
  }
  return matches.size === 1 ? matches.values().next().value : undefined;
}
