import { MAP_LABELS } from './map-labels.js?v=0.9.4';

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

function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j += 1) {
      next.push(Math.min(row[j] + (a[i] === b[j] ? 0 : 1), row[j + 1] + 1, next[j] + 1));
    }
    row = next;
  }
  return row[b.length];
}

function mapQualifier(text) {
  const tokens = mapKey(text).match(/\b(?:\d+\w*|[ivxlcdm]+)\b/g) || [];
  const rooms = Array.from(text.matchAll(/<([^>]+)>/g), match => mapKey(match[1]));
  return [...tokens, ...rooms].join('|');
}

function approximateMapLabel(names, labels) {
  if (names.length < 2) return undefined;
  const street = mapKey(names.at(-2));
  const name = names.at(-1);
  const key = mapKey(name);
  const limit = key.length >= 10 ? 2 : key.length >= 6 ? 1 : 0;
  if (!street || !limit) return undefined;

  const qualifier = mapQualifier(name);
  let closest = limit + 1;
  let result;
  let matchedStreet;
  for (const label of labels.values()) {
    if (!label?.includes(' · ')) continue;
    const [canonicalStreet, canonicalName] = label.split(' · ');
    const streetKey = mapKey(canonicalStreet);
    if (streetKey !== street && (!street.endsWith(streetKey) || street.length - streetKey.length > 12)) continue;
    if (matchedStreet && streetKey !== matchedStreet) return undefined;
    matchedStreet = streetKey;

    const canonicalKey = mapKey(canonicalName);
    if (Math.abs(key.length - canonicalKey.length) > limit || qualifier !== mapQualifier(canonicalName)) continue;
    const distance = editDistance(key, canonicalKey);
    if (distance > limit || distance > closest) continue;
    result = distance < closest ? label : undefined;
    closest = distance;
  }
  return result;
}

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
  if (matches.size) return matches.size === 1 ? matches.values().next().value : undefined;
  return approximateMapLabel(names, labels);
}
