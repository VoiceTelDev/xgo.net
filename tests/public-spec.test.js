import { describe, it, expect } from "vitest";
import { parse } from "yaml";
import { leaks, publicSpec } from "../tools/public-spec.mjs";

/**
 * A small spec with a group to hide. Some components are used only by that group, some are
 * shared with what stays, and one is used by nothing at all.
 */
const SOURCE = `openapi: 3.1.0
info:
  title: Sample API
  version: 1.0.0
  description: |
    Describes the lookup, job, and secret
    endpoints.
tags:
  - name: Lookups
    description: Look things up.
  - name: Secret
    description: Not announced.
  - name: Events
paths:
  /lookups:
    post:
      operationId: lookup
      tags: [Lookups]
      parameters:
        - $ref: '#/components/parameters/Limit'
      requestBody:
        $ref: '#/components/requestBodies/Look'
      responses:
        '200':
          $ref: '#/components/responses/Looked'
        '429':
          $ref: '#/components/responses/Limited'
  /secret/{secret_id}:
    parameters:
      - $ref: '#/components/parameters/SecretId'
    post:
      operationId: sendSecret
      tags: [Secret]
      requestBody:
        $ref: '#/components/requestBodies/SendSecret'
      responses:
        '200':
          $ref: '#/components/responses/SecretSent'
        '429':
          $ref: '#/components/responses/Limited'
  /mixed:
    get:
      operationId: readMixed
      tags: [Lookups]
      responses:
        '200':
          $ref: '#/components/responses/Looked'
    post:
      operationId: writeMixed
      tags: [Lookups, Secret]
      responses:
        '200':
          $ref: '#/components/responses/SecretSent'
  /untagged:
    get:
      operationId: readUntagged
      responses:
        '200':
          $ref: 'shared.yaml#/responses/Fine'
webhooks:
  lookupDone:
    post:
      tags: [Events]
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/Event'
  secretDone:
    post:
      tags: [Events]
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/SecretEvent'
components:
  securitySchemes:
    key:
      type: http
      scheme: bearer
  parameters:
    Limit:
      name: limit
      in: query
      schema:
        type: integer
    SecretId:
      name: secret_id
      in: path
      required: true
      schema:
        $ref: '#/components/schemas/SecretIdValue'
  requestBodies:
    Look:
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/Lookup'
    SendSecret:
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/SecretRequest'
  schemas:
    Kind:
      type: string
      enum: [lookup, 'secret:send', job]
      description: What a key can do.
    Lookup:
      type: object
      properties:
        kind:
          $ref: '#/components/schemas/Kind'
    SecretIdValue:
      type: string
    SecretRequest:
      type: object
      properties:
        to:
          type: string
    Secret:
      type: object
      properties:
        id:
          $ref: '#/components/schemas/SecretIdValue'
    Event:
      type: object
      properties:
        type:
          type: string
          enum: [lookup.done, secret.done]
    SecretEvent:
      type: object
      properties:
        secret:
          $ref: '#/components/schemas/Secret'
    Orphan:
      type: object
      description: Nothing uses this, and it stays.
  responses:
    Looked:
      description: The answer.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/Lookup'
    SecretSent:
      description: The secret was sent.
      content:
        application/json:
          schema:
            $ref: '#/components/schemas/Secret'
    Limited:
      description: Too many requests (rate_limited); or, for a secret, too many this hour. Retry later.
`;

/** Every rule the Secret group needs, so that nothing of it is left. */
const RULES = {
	tags: ["Secret"],
	remove: [["webhooks", "secretDone"]],
	values: [
		{ at: ["components", "schemas", "Kind", "enum"], drop: ["secret:send"] },
		{
			at: ["components", "schemas", "Event", "properties", "type", "enum"],
			drop: ["secret.done"],
		},
	],
	text: [
		{
			at: ["info", "description"],
			from: "lookup, job, and secret\nendpoints",
			to: "lookup and job\nendpoints",
		},
		{
			at: ["components", "responses", "Limited", "description"],
			from: "; or, for a secret, too many this hour",
			to: "",
		},
	],
	absent: [/secret/i],
};

/** Whether every line of `text` is a line of `source`, in the same order. */
function onlyRemovesLines(source, text) {
	const lines = source.split("\n");
	let next = 0;
	return text.split("\n").every((line) => {
		next = lines.indexOf(line, next) + 1;
		return next > 0;
	});
}

