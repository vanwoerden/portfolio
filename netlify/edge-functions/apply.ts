// Serves ernst.works/apply: token-gated application prep pages (requirements matched
// to work samples). They contain internal material, so they are never in git: the
// local apply/ folder is gitignored and uploaded with scripts/upload-apply.js.
//
// - /apply/activate/<token>  exchanges a link for a cookie that expires with the link
// - /apply                   lists the uploaded pages
// - /apply/<slug>/...        serves the uploaded files from Netlify Blobs
// Everything needs the cookie; nothing under /apply comes from the deploy.

import { getStore } from "@netlify/blobs";
import {
  getApplySession,
  mintApplySessionToken,
  serializeApplyCookie,
  verifyToken,
} from "./lib/token.ts";

declare const Netlify: { env: { get(key: string): string | undefined } };

export interface ApplyBundle {
  generated_at: string;
  files: Record<string, string>; // "wistia-hosting/index.html" -> contents
}

const CACHE_MS = 20_000;
let cache: { at: number; bundle: ApplyBundle | null } | null = null;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  json: "application/json; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  md: "text/markdown; charset=utf-8",
};

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
};

const BASE_STYLE = `
  html, body { margin: 0; min-height: 100%; }
  body { display: flex; align-items: center; justify-content: center; background: rgb(9, 8, 21);
    color: rgb(243, 242, 235); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 2rem; }
  .card { max-width: 26rem; }
  h1 { font-size: 1.4rem; margin: 0 0 0.75rem; }
  p, li { font-size: 1rem; line-height: 1.5; color: rgb(180, 178, 190); margin: 0; }
  ul { padding-left: 1.2rem; margin: 0; }
  a { color: inherit; }`;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(title: string, bodyHtml: string, status: number, extra: Record<string, string> = {}): Response {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title><style>${BASE_STYLE}</style></head>
<body><div class="card"><h1>${escapeHtml(title)}</h1>${bodyHtml}</div></body></html>`;
  return new Response(html, { status, headers: { "content-type": TYPES.html, ...PRIVATE_HEADERS, ...extra } });
}

// 401, not 403: `netlify dev` replaces 403 responses from edge functions with a 404 lookup.
const locked = () => page("This page requires an access link", "<p>Open the link you were sent to view this page.</p>", 401);
const notFound = () => page("Not found", "<p>There is nothing at this address.</p>", 404);

async function loadBundle(): Promise<ApplyBundle | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.bundle;
  const bundle = (await getStore("apply").get("bundle", { type: "json" })) as ApplyBundle | null;
  cache = { at: Date.now(), bundle };
  return bundle;
}

export default async (request: Request) => {
  const url = new URL(request.url);
  const raw = url.pathname;

  const secret = Netlify.env.get("APPLY_TOKEN_SECRET");
  if (!secret) return page("Not configured", "<p>This area is not configured yet.</p>", 500);

  if (raw.startsWith("/apply/activate/")) {
    const token = raw.slice("/apply/activate/".length).replace(/\/+$/, "");
    const payload = token ? await verifyToken(token, "apply-link", secret) : null;
    if (!payload) return page("This link is not valid", "<p>It may have expired. Ask for a new link.</p>", 403);
    const cookie = serializeApplyCookie(await mintApplySessionToken(secret, payload.exp), payload.exp);
    // Optional ?next=<slug> lands on one page; only a bare slug, so it can't redirect off-site.
    const next = url.searchParams.get("next") || "";
    const location = /^[a-z0-9-]+$/.test(next) ? `/apply/${next}/` : "/apply/";
    return new Response(null, {
      status: 302,
      headers: { location, "set-cookie": cookie, ...PRIVATE_HEADERS },
    });
  }

  if (!(await getApplySession(request, secret))) return locked();

  const bundle = await loadBundle();
  if (!bundle) return page("Nothing here yet", "<p>No pages have been uploaded.</p>", 503);

  // /apply and /apply/: list the uploaded pages.
  if (raw === "/apply" || raw === "/apply/") {
    const slugs = Object.keys(bundle.files)
      .filter((k) => /^[a-z0-9-]+\/index\.html$/.test(k))
      .map((k) => k.split("/")[0])
      .sort();
    if (!slugs.length) return notFound();
    const items = slugs.map((s) => `<li><a href="/apply/${s}/">${escapeHtml(s)}</a></li>`).join("");
    return page("Applications", `<ul>${items}</ul>`, 200);
  }

  let rest = raw.slice("/apply/".length);
  if (rest.split("/").some((seg) => seg === ".." || seg === ".")) return notFound();

  // A folder: make sure it ends in "/" so the page's relative fetches resolve inside it.
  const last = rest.split("/").pop() || "";
  if (!last.includes(".")) {
    if (rest && !rest.endsWith("/")) return Response.redirect(new URL(raw + "/" + url.search, url), 301);
    rest += "index.html";
  }

  const body = bundle.files[rest];
  if (body === undefined) return notFound();

  const ext = rest.split(".").pop() || "";
  return new Response(body, {
    headers: { "content-type": TYPES[ext] || "text/plain; charset=utf-8", ...PRIVATE_HEADERS },
  });
};
