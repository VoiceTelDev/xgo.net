import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mainCheckout, specOnMaster } from "../tools/sync-spec.mjs";

/**
 * How `npm run sync-spec` finds the API's spec when no path is given. The spec is read from
 * origin/master of the API's repository, never from its working tree, which can sit on an old
 * commit; and that repository is looked for beside this repository's main checkout, because a
 * worktree has no neighbour.
 */

/** Runs git with nothing a machine's own configuration can add: no signature, no hooks. */
function git(where, ...args) {
	return execFileSync(
		"git",
		[
			"-C",
			where,
			"-c",
			"user.name=x",
			"-c",
			"user.email=x@example.com",
			"-c",
			"commit.gpgsign=false",
			"-c",
			`core.hooksPath=${join(tmpdir(), "no-hooks-here")}`,
			...args,
		],
		{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
	);
}

const made = [];

/** A repository laid out like the API's: api/openapi.yaml on master, pushed to an origin. */
function apiRepository({ withOrigin = true } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "xgo-api-"));
	made.push(dir);
	mkdirSync(join(dir, "api"));
	git(dir, "init", "-q", "-b", "master");
	const api = {
		dir,
		write: (text) => writeFileSync(join(dir, "api", "openapi.yaml"), text),
		publish() {
			git(this.dir, "add", ".");
			git(this.dir, "commit", "-q", "-m", "the spec");
			git(this.dir, "push", "-q", "origin", "master");
		},
	};
	if (withOrigin) {
		const origin = `${dir}-origin`;
		made.push(origin);
		execFileSync("git", ["init", "-q", "--bare", "-b", "master", origin], { stdio: "ignore" });
		git(dir, "remote", "add", "origin", origin);
	}
	return api;
}

afterAll(() => {
	for (const dir of made.reverse()) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("the spec on the API's master", () => {
	it("is read from origin/master, and not from a working tree left on an old commit", () => {
		const api = apiRepository();
		api.write("openapi: 3.1.0\ninfo:\n  title: the committed spec\n");
		api.publish();
		// The working tree moves on, or is left behind; what was published stays the spec.
		api.write("openapi: 3.1.0\ninfo:\n  title: a stale working tree\n");

		expect(specOnMaster(api.dir)).toEqual({
			text: "openapi: 3.1.0\ninfo:\n  title: the committed spec\n",
			commit: git(api.dir, "rev-parse", "--short", "origin/master").trim(),
		});
	});

	it("follows origin/master when it moves", () => {
		const api = apiRepository();
		api.write("first\n");
		api.publish();
		api.write("second\n");
		api.publish();

		expect(specOnMaster(api.dir).text).toBe("second\n");
	});

	it("says what to do when the repository has no origin/master", () => {
		const api = apiRepository({ withOrigin: false });
		api.write("openapi: 3.1.0\n");
		git(api.dir, "add", ".");
		git(api.dir, "commit", "-q", "-m", "never pushed");

		expect(() => specOnMaster(api.dir)).toThrow(
			/No origin\/master in .+\. Fetch it there \(git fetch\)/
		);
	});
});

describe("the main checkout", () => {
	it("is the repository itself", () => {
		const repo = apiRepository({ withOrigin: false });

		expect(mainCheckout(repo.dir)).toBe(resolve(repo.dir));
	});

	it("is the repository a worktree was made from, not the worktree", () => {
		const repo = apiRepository({ withOrigin: false });
		repo.write("openapi: 3.1.0\n");
		git(repo.dir, "add", ".");
		git(repo.dir, "commit", "-q", "-m", "the spec");
		const tree = `${repo.dir}-tree`;
		made.push(tree);
		git(repo.dir, "worktree", "add", "-q", "-b", "tree", tree);

		expect(mainCheckout(tree)).toBe(resolve(repo.dir));
	});
});
