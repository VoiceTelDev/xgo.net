import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { resolve } from "../tools/openapi-reference.mjs";

/**
 * A product sold per lookup names the members of its lookup's answer in its code,
 * which the pricing page and the related cards show. A member the answer does not
 * have is a promise the answer does not keep: Carrier Lookup was coded
 * `carrier · routing`, and no lookup but Phone Enrichment answers with a routing
 * group.
 */

const products = JSON.parse(readFileSync("src/_data/products.json", "utf8"));
const spec = parse(readFileSync("src/developers/openapi.yaml", "utf8"));

/** Each lookup, by the last part of its product page's address. */
const lookups = {
	"caller-name-lookup": "caller-name",
	"carrier-lookup": "carrier",
	"lrn-lookup": "lrn",
	"phone-enrichment": "enrichment",
};

/** The products sold per lookup: those with a price per lookup. */
const sold = Object.values(products).filter((product) => product.price !== undefined);

/** The schema of a lookup's answer, with its references followed. */
function answerOf(lookup) {
	const path = `/v1/accounts/{account_id}/lookups/${lookup}`;
	const response = resolve(spec, spec.paths[path].post.responses["200"]);
	return resolve(spec, response.content["application/json"].schema);
}

/** Whether a dotted path, such as `routing.lrn`, leads to a member the schema has. */
function has(schema, member) {
	let node = schema;
	for (const part of member.split(".")) {
		const properties = resolve(spec, node)?.properties;
		if (!properties || !(part in properties)) {
			return false;
		}
		node = properties[part];
	}
	return true;
}

describe("a product's code", () => {
	it("names members of its lookup's answer", () => {
		for (const [page, lookup] of Object.entries(lookups)) {
			const product = sold.find((candidate) => candidate.url === `/products/${page}/`);
			const answer = answerOf(lookup);
			for (const member of product.code.split(" · ")) {
				expect(has(answer, member), `${product.name} is coded ${member}`).toBe(true);
			}
		}
	});

	it("is held for every product sold per lookup", () => {
		const held = Object.keys(lookups).map((page) => `/products/${page}/`);
		expect(sold.map((product) => product.url).sort()).toEqual(held.sort());
	});
});
