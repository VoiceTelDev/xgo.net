import { readFileSync } from "node:fs";
import { parse } from "yaml";
import {
	buildReference,
	exampleOf,
	fieldsOf,
	highlightJson,
	rich,
} from "../../tools/openapi-reference.mjs";

/**
 * The API reference, built from the published copy of the OpenAPI spec
 * (src/developers/openapi.yaml). The pages under /developers/api/ render this, so they change
 * when the spec does, and they show only what that copy holds: tools/sync-spec.mjs makes it and
 * says what it leaves out. What the spec does not say is kept here: which product's price each
 * lookup charges, what each billing reason means, and the permission the lookups need.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The permission a lookup needs. The spec states it only in the 403 response's description. */
const LOOKUP_PERMISSION = "lookup";

/** Whether each billing reason is charged, and what it means, in the order the page lists them. */
const REASONS = {
	upstream_data: ["Yes", "The query was answered with data."],
	upstream_no_data: [
		"Yes",
		"A definitive answer that the number is valid and has no data, such as no caller name.",
	],
	upstream_not_in_service: [
		"Yes",
		"A definitive answer that the number is not in service or not allocated.",
	],
	cached_answer: ["Yes", "Answered from a stored definitive answer."],
	shared_answer: ["Yes", "Answered together with an identical query made at the same moment."],
	upstream_charged_inconclusive: [
		"Yes",
		"The source answered, but its answer could not be used.",
	],
	upstream_inconclusive: ["No", "The source could not say."],
	upstream_failed: ["No", "No answer was received."],
	combined_answered: [
		"Yes",
		"Phone Enrichment answered every group. Charged the Phone Enrichment price.",
	],
	combined_partial: [
		"Yes",
		"Phone Enrichment answered some groups. Each answered group is charged its own lookup's price.",
	],
	sandbox: ["No", "The query used a sandbox key."],
};

/** What each status of an answered group means. */
const STATUSES = {
	ok: "The group was answered, and its data is in the response.",
	no_data: "A definitive answer that the number is valid and has no data of this kind.",
	not_in_service: "A definitive answer that the number is not in service or not allocated.",
	inconclusive: "The source could not say.",
	failed: "No answer was received.",
};

/** A price in dollars, as products.json holds it, in millionths of a dollar. */
function micros(price) {
	return Math.round(Number(price) * 1_000_000);
}

/**
 * Success examples for the four lookups that charge what the price list says, so the reference
 * and the pricing page agree. The spec's own examples carry sample amounts.
 */
function lookupExamples(spec, products) {
	const { schemas } = spec.components;
	const priced = (schema, product) => {
		const example = exampleOf(spec, schema);
		const billing = { ...example.billing, amountMicros: micros(products[product].price) };
		return { ...example, billing };
	};
	const callerName = priced(schemas.CallerNameLookup, "cnam");
	const carrier = priced(schemas.CarrierLookup, "carrier");
	const lrn = priced(schemas.LrnLookup, "lrn");
	const { routing, billing, ...number } = lrn;
	return {
		lookupCallerName: callerName,
		lookupCarrier: carrier,
		lookupLrn: lrn,
		lookupEnrichment: {
			...number,
			callerName: callerName.callerName,
			carrier: carrier.carrier,
			routing,
			billing: {
				...billing,
				amountMicros: micros(products.enrich.price),
				reason: "combined_answered",
			},
		},
	};
}

/** Each billing reason the spec lists, with whether it is charged and what it means. */
function reasons(spec) {
	return spec.components.schemas.Billing.properties.reason.enum
		.map((code) => {
			if (!REASONS[code]) {
				throw new Error(`src/_data/api.js does not describe the billing reason ${code}`);
			}
			return { code, billed: REASONS[code][0], text: REASONS[code][1] };
		})
		.sort(
			(a, b) => Object.keys(REASONS).indexOf(a.code) - Object.keys(REASONS).indexOf(b.code)
		);
}

/** Each status the spec lists for a group, with what it means. */
function statuses(spec) {
	return spec.components.schemas.GroupStatus.enum.map((code) => {
		if (!STATUSES[code]) {
			throw new Error(`src/_data/api.js does not describe the group status ${code}`);
		}
		return { code, text: STATUSES[code] };
	});
}

/** Each permission a key can hold, with the operations that need it. */
function permissions(spec, operations) {
	return spec.components.schemas.Permission.enum.map((name) => ({
		name,
		operations: operations.filter((operation) => operation.permission === name),
	}));
}

export default function () {
	const spec = parse(read("../developers/openapi.yaml"));
	const products = JSON.parse(read("./products.json"));
	const { schemas, headers, responses } = spec.components;
	const errorCodes = schemas.Problem.properties.code.enum;
	const reference = buildReference(spec, {
		examples: lookupExamples(spec, products),
		codes: errorCodes,
	});

	const operations = [];
	for (const group of reference.groups) {
		group.url = `/developers/api/${group.slug}/`;
		for (const operation of group.operations) {
			operation.url = `${group.url}#${operation.id}`;
			if (group.name === "Lookups" && !operation.permission) {
				operation.permission = LOOKUP_PERMISSION;
			}
			operations.push(operation);
		}
	}

	return {
		...reference,
		specUrl: "/developers/openapi.yaml",
		byId: Object.fromEntries(operations.map((operation) => [operation.operationId, operation])),
		permissions: permissions(spec, operations),
		reasons: reasons(spec),
		// The caller name price both ways, for the sentence that explains amountMicros.
		samplePrice: { dollars: products.cnam.price, micros: micros(products.cnam.price) },
		statuses: statuses(spec),
		// The error codes get their own list on the page, so this table leaves allowed values out.
		problemFields: fieldsOf(spec, schemas.Problem).map((field) => ({ ...field, values: [] })),
		errorCodes,
		errorSample: highlightJson(
			responses.Unauthorized.content["application/problem+json"].example
		),
		rateLimitHeaders: Object.entries({
			"RateLimit-Limit": headers.RateLimitLimit,
			"RateLimit-Remaining": headers.RateLimitRemaining,
			"RateLimit-Reset": headers.RateLimitReset,
			"Retry-After": headers.RetryAfter,
		}).map(([name, header]) => ({ name, description: rich(header.description) })),
	};
}
