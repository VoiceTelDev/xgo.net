import { describe, it, expect } from "vitest";
import {
	COMMON_HEADERS,
	buildReference,
	escapeHtml,
	exampleOf,
	fieldsOf,
	highlightJson,
	kebab,
	mismatches,
	paragraphs,
	resolve,
	rich,
	typeLabel,
} from "../tools/openapi-reference.mjs";

/** A small spec that uses every feature the builder supports. */
function spec() {
	return {
		info: { title: "Test API", version: "1.2.3" },
		servers: [{ url: "https://api.example" }],
		tags: [
			{ name: "Lookups", description: "First paragraph.\n\nSecond `one`." },
			{ name: "API keys" },
		],
		paths: {
			"/v1/accounts/{account_id}/things/{thing_id}": {
				post: {
					operationId: "createThing",
					summary: "Create a thing",
					description: "Makes a thing.",
					tags: ["Lookups"],
					"x-required-permission": "things",
					security: [{ bearer: [] }],
					parameters: [
						{ $ref: "#/components/parameters/AccountId" },
						{
							name: "thing_id",
							in: "path",
							required: true,
							schema: { type: "string" },
						},
						{
							name: "product",
							in: "query",
							required: true,
							schema: { type: "string", examples: ["a b"] },
						},
						{ name: "limit", in: "query", schema: { type: "integer", examples: [5] } },
						{ name: "X-Trace", in: "header" },
					],
					requestBody: {
						required: true,
						description: "The thing.",
						content: {
							"application/json": { schema: { $ref: "#/components/schemas/Thing" } },
						},
					},
					responses: {
						201: {
							description: "Made.",
							headers: {
								"Request-Id": { schema: { type: "string" } },
								Location: {
									description: "Where it is.",
									required: true,
									schema: { type: "string", examples: ["/things/1"] },
								},
								"X-Plain": {},
							},
							content: {
								"application/json": {
									schema: { $ref: "#/components/schemas/Thing" },
									examples: { made: { value: { name: "it's", kind: "a" } } },
								},
							},
						},
						400: {
							description:
								"Bad (invalid_request), odd (sometimes), too many (job_limit_reached, idempotency_conflict, when the list is long), not a code (xinvalid_request), escaped (a & b) and already marked (`invalid_request`).",
							content: {
								"application/problem+json": {
									example: { code: "invalid_request" },
								},
							},
						},
						500: { description: "Broken." },
					},
				},
				get: {
					operationId: "getThing",
					summary: "Get a thing",
					tags: ["Lookups"],
					security: [],
					parameters: [
						{
							name: "thing_id",
							in: "path",
							required: true,
							schema: { type: "string", examples: ["T1"] },
						},
					],
					responses: {
						200: {
							description: "Found.",
							content: { "text/csv": { example: "a,b\n1,2\n" } },
						},
					},
				},
				delete: {
					operationId: "deleteThing",
					summary: "Delete a thing",
					tags: ["API keys"],
					responses: { 204: { description: "Gone." } },
				},
				put: {
					operationId: "replaceThing",
					summary: "Replace a thing",
					tags: ["API keys"],
					requestBody: {
						content: {
							"text/csv": { schema: { type: "string", examples: ["n\n1\n"] } },
						},
					},
					responses: { 404: { description: "Missing." } },
				},
			},
		},
		webhooks: {
			thingMade: {
				post: {
					summary: "A thing was made",
					description: "Sent once.",
					tags: ["Lookups"],
					parameters: [
						{
							name: "X-Event",
							in: "header",
							required: true,
							schema: { type: "string" },
						},
					],
					requestBody: {
						content: {
							"application/json": { example: { type: "thing.made", id: 1 } },
						},
					},
				},
			},
			ping: { post: { summary: "A ping", tags: ["Lookups"] } },
			bare: {
				post: {
					summary: "A bare event",
					tags: ["Lookups"],
					requestBody: { content: { "application/json": {} } },
				},
			},
		},
		components: {
			parameters: {
				AccountId: {
					name: "account_id",
					in: "path",
					required: true,
					description: "The account.",
					schema: { $ref: "#/components/schemas/Id" },
				},
			},
			schemas: {
				Id: { type: "string", examples: ["AC1"] },
				Thing: {
					type: "object",
					required: ["name"],
					properties: {
						name: { type: "string", description: "Its `name`.", examples: ["it's"] },
						kind: { type: "string", enum: ["a", "b"] },
						fixed: { type: "string", const: "yes" },
						size: { type: ["integer", "null"], format: "int32", example: 3 },
						tags: {
							type: "array",
							items: { type: "string", enum: ["x", "y"] },
							examples: [["x"]],
						},
						owner: {
							type: "object",
							examples: [{ id: "AC1" }],
							properties: { id: { $ref: "#/components/schemas/Id" } },
						},
						rows: {
							type: "array",
							items: { type: "object", properties: { n: { type: "number" } } },
						},
					},
				},
				Tree: {
					type: "object",
					properties: { child: { $ref: "#/components/schemas/Tree" } },
				},
				Nest: { type: "array", items: { $ref: "#/components/schemas/Nest" } },
				"a/b~c": { type: "boolean" },
				Loop: { $ref: "#/components/schemas/Loop" },
			},
		},
	};
}

