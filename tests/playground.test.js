import { readFileSync } from "node:fs";
import { beforeAll, describe, it, expect } from "vitest";
import Eleventy from "@11ty/eleventy";
import api from "../src/_data/api.js";
import playgroundData from "../src/_data/playground.js";
import {
	DANGEROUS,
	LOOKUP_PRODUCTS,
	SANDBOX_PERMISSIONS,
	operationOf,
	plain,
	playgroundOf,
	scriptJson,
} from "../tools/playground.mjs";
import * as core from "../src/assets/js/playground/core.js";

const products = JSON.parse(readFileSync("src/_data/products.json", "utf8"));
const reference = api();
const data = playgroundData();
const ops = Object.fromEntries(
	data.groups.flatMap((group) => group.operations).map((op) => [op.id, op])
);

const BASE = "https://api.xgo.net";
const live = {
	keyId: "XK00000000000000000000000000000001",
	accountId: "AC00000000000000000000000000000001",
	sandbox: false,
	permissions: ["lookup", "jobs", "keys:manage"],
};
const sandbox = { ...live, keyId: "XS00000000000000000000000000000001", sandbox: true };

describe("tools/playground.mjs", () => {
	it("offers every operation the reference documents, in its groups and order", () => {
		const fromReference = reference.groups.flatMap((group) =>
			group.operations.map((operation) => operation.operationId)
		);
		const offered = data.groups.flatMap((group) => group.operations.map((op) => op.id));
		expect(offered).toEqual(fromReference);
		expect(data.operationCount).toBe(reference.operationCount);
		expect(data.groups.map((group) => group.name)).toEqual(
			reference.groups.filter((group) => group.operations.length).map((group) => group.name)
		);
	});

	it("prices each lookup as the pricing page does, and marks what is charged", () => {
		for (const [id, product] of Object.entries(LOOKUP_PRODUCTS)) {
			expect(ops[id].price).toBe(products[product].price);
			expect(ops[id]).toMatchObject({ billed: true, changes: false, danger: false });
		}
		for (const id of ["createJob", "confirmJob", "resumeJob"]) {
			expect(ops[id]).toMatchObject({ billed: true, changes: true, price: "" });
		}
		expect(ops.getJob).toMatchObject({ billed: false, changes: false });
	});

	it("asks more firmly before a change that is hard to take back", () => {
		for (const op of Object.values(ops)) {
			const expected = op.changes && (op.method === "DELETE" || DANGEROUS.includes(op.id));
			expect(op.danger, op.id).toBe(expected);
		}
		expect(ops.revokeApiKey.danger).toBe(true);
		expect(ops.closeAccount.danger).toBe(true);
		expect(ops.setWebhook.danger).toBe(false);
	});

	it("lets a sandbox key use only lookups, jobs and uploads", () => {
		for (const op of Object.values(ops)) {
			const expected = !op.permission || SANDBOX_PERMISSIONS.includes(op.permission);
			expect(op.sandbox, op.id).toBe(expected);
		}
		expect(ops.getAccount.sandbox).toBe(false);
		expect(ops.uploadJob.sandbox).toBe(true);
	});

	it("gives each body its example, and a file upload its types", () => {
		expect(JSON.parse(ops.lookupCallerName.body.example)).toEqual({
			phoneNumber: expect.any(String),
		});
		expect(ops.lookupCallerName.body.kind).toBe("json");
		expect(ops.uploadJob.body).toMatchObject({ kind: "file", contentType: "text/csv" });
		expect(ops.uploadJob.body.contentTypes.some((type) => type.includes("spreadsheet"))).toBe(
			true
		);
		expect(ops.getAccount.body).toBeNull();
		expect(ops.downloadJobResults.accept).toBe("text/csv");
		expect(ops.getIdentity).toMatchObject({ public: false, permission: "", sandbox: true });
		expect(ops.getLiveness.public).toBe(true);
	});

	it("refuses a lookup it cannot price", () => {
		const group = {
			name: "Lookups",
			operations: [{ ...reference.byId.lookupCallerName, operationId: "lookupSomethingNew" }],
		};
		expect(() => playgroundOf({ groups: [group], operationCount: 1 }, products)).toThrow(
			/does not name the product lookupSomethingNew charges/
		);
	});

	it("handles an operation with no success example or description", () => {
		const bare = {
			...reference.byId.getAccount,
			success: null,
			description: undefined,
			request: { ...reference.byId.setWebhook.request, example: undefined },
		};
		const op = operationOf({ name: "Accounts" }, bare, products);
		expect(op.accept).toBe("application/json");
		expect(op.text).toBe("");
		expect(op.body.example).toBe("");
	});

	it("writes plain text from the reference's markup", () => {
		expect(
			plain(["A <code>key</code> &amp; its &lt;secret&gt;.", "&quot;Two&quot; &#39;x&#39;"])
		).toBe("A key & its <secret>. \"Two\" 'x'");
	});

	it("writes JSON that cannot end its script element", () => {
		expect(scriptJson({ text: "</script><b>" })).toBe('{"text":"\\u003c/script>\\u003cb>"}');
		expect(JSON.parse(scriptJson({ text: "</script>" }))).toEqual({ text: "</script>" });
		expect(data.json).not.toMatch(/</);
	});
});

