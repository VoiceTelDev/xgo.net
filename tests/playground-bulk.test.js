import { readFileSync } from "node:fs";
import { beforeAll, describe, it, expect } from "vitest";
import Eleventy from "@11ty/eleventy";
import * as bulk from "../src/assets/js/playground/bulk.js";
import {
	buildCsv,
	buildXlsx,
	EXAMPLE_NUMBERS,
	TEMPLATE_PRODUCTS,
} from "../tools/build-templates.mjs";

const BASE = "https://api.xgo.net";
const ACCOUNT = "AC00000000000000000000000000000001";
const JOB_ID = "JB00000000000000000000000000000001";

describe("playground/bulk.js", () => {
	describe("bulkAccess", () => {
		it("locks when no key is saved", () => {
			expect(bulk.bulkAccess(null)).toEqual({
				ok: false,
				reason: "Save an API key above to upload a spreadsheet.",
			});
		});

		it("locks when the key lacks the bulk permission", () => {
			expect(bulk.bulkAccess({ permissions: ["lookup"] })).toEqual({
				ok: false,
				reason: "This key does not have the bulk permission this upload needs.",
			});
		});

		it("unlocks when the key has the bulk permission", () => {
			expect(bulk.bulkAccess({ permissions: ["lookup", "bulk"] })).toEqual({
				ok: true,
				reason: "",
			});
		});
	});

	describe("validateFile", () => {
		it("rejects missing, empty, oversized, and unsupported files", () => {
			expect(bulk.validateFile(null).ok).toBe(false);
			expect(bulk.validateFile({ name: "a.csv", size: 0, type: "text/csv" }).ok).toBe(false);
			expect(
				bulk.validateFile({ name: "a.csv", size: bulk.MAX_BYTES + 1, type: "text/csv" }).ok
			).toBe(false);
			expect(bulk.validateFile({ name: "notes.txt", size: 10, type: "text/plain" }).ok).toBe(
				false
			);
			expect(bulk.validateFile({ size: 10 }).ok).toBe(false);
		});

		it("accepts CSV and XLSX by extension or media type", () => {
			expect(bulk.validateFile({ name: "list.csv", size: 12, type: "" })).toEqual({
				ok: true,
				contentType: bulk.CSV_TYPE,
				kind: "csv",
				reason: "",
			});
			expect(
				bulk.validateFile({ name: "list", size: 12, type: "text/csv; charset=utf-8" })
			).toEqual({
				ok: true,
				contentType: bulk.CSV_TYPE,
				kind: "csv",
				reason: "",
			});
			expect(bulk.validateFile({ name: "list", size: 12, type: "application/csv" })).toEqual({
				ok: true,
				contentType: bulk.CSV_TYPE,
				kind: "csv",
				reason: "",
			});
			expect(bulk.validateFile({ name: "sheet.XLSX", size: 12, type: "" })).toEqual({
				ok: true,
				contentType: bulk.XLSX_TYPE,
				kind: "xlsx",
				reason: "",
			});
			expect(bulk.validateFile({ name: "sheet", size: 12, type: bulk.XLSX_TYPE })).toEqual({
				ok: true,
				contentType: bulk.XLSX_TYPE,
				kind: "xlsx",
				reason: "",
			});
		});
	});

	describe("formatMicros", () => {
		it("formats micros as dollars with at least two decimals and trims trailing zeros", () => {
			expect(bulk.formatMicros(0)).toBe("$0.00");
			expect(bulk.formatMicros(null)).toBe("$0.00");
			expect(bulk.formatMicros(15000)).toBe("$0.015");
			expect(bulk.formatMicros(1500000)).toBe("$1.50");
			expect(bulk.formatMicros(2000000)).toBe("$2.00");
			expect(bulk.formatMicros(123456)).toBe("$0.123456");
		});
	});

	describe("confirmWarning", () => {
		it("describes sandbox jobs as uncharged sample data", () => {
			const w = bulk.confirmWarning(
				{ accountId: ACCOUNT, totalRows: 3, costMicros: 0, sandbox: true },
				{ sandbox: false }
			);
			expect(w.title).toMatch(/Confirm/);
			expect(w.charge).toMatch(/sandbox/i);

			const w2 = bulk.confirmWarning(
				{ accountId: ACCOUNT, totalRows: 1, costMicros: 0, sandbox: false },
				{ sandbox: true }
			);
			expect(w2.charge).toMatch(/sandbox/i);
		});

		it("describes live jobs with singular/plural row count and estimated cost", () => {
			const single = bulk.confirmWarning(
				{ accountId: ACCOUNT, totalRows: 1, costMicros: 5000, sandbox: false },
				{ sandbox: false }
			);
			expect(single.charge).toContain("1 row");
			expect(single.charge).toContain("$0.005");

			const plural = bulk.confirmWarning(
				{ accountId: ACCOUNT, totalRows: 3, costMicros: 15000, sandbox: false },
				null
			);
			expect(plural.charge).toContain("3 rows");
			expect(plural.charge).toContain("$0.015");
		});
	});

	describe("URL builders and curl preview", () => {
		it("builds upload, job, confirm, and download URLs", () => {
			expect(bulk.uploadUrl(BASE, ACCOUNT, "caller-name")).toBe(
				`${BASE}/v1/accounts/${ACCOUNT}/uploads?product=caller-name`
			);
			expect(bulk.jobUrl(BASE, ACCOUNT, JOB_ID)).toBe(
				`${BASE}/v1/accounts/${ACCOUNT}/uploads/${JOB_ID}`
			);
			expect(bulk.confirmUrl(BASE, ACCOUNT, JOB_ID)).toBe(
				`${BASE}/v1/accounts/${ACCOUNT}/uploads/${JOB_ID}/confirm`
			);
			expect(bulk.downloadUrl(BASE, ACCOUNT, JOB_ID)).toBe(
				`${BASE}/v1/accounts/${ACCOUNT}/uploads/${JOB_ID}/download`
			);
		});

		it("builds a curl command with $XGO_API_KEY and optional Idempotency-Key", () => {
			const withKey = bulk.uploadCurl(
				BASE,
				ACCOUNT,
				"lrn",
				"my list.csv",
				bulk.CSV_TYPE,
				"idem-1"
			);
			expect(withKey).toContain(
				`curl -X POST "${BASE}/v1/accounts/${ACCOUNT}/uploads?product=lrn"`
			);
			expect(withKey).toContain("Authorization: Bearer $XGO_API_KEY");
			expect(withKey).toContain("Content-Type: text/csv");
			expect(withKey).toContain("Idempotency-Key: idem-1");
			expect(withKey).toContain("--data-binary '@my list.csv'");

			const fallbackCsv = bulk.uploadCurl(BASE, "", "carrier", "", "", "");
			expect(fallbackCsv).toContain("/v1/accounts/{account_id}/uploads?product=carrier");
			expect(fallbackCsv).toContain("--data-binary '@numbers.csv'");
			expect(fallbackCsv).not.toContain("Idempotency-Key");

			const fallbackXlsx = bulk.uploadCurl(
				BASE,
				ACCOUNT,
				"enrichment",
				"",
				bulk.XLSX_TYPE,
				"   "
			);
			expect(fallbackXlsx).toContain("--data-binary '@numbers.xlsx'");
		});
	});

	describe("isPollingState", () => {
		it("is true until a confirmed job ends or pauses", () => {
			expect(bulk.isPollingState("pending")).toBe(true);
			expect(bulk.isPollingState("running")).toBe(true);
			expect(bulk.isPollingState("preview")).toBe(true);
			expect(bulk.isPollingState("paused")).toBe(false);
			expect(bulk.isPollingState("completed")).toBe(false);
			expect(bulk.isPollingState("failed")).toBe(false);
		});
	});

	describe("parseCsv", () => {
		it("handles empty input", () => {
			expect(bulk.parseCsv("")).toEqual({ headers: [], rows: [] });
			expect(bulk.parseCsv("   \r\n")).toEqual({ headers: [], rows: [] });
		});

		it("parses quoted fields, escaped quotes, CRLF, LF, and trailing record without newline", () => {
			const text = 'number,name\r\n"+12125550200","ALICE, ""A"""\n+12125550201,BOB';
			expect(bulk.parseCsv(text)).toEqual({
				headers: ["number", "name"],
				rows: [
					["+12125550200", 'ALICE, "A"'],
					["+12125550201", "BOB"],
				],
			});
		});

		it("parses a trailing newline without adding an empty row", () => {
			expect(bulk.parseCsv("number\n+12125550200\n")).toEqual({
				headers: ["number"],
				rows: [["+12125550200"]],
			});
		});

		it("handles a final row ending in an empty field after a comma", () => {
			expect(bulk.parseCsv("a,b\n1,")).toEqual({
				headers: ["a", "b"],
				rows: [["1", ""]],
			});
		});
	});

	describe("pageSlice", () => {
		it("clamps pages and slices rows", () => {
			const rows = Array.from({ length: 60 }, (_, i) => [String(i)]);
			const first = bulk.pageSlice(rows, 0);
			expect(first).toMatchObject({ page: 1, totalPages: 3, total: 60, start: 0, end: 25 });
			expect(first.items).toHaveLength(25);

			const last = bulk.pageSlice(rows, 99, 25);
			expect(last).toMatchObject({ page: 3, totalPages: 3, total: 60, start: 50, end: 60 });
			expect(last.items).toHaveLength(10);

			const empty = bulk.pageSlice([], 1);
			expect(empty).toMatchObject({
				page: 1,
				totalPages: 1,
				total: 0,
				start: 0,
				end: 0,
				items: [],
			});
		});
	});

	describe("rejectedLines", () => {
		it("names each rejected row and why, and is empty when none are listed", () => {
			expect(
				bulk.rejectedLines({ rejected: [{ index: 3, code: "invalid_phone_number" }] })
			).toEqual(["Row 3: invalid phone number"]);
			expect(bulk.rejectedLines({})).toEqual([]);
		});
	});

	describe("resultsMessage", () => {
		it("asks for another try on a 503 and reports any other answer", () => {
			expect(bulk.resultsMessage(503, "")).toMatch(/Try a download again/);
			expect(bulk.resultsMessage(410, JSON.stringify({ code: "results_expired" }))).toBe(
				"410 results_expired"
			);
		});
	});

	describe("problemMessage", () => {
		it("formats RFC 9457 Problem JSON with or without title, and falls back on non-JSON", () => {
			expect(
				bulk.problemMessage(
					400,
					JSON.stringify({ title: "Bad Request", code: "invalid_upload" })
				)
			).toBe("400 Bad Request: invalid_upload");
			expect(bulk.problemMessage(422, JSON.stringify({ code: "empty_upload" }))).toBe(
				"422 empty_upload"
			);
			expect(bulk.problemMessage(500, "not json")).toBe(
				"The API answered 500 Internal Server Error."
			);
			expect(bulk.problemMessage(500, "null")).toBe(
				"The API answered 500 Internal Server Error."
			);
			expect(bulk.problemMessage(418, "")).toBe("The API answered 418.");
			expect(bulk.problemMessage(400, "{}")).toBe("The API answered 400 Bad Request.");
			expect(bulk.problemMessage(400, "null")).toBe("The API answered 400 Bad Request.");
		});
	});
});

