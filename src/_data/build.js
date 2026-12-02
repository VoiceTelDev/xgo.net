import { execSync } from "node:child_process";

function commit() {
	try {
		return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
			.toString()
			.trim();
	} catch {
		return String(Date.now());
	}
}

/**
 * Build-time data. Exported as a function so each Eleventy build re-reads the environment.
 *
 * XGO_STAGING=1 builds the site in staging mode: the coming-soon page stays at `/`, the real
 * homepage moves to `/new/`, every page carries a noindex meta tag, robots.txt disallows crawling,
 * and no sitemap is written. Remove the variable from the deploy workflow to launch.
 *
 * XGO_PORTAL_URL is where the customer portal is, for a build that should lead to a copy of it
 * other than the live one, such as one running on the same machine. Unset, the sign-up and
 * sign-in links lead to the live portal.
 *
 * XGO_MIXPANEL_TOKEN is the Mixpanel project the pages send their analytics to. Unset, the pages
 * load no analytics at all, which is how a local build and the checks run. The token is given to
 * every visitor's browser, so it is not a secret, but it is kept out of the repository so that a
 * copy of the site built elsewhere reports nowhere. XGO_MIXPANEL_API_HOST is where the events go
 * for a project Mixpanel holds outside the United States; unset, they go to Mixpanel's own
 * address.
 */
export default function () {
	const staging = process.env.XGO_STAGING === "1";
	const portal = (process.env.XGO_PORTAL_URL || "https://portal.xgo.net").replace(/\/+$/, "");
	const token = (process.env.XGO_MIXPANEL_TOKEN || "").trim();
	const apiHost = (process.env.XGO_MIXPANEL_API_HOST || "").trim().replace(/\/+$/, "");
	return {
		version: commit(),
		year: new Date().getFullYear(),
		staging,
		home: staging ? "/new/" : "/",
		portal,
		signup: `${portal}/signup`,
		signin: `${portal}/login`,
		analytics: token ? { token, apiHost } : null,
	};
}
