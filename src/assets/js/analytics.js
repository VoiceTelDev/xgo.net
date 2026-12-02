/*
 * xGO site analytics. A page carries this script only when the build was given a Mixpanel
 * project token (src/_data/build.js), so a local build and the checks send nothing.
 *
 * What it sends: a page view for each page, and "API Access Clicked" when a visitor follows a
 * link to the portal's sign-up page. Nothing else: no other clicks, nothing typed into a form,
 * and no recording of the visit. A visitor is a random ID kept in the browser's local storage,
 * with no cookie, and is never tied to a name or an account here.
 *
 * A browser that asks not to be tracked, with Do Not Track or Global Privacy Control, is sent
 * nothing and loads nothing.
 *
 * The library is Mixpanel's own, at the version package.json pins, served from this site
 * (eleventy.config.js), so a page runs no script from anywhere else.
 */
(function () {
	"use strict";

	const tag = document.currentScript;
	const token = tag.getAttribute("data-token");
	const apiHost = tag.getAttribute("data-api-host");
	const signup = tag.getAttribute("data-signup");
	const version = tag.getAttribute("data-version");

	if (
		navigator.doNotTrack === "1" ||
		window.doNotTrack === "1" ||
		navigator.globalPrivacyControl === true
	) {
		return;
	}

	// Where on the page a sign-up link sits.
	function placement(link) {
		if (link.closest(".mobile-menu")) return "menu";
		if (link.closest(".site-header")) return "header";
		if (link.closest(".cta-card")) return "closing card";
		if (link.closest(".hero, .page-hero")) return "hero";
		if (link.closest(".site-footer")) return "footer";
		return "page";
	}

	// Mixpanel's loader takes the library from this address and not from Mixpanel's own.
	window.MIXPANEL_CUSTOM_LIB_URL = "/assets/js/vendor/mixpanel.min.js?v=" + version;
	const loader = document.createElement("script");
	loader.src = "/assets/js/vendor/mixpanel-snippet.min.js?v=" + version;
	loader.addEventListener("load", function () {
		const config = {
			autocapture: false,
			track_pageview: true,
			persistence: "localStorage",
			record_sessions_percent: 0,
			record_heatmap_data: false,
		};
		if (apiHost) config.api_host = apiHost;
		window.mixpanel.init(token, config);
	});
	document.head.appendChild(loader);

	// The visitor leaves the site with this click, so the event is sent at once, by the
	// browser's own send-on-the-way-out, and does not wait in the library's queue.
	document.addEventListener("click", function (event) {
		const link = event.target.closest("a[href]");
		if (!link || link.href.indexOf(signup) !== 0 || !window.mixpanel) return;
		window.mixpanel.track(
			"API Access Clicked",
			{
				placement: placement(link),
				label: link.textContent.trim(),
				page_path: window.location.pathname,
			},
			{ send_immediately: true, transport: "sendBeacon" }
		);
	});
})();
