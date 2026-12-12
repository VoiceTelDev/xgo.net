/**
 * Pure logic for the playground's bulk spreadsheet upload panel (task 272):
 * file validation, permission checks, URLs, curl preview, cost formatting,
 * RFC 4180 CSV parsing, and results paging. Tested in Node at 100% coverage.
 */

import { KEY_VARIABLE, statusWord } from "./core.js";

export const MAX_BYTES = 4 * 1024 * 1024;
export const CSV_TYPE = "text/csv";
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const PRODUCTS = ["caller-name", "carrier", "lrn", "enrichment"];
export const PAGE_SIZE = 25;

/** Whether the saved key may use the bulk upload endpoints, and why not when locked. */
export function bulkAccess(identity) {
	if (!identity) {
		return { ok: false, reason: "Save an API key above to upload a spreadsheet." };
	}
	if (!identity.permissions.includes("bulk")) {
		return {
			ok: false,
			reason: "This key does not have the bulk permission this upload needs.",
		};
	}
	return { ok: true, reason: "" };
}

/** Validates a chosen File before uploading: non-empty, <= 4 MiB, CSV or XLSX. */
export function validateFile(file) {
	if (!file) {
		return { ok: false, reason: "Choose a CSV or XLSX file first." };
	}
	if (file.size <= 0) {
		return { ok: false, reason: "The chosen file is empty." };
	}
	if (file.size > MAX_BYTES) {
		return { ok: false, reason: "The file is larger than 4 MiB, the API's limit." };
	}
	const name = String(file.name || "");
	const type = String(file.type || "")
		.split(";")[0]
		.trim()
		.toLowerCase();
	if (/\.xlsx$/i.test(name) || type === XLSX_TYPE) {
		return { ok: true, contentType: XLSX_TYPE, kind: "xlsx", reason: "" };
	}
	if (/\.csv$/i.test(name) || type === CSV_TYPE || type === "application/csv") {
		return { ok: true, contentType: CSV_TYPE, kind: "csv", reason: "" };
	}
	return { ok: false, reason: "Choose a .csv or .xlsx file." };
}

/** Formats an integer cost in millionths of a dollar (micros) for display. */
export function formatMicros(micros) {
	const value = Number(micros) || 0;
	const fixed = (value / 1_000_000).toFixed(6).replace(/0+$/, "");
	const [whole, frac] = fixed.split(".");
	return `$${whole}.${frac.padEnd(2, "0")}`;
}

/** Confirmation copy before confirming a previewed bulk job, matching core.warningFor. */
export function confirmWarning(job, identity) {
	const sandbox = Boolean(job.sandbox || identity?.sandbox);
	const rows = job.totalRows === 1 ? "1 row" : `${job.totalRows} rows`;
	const charge = sandbox
		? "This is a sandbox key: the answers are sample data, and nothing is charged."
		: `This is a live key: confirming starts ${rows} on account ${job.accountId}, up to ${formatMicros(job.costMicros)} if every row is answered in full.`;
	return {
		title: "Confirm a previewed bulk job?",
		text: "Starts a bulk job that was uploaded and is still in preview state.",
		charge,
	};
}

export function uploadUrl(base, accountId, product) {
	return `${base}/v1/accounts/${encodeURIComponent(accountId)}/uploads?product=${encodeURIComponent(product)}`;
}

export function jobUrl(base, accountId, jobId) {
	return `${base}/v1/accounts/${encodeURIComponent(accountId)}/uploads/${encodeURIComponent(jobId)}`;
}

export function confirmUrl(base, accountId, jobId) {
	return `${jobUrl(base, accountId, jobId)}/confirm`;
}

export function downloadUrl(base, accountId, jobId) {
	return `${jobUrl(base, accountId, jobId)}/download`;
}

function quote(text) {
	return `'${String(text).replace(/'/g, "'\\''")}'`;
}