describe("src/assets/js/playground/core.js", () => {
	it("says whether the key may send each operation", () => {
		expect(core.access(ops.getLiveness, null)).toEqual({ ok: true, reason: "" });
		expect(core.access(ops.getIdentity, null).reason).toMatch(/Save an API key/);
		expect(core.access(ops.getAccount, sandbox).reason).toMatch(/sandbox key can only/);
		expect(core.access(ops.getAccount, live).reason).toMatch(/account:read permission/);
		expect(core.access(ops.listApiKeys, live)).toEqual({ ok: true, reason: "" });
		expect(core.access(ops.getIdentity, sandbox).ok).toBe(true);
		expect(core.access(ops.lookupCallerName, sandbox).ok).toBe(true);
	});

	it("starts a form with the key's account, a fresh idempotency key, and a listed value", () => {
		expect(core.defaults(ops.uploadJob, live, () => "id-1")).toEqual({
			account_id: live.accountId,
			"Idempotency-Key": "id-1",
			product: ops.uploadJob.params.find((p) => p.name === "product").values[0],
		});
		expect(core.defaults(ops.getAccount, null, () => "id-1")).toEqual({});
	});

	it("builds the URL, and says what is missing", () => {
		const values = { account_id: " AC1 ", job_id: "JB/1", after: "5", limit: "" };
		expect(core.urlFor(BASE, ops.getJobResults, values)).toBe(
			`${BASE}/v1/accounts/AC1/jobs/JB%2F1/results?after=5`
		);
		expect(core.urlFor(BASE, ops.getIdentity, {})).toBe(`${BASE}/v1/whoami`);
		expect(() => core.urlFor(BASE, ops.getJob, { account_id: "AC1" })).toThrow(core.InputError);
		expect(() => core.urlFor(BASE, ops.getJob, { account_id: "AC1" })).toThrow(/Enter job_id/);
		expect(() => core.urlFor(BASE, ops.uploadJob, { account_id: "AC1" })).toThrow(
			/Enter product/
		);
	});

	it("builds the body: JSON once it is JSON, a file, or the rows typed for one", () => {
		expect(core.bodyFor(ops.getAccount, "", null)).toBeNull();
		expect(core.bodyFor(ops.lookupCallerName, '{"phoneNumber":"1"}', null)).toEqual({
			content: '{"phoneNumber":"1"}',
			type: "application/json",
			name: "",
		});
		expect(() => core.bodyFor(ops.lookupCallerName, "{nope", null)).toThrow(/not JSON/);
		expect(() => core.bodyFor(ops.lookupCallerName, " ", null)).toThrow(/needs a body/);
		const optional = {
			...ops.updateApiKey,
			body: { ...ops.updateApiKey.body, required: false },
		};
		expect(core.bodyFor(optional, "", null)).toBeNull();
		const csv = { type: "text/csv", name: "a.csv" };
		expect(core.bodyFor(ops.uploadJob, "", csv)).toEqual({
			content: csv,
			type: "text/csv",
			name: "a.csv",
		});
		const xlsx = { type: "", name: "Numbers.XLSX" };
		expect(core.bodyFor(ops.uploadJob, "", xlsx).type).toMatch(/spreadsheet/);
		const untyped = { type: "", name: "numbers.txt" };
		expect(core.bodyFor(ops.uploadJob, "", untyped).type).toBe("text/csv");
		expect(core.bodyFor(ops.uploadJob, "number\n+12125550200\n", null)).toEqual({
			content: "number\n+12125550200\n",
			type: "text/csv",
			name: "",
		});
		expect(() => core.bodyFor(ops.uploadJob, "", null)).toThrow(/Choose a file/);
	});

	it("sets the headers a request needs, without its key", () => {
		const body = core.bodyFor(ops.createJob, ops.createJob.body.example, null);
		const headers = core.headersFor(ops.createJob, { "Idempotency-Key": " k1 " }, body);
		expect(headers).toEqual({
			Accept: "application/json, application/problem+json",
			"Content-Type": "application/json",
			"Idempotency-Key": "k1",
		});
		expect(core.headersFor(ops.downloadJobResults, {}, null)).toEqual({
			Accept: "text/csv, application/problem+json",
		});
		expect(JSON.stringify(headers)).not.toMatch(/Authorization/);
	});

	it("writes a curl command that reads the key from the environment", () => {
		const values = { account_id: "AC1", "Idempotency-Key": "k1" };
		const body = core.bodyFor(ops.createJob, ops.createJob.body.example, null);
		const command = core.curlFor(BASE, ops.createJob, values, body);
		expect(command).toContain(`curl -X POST "${BASE}/v1/accounts/AC1/jobs"`);
		expect(command).toContain('-H "Authorization: Bearer $XGO_API_KEY"');
		expect(command).toContain("-H 'Idempotency-Key: k1'");
		expect(command).toContain(`-d '${JSON.stringify(JSON.parse(ops.createJob.body.example))}'`);
		expect(command).not.toContain("Accept");

		expect(core.curlFor(BASE, ops.getLiveness, {}, null)).toBe(`curl "${BASE}/healthz"`);
		expect(core.curlFor(BASE, ops.getJob, {}, null)).toContain(
			`"${BASE}/v1/accounts/{account_id}/jobs/{job_id}"`
		);
		const odd = { content: "{x: 'it'", type: "application/json", name: "" };
		expect(core.curlFor(BASE, ops.setWebhook, { account_id: "AC1" }, odd)).toContain(
			"-d '{x: '\\''it'\\'''"
		);
		const file = { content: {}, type: "text/csv", name: "mine.csv" };
		expect(
			core.curlFor(BASE, ops.uploadJob, { account_id: "AC1", product: "lrn" }, file)
		).toContain("--data-binary @mine.csv");
		const rows = { content: "number", type: "text/csv", name: "" };
		expect(
			core.curlFor(BASE, ops.uploadJob, { account_id: "AC1", product: "lrn" }, rows)
		).toContain("--data-binary @numbers.csv");
		const sheet = { content: {}, type: "application/vnd.ms-sheet+spreadsheet", name: "" };
		expect(
			core.curlFor(BASE, ops.uploadJob, { account_id: "AC1", product: "lrn" }, sheet)
		).toContain("--data-binary @numbers.xlsx");
		expect(
			core.curlFor(BASE, ops.downloadJobResults, { account_id: "AC1", job_id: "JB1" }, null)
		).toMatch(/-o results\.csv$/);
		expect(
			core.curlFor(
				BASE,
				{ ...ops.downloadJobResults, accept: "application/zip" },
				{ account_id: "A", job_id: "J" },
				null
			)
		).toMatch(/-o results$/);
	});

	it("warns before a change, and says what a live key is charged", () => {
		const lookup = core.warningFor(ops.lookupCallerName, live);
		expect(lookup).toMatchObject({ confirm: false, danger: false, title: "", text: "" });
		expect(lookup.charge).toBe(
			`This is a live key: the lookup is charged to account ${live.accountId} at list price, $${ops.lookupCallerName.price}.`
		);
		expect(core.warningFor(ops.createJob, live).charge).toMatch(/each number is charged/);
		expect(core.warningFor(ops.createJob, sandbox).charge).toMatch(
			/sample data, and nothing is charged/
		);
		expect(core.warningFor(ops.lookupCallerName, null).charge).toBe("");
		expect(core.warningFor(ops.getJob, live).charge).toBe("");
		const revoke = core.warningFor(ops.revokeApiKey, live);
		expect(revoke).toMatchObject({
			confirm: true,
			danger: true,
			title: `${ops.revokeApiKey.summary}?`,
		});
		expect(revoke.text).toBe(ops.revokeApiKey.text);
	});

	it("describes the key in a line", () => {
		expect(core.describeKey(live)).toBe(
			`Live key ${live.keyId} on account ${live.accountId}. Permissions: lookup, jobs, keys:manage.`
		);
		expect(core.describeKey({ ...sandbox, permissions: [] })).toMatch(
			/^Sandbox key .*Permissions: none\.$/
		);
	});

	it("reads the operation from the page's address", () => {
		expect(core.opFromHash("#op=lookupCarrier")).toBe("lookupCarrier");
		expect(core.opFromHash("#x=1&op=get%20Job")).toBe("get Job");
		expect(core.opFromHash("#op=%E0")).toBe("");
		expect(core.opFromHash("")).toBe("");
	});

	it("shows an answer's text, and names a file to save", () => {
		expect(core.isText("application/json; charset=utf-8")).toBe(true);
		expect(core.isText("application/problem+json")).toBe(true);
		expect(core.isText("text/csv")).toBe(true);
		expect(core.isText("")).toBe(true);
		expect(
			core.isText("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
		).toBe(false);
		expect(core.prettyBody('{"a":1}')).toBe('{\n  "a": 1\n}');
		expect(core.prettyBody("a,b")).toBe("a,b");
		expect(core.prettyBody("")).toBe("");
		expect(core.downloadName('attachment; filename="JB1.csv"', "text/csv")).toBe("JB1.csv");
		expect(core.downloadName("attachment; filename*=UTF-8''a%2Fb.csv", "text/csv")).toBe(
			"a_b.csv"
		);
		expect(core.downloadName("attachment; filename=100%.csv", "text/csv")).toBe("100%.csv");
		expect(core.downloadName(null, "text/csv")).toBe("results.csv");
		expect(core.downloadName("", "application/zip")).toBe("results");
		expect(core.statusWord(429)).toBe("Too Many Requests");
		expect(core.statusWord(299)).toBe("");
	});
});

describe("the playground page", () => {
	let pages;
	beforeAll(async () => {
		pages = await new Eleventy("src", "_site", {
			quietMode: true,
			configPath: "eleventy.config.js",
		}).toJSON();
	});
	const built = (url) => pages.find((p) => p.url === url).content;
	const link = 'href="/developers/api/playground/"';

	it("is built with its operations, its own content policy, and no analytics", () => {
		const content = built("/developers/api/playground/");
		expect(content).toContain(
			`<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.xgo.net; object-src 'none'; base-uri 'none'; form-action 'none'">`
		);
		expect(content).not.toContain("analytics.js");
		expect(content).toContain('data-api="https://api.xgo.net"');
		expect(content).toMatch(
			/<script type="module" src="\/assets\/js\/playground\/main\.js\?v=[^"]+"><\/script>/
		);
		const embedded =
			/<script type="application\/json" id="playground-data">([^<]*)<\/script>/.exec(
				content
			)[1];
		expect(JSON.parse(embedded).operationCount).toBe(reference.operationCount);
		for (const op of Object.values(ops)) {
			expect(content).toContain(`href="#op=${op.id}" data-op="${op.id}"`);
		}
		expect(content).not.toContain(' style="');
		// A page that keeps no secret has no such policy.
		expect(built("/developers/api/")).not.toContain("Content-Security-Policy");
	});

	it("is linked from the reference, each operation, the Developers page and the footer", () => {
		const index = built("/developers/api/");
		expect(index).toContain(`${link}>Playground</a>`);
		expect(index).toContain(`${link}>Try it in your browser</a>`);
		expect(index).toContain(`${link}>API playground</a> and send it from your browser.`);
		for (const op of Object.values(ops)) {
			expect(built(op.doc.split("#")[0])).toContain(
				`href="/developers/api/playground/#op=${op.id}">Try it in the playground</a>`
			);
		}
		const developers = built("/developers/");
		expect(developers).toContain(`${link}>Try the API Playground</a>`);
		expect(developers).toContain(`${link}>API playground</a>.`);
		for (const url of ["/", "/developers/api/playground/"]) {
			expect(built(url)).toContain(`${link}>API Playground</a>`);
		}
	});
});
