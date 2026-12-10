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
 * says what it leaves out. What the spec does not say is kept here: what each answer status means
 * in plain words, and the permission the lookups need.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The permission a lookup needs. The spec states it only in the 403 response's description. */
const LOOKUP_PERMISSION = "lookup";

/** What each answer status means, in the order the page lists them. */
const STATUSES = {
	ok: "The answer was found, and its value is in the response.",
	no_data: "The lookup was made and nothing of this kind is on record for the number.",
	inconclusive: "The source could not say.",
	failed: "In Phone Enrichment and job rows only: this group got no answer while another group did. A lookup that gets no answer at all is a 503 instead.",
};

/**
 * Success examples. The single lookups use the spec's own. Phone Enrichment's own example shows a
 * group that failed, so the reference shows one with every group answered, built from the single
 * lookups' examples so that the four agree.
 */
function lookupExamples(spec) {
	const { schemas } = spec.components;
	const callerName = exampleOf(spec, schemas.CallerNameLookup);
	const carrier = exampleOf(spec, schemas.CarrierLookup);
	const lrn = exampleOf(spec, schemas.LrnLookup);
	// The enrichment response describes the number as the single lookups do: by country, by region
	// when one was obtained, and by type. The state or province is that region, so the routing
	// group says the routing number and the LATA only.
	const { requestId, phoneNumber, country, region, numberType, asOf } = callerName;
	return {
		lookupEnrichment: {
			requestId,
			phoneNumber,
			country,
			region,
			numberType,
			asOf,
			callerName: { status: callerName.status, value: callerName.callerName },
			carrier: { status: carrier.status, ocn: carrier.ocn },
			routing: { status: lrn.status, lrn: lrn.lrn, lata: lrn.lata },
		},
	};
}

/** Each status the spec lists for an answer or for a group, with what it means. */
function statuses(spec) {
	const { AnswerStatus, GroupStatus } = spec.components.schemas;
	const codes = new Set([...AnswerStatus.enum, ...GroupStatus.enum]);
	for (const code of codes) {
		if (!STATUSES[code]) {
			throw new Error(`src/_data/api.js does not describe the status ${code}`);
		}
	}
	return Object.keys(STATUSES)
		.filter((code) => codes.has(code))
		.map((code) => ({ code, text: STATUSES[code] }));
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
	const { schemas, headers, responses } = spec.components;
	const errorCodes = schemas.Problem.properties.code.enum;
	const reference = buildReference(spec, {
		examples: lookupExamples(spec),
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