/** Builds the curl command for uploading a spreadsheet, reading the key from $XGO_API_KEY. */
export function uploadCurl(base, accountId, product, fileName, contentType, idempotencyKey) {
	const account = accountId ? encodeURIComponent(accountId) : "{account_id}";
	const url = `${base}/v1/accounts/${account}/uploads?product=${encodeURIComponent(product)}`;
	const type = contentType || CSV_TYPE;
	const name = fileName || (type === XLSX_TYPE ? "numbers.xlsx" : "numbers.csv");
	const lines = [
		`curl -X POST "${url}"`,
		`-H "Authorization: Bearer ${KEY_VARIABLE}"`,
		`-H ${quote(`Content-Type: ${type}`)}`,
	];
	const key = String(idempotencyKey || "").trim();
	if (key) {
		lines.push(`-H ${quote(`Idempotency-Key: ${key}`)}`);
	}
	lines.push(`--data-binary ${quote(`@${name}`)}`);
	return lines.join(" \\\n  ");
}

/**
 * Whether a confirmed job should still be polled. A node that has not caught up with the
 * confirmation yet still answers "preview", so that counts as under way.
 */
export function isPollingState(state) {
	return state === "preview" || state === "pending" || state === "running";
}

/** Parses an RFC 4180 CSV document into `{ headers, rows }`. */
export function parseCsv(text) {
	const input = String(text || "");
	if (!input.trim()) {
		return { headers: [], rows: [] };
	}
	const records = [];
	let row = [];
	let field = "";
	let inQuotes = false;
	for (let i = 0; i < input.length; i++) {
		const ch = input[i];
		if (inQuotes) {
			if (ch === '"') {
				if (input[i + 1] === '"') {
					field += '"';
					i++;
				} else {
					inQuotes = false;
				}
			} else {
				field += ch;
			}
			continue;
		}
		if (ch === '"') {
			inQuotes = true;
		} else if (ch === ",") {
			row.push(field);
			field = "";
		} else if (ch === "\r" || ch === "\n") {
			if (ch === "\r" && input[i + 1] === "\n") {
				i++;
			}
			row.push(field);
			records.push(row);
			row = [];
			field = "";
		} else {
			field += ch;
		}
	}
	if (field.length > 0 || row.length > 0) {
		row.push(field);
		records.push(row);
	}
	const [headers, ...rows] = records;
	return { headers, rows };
}

/** Returns one page of result rows with clamped page bounds. */
export function pageSlice(rows, page, pageSize = PAGE_SIZE) {
	const total = rows.length;
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	const current = Math.min(Math.max(1, page), totalPages);
	const start = (current - 1) * pageSize;
	const end = Math.min(total, start + pageSize);
	return {
		page: current,
		totalPages,
		total,
		start,
		end,
		items: rows.slice(start, end),
	};
}

/** One line for each rejected row an upload's answer lists. It lists at most 100. */
export function rejectedLines(job) {
	return (job.rejected || []).map(
		(row) => `Row ${row.index}: ${String(row.code).replace(/_/g, " ")}`
	);
}

/** What to say when finished results cannot be read, which is worth trying again on a 503. */
export function resultsMessage(status, bodyText) {
	if (status === 503) {
		return "The job has finished, but the results could not be read just now. Try a download again in a moment.";
	}
	return problemMessage(status, bodyText);
}

/** Formats an API error response (RFC 9457 Problem JSON or status fallback). */
export function problemMessage(status, bodyText) {
	const fallback = [status, statusWord(status)].filter(Boolean).join(" ");
	if (bodyText) {
		try {
			const parsed = JSON.parse(bodyText);
			if (parsed && parsed.code) {
				const title = parsed.title ? `${parsed.title}: ` : "";
				return `${status} ${title}${parsed.code}`;
			}
		} catch {
			// Non-JSON error body falls back to status text.
		}
	}
	return `The API answered ${fallback}.`;
}
