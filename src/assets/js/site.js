/*
 * xGO site behaviour: mobile menu, homepage lookup demo, and form submission.
 *
 * Forms post JSON to the endpoint in `data-endpoint`, the portal's /contact (src/_data/build.js),
 * once the Turnstile widget in the form has given a token. A refusal shows the endpoint's own
 * words. A form with no endpoint shows a "not connected" message instead of pretending to send.
 */
(function () {
	"use strict";

	// Mobile menu
	const toggle = document.querySelector("[data-menu-toggle]");
	const menu = document.getElementById("mobile-menu");

	function setMenu(open) {
		menu.hidden = !open;
		toggle.setAttribute("aria-expanded", open ? "true" : "false");
		toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
	}

	if (toggle && menu) {
		toggle.addEventListener("click", function () {
			setMenu(toggle.getAttribute("aria-expanded") !== "true");
		});
		document.addEventListener("keydown", function (event) {
			if (event.key === "Escape" && !menu.hidden) {
				setMenu(false);
				toggle.focus();
			}
		});
		const wide = window.matchMedia("(min-width: 961px)");
		wide.addEventListener("change", function (event) {
			if (event.matches) setMenu(false);
		});
	}

	// Homepage lookup demo. The rows as the page renders them are Phone Enrichment's answer, whose
	// values sit in groups (callerName.value). The single lookups answer flat (callerName), so each
	// of their tabs names its own members in `rows`, by row. A carrier answer has no routing, so
	// its last row is the number's state or province.
	const demo = document.querySelector("[data-demo]");
	if (demo) {
		const products = {
			enrich: {
				name: "Phone Enrichment",
				on: [0, 1, 2, 3],
				note: "caller name, carrier, and routing intelligence in one lookup",
			},
			cnam: {
				name: "Caller Name Lookup",
				on: [0],
				note: "the available caller ID name",
				rows: { 0: { key: "callerName" } },
			},
			carrier: {
				name: "Carrier Lookup",
				on: [1, 3],
				note: "the carrier's identifier and the number's state or province",
				rows: {
					1: { key: "ocn" },
					3: { name: "State or province", key: "region", value: "NY" },
				},
			},
			lrn: {
				name: "LRN Lookup",
				on: [2, 3],
				note: "the Location Routing Number and routing attributes",
				rows: { 2: { key: "lrn" }, 3: { key: "region · lata" } },
			},
		};
		const tabs = demo.querySelectorAll("[data-tab]");
		const rows = demo.querySelectorAll("[data-field]");
		const nameEl = demo.querySelector("[data-product-name]");
		const noteEl = demo.querySelector("[data-product-note]");
		const countEl = demo.querySelector("[data-field-count]");
		const parts = ["name", "key", "value"];
		// Each row's name, member and value as rendered, for the tabs that do not name their own.
		const rendered = Array.from(rows, function (row) {
			return parts.map(function (part) {
				const el = row.querySelector(".trace__" + part);
				return { el: el, text: el.textContent };
			});
		});

		function select(id) {
			const product = products[id];
			if (!product) return;
			tabs.forEach(function (tab) {
				tab.setAttribute(
					"aria-pressed",
					tab.getAttribute("data-tab") === id ? "true" : "false"
				);
			});
			rows.forEach(function (row, i) {
				const field = Number(row.getAttribute("data-field"));
				row.classList.toggle("is-off", product.on.indexOf(field) === -1);
				const own = (product.rows && product.rows[field]) || {};
				rendered[i].forEach(function (shown, p) {
					shown.el.textContent = own[parts[p]] || shown.text;
				});
			});
			nameEl.textContent = product.name;
			noteEl.textContent = product.note;
			countEl.textContent =
				product.on.length + (product.on.length === 1 ? " field" : " fields");
		}

		tabs.forEach(function (tab) {
			tab.addEventListener("click", function () {
				select(tab.getAttribute("data-tab"));
			});
		});
	}

	// Forms
	const failed = "Something went wrong sending your message. Please try again in a moment.";

	// Cloudflare's Turnstile script puts each widget's token in its form as
	// cf-turnstile-response. A token is good for one send, so the widget is reset after each.
	function resetCheck(form) {
		const widget = form.querySelector(".cf-turnstile");
		if (widget && window.turnstile) window.turnstile.reset(widget);
	}

	document.querySelectorAll("form[data-form]").forEach(function (form) {
		const box = form.closest("[data-form-box]");
		const sent = box.querySelector("[data-sent-view]");
		const error = form.querySelector("[data-form-error]");
		const submit = form.querySelector('button[type="submit"]');
		const endpoint = form.getAttribute("data-endpoint");

		function showError(message) {
			error.textContent = message;
			error.hidden = false;
			error.focus();
		}

		form.addEventListener("submit", function (event) {
			event.preventDefault();
			error.hidden = true;
			if (!form.reportValidity()) return;
			if (!endpoint) {
				showError(
					"This form isn't connected to a mailbox yet. Please check back shortly or reach us through another channel."
				);
				return;
			}
			const token = form.querySelector('[name="cf-turnstile-response"]');
			if (form.querySelector(".cf-turnstile") && !(token && token.value)) {
				showError(
					"Wait a moment for the check above the button to finish, then send again."
				);
				return;
			}
			const payload = {};
			new FormData(form).forEach(function (value, key) {
				payload[key] = value;
			});
			payload.page = window.location.pathname;
			submit.disabled = true;
			fetch(endpoint, {
				method: "POST",
				headers: { "Content-Type": "application/json", Accept: "application/json" },
				body: JSON.stringify(payload),
			})
				.then(function (response) {
					if (response.ok) return "";
					// A refusal says what to change, or when to try again.
					return response.json().then(
						function (body) {
							return (body && typeof body.error === "string" && body.error) || failed;
						},
						function () {
							return failed;
						}
					);
				})
				.then(function (problem) {
					resetCheck(form);
					if (problem) {
						showError(problem);
						return;
					}
					form.hidden = true;
					sent.hidden = false;
					// The confirmation is itself what takes focus, so it is read out.
					sent.focus();
				})
				.catch(function () {
					resetCheck(form);
					showError(failed);
				})
				.finally(function () {
					submit.disabled = false;
				});
		});

		box.querySelectorAll("[data-action='reset']").forEach(function (button) {
			button.addEventListener("click", function () {
				form.reset();
				sent.hidden = true;
				form.hidden = false;
				const first = form.querySelector("input, select, textarea");
				if (first) first.focus();
			});
		});
	});
})();
