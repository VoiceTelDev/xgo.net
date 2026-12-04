/**
 * Makes src/developers/openapi.yaml, the public copy of the API's OpenAPI spec, from the spec in
 * the API's own repository:
 *
 *   npm run sync-spec                           reads ../api.xgo.net/api/openapi.yaml
 *   npm run sync-spec -- path/to/openapi.yaml   reads another copy
 *
 * RULES says what the public copy leaves out; tools/public-spec.mjs explains each kind of rule.
 * To publish something that is left out, remove its rules and run this again.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { publicSpec } from "./public-spec.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = resolve(ROOT, "../api.xgo.net/api/openapi.yaml");
const TARGET = resolve(ROOT, "src/developers/openapi.yaml");

/**
 * What the public copy leaves out: the operation that sets an account's spend cap, and the
 * permission only it needs. An account's cap still shows where an account is read, and so does
 * the error a reached cap returns. The source no longer carries a verification surface; absent
 * below keeps it that way without naming rules for nodes the source no longer has.
 */
export const RULES = {
	remove: [
		// The Accounts group stays, so its one hidden operation is named by its path.
		["paths", "/v1/accounts/{account_id}", "patch"],
	],
	values: [
		{
			at: ["components", "schemas", "Permission", "enum"],
			drop: ["billing:manage"],
		},
	],
	absent: [
		// The group, in prose and in event names. verification_required is another matter (an
		// account's own mobile number) and does not match.
		/\bverifications?\b/i,
		// The permission, where it stands as a value and not as a word in a sentence.
		/(?:^|[\s[,'"])verify(?:[\],'"]|$)/,
		// The error codes only its operations return.
		/\b(?:product_not_enabled|opted_out|message_rejected|resend_cooldown)\b/,
		// The operation that sets a spend cap, its request, and its permission.
		/\bupdateAccount/i,
		/billing:manage/,
	],
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const source = process.argv[2] ? resolve(process.argv[2]) : SOURCE;
	const { text, removed } = publicSpec(readFileSync(source, "utf8"), RULES);
	writeFileSync(TARGET, text);
	console.log(`Wrote ${TARGET}\nfrom  ${source}`);
	console.log(
		removed.length > 0
			? `Left out:\n${removed.map((item) => `  ${item}`).join("\n")}`
			: "Nothing was left out."
	);
}
