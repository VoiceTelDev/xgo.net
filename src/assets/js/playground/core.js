/**
 * The API playground's logic that needs no page (task 257): which operations a key may call,
 * the request an operation's form describes, its curl command, and what the page says before
 * it sends a change or a charge. main.js wires it to the page; the tests run it in Node.
 *
 * A key is never an input or an output here. The page adds it to a request as it is sent
 * (key-store.js), and the curl command reads it from an environment variable.
 */

/** The environment variable the curl command reads the key from, as the reference's do. */
export const KEY_VARIABLE = "$XGO_API_KEY";

/** The header that makes a retried job request safe to send twice. */
export const IDEMPOTENCY_HEADER = "Idempotency-Key";

/** Why a request cannot be built from what was entered. */
export class InputError extends Error {}

/** Whether the key whoami described may call op, and when not, why. */
export function access(op, identity) {
	if (op.public) {
		return { ok: true, reason: "" };
	}
	if (!identity) {
		return { ok: false, reason: "Save an API key above to send this request." };
	}
	if (identity.sandbox && !op.sandbox) {
		return {
			ok: false,
			reason: "A sandbox key can only look numbers up and run jobs. Use a live key for this request.",
		};
	}
	if (op.permission && !identity.permissions.includes(op.permission)) {
		return {
			ok: false,
			reason: `This key does not have the ${op.permission} permission this request needs.`,
		};
	}
	return { ok: true, reason: "" };
}

/**
 * The values a form starts with: the key's own account wherever the path names one, a fresh
 * idempotency key, and the first value of a parameter that must be one of a list.
 */
export function defaults(op, identity, newId) {
	const values = {};
	for (const p of op.params) {
		if (p.name === "account_id" && identity) {
			values[p.name] = identity.accountId;
		} else if (p.name === IDEMPOTENCY_HEADER) {
			values[p.name] = newId();
		} else if (p.required && p.values.length > 0) {
			values[p.name] = p.values[0];
		}
	}
	return values;
}

/** The URL of a request: its path's placeholders filled, and the query's values added. */
export function urlFor(base, op, values) {
	const path = op.path.replace(/\{([^}]+)\}/g, (_, name) => {
		const value = (values[name] ?? "").trim();
		if (!value) {
			throw new InputError(`Enter ${name}: the path needs it.`);
		}
		return encodeURIComponent(value);
	});
	const query = new URLSearchParams();
	for (const p of op.params) {
		const value = (values[p.name] ?? "").trim();
		if (p.in === "query" && value) {
			query.append(p.name, value);
		} else if (p.in === "query" && p.required) {
			throw new InputError(`Enter ${p.name}: the request needs it.`);
		}
	}
	const search = query.toString();
	return `${base}${path}${search ? `?${search}` : ""}`;
}

/**
 * The body a request sends, from the body's text area and, for a file upload, the file chosen:
 * JSON as it was typed, once it is known to be JSON, or the file, or the text standing in for one.
 */
export function bodyFor(op, text, file) {
	if (!op.body) {
		return null;
	}
	if (op.body.kind === "file") {
		if (file) {
			return { content: file, type: file.type || typeFor(op, file.name), name: file.name };
		}
		if (!text.trim()) {
			throw new InputError("Choose a file, or type its rows.");
		}
		return { content: text, type: op.body.contentType, name: "" };
	}
	if (!text.trim()) {
		if (op.body.required) {
			throw new InputError("The request needs a body.");
		}
		return null;
	}
	try {
		JSON.parse(text);
	} catch (err) {
		throw new InputError(`The body is not JSON: ${err.message}`);
	}
	return { content: text, type: "application/json", name: "" };
}

/** The type of a file the browser did not name one for, from its extension. */
function typeFor(op, name) {
	const spreadsheet = op.body.contentTypes.find((type) => type.includes("spreadsheet"));
	return /\.xlsx$/i.test(name) && spreadsheet ? spreadsheet : op.body.contentType;
}

/** The headers of a request, without its key: what it accepts, its body's type, and its own. */
export function headersFor(op, values, body) {
	const headers = { Accept: acceptFor(op) };
	if (body) {
		headers["Content-Type"] = body.type;
	}
	for (const p of op.params) {
		const value = (values[p.name] ?? "").trim();
		if (p.in === "header" && value) {
			headers[p.name] = value;
		}
	}
	return headers;
}

/** What a request accepts: its success's type, and the API's problem answers either way. */
export function acceptFor(op) {
	return op.accept.includes("json")
		? "application/json, application/problem+json"
		: `${op.accept}, application/problem+json`;
}

/** A word for the shell, in single quotes. */
function quote(text) {
	return `'${String(text).replace(/'/g, "'\\''")}'`;
}

