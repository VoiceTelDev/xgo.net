# xgo.net

Marketing site for xGO, built with [Eleventy](https://www.11ty.dev/) v3, Nunjucks templates, one hand-written stylesheet, and a small vanilla script. Deployed to GitHub Pages at https://xgo.net on every push to `main`.

## Develop

```bash
npm install
npm run serve    # http://localhost:8080
npm run build    # writes _site/
```

## Quality

```bash
npm run quality  # format, lint (JS + CSS), build, HTML validation, tests with 100% coverage
```

The CI workflow runs the same gates on every pull request and non-main push, in both production and staging build modes, and the Deploy workflow runs them again before publishing, so a failing gate blocks a deploy.

## Layout

```
src/
  index.njk                  Homepage
  <section>/index.njk        One folder per page; the folder name is the URL (/products/, /pricing/, …)
  404.njk                    Not-found page (served by GitHub Pages)
  sitemap.njk, robots.njk    /sitemap.xml and /robots.txt
  _data/site.json            Brand, URL, navigation, footer columns, form endpoints
  _data/products.json        Product names, URLs, field codes, and taglines used across pages
  _data/build.js             Commit hash for cache-busting asset URLs, current year
  _data/api.js               The API reference's data, built from the OpenAPI spec
  developers/openapi.yaml    The public copy of the OpenAPI spec, published at /developers/openapi.yaml
  developers/api/            The API reference: index.njk (overview) and group.njk (one page per tag)
  _includes/layouts/base.njk Document shell: metadata, Open Graph, icons, header, footer
  _includes/partials/        header, footer, logo, symbol, crumbs, cta-card, related, code-sample, macros, api-macros
  assets/css/site.css        The single shared stylesheet (tokens, base, layout, components)
  assets/js/site.js          Mobile menu, homepage lookup demo, form submission
  assets/fonts/              Instrument Sans (variable) and Fragment Mono, Latin subsets, SIL OFL
  assets/img/                Logo SVGs, favicon, touch icon, social preview image
  assets/templates/          Downloadable CSV and XLSX bulk-upload templates (built by tools/build-templates.mjs)
tests/                       Vitest build tests and unit tests
tools/build-templates.mjs    Generates the per-product CSV and XLSX bulk-upload templates
tools/lint-html.mjs          html-validate over the built site
tools/openapi-reference.mjs  Turns an OpenAPI document into the reference pages' data
tools/public-spec.mjs        Makes a public copy of an OpenAPI document, without what a set of rules hides
tools/sync-spec.mjs          Makes developers/openapi.yaml from the API's own spec, and holds those rules
```

### Design system

Colours, type, spacing, and radii are CSS custom properties at the top of `site.css`; the values come from the xGO brand guide (Ink `#0e1014`, Signal `#ff5a1f`, Paper, Mist, Graphite, Slate, Smoke, Ash). Class names follow BEM (`block__element--modifier`). Reusable pieces include `.section` variants, `.split` (label column + body), `.pair` (two-column rows), `.grid` with `--min`/`--gap`, `.card`, `.panel` + `.trace` (the node-and-rail demo), `.dash-card` (anything in development), `.chip`, `.btn` variants, `.faq`, `.returns`, `.steps`, `.table-card` + `.data-table`, `.form` + `.input`, and `.cta-card`.

Status language is deliberate: GhostVerify is always "Coming soon" or "In development", and the simplified response panels on product pages are labelled "Illustrative". JSON responses shown in code blocks are real examples from the API reference data. Rates on `/pricing/` come from the `price` field of each product in `src/_data/products.json`; they must match the prices set in the portal's admin settings, so change both together.

## API reference

`/developers/api/` is generated from `src/developers/openapi.yaml`, the public copy of `api/openapi.yaml` in the API's own repository. Nothing about an operation is written by hand: its parameters, fields, errors, and examples all come from the spec. After the API has a new release, make the copy again and rebuild:

```bash
npm run sync-spec
npm run quality
```

`npm run sync-spec` reads the spec as it is at the latest release of `../api.xgo.net`, its highest tag `vX.Y.Z` as last fetched there, or the path given after `--`. It reads neither master, which can hold a change that no release carries yet, nor that checkout's working tree, which can sit on an old commit; it says which tag and commit it took, and `git fetch --tags` there brings the newest. Do not copy the spec over by hand. The public copy leaves out what `RULES` in `tools/sync-spec.mjs` names, and is otherwise the source line for line. The pages are built from the copy, so what a rule hides is gone from the spec file and from the pages alike. A rule that no longer fits the source stops the sync, and so does a line that still mentions something hidden, so a changed spec cannot publish it by accident. A test holds the committed copy to the same rules. To publish something that is left out, remove its rules and sync again.

The copy is published as it is, so it is excluded from Prettier. `src/_data/api.js` holds the few things the spec does not say: which product's price each lookup example charges (from `products.json`), what each billing reason and group status means, and the permission the lookups need. A reason or status the spec adds fails the build until it is described there.

## Forms

The contact form (`/contact/`) and the GhostVerify early-access form (`/products/ghostverify/#early-access`) post to the portal's `/contact` (`build.contact` in `src/_data/build.js`, which follows `XGO_PORTAL_URL`). The portal sends each message at once to the recipient set in its admin Settings (Contact form), with the visitor's address to reply to, and keeps none of it. Until the recipient and the Turnstile secret key are set there, it refuses the forms, and the page says it cannot send right now.

1. `src/assets/js/site.js` sends `POST <endpoint>` with `Content-Type: application/json` and a body of the form fields keyed by their `name` attributes, plus `page` (the submitting path). Contact fields: `first_name`, `last_name`, `email`, `company`, `website`, `interest`, `volume`, `message`. Early-access fields: `name`, `email`, `company`, `country`, `product`, `volume`, `use_case`. The portal refuses any other field, so a new field needs a change to `internal/contact` in api.xgo.net first.
2. Each form carries `partials/form-check.njk`: a `nickname` field no person sees, which the portal treats as a bot's when filled, and a Cloudflare Turnstile widget, whose token (`cf-turnstile-response`) the portal checks with Cloudflare. These two pages load Turnstile's script from `challenges.cloudflare.com`; no other page does. The widget is "xgo.net forms", for xgo.net and www.xgo.net; its site key is public and in `build.js`. `XGO_TURNSTILE_SITEKEY` names another, such as Cloudflare's always-passing test key `1x00000000000000000000AA`, for a build that posts to a portal on the same machine.
3. A 2xx shows the confirmation state. A refusal shows the portal's own words, such as a limit reached or a field to correct. After each send the widget is reset, because a token is good once.

Without JavaScript the forms cannot pass the Turnstile check, so they post to their own page and send nothing.

## Staging mode

The site is launched, so the Deploy workflow no longer builds in staging mode; the mode stays for a build that should not be found yet. With `XGO_STAGING=1` the coming-soon page stays at `/`, the real homepage is served at `/new/`, every page carries `noindex, nofollow`, `robots.txt` disallows crawling, and no sitemap is written. All interior pages keep their final URLs (for example `/products/`), just unlinked from `/`, so anyone with a URL can open them. A launched build writes a small page at `/new/` instead (`src/staged-home.njk`) that forwards to `/`, for anyone who kept the staged address. To preview staging locally:

```bash
XGO_STAGING=1 npm run build && npx serve _site   # or any static server
```

## API playground

`/developers/api/playground/` sends real requests to the API from the visitor's browser, with their own key: it lists every operation the reference documents (`src/_data/playground.js`, built by `tools/playground.mjs` from the same data as the reference), builds a form for each, and shows the answer and a curl command. Beside the generated operations sits a Bulk spreadsheet upload panel (`src/assets/js/playground/bulk.js` and `bulk-panel.js`) for `.csv` and `.xlsx` uploads (4 MiB limit, preview, explicit confirmation, polling, paged results table, and CSV/XLSX download), plus static per-product templates under `src/assets/templates/` generated by `node tools/build-templates.mjs` (Node built-ins only; no spreadsheet library is loaded in the browser). The Developers page, the footer and the reference (its navigation, its overview, its quick start, and a link on each operation) lead to it. The key is encrypted on the visitor's device and kept in that browser only (`src/assets/js/playground/key-store.js`); it is never shown again, never put in the page or the curl command, and only sent to the API. The page carries its own content security policy, which lets it reach nothing but this site and the API, and it loads no analytics. It works once the API accepts requests from xgo.net's pages. `XGO_API_URL` points it at another copy of the API, such as one running on the same machine:

```sh
XGO_API_URL=https://api.localhost XGO_PORTAL_URL=https://portal.localhost npm run serve
```

## Portal links

"Get API Access" buttons lead to the customer portal's sign-up page, the header's "Sign in" button beside it leads to the customers' sign-in, and the API reference links to the dashboard. The portal's address is one build setting, `build.portal` in `src/_data/build.js`, with `build.signup` and `build.signin` made from it. It is the live portal unless `XGO_PORTAL_URL` says otherwise, which is how a local build leads to a portal running on the same machine:

```sh
XGO_PORTAL_URL=https://portal.localhost npm run serve
```

## Analytics

The published pages report to Mixpanel: a page view for each page, and an "API Access Clicked" event when a visitor follows a link to the portal's sign-up page. Nothing else is sent: no other clicks, nothing typed into a form, and no recording of the visit. A visitor is a random ID kept in the browser's local storage, with no cookie. A browser that sends Do Not Track or Global Privacy Control is sent nothing and loads nothing. `src/assets/js/analytics.js` is all of it, and the privacy page says the same.

A page carries the script only on a build that was given a project token, so a local build and the checks report nowhere:

| Setting                 | What it is                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `XGO_MIXPANEL_TOKEN`    | The Mixpanel project the pages report to. Unset, no page loads any analytics.                                                                                |
| `XGO_MIXPANEL_API_HOST` | Where the events go for a project Mixpanel holds outside the United States, such as `https://api-eu.mixpanel.com`. Unset, they go to Mixpanel's own address. |

The Deploy workflow reads both from repository variables of the same names (Settings, Secrets and variables, Actions, Variables). The token is given to every visitor's browser, so it is a variable and not a secret; it stays out of the repository so that a copy of the site built elsewhere reports nowhere. To set it, with the value typed at the prompt:

```sh
gh variable set XGO_MIXPANEL_TOKEN --repo VoiceTelDev/xgo.net
```

The library is Mixpanel's own (`mixpanel-browser`, pinned to an exact version in `package.json`). `eleventy.config.js` copies it, with its licence, to `/assets/js/vendor/`, so a page runs no script from anywhere else. To move to a newer version, change the version in `package.json`, run `npm install`, and look at the pages in a browser.

To see what a page would send without sending it anywhere, give the build a made-up token and send the events to the local server, which answers them with a 404:

```sh
XGO_MIXPANEL_TOKEN=local XGO_MIXPANEL_API_HOST=http://localhost:8080/mp npm run serve
```

## Launch checklist

- [x] Delete `XGO_STAGING=1` from the build step in `.github/workflows/deploy.yml` so the real homepage is served at `/`, pages become indexable, and the sitemap is published.

- [x] Approved per-lookup prices are on `/pricing/` (set 2026-11-24 in `src/_data/products.json`). Confirm the portal's admin settings carry the same four prices before launch.
- [ ] Have counsel review `/terms/` and `/privacy/`, then remove the `noindex: true` front matter on both pages. Both are the agreements in effect and carry no draft notice.
- [x] Connect the two forms (see Forms above); the portal's Settings need the recipient and the Turnstile secret key.
- [ ] Confirm the social preview image (`assets/img/og-default.jpg`) and page descriptions.
- [ ] Merge to `main`; the Deploy workflow publishes to https://xgo.net.
