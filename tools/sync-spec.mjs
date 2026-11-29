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
 * What the public copy leaves out: the Verifications group and every mention of it, and the
 * operation that sets an account's spend cap, with the permission only it needs. An account's
 * cap still shows where an account is read, and so does the error a reached cap returns.
 */
export const RULES = {
	tags: ["Verifications"],
	remove: [
		// The two events carry the Webhooks tag, so the tag rule does not reach them.
		["webhooks", "verificationDelivered"],
		["webhooks", "verificationFailed"],
		// The Accounts group stays, so its one hidden operation is named by its path.
		["paths", "/v1/accounts/{account_id}", "patch"],
	],
	values: [
		{
			at: ["components", "schemas", "Permission", "enum"],
			drop: ["verify", "billing:manage"],
		},
		{
			at: ["components", "parameters", "EventTypeHeader", "schema", "enum"],
			drop: ["verification.delivered", "verification.failed"],
		},
		{
			at: ["components", "schemas", "Problem", "properties", "code", "enum"],
			drop: ["product_not_enabled", "opted_out", "message_rejected", "resend_cooldown"],
		},
	],
	text: [
		{
			at: ["info", "description"],
			from: "job, webhook, and verification\nendpoints",
			to: "job, and webhook\nendpoints",
		},
		{
			at: ["components", "schemas", "Permission", "description"],
			from: "lookup, jobs, bulk, and verify use the product",
			to: "lookup, jobs, and bulk use the product",
		},
		{
			at: ["components", "schemas", "EventIdValue", "description"],
			from: ", or for a verification's delivery the outcome",
			to: "",
		},
		{
			at: ["components", "responses", "RateLimited", "description"],
			from: "; or, for a verification code, the number, its area code, the account, or the client network reached its hourly limit (rate_limited), or the number was sent a code a moment ago (resend_cooldown)",
			to: "",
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
