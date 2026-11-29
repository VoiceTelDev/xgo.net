import { isScalar, isSeq, parse, parseDocument } from "yaml";

/**
 * Makes the public copy of an OpenAPI document: its source with the parts a set of rules names
 * taken out. Whatever the rules do not touch is written back as it was, so the public copy
 * differs from its source only where something is hidden.
 *
 * Pure: it reads nothing but its arguments. The rules are:
 *
 *   tags    Tags to hide, with every operation and webhook that carries one.
 *   remove  Other nodes to take out, each as the list of keys that leads to it.
 *   values  Values to drop from a list: { at, drop }.
 *   text    Wording to replace in a string: { at, from, to }. `from` must occur exactly once.
 *   absent  Patterns, without the g flag, that no line of the public copy may match.
 *
 * A component that was in use, and that nothing uses afterwards, goes with what used it. A rule
 * that no longer fits the source is an error, so a changed spec cannot quietly drop a rule, and
 * `absent` catches a mention the other rules do not know about.
 */

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

/** How the document is written back: no rewrapped lines and no padding inside brackets. */
const WRITE = { lineWidth: 0, flowCollectionPadding: false };

/** A path as text, for messages: "paths > /v1/things > post". */
function name(path) {
	return path.join(" > ");
}

function nodeAt(spec, path) {
	return path.reduce((node, key) => node?.[key], spec);
}

/** Every `$ref` under a node. */
function refsIn(node, found = new Set()) {
	if (node !== null && typeof node === "object") {
		for (const [key, value] of Object.entries(node)) {
			if (key === "$ref") {
				found.add(String(value));
			} else {
				refsIn(value, found);
			}
		}
	}
	return found;
}

/** The path of the component a reference names, or null when it names something else. */
function componentOf(ref) {
	const match = /^#\/components\/([^/]+)\/([^/]+)/.exec(ref);
	return match ? ["components", match[1], match[2]] : null;
}

/** Every component in use: named from outside `components`, or by a component that is in use. */
function inUse(spec) {
	const used = new Map();
	const queue = [...refsIn({ ...spec, components: null })];
	while (queue.length > 0) {
		const path = componentOf(queue.pop());
		if (path && !used.has(name(path))) {
			used.set(name(path), path);
			queue.push(...refsIn(nodeAt(spec, path)));
		}
	}
	return used;
}

/** Component references that lead nowhere, which a rule causes by removing something in use. */
function broken(spec) {
	return [...refsIn(spec)].filter((ref) => {
		const path = componentOf(ref);
		return path !== null && nodeAt(spec, path) === undefined;
	});
}

/**
 * What hidden tags take with them: each operation and webhook that carries one. A path left with
 * no operation goes as a whole, so that nothing of it stays behind.
 */
function tagged(spec, tags) {
	const paths = [];
	for (const section of ["paths", "webhooks"]) {
		for (const [key, item] of Object.entries(spec[section] ?? {})) {
			const methods = METHODS.filter((method) => item[method]);
			const hidden = methods.filter((method) =>
				item[method].tags?.some((tag) => tags.includes(tag))
			);
			if (hidden.length > 0 && hidden.length === methods.length) {
				paths.push([section, key]);
			} else {
				paths.push(...hidden.map((method) => [section, key, method]));
			}
		}
	}
	return paths;
}

/** Where each hidden tag sits in the tag list, last first so that removing one moves no other. */
function tagEntries(spec, tags) {
	const listed = (spec.tags ?? []).map((tag) => tag.name);
	return tags
		.map((tag) => {
			if (!listed.includes(tag)) {
				throw new Error(`The spec has no tag named ${tag}`);
			}
			return ["tags", listed.indexOf(tag)];
		})
		.sort((a, b) => b[1] - a[1]);
}

/**
 * What a public copy still shows of what the rules hide, as a list of sentences; empty when it
 * shows nothing. This checks a copy that is already made, so it also holds for one made by hand.
 */
export function leaks(text, rules = {}) {
	const { tags = [], remove = [], values = [], absent = [] } = rules;
	const spec = parse(text);
	const found = [];
	for (const tag of spec.tags ?? []) {
		if (tags.includes(tag.name)) {
			found.push(`The tag list names ${tag.name}`);
		}
	}
	for (const path of tagged(spec, tags)) {
		found.push(`${name(path)} carries a hidden tag`);
	}
	for (const path of remove) {
		if (nodeAt(spec, path) !== undefined) {
			found.push(`${name(path)} is present`);
		}
	}
	for (const { at, drop } of values) {
		const listed = [].concat(nodeAt(spec, at) ?? []);
		for (const value of drop.filter((candidate) => listed.includes(candidate))) {
			found.push(`${name(at)} lists ${value}`);
		}
	}
	text.split("\n").forEach((line, index) => {
		for (const pattern of absent.filter((candidate) => candidate.test(line))) {
			found.push(`Line ${index + 1} matches ${pattern}: ${line.trim().slice(0, 120)}`);
		}
	});
	return found;
}

/**
 * The public copy of `source`, the text of an OpenAPI document in YAML, and a list of what was
 * taken out of it.
 */
export function publicSpec(source, rules = {}) {
	const { tags = [], remove = [], values = [], text = [] } = rules;
	const doc = parseDocument(source);
	if (doc.errors.length > 0) {
		throw new Error(`The spec is not valid YAML: ${doc.errors[0].message}`);
	}
	const spec = doc.toJS();
	const removed = [];

	const cuts = [
		...tagEntries(spec, tags).map((path) => [path, `tags > ${spec.tags[path[1]].name}`]),
		...[...tagged(spec, tags), ...remove].map((path) => [path, name(path)]),
	];
	for (const [path, label] of cuts) {
		if (!doc.hasIn(path)) {
			throw new Error(`Nothing is at ${label}`);
		}
		doc.deleteIn(path);
		removed.push(label);
	}

	const stillUsed = inUse(doc.toJS());
	for (const [key, path] of inUse(spec)) {
		if (!stillUsed.has(key) && doc.hasIn(path)) {
			doc.deleteIn(path);
			removed.push(key);
		}
	}

	for (const { at, drop } of values) {
		const list = doc.getIn(at);
		if (!isSeq(list)) {
			throw new Error(`${name(at)} is not a list`);
		}
		for (const value of drop) {
			const index = list.items.findIndex((item) => item.value === value);
			if (index < 0) {
				throw new Error(`${name(at)} does not list ${value}`);
			}
			list.items.splice(index, 1);
			removed.push(`${name(at)} > ${value}`);
		}
	}

	for (const { at, from, to } of text) {
		const node = doc.getIn(at, true);
		if (!isScalar(node) || typeof node.value !== "string") {
			throw new Error(`${name(at)} is not text`);
		}
		const parts = node.value.split(from);
		if (parts.length !== 2) {
			throw new Error(`${name(at)} does not say "${from}" exactly once`);
		}
		node.value = parts.join(to);
		removed.push(`${name(at)}: "${from}"`);
	}

	const result = doc.toString(WRITE);
	const problems = [
		...broken(parse(result)).map((ref) => `${ref} leads nowhere`),
		...leaks(result, rules),
	];
	if (problems.length > 0) {
		throw new Error(`The public copy is not right:\n${problems.join("\n")}`);
	}
	return { text: result, removed };
}
