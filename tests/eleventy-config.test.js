import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Eleventy from "@11ty/eleventy";
import { parse } from "yaml";
import configure from "../eleventy.config.js";
import { leaks, publicSpec } from "../tools/public-spec.mjs";
import { RULES } from "../tools/sync-spec.mjs";

const SPEC_PATH = "src/developers/openapi.yaml";
const METHODS = ["get", "put", "post", "patch", "delete"];

/** An operationId as the reference's anchor: "lookupCallerName" is "lookup-caller-name". */
function anchor(operationId) {
	return operationId.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/** The built pages under a URL prefix. A page that is not written has no URL. */
function under(pages, prefix) {
	return pages.filter((p) => typeof p.url === "string" && p.url.startsWith(prefix));
}

describe("eleventy.config.js", () => {
	it("reads src/, writes _site/, and copies the assets and the OpenAPI spec", () => {
		const passthrough = [];
		const config = configure({ addPassthroughCopy: (map) => passthrough.push(map) });

		expect(config.dir).toEqual({ input: "src", output: "_site" });
		expect(config.htmlTemplateEngine).toBe("njk");
		expect(passthrough).toEqual([
			{ "src/assets": "assets" },
			{ [SPEC_PATH]: "developers/openapi.yaml" },
			{
				"node_modules/mixpanel-browser/dist/mixpanel-jslib-snippet.min.js":
					"assets/js/vendor/mixpanel-snippet.min.js",
				"node_modules/mixpanel-browser/dist/mixpanel.min.js":
					"assets/js/vendor/mixpanel.min.js",
				"node_modules/mixpanel-browser/LICENSE": "assets/js/vendor/mixpanel-LICENSE.txt",
			},
		]);
	});

	it("serves the analytics library the package pins, which loads from this site", () => {
		const { devDependencies } = JSON.parse(readFileSync("package.json", "utf8"));
		const installed = JSON.parse(
			readFileSync("node_modules/mixpanel-browser/package.json", "utf8")
		);
		const loader = readFileSync(
			"node_modules/mixpanel-browser/dist/mixpanel-jslib-snippet.min.js",
			"utf8"
		);

		// An exact version, so the script a visitor runs changes only when this file does.
		expect(devDependencies["mixpanel-browser"]).toMatch(/^\d+\.\d+\.\d+$/);
		expect(installed.version).toBe(devDependencies["mixpanel-browser"]);
		// analytics.js names the site's own copy by this, and the loader takes it from there.
		expect(loader).toContain("MIXPANEL_CUSTOM_LIB_URL");
	});
});

describe("site build", () => {
	let pagesPromise;

	function build() {
		if (!pagesPromise) {
			const elev = new Eleventy("src", "_site", {
				quietMode: true,
				configPath: "eleventy.config.js",
			});
			pagesPromise = elev.toJSON();
		}
		return pagesPromise;
	}

	it("renders the homepage through the base layout with the shared stylesheet", async () => {
		const pages = await build();
		const home = pages.find((p) => p.url === "/");

		expect(home).toBeDefined();
		expect(home.content).toContain("<title>xGO — Know more from every number.</title>");
		expect(home.content).toContain(
			'<h1 id="hero-title" class="hero__title">Know more from every number'
		);
		expect(home.content).toMatch(/href="\/assets\/css\/site\.css\?v=[^"]+"/);
		expect(home.content).toContain('<link rel="canonical" href="https://xgo.net/">');
		expect(home.content).not.toContain(' style="');
	});

	it("puts Sign in to the right of Get API Access in every page's header", async () => {
		const pages = await build();
		const signup =
			'<a class="btn btn--ink btn--sm" href="https://portal.xgo.net/signup">Get API Access</a>';
		const signin =
			'<a class="btn btn--line btn--sm site-header__signin" href="https://portal.xgo.net/login">Sign in</a>';

		for (const url of ["/", "/pricing/", "/developers/api/", "/contact/", "/404.html"]) {
			const { content } = pages.find((p) => p.url === url);
			const actions = content.slice(
				content.indexOf('<div class="site-header__actions">'),
				content.indexOf('<nav id="mobile-menu"')
			);

			// The customers' sign-in, never the admins', and after the sign-up button.
			expect(actions.indexOf(signup), url).toBeGreaterThan(-1);
			expect(actions.indexOf(signin), url).toBeGreaterThan(actions.indexOf(signup));
			expect(content, url).not.toContain("/admin_login");
			// A phone's header has no room for it, so the menu carries it too.
			expect(content, url).toContain(
				'<a class="mobile-menu__link mobile-menu__link--signin" href="https://portal.xgo.net/login">Sign in</a>'
			);
		}
	});

	it("renders every page in the brief's URL map", async () => {
		const pages = await build();
		const urls = new Set(pages.map((p) => p.url));
		for (const url of [
			"/products/",
			"/products/phone-enrichment/",
			"/products/caller-name-lookup/",
			"/products/carrier-lookup/",
			"/products/lrn-lookup/",
			"/products/bulk-enrichment/",
			"/products/ghostverify/",
			"/solutions/",
			"/solutions/sales-crm-enrichment/",
			"/solutions/data-providers/",
			"/developers/",
			"/developers/api/",
			"/developers/api/health/",
			"/developers/api/lookups/",
			"/developers/api/accounts/",
			"/developers/api/api-keys/",
			"/developers/api/jobs/",
			"/developers/api/webhooks/",
			"/pricing/",
			"/about/",
			"/contact/",
			"/coverage/",
			"/faq/",
			"/security/",
			"/terms/",
			"/privacy/",
		]) {
			expect(urls.has(url), `missing ${url}`).toBe(true);
		}
	});

	it("renders a 404 page at /404.html with its own title", async () => {
		const pages = await build();
		const notFound = pages.find((p) => p.url === "/404.html");

		expect(notFound).toBeDefined();
		expect(notFound.content).toContain("<title>Page not found | xGO</title>");
		expect(notFound.content).toContain('href="/"');
		expect(notFound.content).toContain('<meta name="robots" content="noindex, nofollow">');
	});

	it("lists only indexable pages in the sitemap", async () => {
		const pages = await build();
		const sitemap = pages.find((p) => p.url === "/sitemap.xml");

		expect(sitemap).toBeDefined();
		expect(sitemap.content).toContain("<loc>https://xgo.net/</loc>");
		expect(sitemap.content).toContain("<loc>https://xgo.net/products/</loc>");
		expect(sitemap.content).toContain("<loc>https://xgo.net/developers/api/</loc>");
		expect(sitemap.content).toContain("<loc>https://xgo.net/developers/api/webhooks/</loc>");
		expect(sitemap.content).not.toContain("404.html");
		expect(sitemap.content).toContain("<loc>https://xgo.net/terms/</loc>");
		expect(sitemap.content).toContain("<loc>https://xgo.net/privacy/</loc>");
	});

	it("documents every operation in the OpenAPI spec", async () => {
		const pages = await build();
		const spec = parse(readFileSync(SPEC_PATH, "utf8"));
		const operations = Object.values(spec.paths).flatMap((item) =>
			METHODS.filter((method) => item[method]).map((method) => item[method])
		);
		const overview = pages.find((p) => p.url === "/developers/api/");
		const reference = under(pages, "/developers/api/");
		const html = reference.map((p) => p.content).join("\n");

		expect(operations.length).toBeGreaterThan(30);
		expect(overview.content.match(/class="api-index__row"/g)).toHaveLength(operations.length);
		for (const operation of operations) {
			expect(html).toContain(
				`<article id="${anchor(operation.operationId)}" class="api-entry"`
			);
		}
		for (const name of Object.keys(spec.webhooks)) {
			expect(html).toContain(`<article id="event-${anchor(name)}" class="api-entry"`);
		}
		const { AnswerStatus, GroupStatus } = spec.components.schemas;
		for (const code of new Set([...AnswerStatus.enum, ...GroupStatus.enum])) {
			expect(overview.content, code).toContain(`<dt class="api-errors__status">${code}</dt>`);
		}
		for (const code of spec.components.schemas.Problem.properties.code.enum) {
			expect(overview.content, code).toContain(`<li><code>${code}</code></li>`);
		}
	});

	it("publishes a spec and a reference without what the sync rules hide", async () => {
		const pages = await build();
		const published = readFileSync(SPEC_PATH, "utf8");
		const reference = under(pages, "/developers/api/");
		const shown = reference.map((p) => p.content.match(/<main[\s\S]*<\/main>/)[0]).join("\n");

		expect(leaks(published, RULES)).toEqual([]);
		// The spec keeps its own layout when it is written back, so a sync changes only what it hides.
		expect(publicSpec(published).text).toBe(published);
		expect(reference.length).toBeGreaterThan(5);
		expect(pages.find((p) => p.url === "/developers/api/verifications/")).toBeUndefined();
		expect(shown).not.toMatch(/\bverifications?\b/i);
		expect(shown).not.toContain(">verify<");
		// The spend cap is read with the account, and no operation here sets it.
		expect(shown).not.toContain("billing:manage");
		expect(shown).not.toMatch(/set an account's spend cap/i);
		expect(shown).toContain("spendCapMicros");
	});

	it("shows each lookup with a working request and an answer that leads with its status", async () => {
		const pages = await build();
		const lookups = pages.find((p) => p.url === "/developers/api/lookups/").content;
		const text = lookups.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"');

		for (const [id, value] of [
			["lookup-caller-name", '"callerName": "EXAMPLE BUSINESS"'],
			["lookup-carrier", '"ocn": "9101"'],
			["lookup-lrn", '"lrn": "2125550000"'],
		]) {
			const section = text.slice(text.indexOf(`/lookups/${id.replace("lookup-", "")}`));
			const answer = section.slice(section.indexOf("200 · application/json"));
			expect(lookups).toContain(`<article id="${id}" class="api-entry"`);
			expect(answer, id).toMatch(/^200 · application\/json\s*\{\s*"status": "ok",/);
			expect(answer.slice(0, answer.indexOf("}")), id).toContain(value);
		}
		// Every group of the Phone Enrichment example is answered, and no answer carries billing.
		const enrichment = text.slice(text.indexOf("/lookups/enrichment"));
		expect(lookups).toContain(`<article id="lookup-enrichment" class="api-entry"`);
		expect(enrichment.match(/"status": "ok"/g)).toHaveLength(3);
		expect(enrichment).not.toContain('"status": "failed"');
		expect(text).not.toMatch(/amountMicros|"billing"|"source"|cacheAgeSeconds/);
		expect(text).toContain(
			'curl -X POST "https://api.xgo.net/v1/accounts/$XGO_ACCOUNT_ID/lookups/caller-name"'
		);
		expect(text).toContain('-H "Authorization: Bearer $XGO_API_KEY"');
		expect(text).toContain("Needs a key with the lookup permission.");
	});

	it("shows every event on the Webhooks page with a type of its own", async () => {
		const pages = await build();
		const webhooks = pages.find((p) => p.url === "/developers/api/webhooks/").content;
		const events = webhooks.match(/<article id="event-/g) ?? [];
		const types = [
			...webhooks.matchAll(/--event">Event<\/span><code class="api-entry__path">([^<]+)</g),
		].map((match) => match[1]);

		expect(events.length).toBeGreaterThan(0);
		expect(new Set(types).size, types.join(", ")).toBe(events.length);
	});

	it("shows each event's type as the example in its tables on the Webhooks page", async () => {
		const pages = await build();
		const webhooks = pages.find((p) => p.url === "/developers/api/webhooks/").content;
		const events = webhooks
			.split('<article id="event-')
			.slice(1)
			.map((rest) => rest.slice(0, rest.indexOf("</article>")))
			.map((html) => ({
				type: html.match(
					/--event">Event<\/span><code class="api-entry__path">([^<]+)</
				)?.[1],
				examples: [...html.matchAll(/Example <code>([^<]+)<\/code>/g)].map(
					(match) => match[1]
				),
			}));
		const types = events.map((event) => event.type);

		expect(events.length).toBeGreaterThan(0);
		for (const event of events) {
			// Of the examples in the event's tables, the ones that are the type of an event.
			const shown = event.examples.filter((example) => types.includes(example));
			expect([...new Set(shown)], event.type).toEqual([event.type]);
		}
	});

	it("stages the site behind the coming-soon page when XGO_STAGING=1", async () => {
		process.env.XGO_STAGING = "1";
		try {
			const elev = new Eleventy("src", "_site", {
				quietMode: true,
				configPath: "eleventy.config.js",
			});
			const pages = await elev.toJSON();
			const home = pages.find((p) => p.url === "/");
			const staged = pages.find((p) => p.url === "/new/");

			expect(home.content).toContain("Coming soon.");
			expect(home.content).not.toContain("site-header");
			expect(staged.content).toContain('class="hero__title"');
			expect(staged.content).toContain('<meta name="robots" content="noindex, nofollow">');
			expect(staged.content).toContain('href="/new/" aria-label="xGO home"');
			expect(pages.find((p) => p.url === "/sitemap.xml")).toBeUndefined();
			expect(pages.find((p) => p.url === "/robots.txt").content).toContain("Disallow: /");
		} finally {
			delete process.env.XGO_STAGING;
		}
	});

	it("sends a visitor who kept the staged homepage's address to the homepage", async () => {
		const pages = await build();
		const forward = pages.find((p) => p.url === "/new/");

		expect(forward).toBeDefined();
		expect(forward.content).toContain('<meta http-equiv="refresh" content="0; url=/">');
		expect(forward.content).toContain('<link rel="canonical" href="https://xgo.net/">');
		expect(forward.content).toContain('<meta name="robots" content="noindex">');
		// Whoever's browser does not follow the forward still has a way on.
		expect(forward.content).toContain('<a href="/">');
		expect(forward.content).not.toContain("site-header");
		expect(pages.find((p) => p.url === "/sitemap.xml").content).not.toContain("/new/");

		// It only passes a visitor on, so it is no page view: it carries no analytics.
		process.env.XGO_MIXPANEL_TOKEN = "test-token";
		try {
			const tracked = await new Eleventy("src", "_site", {
				quietMode: true,
				configPath: "eleventy.config.js",
			}).toJSON();
			expect(tracked.find((p) => p.url === "/pricing/").content).toContain("analytics.js");
			expect(tracked.find((p) => p.url === "/new/").content).not.toContain("analytics.js");
			expect(tracked.find((p) => p.url === "/new/").content).not.toContain("test-token");
		} finally {
			delete process.env.XGO_MIXPANEL_TOKEN;
		}
	});

	it("loads analytics on no page unless XGO_MIXPANEL_TOKEN names a project, and then on every page but the playground", async () => {
		const pages = await build();
		for (const page of pages.filter((p) => typeof p.content === "string")) {
			expect(page.content, page.url).not.toContain("analytics.js");
			expect(page.content, page.url).not.toMatch(/mixpanel/i);
		}

		process.env.XGO_MIXPANEL_TOKEN = " test-token ";
		process.env.XGO_STAGING = "1";
		try {
			const elev = new Eleventy("src", "_site", {
				quietMode: true,
				configPath: "eleventy.config.js",
			});
			const tracked = await elev.toJSON();
			// The API playground handles the visitor's key, so it loads nothing but its own script.
			const playground = tracked.find((p) => p.url === "/developers/api/playground/");
			expect(playground.content).not.toContain("analytics.js");
			expect(playground.content).not.toMatch(/mixpanel/i);
			const html = tracked.filter(
				(p) => typeof p.url === "string" && /(\/|\.html)$/.test(p.url) && p !== playground
			);
			const tag =
				/<script src="\/assets\/js\/analytics\.js\?v=([^"]+)" defer data-token="test-token" data-signup="https:\/\/portal\.xgo\.net\/signup" data-version="\1"><\/script>/;

			expect(html.length).toBeGreaterThan(25);
			for (const page of html) {
				expect(page.content.match(/analytics\.js/g), page.url).toHaveLength(1);
				expect(page.content, page.url).toMatch(tag);
			}
			// The page a visitor meets first while the site is staged has no layout of its own.
			expect(tracked.find((p) => p.url === "/").content).toContain("Coming soon.");
			// The token is the browser's to hold and no other file's.
			for (const page of tracked.filter((p) => !html.includes(p) && p !== playground)) {
				expect(String(page.content), page.url).not.toContain("test-token");
			}

			process.env.XGO_MIXPANEL_API_HOST = "https://api-eu.mixpanel.com/";
			const abroad = await new Eleventy("src", "_site", {
				quietMode: true,
				configPath: "eleventy.config.js",
			}).toJSON();
			expect(abroad.find((p) => p.url === "/pricing/").content).toContain(
				' data-token="test-token" data-api-host="https://api-eu.mixpanel.com" data-signup='
			);
		} finally {
			delete process.env.XGO_MIXPANEL_TOKEN;
			delete process.env.XGO_MIXPANEL_API_HOST;
			delete process.env.XGO_STAGING;
		}
	});

	it("says on the privacy page what the analytics keep and how a browser turns them off", async () => {
		const pages = await build();
		const privacy = pages.find((p) => p.url === "/privacy/").content;
		const script = readFileSync("src/assets/js/analytics.js", "utf8");

		expect(privacy).toContain("local storage");
		expect(privacy).toContain("Do Not Track");
		expect(privacy).toContain("Global Privacy Control");
		expect(privacy).toContain("does not use advertising trackers");
		// What the page promises is what the script does.
		expect(script).toContain('persistence: "localStorage"');
		expect(script).toContain("autocapture: false");
		expect(script).toContain("record_sessions_percent: 0");
		expect(script).toContain("navigator.doNotTrack");
		expect(script).toContain("navigator.globalPrivacyControl");
	});

	it("posts the contact and early-access forms to the portal's /contact behind xgo.net's Turnstile widget", async () => {
		const pages = await build();
		const withForms = ["/contact/", "/products/ghostverify/"];
		// What internal/contact in api.xgo.net accepts: a form that sent anything else is refused.
		const accepted = [
			"first_name",
			"last_name",
			"name",
			"email",
			"company",
			"website",
			"country",
			"interest",
			"product",
			"volume",
			"message",
			"use_case",
			"nickname",
		];
		for (const url of withForms) {
			const html = pages.find((p) => p.url === url).content;
			expect(html, url).toContain('data-form data-endpoint="https://portal.xgo.net/contact"');
			expect(html, url).toContain(
				'<div class="cf-turnstile" data-sitekey="0x4AAAAAAGgOzm3thV9BC4nl" data-theme="light"'
			);
			expect(html, url).toContain(
				'name="nickname" type="text" tabindex="-1" autocomplete="off"'
			);
			expect(
				html.match(/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/g),
				url
			).toHaveLength(1);
			const form = html.slice(html.indexOf("<form"), html.indexOf("</form>"));
			for (const [, name] of form.matchAll(/ name="([^"]+)"/g)) {
				expect(accepted, `${url} sends ${name}`).toContain(name);
			}
		}
		for (const page of pages.filter((p) => typeof p.content === "string")) {
			if (withForms.includes(page.url)) continue;
			expect(page.content, page.url).not.toContain("challenges.cloudflare.com");
		}

		// A build for a portal elsewhere posts there, with the widget it is given.
		process.env.XGO_PORTAL_URL = "http://localhost:8443/";
		process.env.XGO_TURNSTILE_SITEKEY = " 1x00000000000000000000AA ";
		try {
			const elsewhere = await new Eleventy("src", "_site", {
				quietMode: true,
				configPath: "eleventy.config.js",
			}).toJSON();
			const local = elsewhere.find((p) => p.url === "/contact/").content;
			expect(local).toContain('data-endpoint="http://localhost:8443/contact"');
			expect(local).toContain('data-sitekey="1x00000000000000000000AA"');
		} finally {
			delete process.env.XGO_PORTAL_URL;
			delete process.env.XGO_TURNSTILE_SITEKEY;
		}
	});

	it("says on the privacy page that the forms use Turnstile and what it receives", async () => {
		const privacy = (await build()).find((p) => p.url === "/privacy/").content;
		expect(privacy).toContain("Cloudflare Turnstile");
		expect(privacy).toContain("Turnstile is not given what is typed into the form.");
	});

	it("leads its access buttons to the portal's sign-up, and to another portal when XGO_PORTAL_URL names one", async () => {
		const pages = await build();
		const home = pages.find((p) => p.url === "/");
		expect(home.content).toContain('href="https://portal.xgo.net/signup">Get API Access</a>');
		for (const page of pages.filter((p) => typeof p.content === "string")) {
			expect(page.content, page.url).not.toContain('href="/contact/">Get API Access</a>');
		}
		// Nothing a visitor reads about getting access still says to ask for it.
		for (const url of ["/faq/", "/contact/", "/developers/", "/developers/api/"]) {
			const page = pages.find((p) => p.url === url);
			expect(page.content, url).not.toMatch(/request (api )?access/i);
			expect(page.content, url).toContain('href="https://portal.xgo.net/signup"');
		}

		process.env.XGO_PORTAL_URL = "https://portal.localhost/";
		try {
			const elev = new Eleventy("src", "_site", {
				quietMode: true,
				configPath: "eleventy.config.js",
			});
			const local = await elev.toJSON();
			for (const url of ["/", "/pricing/", "/developers/", "/developers/api/"]) {
				const page = local.find((p) => p.url === url);
				expect(page.content, url).toContain('href="https://portal.localhost/signup"');
				expect(page.content, url).not.toContain("portal.xgo.net");
			}
			expect(local.find((p) => p.url === "/developers/api/").content).toContain(
				'href="https://portal.localhost">xGO dashboard</a>'
			);
		} finally {
			delete process.env.XGO_PORTAL_URL;
		}
	});
});
