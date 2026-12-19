#!/usr/bin/env node
// Uploads the local, gitignored apply/ folder to ernst.works/apply (Netlify Blobs).
//   node scripts/upload-apply.js
//
// Run it again after every change: each upload replaces all files under /apply.
// Only the presentation pages go up: edit.html and the editor's stylesheet stay local,
// and fit.json is cut down to the text the presentation page shows.
// Requires APPLY_INGEST_SECRET and SITE_URL in .env; APPLY_INGEST_SECRET must match the
// value in the Netlify dashboard (Site configuration > Environment variables).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'apply');
const EXTENSIONS = new Set(['.html', '.json', '.css', '.js', '.md']);
const LOCAL_ONLY = (key) => path.posix.basename(key) === 'edit.html' || key === 'shared/fit.css';

// Keep only what the presentation page renders: no turned-off sections, strength,
// posting quotes or flags.
function presentationData(json) {
  const d = JSON.parse(json);
  return JSON.stringify({
    role: d.role,
    company: d.company,
    intro: d.intro,
    updated: d.updated,
    requirements: (d.requirements || []).filter((r) => !r.hidden).map((r) => ({
      id: r.id,
      requirement: r.requirement,
      summary: r.summary,
      samples: (r.samples || []).filter((s) => !s.hidden).map((s) => ({ title: s.title, detail: s.detail, link: s.link })),
    })),
  }, null, 2);
}

const FILE_KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*\/[a-z0-9_-]+(\.[a-z0-9_-]+)*\.(html|json|css|js|md)$/;

function loadEnv(filePath) {
  const env = {};
  if (!fs.existsSync(filePath)) return env;
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    let value = trimmed.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[trimmed.slice(0, idx).trim()] = value;
  }
  return env;
}

function collect(dir, files = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { collect(full, files); continue; }
    if (!EXTENSIONS.has(path.extname(entry.name))) continue;
    const key = path.relative(ROOT, full).split(path.sep).join('/');
    if (!FILE_KEY.test(key)) {
      console.warn(`Skipping ${key}: use lowercase names inside a folder, like wistia-hosting/index.html`);
      continue;
    }
    if (LOCAL_ONLY(key)) continue;
    const content = fs.readFileSync(full, 'utf8');
    files[key] = path.posix.basename(key) === 'fit.json' ? presentationData(content) : content;
  }
  return files;
}

async function main() {
  const env = loadEnv(path.join(__dirname, '..', '.env'));
  const secret = env.APPLY_INGEST_SECRET;
  const siteUrl = (env.SITE_URL || 'https://ernst.works').replace(/\/+$/, '');
  if (!secret) {
    console.error(
      'Missing APPLY_INGEST_SECRET in .env.\n' +
      'Generate one (`openssl rand -hex 32`) and set the SAME value in .env locally\n' +
      'and in the Netlify dashboard under Site configuration > Environment variables.'
    );
    process.exit(1);
  }
  if (!fs.existsSync(ROOT)) {
    console.error('No apply/ folder to upload.');
    process.exit(1);
  }

  const files = collect(ROOT);
  const keys = Object.keys(files);
  if (!keys.length) {
    console.error('Nothing to upload in apply/.');
    process.exit(1);
  }
  for (const k of keys.filter((k) => k.endsWith('.json'))) {
    try { JSON.parse(files[k]); } catch (err) {
      console.error(`${k} is not valid JSON: ${err.message}`);
      process.exit(1);
    }
  }

  const res = await fetch(`${siteUrl}/apply-ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify({ generated_at: new Date().toISOString(), files }),
  });
  const body = await res.text();
  if (!res.ok) {
    console.error(`Upload failed (${res.status}): ${body}`);
    process.exit(1);
  }
  console.log(`Uploaded ${keys.length} files to ${siteUrl}/apply/:`);
  for (const k of keys.sort()) console.log(`  ${k}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