describe("publicSpec", () => {
	it("writes back a document it does not change exactly as it was", () => {
		expect(publicSpec(SOURCE)).toEqual({ text: SOURCE, removed: [] });
	});

	it("hides a tag with its operations and the components only they used", () => {
		const { text, removed } = publicSpec(SOURCE, { tags: ["Secret"] });
		const spec = parse(text);

		expect(spec.tags.map((tag) => tag.name)).toEqual(["Lookups", "Events"]);
		expect(Object.keys(spec.paths)).toEqual(["/lookups", "/mixed", "/untagged"]);
		expect(Object.keys(spec.paths["/mixed"])).toEqual(["get"]);
		expect(Object.keys(spec.components.parameters)).toEqual(["Limit"]);
		expect(Object.keys(spec.components.requestBodies)).toEqual(["Look"]);
		expect(Object.keys(spec.components.responses)).toEqual(["Looked", "Limited"]);
		// The webhook that stays still uses Secret and SecretIdValue, and nothing used Orphan.
		expect(Object.keys(spec.components.schemas)).toEqual([
			"Kind",
			"Lookup",
			"SecretIdValue",
			"Secret",
			"Event",
			"SecretEvent",
			"Orphan",
		]);
		expect(spec.components.securitySchemes).toEqual({
			key: { type: "http", scheme: "bearer" },
		});
		expect(removed).toEqual(
			expect.arrayContaining([
				"tags > Secret",
				"paths > /secret/{secret_id}",
				"paths > /mixed > post",
				"components > parameters > SecretId",
				"components > requestBodies > SendSecret",
				"components > schemas > SecretRequest",
				"components > responses > SecretSent",
			])
		);
		expect(removed).toHaveLength(7);
	});

	it("takes lines out and rewrites none of the rest", () => {
		const { text } = publicSpec(SOURCE, {
			tags: ["Secret"],
			remove: [["webhooks", "secretDone"]],
		});

		expect(text.length).toBeLessThan(SOURCE.length);
		expect(onlyRemovesLines(SOURCE, text)).toBe(true);
		expect(text).toContain("      tags: [Lookups]\n");
		expect(text).toContain(
			"        '429':\n          $ref: '#/components/responses/Limited'\n"
		);
	});

	it("removes other nodes by path, and what only they used", () => {
		const { text, removed } = publicSpec(SOURCE, {
			tags: ["Secret"],
			remove: [["webhooks", "secretDone"]],
		});
		const spec = parse(text);

		expect(Object.keys(spec.webhooks)).toEqual(["lookupDone"]);
		expect(Object.keys(spec.components.schemas)).toEqual(["Kind", "Lookup", "Event", "Orphan"]);
		expect(removed).toEqual(
			expect.arrayContaining([
				"webhooks > secretDone",
				"components > schemas > SecretEvent",
				"components > schemas > Secret",
				"components > schemas > SecretIdValue",
			])
		);
	});

	it("leaves a component alone when a rule already removed it", () => {
		const { text, removed } = publicSpec(SOURCE, {
			remove: [
				["webhooks", "secretDone"],
				["components", "schemas", "SecretEvent"],
			],
		});

		expect(parse(text).components.schemas.SecretEvent).toBeUndefined();
		expect(removed).toEqual(["webhooks > secretDone", "components > schemas > SecretEvent"]);
	});

	it("hides several tags whatever order the rules name them in", () => {
		const { text } = publicSpec(SOURCE, { tags: ["Lookups", "Events"] });
		const spec = parse(text);

		expect(spec.tags.map((tag) => tag.name)).toEqual(["Secret"]);
		expect(Object.keys(spec.paths)).toEqual(["/secret/{secret_id}", "/untagged"]);
		expect(spec.webhooks).toEqual({});
	});

	it("drops values from a list and replaces wording, keeping each line's style", () => {
		const { text, removed } = publicSpec(SOURCE, RULES);
		const spec = parse(text);

		expect(text).toContain("      enum: [lookup, job]\n");
		expect(text).toContain("          enum: [lookup.done]\n");
		expect(text).toContain(
			"  description: |\n    Describes the lookup and job\n    endpoints.\n"
		);
		expect(text).toContain(
			"      description: Too many requests (rate_limited). Retry later.\n"
		);
		expect(spec.info.description).toBe("Describes the lookup and job\nendpoints.\n");
		expect(removed).toEqual(
			expect.arrayContaining([
				"components > schemas > Kind > enum > secret:send",
				'components > responses > Limited > description: "; or, for a secret, too many this hour"',
			])
		);
		expect(text).not.toMatch(/secret/i);
		expect(leaks(text, RULES)).toEqual([]);
	});

	it("handles a spec with no tag list, no webhooks, and a reference that leads nowhere", () => {
		const source = [
			"openapi: 3.1.0",
			"paths:",
			"  /things:",
			"    get:",
			"      responses:",
			"        '200':",
			"          $ref: '#/components/responses/Missing'",
			"",
		].join("\n");

		expect(() => publicSpec(source)).toThrow(
			"The public copy is not right:\n#/components/responses/Missing leads nowhere"
		);
		expect(() => publicSpec(source, { tags: ["Secret"] })).toThrow(
			"The spec has no tag named Secret"
		);
		expect(leaks(source, { tags: ["Secret"] })).toEqual([]);
	});

	it("refuses a source that is not valid YAML", () => {
		expect(() => publicSpec("paths: [1, 2")).toThrow(/^The spec is not valid YAML: /);
	});

	it("refuses a rule that no longer fits the source", () => {
		const fails = (rules) => () => publicSpec(SOURCE, rules);
		const kind = ["components", "schemas", "Kind"];

		expect(fails({ tags: ["Gone"] })).toThrow("The spec has no tag named Gone");
		expect(fails({ remove: [["webhooks", "gone"]] })).toThrow("Nothing is at webhooks > gone");
		expect(fails({ remove: [["gone", "deeper", "still"]] })).toThrow(
			"Nothing is at gone > deeper > still"
		);
		expect(fails({ values: [{ at: [...kind, "type"], drop: ["string"] }] })).toThrow(
			"components > schemas > Kind > type is not a list"
		);
		expect(fails({ values: [{ at: [...kind, "enum"], drop: ["gone"] }] })).toThrow(
			"components > schemas > Kind > enum does not list gone"
		);
		expect(fails({ text: [{ at: ["info"], from: "a", to: "b" }] })).toThrow("info is not text");
		expect(
			fails({
				text: [
					{
						at: ["components", "parameters", "SecretId", "required"],
						from: "a",
						to: "b",
					},
				],
			})
		).toThrow("components > parameters > SecretId > required is not text");
		expect(fails({ text: [{ at: ["info", "title"], from: "Gone", to: "" }] })).toThrow(
			'info > title does not say "Gone" exactly once'
		);
		expect(fails({ text: [{ at: [...kind, "description"], from: "a", to: "" }] })).toThrow(
			'components > schemas > Kind > description does not say "a" exactly once'
		);
	});

	it("refuses to make a copy that breaks a reference or still shows what is hidden", () => {
		expect(() => publicSpec(SOURCE, { remove: [["components", "schemas", "Kind"]] })).toThrow(
			"The public copy is not right:\n#/components/schemas/Kind leads nowhere"
		);
		expect(() => publicSpec(SOURCE, { tags: ["Secret"], absent: [/secret\.done/] })).toThrow(
			/^The public copy is not right:\nLine \d+ matches \/secret\\\.done\/: enum: \[lookup\.done, secret\.done\]$/
		);
	});
});

