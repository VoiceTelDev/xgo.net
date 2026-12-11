/**
 * Makes src/developers/openapi.yaml, the public copy of the API's OpenAPI spec, from the spec in
 * the API's own repository:
 *
 *   npm run sync-spec                           reads the latest release of ../api.xgo.net
 *   npm run sync-spec -- path/to/openapi.yaml   reads another copy
 *
 * The default is the spec as it is at that repository's latest release: its newest vX.Y.Z tag, as
 * last fetched there. It is not the file in the working tree, which can sit on an old commit or
 * hold changes no commit has yet, and not master, which can hold a change that no release carries
 * yet: a spec read from either can differ from the calls the service answers with. The
 * reference's Version is then the one the released document declares, which the Deploy gate holds
 * to the release's own major and minor (the API's docs/RUNBOOK.md, Numbering a release). The
 * command says which tag and commit it took; `git fetch --tags` in that repository brings the
 * newest.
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

/**
 * The API's repository, beside the main checkout of the one given: this repository, or the one a
 * worktree was made from. Asked for only when the spec is read from it.
 */
export function apiDir(root = ROOT) {
	return resolve(mainCheckout(root), "../api.xgo.net");
}
/**
 * A release of the API: a vX.Y.Z tag, the only kind its Deploy workflow takes. The newest is
 * chosen by comparing the three numbers as numbers, so v0.10.0 is newer than v0.9.0.
 */
const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;
const TARGET = resolve(ROOT, "src/developers/openapi.yaml");

// Only git's own output is kept; a complaint is replaced where the message below says more.
const gitIn =
	(dir) =>
	(...args) =>
		execFileSync("git", ["-C", dir, ...args], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});

/** Where one [major, minor, patch] stands next to another: negative, zero or positive. */
const byNumbers = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * The newest release tag in a repository. Any other tag is passed over, a pre-release
 * (v0.9.0-rc.1) and a marker (v1) among them. Undefined when the repository has no release.
 */
export function latestReleaseTag(dir = apiDir()) {
	let newest;
	for (const tag of gitIn(dir)("tag", "--list", "v*").split("\n")) {
		const numbers = RELEASE.exec(tag)?.slice(1).map(Number);
		if (numbers && (!newest || byNumbers(numbers, newest.numbers) > 0))
			newest = { tag, numbers };
	}
	return newest?.tag;
}

/**
 * The spec as it is at the API's latest release, with the tag and the commit it came from. Fails
 * with what to do when that repository has no release, as before its tags are fetched.
 */
export function specAtRelease(dir = apiDir()) {
	const tag = latestReleaseTag(dir);
	if (!tag) {
		throw new Error(
			`No release tag (vX.Y.Z) in ${dir}. Fetch its tags there (git fetch --tags) and run this again, or pass the path of api/openapi.yaml after --.`
		);
	}
	const git = gitIn(dir);
	return {
		text: git("show", `${tag}:api/openapi.yaml`),
		tag,
		commit: git("rev-parse", "--short", `${tag}^{commit}`).trim(),
	};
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
		const onRelease = specAtRelease();
		spec = onRelease.text;
		from = `${apiDir()}, release ${onRelease.tag} at ${onRelease.commit} (fetch --tags there for the newest)`;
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
