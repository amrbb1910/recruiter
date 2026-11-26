# Outreach Desk

Outreach Desk finds publishers by topic and collects their publicly published contact details. Results include source links and can be exported to CSV. Outlook links open editable drafts.

## Run locally

Requires Node.js 22.13 or later and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by the dev server. Publisher discovery uses Wikimedia by default. Website scans use public HTTP requests, respect robots.txt and preserve progress in the current browser with IndexedDB.

## Optional integrations

Set these as server environment variables. Keep actual credentials outside Git.

| Variable | Purpose |
| --- | --- |
| `OUTREACH_BRAVE_SEARCH_KEY` | Adds Brave Search to publisher discovery. |
| `OUTREACH_CF_BROWSER_ACCOUNT` | Cloudflare account ID for optional JavaScript rendering. |
| `OUTREACH_CF_BROWSER_TOKEN` | Token authorized to use Cloudflare Browser Rendering. |

PDF extraction requires an embedded text layer. Sources that require authentication or block automated access appear in scan details.

## Verify

```sh
node --experimental-strip-types verify-research.mjs
node --experimental-strip-types verify-discovery-route.mjs
node --experimental-strip-types verify-contacts.mjs
node --experimental-strip-types verify.mjs
npx tsc --noEmit
npm run build
```
