/**
 * Makes src/developers/openapi.yaml, the public copy of the API's OpenAPI spec, from the spec in
 * the API's own repository:
 *
 *   npm run sync-spec                           reads origin/master of ../api.xgo.net
 *   npm run sync-spec -- path/to/openapi.yaml   reads another copy
 *
 * The default is the spec as it is on that repository's master, as last fetched, and not the
 * file in its working tree. A working tree can sit on an old commit while origin/master is
 * current, and a spec read from it would publish the old shapes again. The command says which
 * commit it took; `git fetch` in that repository brings the newest.
 *
 * RULES says what the public copy leaves out; tools/public-spec.mjs explains each kind of rule.
 * To publish something that is left out, remove its rules and run this again.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { publicSpec } from "./public-spec.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * This repository's main checkout: this directory, or the one a worktree was made from. The
 * API's repository sits beside that one, and is not beside a worktree.
 */
export function mainCheckout(root = ROOT) {
	const common = execFileSync("git", ["-C", root, "rev-parse", "--git-common-dir"], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "ignore"],
	});
	return resolve(root, common.trim(), "..");
}

/** The API's repository, beside the main checkout. Asked for only when the spec is read from it. */
const apiDir = () => resolve(mainCheckout(), "../api.xgo.net");
/** Where the spec is read in it: its master as last fetched, never the working tree. */
const ON_MASTER = "origin/master:api/openapi.yaml";
const TARGET = resolve(ROOT, "src/developers/openapi.yaml");

/**
 * The spec as it is on the API's master, and the commit it came from. Fails with what to do
 * when that repository has no origin/master, as before its first fetch.
 */
export function specOnMaster(dir = apiDir()) {
	// Only git's own output is kept; its complaints are replaced by the message below.
	const git = (...args) =>
		execFileSync("git", ["-C", dir, ...args], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
	let commit;
	try {
		commit = git("rev-parse", "--short", "origin/master").trim();
	} catch {
		throw new Error(
			`No origin/master in ${dir}. Fetch it there (git fetch) and run this again, or pass the path of api/openapi.yaml after --.`
		);
	}
	return { text: git("show", ON_MASTER), commit };
}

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
	let spec, from;
	if (process.argv[2]) {
		from = resolve(process.argv[2]);
		spec = readFileSync(from, "utf8");
	} else {
		const onMaster = specOnMaster();
		spec = onMaster.text;
		from = `${apiDir()}, origin/master at ${onMaster.commit} (fetch there for the newest)`;
	}
	const { text, removed } = publicSpec(spec, RULES);
	writeFileSync(TARGET, text);
	console.log(`Wrote ${TARGET}\nfrom  ${from}`);
	console.log(
		removed.length > 0
			? `Left out:\n${removed.map((item) => `  ${item}`).join("\n")}`
			: "Nothing was left out."
	);
}