/**
 * The spec with nothing but the named webhooks, which all send one body, as the events about one
 * kind of thing do. The body's example can carry only one of the types its schema lists. They
 * share their headers too: one lists the type of every event the API sends and gives one of them
 * as its example.
 */
function sharedBody(names) {
	const s = spec();
	s.components.schemas.EventType = {
		type: ["string", "null"],
		// A value that is not text is no webhook's type, and is passed over.
		enum: ["thing.made", "thing.un-made", null, "thing.lost"],
	};
	s.components.schemas.ThingEvent = {
		type: "object",
		properties: {
			id: { type: "integer" },
			type: { $ref: "#/components/schemas/EventType" },
			owner: { $ref: "#/components/schemas/Id" },
			// What the event is about has a type of its own, which is not the event's.
			thing: {
				type: "object",
				properties: { type: { type: "string", enum: ["small", "large"] } },
			},
		},
		examples: [{ id: 1, type: "thing.made", owner: "AC1" }],
	};
	s.components.requestBodies = {
		ThingEvent: {
			content: {
				"application/json": { schema: { $ref: "#/components/schemas/ThingEvent" } },
			},
		},
	};
	s.components.parameters.ThingEventType = {
		name: "X-Thing-Event",
		in: "header",
		required: true,
		schema: {
			type: "string",
			enum: ["other.sent", "thing.made", "thing.un-made", "thing.lost"],
			examples: ["other.sent"],
		},
	};
	s.webhooks = Object.fromEntries(
		names.map((name) => [
			name,
			{
				post: {
					summary: name,
					tags: ["Lookups"],
					parameters: [
						{ $ref: "#/components/parameters/ThingEventType" },
						{
							name: "X-Thing-Format",
							in: "header",
							schema: { type: "string", enum: ["full", "short"] },
						},
					],
					requestBody: { $ref: "#/components/requestBodies/ThingEvent" },
				},
			},
		])
	);
	return s;
}

/** Each row's name with the example it shows. */
function examples(rows) {
	return rows.map((row) => [row.name, row.example]);
}

describe("text helpers", () => {
	it("turns names into slugs", () => {
		expect(kebab("lookupCallerName")).toBe("lookup-caller-name");
		expect(kebab("API keys")).toBe("api-keys");
		expect(kebab(" X_Y ")).toBe("x-y");
	});

	it("escapes HTML in any value", () => {
		expect(escapeHtml('<a href="x">&</a>')).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
		expect(escapeHtml(5)).toBe("5");
	});

	it("renders a description on one line with code spans", () => {
		expect(rich()).toBe("");
		expect(rich("Use `code`,\n  not <title>.")).toBe(
			"Use <code>code</code>, not &lt;title&gt;."
		);
	});

	it("splits a description into paragraphs", () => {
		expect(paragraphs()).toEqual([]);
		expect(paragraphs("One\nline.\n\n\nTwo.\n")).toEqual(["One line.", "Two."]);
	});
});