describe("bulk upload templates", () => {
	it("match tools/build-templates.mjs output for every product and format", () => {
		const rows = ["number", ...EXAMPLE_NUMBERS];
		const expectedCsv = buildCsv(rows);
		const expectedXlsx = buildXlsx(rows);
		expect(TEMPLATE_PRODUCTS).toEqual(bulk.PRODUCTS);
		for (const product of TEMPLATE_PRODUCTS) {
			const csv = readFileSync(`src/assets/templates/${product}.csv`, "utf8");
			expect(csv, `${product}.csv`).toBe(expectedCsv);
			const xlsx = readFileSync(`src/assets/templates/${product}.xlsx`);
			expect(xlsx.equals(expectedXlsx), `${product}.xlsx`).toBe(true);
		}
	});
});

describe("built playground page (bulk upload panel)", () => {
	let html = "";

	beforeAll(async () => {
		const elev = new Eleventy();
		const pages = await elev.toJSON();
		const page = pages.find((item) => item.url === "/developers/api/playground/");
		html = page ? page.content : "";
	}, 30000);

	it("renders the bulk upload panel, template links, product options, and no inline styles", () => {
		expect(html).toContain("data-bulk-panel");
		expect(html).toContain("data-bulk-drop");
		expect(html).toContain('href="/assets/templates/caller-name.csv"');
		expect(html).toContain('href="/assets/templates/caller-name.xlsx"');
		for (const product of TEMPLATE_PRODUCTS) {
			expect(html).toContain(`<option value="${product}">`);
		}
		expect(html).toContain("the first valid phone number in it");
		expect(html).not.toContain(' style="');
	});
});