/** The file a curl command uploads, when no file was chosen: one named for the body's type. */
function uploadName(body) {
	if (body.name) {
		return body.name;
	}
	return body.type.includes("spreadsheet") ? "numbers.xlsx" : "numbers.csv";
}

/**
 * The curl command for a request, with the key read from $XGO_API_KEY, never the saved one. A
 * path still missing a value keeps its placeholder, so the command can be read as it is typed.
 */
export function curlFor(base, op, values, body) {
	let url;
	try {
		url = urlFor(base, op, values);
	} catch {
		url = `${base}${op.path}`;
	}
	const lines = [`curl${op.method === "GET" ? "" : ` -X ${op.method}`} "${url}"`];
	if (!op.public) {
		lines.push(`-H "Authorization: Bearer ${KEY_VARIABLE}"`);
	}
	for (const [name, value] of Object.entries(headersFor(op, values, body))) {
		if (name !== "Accept") {
			lines.push(`-H ${quote(`${name}: ${value}`)}`);
		}
	}
	if (body && body.type === "application/json") {
		let compact = body.content;
		try {
			compact = JSON.stringify(JSON.parse(body.content));
		} catch {
			// What was typed is shown as it is; the page says it is not JSON.
		}
		lines.push(`-d ${quote(compact)}`);
	} else if (body) {
		lines.push(`--data-binary @${uploadName(body)}`);
	}
	if (!op.accept.includes("json")) {
		lines.push(`-o ${op.accept.includes("csv") ? "results.csv" : "results"}`);
	}
	return lines.join(" \\\n  ");
}

/**
 * What the page says before it sends op with the key whoami described: a confirmation for a
 * change, in the operation's own words, and the charge for a live key's lookup or job.
 */
export function warningFor(op, identity) {
	const live = Boolean(identity) && !identity.sandbox;
	let charge = "";
	if (op.billed && live && op.price) {
		charge = `This is a live key: the lookup is charged to account ${identity.accountId} at list price, $${op.price}.`;
	} else if (op.billed && live) {
		charge = `This is a live key: each number is charged to account ${identity.accountId} at its lookup's list price.`;
	} else if (op.billed && identity) {
		charge = "This is a sandbox key: the answers are sample data, and nothing is charged.";
	}
	return {
		confirm: op.changes,
		danger: op.danger,
		title: op.changes ? `${op.summary}?` : "",
		text: op.changes ? op.text : "",
		charge,
	};
}

/** The key whoami described, in a line. */
export function describeKey(identity) {
	const kind = identity.sandbox ? "Sandbox key" : "Live key";
	const permissions = identity.permissions.length ? identity.permissions.join(", ") : "none";
	return `${kind} ${identity.keyId} on account ${identity.accountId}. Permissions: ${permissions}.`;
}

/** The operation a page's address names: "#op=lookupCallerName". */
export function opFromHash(hash) {
	const match = /[#&]op=([^&]+)/.exec(hash);
	if (!match) {
		return "";
	}
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return "";
	}
}

/** Whether an answer of this type is text the page can show. */
export function isText(contentType) {
	const type = contentType.split(";")[0].trim().toLowerCase();
	return type === "" || type.startsWith("text/") || type.endsWith("json");
}

/** An answer's text, as the page shows it: JSON indented, anything else as it came. */
export function prettyBody(text) {
	if (!text) {
		return "";
	}
	try {
		return JSON.stringify(JSON.parse(text), null, 2);
	} catch {
		return text;
	}
}

/** The name to save an answer's file under: the one the API gives, or one for its type. */
export function downloadName(disposition, contentType) {
	const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition || "");
	if (match) {
		let name = match[1];
		try {
			name = decodeURIComponent(name);
		} catch {
			// A "%" in a plain file name is no escape.
		}
		return name.replace(/[\\/]/g, "_");
	}
	return contentType.includes("csv") ? "results.csv" : "results";
}

/** The words for an HTTP status, which an HTTP/2 answer does not carry itself. */
export function statusWord(status) {
	return STATUS_WORDS[status] || "";
}

const STATUS_WORDS = {
	200: "OK",
	201: "Created",
	202: "Accepted",
	204: "No Content",
	400: "Bad Request",
	401: "Unauthorized",
	402: "Payment Required",
	403: "Forbidden",
	404: "Not Found",
	405: "Method Not Allowed",
	409: "Conflict",
	413: "Content Too Large",
	415: "Unsupported Media Type",
	422: "Unprocessable Content",
	429: "Too Many Requests",
	500: "Internal Server Error",
	502: "Bad Gateway",
	503: "Service Unavailable",
	504: "Gateway Timeout",
};