describe("resolve", () => {
	it("follows references to the node they name", () => {
		const s = spec();
		expect(resolve(s, { type: "string" })).toEqual({ type: "string" });
		expect(resolve(s, undefined)).toBeUndefined();
		expect(resolve(s, { $ref: "#/components/parameters/AccountId" }).name).toBe("account_id");
		expect(resolve(s, { $ref: "#/components/schemas/a~1b~0c" })).toEqual({ type: "boolean" });
	});

	it("refuses a reference it cannot follow", () => {
		const s = spec();
		expect(() => resolve(s, { $ref: "#/components/schemas/Missing" })).toThrow(
			"Nothing is at the reference #/components/schemas/Missing"
		);
		expect(() => resolve(s, { $ref: "#/nowhere/deeper/still" })).toThrow("Nothing is at");
		expect(() => resolve(s, { $ref: "other.yaml#/Thing" })).toThrow("Cannot follow");
		expect(() => resolve(s, { $ref: "#/components/schemas/Loop" })).toThrow("Cannot follow");
	});
});

describe("schemas", () => {
	it("names a schema's type", () => {
		const s = spec();
		const { properties } = s.components.schemas.Thing;
		expect(typeLabel(s, properties.name)).toBe("string");
		expect(typeLabel(s, properties.size)).toBe("integer or null (int32)");
		expect(typeLabel(s, properties.tags)).toBe("array of string");
		expect(typeLabel(s, { type: "array" })).toBe("array of any");
		expect(typeLabel(s, {})).toBe("any");
	});

	it("finds or builds an example", () => {
		const s = spec();
		const { properties } = s.components.schemas.Thing;
		expect(exampleOf(s, properties.name)).toBe("it's");
		expect(exampleOf(s, properties.size)).toBe(3);
		expect(exampleOf(s, properties.fixed)).toBe("yes");
		expect(exampleOf(s, properties.kind)).toBe("a");
		expect(exampleOf(s, properties.rows)).toEqual([{ n: 0 }]);
		expect(exampleOf(s, { type: "string" })).toBe("string");
		expect(exampleOf(s, { type: ["integer", "null"] })).toBe(0);
		expect(exampleOf(s, { type: "boolean" })).toBe(true);
		expect(exampleOf(s, {})).toBeNull();
		expect(exampleOf(s, s.components.schemas.Thing)).toEqual({
			name: "it's",
			kind: "a",
			fixed: "yes",
			size: 3,
			tags: ["x"],
			owner: { id: "AC1" },
			rows: [{ n: 0 }],
		});
	});

	it("stops building an example of a schema that contains itself", () => {
		const s = spec();
		const tree = JSON.stringify(exampleOf(s, s.components.schemas.Tree));
		expect(tree).toBe('{"child":{"child":{"child":{"child":{"child":{"child":null}}}}}}');
		expect(JSON.stringify(exampleOf(s, s.components.schemas.Nest))).toBe("[[[[[[null]]]]]]");
	});

	it("lists an object's fields by dotted path", () => {
		const s = spec();
		const rows = fieldsOf(s, { $ref: "#/components/schemas/Thing" });
		expect(rows.map((field) => field.name)).toEqual([
			"name",
			"kind",
			"fixed",
			"size",
			"tags",
			"owner",
			"owner.id",
			"rows",
			"rows[].n",
		]);
		const byName = Object.fromEntries(rows.map((field) => [field.name, field]));
		expect(byName.name).toEqual({
			name: "name",
			type: "string",
			required: true,
			description: "Its <code>name</code>.",
			values: [],
			example: "it's",
		});
		expect(byName.kind).toMatchObject({ required: false, values: ["a", "b"], example: "a" });
		expect(byName.fixed.values).toEqual(["yes"]);
		expect(byName.size.example).toBe("3");
		expect(byName.tags).toMatchObject({ values: ["x", "y"], example: '["x"]' });
		expect(byName.owner.example).toBe("");
		expect(byName["rows[].n"]).toMatchObject({ type: "number", example: "" });
		expect(fieldsOf(s, { type: "string" })).toEqual([]);
	});

	it("stops listing the fields of a schema that contains itself", () => {
		const s = spec();
		const rows = fieldsOf(s, s.components.schemas.Tree);
		expect(rows.at(-1).name).toBe("child.child.child.child.child.child");
		expect(rows).toHaveLength(6);
	});

	it("says why a value does not fit a schema", () => {
		const s = spec();
		const thing = s.components.schemas.Thing;
		expect(
			mismatches(s, thing, { name: "n", kind: "a", fixed: "yes", owner: { id: "AC1" } })
		).toEqual([]);
		expect(
			mismatches(s, thing, { kind: "z", fixed: "no", extra: 1, owner: { other: 1 } })
		).toEqual([
			"$.name is missing",
			"$.kind is not one of a, b",
			"$.fixed is not one of yes",
			"$.extra is not in the schema",
			"$.owner.other is not in the schema",
		]);
		expect(mismatches(s, thing, null)).toEqual([]);
		expect(mismatches(s, thing, "text")).toEqual([]);
	});
});

