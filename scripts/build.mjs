import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const INPUT = path.join(ROOT, 'upload');
const OUTPUT = path.join(ROOT, 'data');

const SOURCE_CONFIG = {
  'Released.html': 'released',
  'Unreleased.html': 'unreleased',
  'Unsurfaced Discography.html': 'unsurfaced',
  'Misc Discography.html': 'misc',
  'Recording TImeline.html': 'recording-timeline',
  'Studio Sessions.html': 'studio-sessions',
  'Release & Surface Log.html': 'release-surface-log',
};

const htmlDecode = (value) => value
  .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"')
  .replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function cellText(html) {
  return htmlDecode(html
    .replace(/<br\s*\/?>(\s*)/gi, ' | ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim());
}

function rowsFrom(html) {
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) =>
    [...match[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)]
      .map((cell) => cellText(cell[1]))
  );
}

function normalKey(value) {
  return value.toLowerCase().replace(/[|*]/g, ' ').replace(/\s+/g, ' ').trim();
}

function findHeader(rows) {
  return rows.findIndex((row) => row.some((cell) => /Track Title|Track Title\(s\)|ERA & Track Title/i.test(cell)));
}

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function parseSource(file, source) {
  const rows = rowsFrom(fs.readFileSync(path.join(INPUT, file), 'utf8'));
  const headerIndex = findHeader(rows);
  if (headerIndex < 0) return [];
  const labels = rows[headerIndex].slice(1).map((label) => label.toLowerCase());
  const records = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const values = rows[i].slice(1);
    if (!values.length) continue;
    const record = { source, sourceFile: file, sourceRow: i + 1 };
    labels.forEach((label, index) => { if (label) record[label] = values[index] || ''; });
    const title = record['project & track title(s):'] || record['era & track title(s):'] || record['track title(s):'];
    if (!title) continue;
    const first = values[0] || '';
    if (/^\d+\s+(tracks?|sessions?)$/i.test(first)) continue;
    if (/^(project|era):?$/i.test(title)) continue;
    records.push({
      title,
      project: record['project:'] || record['project | era:'] || '',
      era: record['era:'] || '',
      trackNumber: record['#:'] || '',
      artists: record['credited artist(s):'] || '',
      producers: record['producer(s):'] || '',
      engineers: record['engineer(s):'] || '',
      notes: record['additional information:'] || '',
      files: record['file name(s) | metadata:'] || record['file name(s):'] || '',
      projectFiles: record['project file(s):'] || '',
      instrumental: record['instrumental name(s):'] || '',
      location: record['recording location(s):'] || '',
      recordDate: record['record date:'] || record['record date(s):'] || '',
      previewDate: record['preview date:'] || '',
      releaseDate: record['release date:'] || '',
      date: record['date(s):'] || '',
      duration: record['duration:'] || '',
      category: record['category:'] || '',
      availableFiles: record['available files:'] || '',
      spreadsheet: record['spreadsheet:'] || '',
      sessionTracking: record['session tracking:'] || '',
      source,
      sourceFile: file,
      sourceRow: i + 1,
    });
  }
  return records;
}

function mergeRecords(records) {
  const merged = new Map();
  for (const record of records) {
    const identity = `${normalKey(record.title)}::${normalKey(record.artists)}`;
    const existing = merged.get(identity);
    if (!existing) {
      merged.set(identity, {
        ...record,
        id: `uzi-${slug(record.title)}-${merged.size + 1}`,
        sources: [record.source],
        sourceFiles: [record.sourceFile],
        sourceRows: [`${record.sourceFile}:${record.sourceRow}`],
        lyrics: '',
      });
      continue;
    }
    for (const [key, value] of Object.entries(record)) {
      if (['source', 'sourceFile', 'sourceRow'].includes(key)) continue;
      if (!existing[key] && value) existing[key] = value;
    }
    if (!existing.sources.includes(record.source)) existing.sources.push(record.source);
    if (!existing.sourceFiles.includes(record.sourceFile)) existing.sourceFiles.push(record.sourceFile);
    existing.sourceRows.push(`${record.sourceFile}:${record.sourceRow}`);
  }
  return [...merged.values()].map((record) => ({
    ...record,
    status: record.sources.includes('released') ? 'Released' : record.sources.includes('unreleased') ? 'Unreleased' : record.sources.includes('unsurfaced') ? 'Unsurfaced' : 'Archived / Misc',
    searchText: [record.title, record.project, record.era, record.artists, record.producers, record.engineers, record.notes, record.category].join(' ').toLowerCase(),
  }));
}

function parseProjects() {
  const rows = rowsFrom(fs.readFileSync(path.join(INPUT, 'Information.html'), 'utf8'));
  const headerIndex = rows.findIndex((row) => row.includes('Project:') && row.includes('Released Discography:'));
  if (headerIndex < 0) return [];
  return rows.slice(headerIndex + 1).map((row, index) => {
    const values = row.slice(1);
    if (!values[1] || /^project:?$/i.test(values[1])) return null;
    return {
      id: `project-${slug(values[1])}-${index}`,
      project: values[1],
      disc: values[2] || '',
      title: values[3] || '',
      trackCount: values[4] || '',
      releaseDate: values[5] || '',
      reissueDates: values[6] || '',
      source: 'information',
    };
  }).filter(Boolean);
}

function csvEscape(value) { return `"${String(value ?? '').replace(/"/g, '""')}"`; }

fs.mkdirSync(OUTPUT, { recursive: true });
const parsed = Object.entries(SOURCE_CONFIG).flatMap(([file, source]) => parseSource(file, source));
const tracks = mergeRecords(parsed);
const projects = parseProjects();
const fields = ['id', 'title', 'project', 'era', 'trackNumber', 'artists', 'producers', 'engineers', 'notes', 'files', 'projectFiles', 'instrumental', 'location', 'recordDate', 'previewDate', 'releaseDate', 'date', 'duration', 'category', 'availableFiles', 'spreadsheet', 'sessionTracking', 'status', 'sources', 'sourceFiles', 'sourceRows', 'lyrics'];
const csv = [fields.join(','), ...tracks.map((track) => fields.map((field) => csvEscape(Array.isArray(track[field]) ? track[field].join(' | ') : track[field])).join(','))].join('\n');
const stats = {
  generatedAt: new Date().toISOString(),
  sourceRows: parsed.length,
  uniqueTracks: tracks.length,
  byStatus: Object.fromEntries(['Released', 'Unreleased', 'Unsurfaced', 'Archived / Misc'].map((status) => [status, tracks.filter((track) => track.status === status).length])),
  bySource: Object.fromEntries(Object.values(SOURCE_CONFIG).map((source) => [source, parsed.filter((track) => track.source === source).length])),
};
fs.writeFileSync(path.join(OUTPUT, 'tracks.json'), JSON.stringify(tracks, null, 2));
fs.writeFileSync(path.join(OUTPUT, 'tracks.csv'), csv);
fs.writeFileSync(path.join(OUTPUT, 'stats.json'), JSON.stringify(stats, null, 2));
fs.writeFileSync(path.join(OUTPUT, 'projects.json'), JSON.stringify(projects, null, 2));
console.log(`Parsed ${parsed.length} rows into ${tracks.length} unique records.`);
console.log(JSON.stringify(stats, null, 2));