describe("leaks", () => {
	it("lists everything a copy still shows of what the rules hide", () => {
		const found = leaks(SOURCE, { ...RULES, absent: [/or, for a secret/] });

		expect(found).toEqual([
			"The tag list names Secret",
			"paths > /secret/{secret_id} carries a hidden tag",
			"paths > /mixed > post carries a hidden tag",
			"webhooks > secretDone is present",
			"components > schemas > Kind > enum lists secret:send",
			"components > schemas > Event > properties > type > enum lists secret.done",
			`Line ${SOURCE.split("\n").findIndex((line) => line.includes("for a secret")) + 1} matches /or, for a secret/: description: Too many requests (rate_limited); or, for a secret, too many this hour. Retry later.`,
		]);
	});

	it("shortens a long line it reports", () => {
		const text = `info:\n  description: ${"secret ".repeat(40)}\n`;

		expect(leaks(text, { absent: [/secret/] })).toEqual([
			`Line 2 matches /secret/: ${`description: ${"secret ".repeat(40)}`.slice(0, 120)}`,
		]);
	});

	it("finds nothing in a copy with nothing hidden left, or without rules", () => {
		const gone = { values: [{ at: ["components", "schemas", "Gone", "enum"], drop: ["a"] }] };

		expect(leaks(publicSpec(SOURCE, RULES).text, RULES)).toEqual([]);
		expect(leaks(SOURCE, gone)).toEqual([]);
		expect(leaks(SOURCE)).toEqual([]);
	});
});
