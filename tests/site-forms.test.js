import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it, expect } from "vitest";
import Eleventy from "@11ty/eleventy";

const SCRIPT = readFileSync("src/assets/js/site.js", "utf8");

/** An element as far as site.js uses one: what it holds, and whether it was given focus. */
function element(found = {}) {
	return {
		hidden: false,
		textContent: "",
		focused: 0,
		focus() {
			this.focused += 1;
		},
		querySelector: (selector) => found[selector] ?? null,
		querySelectorAll: (selector) => found[selector] ?? [],
	};
}

/**
 * One of the site's forms as its page lays it out: the confirmation is outside the form, takes
 * focus itself, and holds nothing else that can.
 */
function page(response) {
	const listeners = {};
	const error = element();
	error.hidden = true;
	const sent = element();
	sent.hidden = true;
	const again = { addEventListener: (_, listener) => (listeners.again = listener) };
	const box = element({ "[data-sent-view]": sent, "[data-action='reset']": [again] });
	const widget = {};
	const first = element();
	const form = element({
		"[data-form-error]": error,
		'button[type="submit"]': { disabled: false },
		".cf-turnstile": widget,
		'[name="cf-turnstile-response"]': { value: "token" },
		"input, select, textarea": first,
	});
	Object.assign(form, {
		closest: () => box,
		getAttribute: () => "https://portal.example/contact",
		addEventListener: (_, listener) => (listeners.submit = listener),
		reportValidity: () => true,
		reset() {},
	});
	const requests = [];
	const resets = [];
	const context = {
		document: {
			querySelector: () => null,
			getElementById: () => null,
			querySelectorAll: () => [form],
		},
		window: {
			location: { pathname: "/contact/" },
			turnstile: { reset: (w) => resets.push(w) },
		},
		FormData: class {
			forEach(each) {
				each("Ada", "first_name");
			}
		},
		fetch: (url, options) => {
			requests.push({ url, body: JSON.parse(options.body) });
			return Promise.resolve(response);
		},
	};
	vm.runInNewContext(SCRIPT, context);
	return { listeners, form, sent, error, first, requests, resets, widget };
}

/** Sends the form and waits for the page to settle. */
async function send(p) {
	p.listeners.submit({ preventDefault() {} });
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("the forms' script", () => {
	it("shows the confirmation, gives it focus, and reports no error when a message is taken", async () => {
		const p = page({ ok: true });
		await send(p);

		expect(p.requests).toEqual([
			{
				url: "https://portal.example/contact",
				body: { first_name: "Ada", page: "/contact/" },
			},
		]);
		expect(p.form.hidden).toBe(true);
		expect(p.sent.hidden).toBe(false);
		expect(p.sent.focused).toBe(1);
		expect(p.error.hidden).toBe(true);
		expect(p.error.textContent).toBe("");
		expect(p.resets).toEqual([p.widget]);

		// "Send another message" brings back a clean form.
		p.listeners.again();
		expect(p.form.hidden).toBe(false);
		expect(p.sent.hidden).toBe(true);
		expect(p.error.hidden).toBe(true);
		expect(p.first.focused).toBe(1);
	});

	it("shows the endpoint's own words when a message is refused, and keeps the form", async () => {
		const p = page({
			ok: false,
			json: () => Promise.resolve({ error: "Message is too long." }),
		});
		await send(p);

		expect(p.form.hidden).toBe(false);
		expect(p.sent.hidden).toBe(true);
		expect(p.sent.focused).toBe(0);
		expect(p.error.hidden).toBe(false);
		expect(p.error.textContent).toBe("Message is too long.");
		expect(p.error.focused).toBe(1);
	});

	it("is given a confirmation that can take focus on each page with a form", async () => {
		const pages = await new Eleventy("src", "_site", {
			quietMode: true,
			configPath: "eleventy.config.js",
		}).toJSON();
		for (const url of ["/contact/", "/products/ghostverify/"]) {
			const content = pages.find((p) => p.url === url).content;
			expect(content.match(/<div[^>]*data-sent-view[^>]*>/g), url).toHaveLength(1);
			expect(content, url).toMatch(/<div[^>]*data-sent-view[^>]*tabindex="-1"[^>]*>/);
		}
	});
});
