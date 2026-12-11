import { describe, it, expect, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { apiDir, mainCheckout, specAtRelease } from "../tools/sync-spec.mjs";

/**
 * How `npm run sync-spec` finds the API's spec when no path is given. The spec is read at the
 * API's latest release, its highest vX.Y.Z tag as last fetched in that repository: not from the
 * working tree, which can sit on an old commit or hold changes no commit has yet, and not master,
 * which can hold a change no release carries yet. The API's repository is looked for beside the
 * main checkout of the repository running the command, because a worktree has no neighbour.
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
			"tag.gpgsign=false",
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
		read: () => readFileSync(join(dir, "api", "openapi.yaml"), "utf8"),
		commit: (message) => {
			git(api.dir, "add", ".");
			git(api.dir, "commit", "-q", "-m", message);
		},
		/** Puts what was written on master and on the origin. */
		publish() {
			api.commit("the spec");
			git(api.dir, "push", "-q", "origin", "master");
		},
		/**
		 * Makes what was written a release of the API: committed, then tagged vX.Y.Z. The tag is
		 * lightweight, or annotated when asked; the API's releases are of both kinds.
		 */
		release(tag, { annotated = false } = {}) {
			api.commit(`release ${tag}`);
			if (annotated) {
				git(api.dir, "tag", "-a", tag, "-m", tag);
			} else {
				git(api.dir, "tag", tag);
			}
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

describe("the spec at the API's latest release", () => {
	it("is read at the release, from neither a working tree on an old commit nor one with changes", () => {
		const api = apiRepository();
		const before = "the commit before the release\n";
		const released = "openapi: 3.1.0\ninfo:\n  title: the released spec\n";
		api.write(before);
		api.commit("before the release");
		api.write(released);
		api.release("v0.8.2");
		const atRelease = git(api.dir, "rev-parse", "--short", "v0.8.2^{commit}").trim();

		// The working tree is left on the commit before the release, master still at it.
		git(api.dir, "checkout", "-q", "--detach", "HEAD~1");
		expect(api.read()).toBe(before);
		expect(specAtRelease(api.dir)).toEqual({
			text: released,
			tag: "v0.8.2",
			commit: atRelease,
		});

		// And then holds changes that no commit has yet.
		api.write("openapi: 3.1.0\ninfo:\n  title: a work in progress\n");
		expect(specAtRelease(api.dir)).toEqual({
			text: released,
			tag: "v0.8.2",
			commit: atRelease,
		});
	});

	it("stays at the release when master moves past it", () => {
		const api = apiRepository();
		api.write("the release\n");
		api.release("v0.8.2");
		// Merged, and so on master, but in no release yet.
		api.write("merged, not released\n");
		api.publish();

		const release = specAtRelease(api.dir);
		expect(release).toMatchObject({ text: "the release\n", tag: "v0.8.2" });
		// The commit named is the release's, not the tip master has moved to.
		expect(release.commit).toBe(git(api.dir, "rev-parse", "--short", "v0.8.2^{commit}").trim());
		expect(release.commit).not.toBe(git(api.dir, "rev-parse", "--short", "HEAD").trim());
	});

	it("follows the release when the next one is tagged", () => {
		const api = apiRepository();
		api.write("first\n");
		api.release("v0.8.2");
		api.write("second\n");
		api.release("v0.8.3");

		expect(specAtRelease(api.dir)).toMatchObject({ text: "second\n", tag: "v0.8.3" });
	});

	it("takes the highest release by its numbers, whoever was tagged last", () => {
		const api = apiRepository();
		api.write("ten\n");
		api.release("v0.10.0");
		// Tagged after it, and v0.9.0 sorts after v0.10.0 as text; neither makes it newer.
		api.write("nine\n");
		api.release("v0.9.0");

		expect(specAtRelease(api.dir)).toMatchObject({ text: "ten\n", tag: "v0.10.0" });
	});

	it("ranks the major above the minor and the patch", () => {
		const api = apiRepository();
		api.write("one\n");
		api.release("v1.0.0");
		// Tagged after it, and higher in the minor and the patch; neither outranks the major.
		api.write("nine\n");
		api.release("v0.9.9");

		expect(specAtRelease(api.dir)).toMatchObject({ text: "one\n", tag: "v1.0.0" });
	});

	it("ranks the minor above the patch", () => {
		const api = apiRepository();
		api.write("lower minor, higher patch\n");
		api.release("v0.8.5");
		api.write("higher minor, lower patch\n");
		api.release("v0.9.0");

		expect(specAtRelease(api.dir)).toMatchObject({
			text: "higher minor, lower patch\n",
			tag: "v0.9.0",
		});
	});

	it("names the commit an annotated tag points at, not the tag object", () => {
		const api = apiRepository();
		api.write("the release\n");
		api.release("v0.8.2", { annotated: true });
		const commit = git(api.dir, "rev-parse", "--short", "v0.8.2^{commit}").trim();
		// An annotated tag is an object of its own, between the name and the commit.
		expect(git(api.dir, "rev-parse", "--short", "v0.8.2").trim()).not.toBe(commit);

		expect(specAtRelease(api.dir)).toEqual({ text: "the release\n", tag: "v0.8.2", commit });
	});

	it("passes over tags that are not releases", () => {
		const api = apiRepository();
		api.write("the release\n");
		api.release("v0.8.2");
		api.write("a pre-release\n");
		api.commit("a pre-release");
		for (const tag of ["v0.9.0-rc.1", "v1", "v-next"]) {
			git(api.dir, "tag", tag);
		}

		expect(specAtRelease(api.dir)).toMatchObject({ text: "the release\n", tag: "v0.8.2" });
	});

	it("knows a release only once its tag is fetched", () => {
		const api = apiRepository();
		api.write("the release\n");
		api.release("v0.8.2");
		git(api.dir, "push", "-q", "origin", "master", "v0.8.2");
		// The origin has the release and this checkout does not, as before a fetch.
		git(api.dir, "tag", "-d", "v0.8.2");

		expect(() => specAtRelease(api.dir)).toThrow(/No release tag \(vX\.Y\.Z\) in .+\./);

		git(api.dir, "fetch", "-q", "--tags", "origin");
		expect(specAtRelease(api.dir)).toMatchObject({ text: "the release\n", tag: "v0.8.2" });
	});

	it("says what to do when the repository has no release", () => {
		const api = apiRepository();
		api.write("openapi: 3.1.0\n");
		api.commit("never released");
		git(api.dir, "tag", "v0.9.0-rc.1");

		expect(() => specAtRelease(api.dir)).toThrow(
			/No release tag \(vX\.Y\.Z\) in .+\. Fetch its tags there \(git fetch --tags\)/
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
		repo.commit("the spec");
		const tree = `${repo.dir}-tree`;
		made.push(tree);
		git(repo.dir, "worktree", "add", "-q", "-b", "tree", tree);

		expect(mainCheckout(tree)).toBe(resolve(repo.dir));
	});

	it("is where the API's repository is looked for, so a worktree finds it too", () => {
		const repo = apiRepository({ withOrigin: false });
		repo.write("openapi: 3.1.0\n");
		repo.commit("the spec");
		// A worktree need not sit where its own neighbour would be the API's repository.
		const elsewhere = mkdtempSync(join(tmpdir(), "xgo-worktrees-"));
		made.push(elsewhere);
		const tree = join(elsewhere, "site");
		git(repo.dir, "worktree", "add", "-q", "-b", "tree", tree);

		// Beside the repository the worktree was made from, not beside the worktree.
		expect(apiDir(tree)).toBe(resolve(repo.dir, "../api.xgo.net"));
		expect(apiDir(tree)).not.toBe(resolve(tree, "../api.xgo.net"));
		expect(apiDir(repo.dir)).toBe(resolve(repo.dir, "../api.xgo.net"));
	});
});
