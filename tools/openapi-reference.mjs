/**
 * Turns an OpenAPI 3.1 document into the data the API reference pages render.
 *
 * Pure: it reads nothing but its arguments. It supports what xGO's spec uses: local `$ref`,
 * object and array schemas, `type` as one name or a list of names, `enum`, `const`, `format`,
 * and examples on schemas, headers, and media types.
 */

const METHODS = ["get", "put", "post", "patch", "delete"];

/** How far nested properties are followed, so a schema that contains itself cannot loop. */
const MAX_DEPTH = 6;

/** Headers every response carries. They are described once, not on each operation. */
export const COMMON_HEADERS = [
	"Request-Id",
	"RateLimit-Limit",
	"RateLimit-Remaining",
	"RateLimit-Reset",
];

const FALLBACKS = { string: "string", integer: 0, number: 0, boolean: true };

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

export function escapeHtml(text) {
	return String(text).replace(/[&<>"]/g, (char) => ESCAPES[char]);
}

/** "lookupCallerName" and "API keys" become "lookup-caller-name" and "api-keys". */
export function kebab(text) {
	return text
		.replace(/([a-z0-9])([A-Z])/g, "$1-$2")
		.replace(/[^A-Za-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
		.toLowerCase();
}

/** A description as inline HTML: escaped, on one line, with `code` spans marked up. */
export function rich(text = "") {
	return escapeHtml(text.replace(/\s+/g, " ").trim()).replace(/`([^`]+)`/g, "<code>$1</code>");
}

/** A description as a list of paragraphs, each inline HTML. */
export function paragraphs(text = "") {
	return text
		.split(/\n\s*\n/)
		.map((part) => rich(part))
		.filter(Boolean);
}

/** Follows `$ref` until it reaches a node that is not a reference. */
export function resolve(spec, node) {
	const seen = new Set();
	let current = node;
	while (typeof current?.$ref === "string") {
		const ref = current.$ref;
		if (!ref.startsWith("#/") || seen.has(ref)) {
			throw new Error(`Cannot follow the reference ${ref}`);
		}
		seen.add(ref);
		current = ref
			.slice(2)
			.split("/")
			.reduce((at, key) => at?.[key.replaceAll("~1", "/").replaceAll("~0", "~")], spec);
		if (current === undefined) {
			throw new Error(`Nothing is at the reference ${ref}`);
		}
	}
	return current;
}

/** A short type name: "string", "integer (int64)", "string or null", "array of string". */
export function typeLabel(spec, schema) {
	const s = resolve(spec, schema);
	const label = []
		.concat(s.type ?? "any")
		.map((name) => (name === "array" ? `array of ${typeLabel(spec, s.items ?? {})}` : name))
		.join(" or ");
	return s.format ? `${label} (${s.format})` : label;
}

/** The values a schema allows, when it names them: its own, or its items' for an array. */
function allowedValues(spec, schema) {
	const leaf = schema.items ? resolve(spec, schema.items) : schema;
	return leaf.const === undefined ? (leaf.enum ?? []) : [leaf.const];
}

/** The first example a schema gives for itself, or undefined. */
function ownExample(schema) {
	return schema.examples?.[0] ?? schema.example ?? schema.const ?? schema.enum?.[0];
}

/** An example value for a schema: its own, or one built from its parts. */
export function exampleOf(spec, schema, depth = 0) {
	const s = resolve(spec, schema);
	const own = ownExample(s);
	if (own !== undefined) {
		return own;
	}
	if (s.properties && depth < MAX_DEPTH) {
		return Object.fromEntries(
			Object.entries(s.properties).map(([name, child]) => [
				name,
				exampleOf(spec, child, depth + 1),
			])
		);
	}
	if (s.items && depth < MAX_DEPTH) {
		return [exampleOf(spec, s.items, depth + 1)];
	}
	return FALLBACKS[[].concat(s.type)[0]] ?? null;
}

/** An example as the text of one table cell. A whole object is left to the JSON example. */
function cell(example) {
	if (typeof example === "string") {
		return example;
	}
	const whole = typeof example === "object" && !Array.isArray(example);
	return example === undefined || whole ? "" : JSON.stringify(example);
}

/** One row of a field or parameter table. */
function row(spec, name, schema, required, description) {
	return {
		name,
		type: typeLabel(spec, schema),
		required,
		description: rich(description ?? schema.description),
		values: allowedValues(spec, schema).map(String),
		example: cell(ownExample(schema)),
	};
}

/** The rows of a field table: each property of an object schema, nested ones by dotted path. */
export function fieldsOf(spec, schema, prefix = "", depth = 0) {
	const s = resolve(spec, schema);
	const required = new Set(s.required);
	const rows = [];
	for (const [name, node] of Object.entries(s.properties ?? {})) {
		const child = resolve(spec, node);
		const path = prefix + name;
		rows.push(row(spec, path, child, required.has(name)));
		if (depth + 1 < MAX_DEPTH) {
			const inner = child.items ? [child.items, `${path}[].`] : [child, `${path}.`];
			rows.push(...fieldsOf(spec, inner[0], inner[1], depth + 1));
		}
	}
	return rows;
}

/**
 * Why a value does not fit a schema, as a list of sentences; empty when it fits. It checks what
 * an example can get wrong: a missing or unknown property and a value outside an enum.
 */
export function mismatches(spec, schema, value, path = "$") {
	const s = resolve(spec, schema);
	const problems = [];
	const allowed = s.const === undefined ? s.enum : [s.const];
	if (allowed && !allowed.includes(value)) {
		problems.push(`${path} is not one of ${allowed.join(", ")}`);
	}
	if (s.properties && value !== null && typeof value === "object") {
		for (const name of s.required ?? []) {
			if (!(name in value)) {
				problems.push(`${path}.${name} is missing`);
			}
		}
		for (const [name, item] of Object.entries(value)) {
			if (s.properties[name]) {
				problems.push(...mismatches(spec, s.properties[name], item, `${path}.${name}`));
			} else {
				problems.push(`${path}.${name} is not in the schema`);
			}
		}
	}
	return problems;
}

function token(kind, text) {
	return `<span class="${kind}">${escapeHtml(text)}</span>`;
}

function bracketed(items, open, close, indent) {
	if (items.length === 0) {
		return token("tp", open + close);
	}
	const lines = items.map((item) => `${indent}  ${item}`).join(`${token("tp", ",")}\n`);
	return `${token("tp", open)}\n${lines}\n${indent}${token("tp", close)}`;
}

/** Pretty-printed JSON as HTML, in the code block's token classes. */
export function highlightJson(value, indent = "") {
	if (Array.isArray(value)) {
		const items = value.map((item) => highlightJson(item, `${indent}  `));
		return bracketed(items, "[", "]", indent);
	}
	if (value !== null && typeof value === "object") {
		const items = Object.entries(value).map(
			([key, item]) =>
				token("tk", JSON.stringify(key)) +
				token("tp", ": ") +
				highlightJson(item, `${indent}  `)
		);
		return bracketed(items, "{", "}", indent);
	}
	return token(typeof value === "string" ? "ts" : "tl", JSON.stringify(value));
}

/** An example ready for a code block: highlighted when it is JSON, plain text otherwise. */
function sample(contentType, example) {
	if (example === undefined) {
		return null;
	}
	return contentType.includes("json")
		? { html: highlightJson(example), text: "" }
		: { html: "", text: String(example) };
}

/** The first media type of a request or response, with an example of it. */
function firstMedia(spec, content = {}) {
	const [contentType, media] = Object.entries(content)[0] ?? [];
	if (!media) {
		return { contentType: "", schema: {}, example: undefined };
	}
	const schema = media.schema ?? {};
	const named = Object.values(media.examples ?? {})[0];
	const example = named?.value ?? media.example ?? exampleOf(spec, schema);
	return { contentType, schema, example };
}

function parameterOf(spec, node) {
	const p = resolve(spec, node);
	const schema = resolve(spec, p.schema ?? {});
	return { ...row(spec, p.name, schema, p.required === true, p.description), in: p.in };
}

/**
 * A request body. `exampleFor` picks the example to show from the body's first media type; left
 * out, it is that media type's own.
 */
function requestOf(spec, node, exampleFor = (media) => media.example) {
	if (!node) {
		return null;
	}
	const body = resolve(spec, node);
	const media = firstMedia(spec, body.content);
	const example = exampleFor(media);
	return {
		required: body.required === true,
		description: rich(body.description),
		contentType: media.contentType,
		contentTypes: Object.keys(body.content),
		fields: fieldsOf(spec, media.schema),
		example,
		sample: sample(media.contentType, example),
	};
}

function headersOf(spec, headers = {}) {
	return Object.entries(headers)
		.filter(([name]) => !COMMON_HEADERS.includes(name))
		.map(([name, node]) => {
			const h = resolve(spec, node);
			return row(
				spec,
				name,
				resolve(spec, h.schema ?? {}),
				h.required === true,
				h.description
			);
		});
}

/**
 * Marks up each known error code that a description names inside parentheses, alone
 * or among other codes and words: a response says which codes it can carry, and some
 * name several. A parenthesis that already holds markup or an escaped character is
 * left as it is.
 */
function markCodes(html, codes) {
	return html.replace(/\(([^()]*)\)/g, (whole, inside) => {
		if (/[<&]/.test(inside)) {
			return whole;
		}
		return `(${inside.replace(/[a-z_]+/g, (word) => (codes.includes(word) ? `<code>${word}</code>` : word))})`;
	});
}

function responsesOf(spec, responses, override, codes) {
	const all = Object.entries(responses).map(([status, node]) => {
		const response = resolve(spec, node);
		return { status, response, media: firstMedia(spec, response.content) };
	});
	const errors = all
		.filter(({ status }) => !status.startsWith("2"))
		.map(({ status, response, media }) => ({
			status,
			description: markCodes(rich(response.description), codes),
			code: media.example?.code ?? "",
		}));
	const ok = all.find(({ status }) => status.startsWith("2"));
	if (!ok) {
		return { success: null, errors };
	}
	if (override !== undefined) {
		const problems = mismatches(spec, ok.media.schema, override);
		if (problems.length > 0) {
			throw new Error(`An example does not fit its schema: ${problems.join("; ")}`);
		}
	}
	const example = override ?? ok.media.example;
	return {
		success: {
			status: ok.status,
			description: rich(ok.response.description),
			contentType: ok.media.contentType,
			headers: headersOf(spec, ok.response.headers),
			fields: fieldsOf(spec, ok.media.schema),
			sample: sample(ok.media.contentType, example),
		},
		errors,
	};
}

/** A curl command for an operation, reading the key and the account ID from the environment. */
function curlOf(server, operation) {
	const examples = Object.fromEntries(operation.parameters.map((p) => [p.name, p.example]));
	const path = operation.path.replace(/\{([^}]+)\}/g, (placeholder, name) =>
		name === "account_id" ? "$XGO_ACCOUNT_ID" : examples[name] || placeholder
	);
	const query = operation.parameters
		.filter((p) => p.in === "query" && p.required)
		.map((p) => `${p.name}=${encodeURIComponent(p.example)}`)
		.join("&");
	const verb = operation.method === "GET" ? "" : ` -X ${operation.method}`;
	const lines = [`curl${verb} "${server}${path}${query ? `?${query}` : ""}"`];
	if (!operation.public) {
		lines.push('-H "Authorization: Bearer $XGO_API_KEY"');
	}
	if (operation.request) {
		lines.push(`-H "Content-Type: ${operation.request.contentType}"`);
		lines.push(
			operation.request.contentType.includes("json")
				? `-d '${JSON.stringify(operation.request.example).replaceAll("'", "'\\''")}'`
				: "--data-binary @numbers.csv"
		);
	}
	return lines.join(" \\\n  ");
}

function operationOf(spec, server, path, method, op, options) {
	const operation = {
		id: kebab(op.operationId),
		operationId: op.operationId,
		method: method.toUpperCase(),
		path,
		summary: op.summary,
		description: paragraphs(op.description),
		permission: op["x-required-permission"] ?? "",
		public: Array.isArray(op.security) && op.security.length === 0,
		parameters: (op.parameters ?? []).map((node) => parameterOf(spec, node)),
		request: requestOf(spec, op.requestBody),
		...responsesOf(spec, op.responses, options.examples[op.operationId], options.codes),
	};
	return { ...operation, curl: curlOf(server, operation) };
}

/** A name's letters alone, in lower case: "jobFailed" and "job.failed" are both "jobfailed". */
function letters(name) {
	return String(name)
		.replace(/[^a-z]/gi, "")
		.toLowerCase();
}

/**
 * The example body of the event one webhook sends. Webhooks that share a body share its example,
 * and that example can name the type of only one of them. The body's schema lists the types in
 * the enum of its `type` property, and a webhook is named for the type it sends, so the example
 * is given the type that has the letters of the webhook's name: "jobFailed" sends "job.failed".
 * When no type has them, the example is left as it is.
 */
function eventExample(spec, name, { schema, example }) {
	const types = resolve(spec, resolve(spec, schema).properties?.type ?? {}).enum ?? [];
	const type = types.find((candidate) => letters(candidate) === letters(name));
	return type === undefined ? example : { ...example, type };
}

/**
 * The rows of one of an event's tables, where each row that carries the event's type gives that
 * type as its example. Events share the headers and the body that describe them, so the example
 * such a row has from the spec is the type of only one of them. An event with no type leaves its
 * rows as they are.
 */
function withType(rows, type, carriesType) {
	return rows.map((row) => (type && carriesType(row) ? { ...row, example: type } : row));
}

/**
 * An event the API sends to the customer's own webhook URL. Its type is the one its example body
 * carries, so the two always agree. Two kinds of row carry the type and show it as their example:
 * the body's own `type` field, and a header that names the type among the values it allows.
 */
function eventOf(spec, name, op) {
	const request = requestOf(spec, op.requestBody, (media) => eventExample(spec, name, media));
	const type = request?.example?.type ?? "";
	const headers = (op.parameters ?? []).map((node) => parameterOf(spec, node));
	return {
		id: kebab(name),
		summary: op.summary,
		description: paragraphs(op.description),
		type,
		headers: withType(headers, type, (header) => header.values.includes(type)),
		request: request && {
			...request,
			fields: withType(request.fields, type, (field) => field.name === "type"),
		},
	};
}

/**
 * The reference: one group per tag, each with its operations and the events it sends.
 * `examples` maps an operationId to a success example shown in place of the spec's; it must
 * fit the response schema. `codes` lists the error codes to mark up in error descriptions.
 */
export function buildReference(spec, { examples = {}, codes = [] } = {}) {
	const options = { examples, codes };
	const server = spec.servers[0].url;
	const groups = spec.tags.map((tag) => ({
		name: tag.name,
		slug: kebab(tag.name),
		description: paragraphs(tag.description),
		operations: [],
		events: [],
	}));
	const groupOf = (op) => {
		const group = groups.find((candidate) => candidate.name === op.tags?.[0]);
		if (!group) {
			throw new Error(`${op.operationId ?? op.summary} has no tag from the spec's tag list`);
		}
		return group;
	};
	for (const [path, item] of Object.entries(spec.paths)) {
		for (const method of Object.keys(item).filter((name) => METHODS.includes(name))) {
			const op = item[method];
			groupOf(op).operations.push(operationOf(spec, server, path, method, op, options));
		}
	}
	for (const [name, item] of Object.entries(spec.webhooks ?? {})) {
		groupOf(item.post).events.push(eventOf(spec, name, item.post));
	}
	return {
		title: spec.info.title,
		version: spec.info.version,
		server,
		groups,
		operationCount: groups.reduce((sum, group) => sum + group.operations.length, 0),
	};
}
