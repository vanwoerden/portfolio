#!/usr/bin/env node
// Prints a reusable link to ernst.works/apply.
//   node scripts/generate-apply-link.js [--days 30] [--page wistia-hosting]
//
// Opening the link sets a cookie that expires when the link does, so each device only
// needs to open it once. To revoke every link and cookie early, change
// APPLY_TOKEN_SECRET (in .env and in the Netlify dashboard).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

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

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let days = 30;
let pageSlug = '';
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--days') days = Number(argv[++i]);
  else if (argv[i] === '--page') pageSlug = String(argv[++i] || '');
}
if (!Number.isFinite(days) || days <= 0) {
  console.error('--days must be a positive number.');
  process.exit(1);
}
if (pageSlug && !/^[a-z0-9-]+$/.test(pageSlug)) {
  console.error('--page must be a folder name in apply/, like wistia-hosting.');
  process.exit(1);
}

const env = loadEnv(path.join(__dirname, '..', '.env'));
const secret = env.APPLY_TOKEN_SECRET;
const siteUrl = (env.SITE_URL || '').replace(/\/+$/, '');
if (!secret) {
  console.error(
    'Missing APPLY_TOKEN_SECRET in .env.\n' +
    'Generate one (`openssl rand -hex 32`) and set the SAME value in .env locally\n' +
    'and in the Netlify dashboard under Site configuration > Environment variables.'
  );
  process.exit(1);
}
if (!siteUrl) {
  console.error('Missing SITE_URL in .env (e.g. https://ernst.works).');
  process.exit(1);
}

const exp = Math.floor(Date.now() / 1000) + Math.round(days * 24 * 60 * 60);
const payload = { v: 1, jti: crypto.randomBytes(16).toString('hex'), exp, typ: 'apply-link' };
const payloadB64 = base64url(Buffer.from(JSON.stringify(payload), 'utf8'));
const signature = base64url(crypto.createHmac('sha256', secret).update(payloadB64).digest());
const next = pageSlug ? `?next=${pageSlug}` : '';

console.log(`Link to /apply (reusable, expires ${new Date(exp * 1000).toISOString().slice(0, 10)}):`);
console.log(`${siteUrl}/apply/activate/${payloadB64}.${signature}${next}`);