describe("highlightJson", () => {
	it("prints JSON in the code block's token classes", () => {
		expect(highlightJson({ a: "<b>", n: [1, true, null], e: {}, l: [] })).toBe(
			[
				'<span class="tp">{</span>',
				'  <span class="tk">&quot;a&quot;</span><span class="tp">: </span><span class="ts">&quot;&lt;b&gt;&quot;</span><span class="tp">,</span>',
				'  <span class="tk">&quot;n&quot;</span><span class="tp">: </span><span class="tp">[</span>',
				'    <span class="tl">1</span><span class="tp">,</span>',
				'    <span class="tl">true</span><span class="tp">,</span>',
				'    <span class="tl">null</span>',
				'  <span class="tp">]</span><span class="tp">,</span>',
				'  <span class="tk">&quot;e&quot;</span><span class="tp">: </span><span class="tp">{}</span><span class="tp">,</span>',
				'  <span class="tk">&quot;l&quot;</span><span class="tp">: </span><span class="tp">[]</span>',
				'<span class="tp">}</span>',
			].join("\n")
		);
	});
});

describe("buildReference", () => {
	it("groups operations and events by tag", () => {
		const reference = buildReference(spec());
		expect(reference).toMatchObject({
			title: "Test API",
			version: "1.2.3",
			server: "https://api.example",
			operationCount: 4,
		});
		expect(reference.groups.map((group) => [group.name, group.slug])).toEqual([
			["Lookups", "lookups"],
			["API keys", "api-keys"],
		]);
		const [lookups, keys] = reference.groups;
		expect(lookups.description).toEqual(["First paragraph.", "Second <code>one</code>."]);
		expect(keys.description).toEqual([]);
		expect(lookups.operations.map((operation) => operation.id)).toEqual([
			"create-thing",
			"get-thing",
		]);
		expect(keys.operations.map((operation) => operation.id)).toEqual([
			"delete-thing",
			"replace-thing",
		]);
		expect(lookups.events.map((event) => event.id)).toEqual(["thing-made", "ping", "bare"]);
		expect(keys.events).toEqual([]);
	});

	it("describes an operation's parameters, body, response, and errors", () => {
		const [lookups] = buildReference(spec(), {
			codes: ["invalid_request", "job_limit_reached", "idempotency_conflict"],
		}).groups;
		const create = lookups.operations.find(
			(operation) => operation.operationId === "createThing"
		);

		expect(create).toMatchObject({
			method: "POST",
			path: "/v1/accounts/{account_id}/things/{thing_id}",
			summary: "Create a thing",
			description: ["Makes a thing."],
			permission: "things",
			public: false,
		});
		expect(create.parameters.map((p) => [p.name, p.in, p.required, p.type, p.example])).toEqual(
			[
				["account_id", "path", true, "string", "AC1"],
				["thing_id", "path", true, "string", ""],
				["product", "query", true, "string", "a b"],
				["limit", "query", false, "integer", "5"],
				["X-Trace", "header", false, "any", ""],
			]
		);
		expect(create.parameters[0].description).toBe("The account.");
		expect(create.request).toMatchObject({
			required: true,
			description: "The thing.",
			contentType: "application/json",
			contentTypes: ["application/json"],
		});
		expect(create.request.fields).toHaveLength(9);
		expect(create.request.sample.html).toContain('<span class="tk">&quot;name&quot;</span>');
		expect(create.success).toMatchObject({
			status: "201",
			description: "Made.",
			contentType: "application/json",
		});
		expect(create.success.headers.map((header) => header.name)).toEqual([
			"Location",
			"X-Plain",
		]);
		expect(create.success.headers[0]).toMatchObject({
			required: true,
			description: "Where it is.",
			example: "/things/1",
		});
		expect(create.success.headers[1]).toMatchObject({ required: false, type: "any" });
		expect(create.success.sample).toEqual({
			html: highlightJson({ name: "it's", kind: "a" }),
			text: "",
		});
		expect(create.errors).toEqual([
			{
				status: "400",
				description:
					"Bad (<code>invalid_request</code>), odd (sometimes), too many (<code>job_limit_reached</code>, <code>idempotency_conflict</code>, when the list is long), not a code (xinvalid_request), escaped (a &amp; b) and already marked (<code>invalid_request</code>).",
				code: "invalid_request",
			},
			{ status: "500", description: "Broken.", code: "" },
		]);
		expect(create.curl).toBe(
			[
				'curl -X POST "https://api.example/v1/accounts/$XGO_ACCOUNT_ID/things/{thing_id}?product=a%20b" \\',
				'  -H "Authorization: Bearer $XGO_API_KEY" \\',
				'  -H "Content-Type: application/json" \\',
				`  -d '{"name":"it'\\''s","kind":"a","fixed":"yes","size":3,"tags":["x"],"owner":{"id":"AC1"},"rows":[{"n":0}]}'`,
			].join("\n")
		);
	});

	it("handles public operations, plain-text bodies, and responses with no body", () => {
		const [lookups, keys] = buildReference(spec()).groups;
		const get = lookups.operations.find((operation) => operation.operationId === "getThing");
		const [remove, replace] = keys.operations;

		expect(get).toMatchObject({ public: true, permission: "", description: [], request: null });
		expect(get.parameters.map((p) => p.example)).toEqual(["T1"]);
		expect(get.success.sample).toEqual({ html: "", text: "a,b\n1,2\n" });
		expect(get.success.fields).toEqual([]);
		expect(get.curl).toBe('curl "https://api.example/v1/accounts/$XGO_ACCOUNT_ID/things/T1"');

		expect(remove.success).toMatchObject({
			status: "204",
			contentType: "",
			sample: null,
			headers: [],
		});
		expect(remove.public).toBe(false);

		expect(replace.success).toBeNull();
		expect(replace.errors).toEqual([{ status: "404", description: "Missing.", code: "" }]);
		expect(replace.request).toMatchObject({
			required: false,
			contentType: "text/csv",
			fields: [],
		});
		expect(replace.request.sample).toEqual({ html: "", text: "n\n1\n" });
		expect(replace.curl).toBe(
			[
				'curl -X PUT "https://api.example/v1/accounts/$XGO_ACCOUNT_ID/things/{thing_id}" \\',
				'  -H "Authorization: Bearer $XGO_API_KEY" \\',
				'  -H "Content-Type: text/csv" \\',
				"  --data-binary @numbers.csv",
			].join("\n")
		);
	});

	it("describes the events the API sends", () => {
		const [made, ping, bare] = buildReference(spec()).groups[0].events;
		expect(made).toMatchObject({
			summary: "A thing was made",
			description: ["Sent once."],
			type: "thing.made",
		});
		expect(made.headers.map((header) => header.name)).toEqual(["X-Event"]);
		expect(made.request.sample.html).toContain("thing.made");
		expect(ping).toMatchObject({ type: "", headers: [], request: null });
		expect(bare.type).toBe("");
		expect(bare.request.sample.html).toBe('<span class="tl">null</span>');
	});

	it("gives each event that shares a body the type its webhook is named for", () => {
		const shared = sharedBody(["thingMade", "thingUnMade", "THING_LOST"]);
		const events = buildReference(shared).groups[0].events;

		expect(events.map((event) => [event.id, event.type])).toEqual([
			["thing-made", "thing.made"],
			["thing-un-made", "thing.un-made"],
			["thing-lost", "thing.lost"],
		]);
		for (const event of events) {
			// The sample body carries the same type, where the example had it.
			expect(event.request.sample.html).toBe(
				highlightJson({ id: 1, type: event.type, owner: "AC1" })
			);
		}
		expect(shared.components.schemas.ThingEvent.examples).toEqual([
			{ id: 1, type: "thing.made", owner: "AC1" },
		]);
	});

	it("keeps the example's own type when no type has the letters of the webhook's name", () => {
		const names = ["thingFound", "thingLos", "thingLostAgain", "aThingLost"];
		for (const event of buildReference(sharedBody(names)).groups[0].events) {
			expect(event.type, event.id).toBe("thing.made");
			expect(event.request.sample.html, event.id).toBe(
				highlightJson({ id: 1, type: "thing.made", owner: "AC1" })
			);
			// The header that lists that type shows it too, in place of its own example.
			expect(examples(event.headers)[0], event.id).toEqual(["X-Thing-Event", "thing.made"]);
		}
	});

	it("puts an event's type in a sample body whose example left it out", () => {
		const untyped = sharedBody(["thingLost", "thingFound"]);
		untyped.components.schemas.ThingEvent.examples = [{ id: 1 }];
		const [lost, found] = buildReference(untyped).groups[0].events;

		expect(lost.type).toBe("thing.lost");
		expect(lost.request.sample.html).toBe(highlightJson({ id: 1, type: "thing.lost" }));
		expect(found.type).toBe("");
		expect(found.request.sample.html).toBe(highlightJson({ id: 1 }));
	});

	it("shows an event's type as the example of the header and the field that carry it", () => {
		const names = ["thingMade", "thingUnMade", "THING_LOST"];
		const types = ["thing.made", "thing.un-made", "thing.lost"];
		const shared = sharedBody(names);
		const events = buildReference(shared).groups[0].events;

		expect(events.map((event) => examples(event.headers))).toEqual(
			types.map((type) => [
				["X-Thing-Event", type],
				["X-Thing-Format", "full"],
			])
		);
		expect(events.map((event) => examples(event.request.fields))).toEqual(
			types.map((type) => [
				["id", ""],
				["type", type],
				["owner", "AC1"],
				["thing", ""],
				["thing.type", "small"],
			])
		);
		for (const event of events) {
			// Both rows still list every value the spec allows.
			expect(event.headers[0].values, event.id).toEqual([
				"other.sent",
				"thing.made",
				"thing.un-made",
				"thing.lost",
			]);
			expect(event.request.fields[1].values, event.id).toEqual([
				"thing.made",
				"thing.un-made",
				"null",
				"thing.lost",
			]);
		}
		expect(shared).toEqual(sharedBody(names));
	});

	it("leaves the rows of an event that has no type as the spec gives them", () => {
		const untyped = sharedBody(["thingFound"]);
		untyped.components.schemas.ThingEvent.examples = [{ id: 1 }];
		const [found] = buildReference(untyped).groups[0].events;

		expect(found.type).toBe("");
		expect(examples(found.headers)).toEqual([
			["X-Thing-Event", "other.sent"],
			["X-Thing-Format", "full"],
		]);
		expect(examples(found.request.fields)[1]).toEqual(["type", "thing.made"]);
	});

	it("shows a given example in place of the spec's, if it fits the schema", () => {
		const example = { name: "mine", kind: "b" };
		const [lookups] = buildReference(spec(), { examples: { createThing: example } }).groups;
		const create = lookups.operations.find(
			(operation) => operation.operationId === "createThing"
		);
		expect(create.success.sample.html).toBe(highlightJson(example));

		expect(() => buildReference(spec(), { examples: { createThing: { kind: "z" } } })).toThrow(
			"An example does not fit its schema: $.name is missing; $.kind is not one of a, b"
		);
	});

	it("refuses an operation whose tag is not in the tag list", () => {
		const untagged = spec();
		delete untagged.paths["/v1/accounts/{account_id}/things/{thing_id}"].get.tags;
		expect(() => buildReference(untagged)).toThrow(
			"getThing has no tag from the spec's tag list"
		);

		const unknown = spec();
		unknown.webhooks.ping.post.tags = ["Other"];
		expect(() => buildReference(unknown)).toThrow("A ping has no tag from the spec's tag list");
	});

	it("builds without webhooks", () => {
		const plain = spec();
		delete plain.webhooks;
		expect(buildReference(plain).groups[0].events).toEqual([]);
	});

	it("leaves the common headers to the overview", () => {
		expect(COMMON_HEADERS).toContain("Request-Id");
	});
});
