/**
 * The API playground's operations (task 257), built from the reference that the pages under
 * /developers/api/ render, so the playground offers exactly what the reference documents. The
 * playground page embeds them, and its script (src/assets/js/playground/) builds a form for each.
 */

/** The product each lookup charges, as src/_data/products.json names it. */
export const LOOKUP_PRODUCTS = {
	lookupCallerName: "cnam",
	lookupCarrier: "carrier",
	lookupLrn: "lrn",
	lookupEnrichment: "enrich",
};

/** Operations that start or restart looking numbers up in the background, which is charged. */
export const STARTS_BILLING = ["createJob", "confirmJob", "resumeJob"];

/**
 * Operations whose change is hard to take back, or that can stop the key in the playground
 * itself. The page asks before sending any change, and asks these more firmly.
 */
export const DANGEROUS = [
	"closeAccount",
	"pauseAccount",
	"pauseAllApiKeys",
	"pauseApiKey",
	"rotateWebhookSecret",
	"cancelJob",
];

/**
 * The permissions a sandbox key can use. The API refuses a sandbox key every management
 * operation, whatever permissions it holds, so that a leaked test key cannot mint a live one;
 * the spec says so in its Accounts group ("A sandbox key can manage nothing").
 */
export const SANDBOX_PERMISSIONS = ["lookup", "jobs", "bulk"];

/** The text of a list of HTML paragraphs, for a confirmation that is plain text. */
export function plain(paragraphs = []) {
	return paragraphs
		.join(" ")
		.replace(/<[^>]+>/g, "")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&amp;/g, "&");
}

/** An example as the text of a form field, or the body's text area. */
function exampleText(contentType, example) {
	if (example === undefined || example === null) {
		return "";
	}
	return contentType.includes("json") ? JSON.stringify(example, null, 2) : String(example);
}

/** What a request body takes: JSON in a text area, or a file (or its text) of the types named. */
function bodyOf(request) {
	if (!request) {
		return null;
	}
	const json = request.contentType.includes("json");
	return {
		kind: json ? "json" : "file",
		contentType: request.contentType,
		contentTypes: request.contentTypes,
		required: request.required,
		example: exampleText(request.contentType, request.example),
	};
}

/** One operation as the playground needs it. */
export function operationOf(group, operation, products) {
	const product = LOOKUP_PRODUCTS[operation.operationId];
	const changes = operation.method !== "GET" && !product;
	return {
		id: operation.operationId,
		group: group.name,
		method: operation.method,
		path: operation.path,
		summary: operation.summary,
		description: operation.description,
		text: plain(operation.description),
		permission: operation.permission,
		sandbox: !operation.permission || SANDBOX_PERMISSIONS.includes(operation.permission),
		public: operation.public,
		doc: operation.url,
		params: operation.parameters.map((p) => ({
			name: p.name,
			in: p.in,
			required: p.required,
			type: p.type,
			example: p.example,
			values: p.values,
			description: p.description,
		})),
		body: bodyOf(operation.request),
		accept: operation.success?.contentType || "application/json",
		changes,
		danger:
			changes && (operation.method === "DELETE" || DANGEROUS.includes(operation.operationId)),
		billed: Boolean(product) || STARTS_BILLING.includes(operation.operationId),
		price: product ? products[product].price : "",
	};
}

/**
 * The playground's data: the operations in the reference's groups and order. Every lookup must
 * name its product here, so that its price can be shown before a live key is charged.
 */
export function playgroundOf(reference, products) {
	const groups = reference.groups
		.filter((group) => group.operations.length > 0)
		.map((group) => ({
			name: group.name,
			operations: group.operations.map((operation) =>
				operationOf(group, operation, products)
			),
		}));
	for (const group of groups) {
		for (const op of group.operations) {
			if (op.group === "Lookups" && !op.price) {
				throw new Error(`tools/playground.mjs does not name the product ${op.id} charges`);
			}
		}
	}
	return { groups, operationCount: reference.operationCount };
}

/**
 * Data for a page's `<script type="application/json">` element: JSON that cannot end the element
 * early, since a "<" is written as its escape.
 */
export function scriptJson(value) {
	return JSON.stringify(value).replace(/</g, "\\u003c");
}
