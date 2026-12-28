import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Auth } from "./auth.ts";

// The three pages a user sees while connecting Claude or ChatGPT.
export async function handlePage(request: Request, auth: Auth): Promise<Response | null> {
	const { pathname } = new URL(request.url);
	if (!["/sign-in", "/choose-company", "/consent"].includes(pathname)) return null;
	if (request.method !== "GET") {
		return new Response("Method not allowed", { status: 405, headers: { allow: "GET" } });
	}

	// Better Auth signs the address of these pages, so nobody can change what is being asked.
	const query = await readSignedQuery(request, auth);
	if (!query) {
		return page("Link not valid", "<p>This link has expired or was changed. Go back to your AI app and connect again.</p>", 400);
	}
	if (pathname === "/sign-in") return signInPage();

	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) {
		return page("Please sign in again", "<p>Your sign-in has ended. Go back to your AI app and connect again.</p>", 401);
	}
	const companies = await auth.api.listOrganizations({ headers: request.headers });
	if (pathname === "/choose-company") return companyPage(companies);

	const company = companies.find((c) => c.id === session.session.activeOrganizationId);
	const client = await auth.api.getOAuthClientPublic({
		query: { client_id: query.get("client_id") ?? "" },
		headers: request.headers,
	});
	return consentPage({
		appName: client.client_name ?? "An app without a name",
		clientId: query.get("client_id") ?? "",
		redirectUri: query.get("redirect_uri") ?? "",
		userName: session.user.name,
		companyName: company?.name ?? "",
	});
}

async function readSignedQuery(request: Request, auth: Auth): Promise<URLSearchParams | null> {
	const params = new URL(request.url).searchParams;
	// Keep only the parts Better Auth signed. Anything else was added by someone else.
	const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
	const query = new URLSearchParams([...params].filter(([key]) => signed.has(key)));
	const { secret } = await auth.$context;
	return (await verifyOAuthQueryParams(query.toString(), secret)) ? query : null;
}

function signInPage(): Response {
	return page(
		"Sign in to Stockroom",
		`<p>An AI app wants to connect to your Stockroom account. Sign in to continue.</p>
<button data-path="/sign-in/social" data-body='{"provider":"github"}'>Continue with GitHub</button>`,
	);
}

function companyPage(companies: { id: string; name: string }[]): Response {
	const buttons = companies.map(
		(c) => `<button data-company="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`,
	);
	return page(
		"Choose a company",
		`<p>This connection will only work with the company you choose.</p>${buttons.join("\n")}`,
	);
}

interface ConsentDetails {
	appName: string;
	clientId: string;
	redirectUri: string;
	userName: string;
	companyName: string;
}

function consentPage(details: ConsentDetails): Response {
	// An app picks its own name, so we show the addresses too. Those it can't fake.
	const identity = details.clientId.startsWith("https://")
		? `<dt>Identified by</dt><dd>${escapeHtml(new URL(details.clientId).host)}</dd>`
		: "<dt>Identified by</dt><dd>Nobody. This app registered itself.</dd>";
	return page(
		"Allow this app?",
		`<p>An app calling itself <strong>${escapeHtml(details.appName)}</strong> wants to use Stockroom as you.</p>
<dl>
${identity}
<dt>You will be sent to</dt><dd>${escapeHtml(describeRedirect(details.redirectUri))}</dd>
<dt>Your account</dt><dd>${escapeHtml(details.userName)}</dd>
<dt>Company</dt><dd>${escapeHtml(details.companyName)}</dd>
</dl>
<p>It can use this server's tools as you until you disconnect it. Only allow it if you just started this from an app you trust.</p>
<button data-path="/oauth2/consent" data-body='{"accept":true}'>Allow</button>
<button class="quiet" data-path="/oauth2/consent" data-body='{"accept":false}'>Cancel</button>`,
	);
}

function describeRedirect(address: string): string {
	if (!URL.canParse(address)) return address;
	const url = new URL(address);
	// Desktop apps can use their own kind of address, which has no host to show.
	return url.protocol === "https:" || url.protocol === "http:" ? url.host : address;
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

// Each button sends its request together with the signed part of the page's address, so
// Better Auth knows which connection it belongs to and replies with where to go next.
const SCRIPT = `
const oauth_query = location.search.slice(1);
async function post(path, body) {
	const response = await fetch("/api/auth" + path, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json" },
		body: JSON.stringify(body),
	});
	if (!response.ok) throw new Error("Request failed: " + response.status);
	return response.json();
}
document.addEventListener("click", async (event) => {
	const button = event.target.closest("button");
	if (!button) return;
	const buttons = document.querySelectorAll("button");
	buttons.forEach((b) => { b.disabled = true; });
	try {
		let next;
		if (button.dataset.company) {
			await post("/organization/set-active", { organizationId: button.dataset.company });
			next = await post("/oauth2/continue", { postLogin: true, oauth_query });
		} else {
			next = await post(button.dataset.path, { ...JSON.parse(button.dataset.body), oauth_query });
		}
		location.assign(next.url);
	} catch {
		document.querySelector("#error").textContent = "That didn't work. Go back to your AI app and connect again.";
		buttons.forEach((b) => { b.disabled = false; });
	}
});`;

const STYLE = `
:root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
body { max-width: 26rem; margin: 12vh auto; padding: 0 1.25rem; }
h1 { font-size: 1.5rem; }
dt { font-size: .85rem; opacity: .75; }
dd { margin: 0 0 .75rem; font-weight: 600; overflow-wrap: anywhere; }
button { display: block; width: 100%; margin: .75rem 0; padding: .75rem; font: inherit; font-weight: 600;
	color: #fff; background: #1f5f4a; border: 1px solid #1f5f4a; border-radius: .5rem; cursor: pointer; }
button.quiet { color: inherit; background: transparent; border-color: currentColor; }
button:disabled { opacity: .5; cursor: default; }
button:focus-visible { outline: 3px solid #6bbf9f; outline-offset: 2px; }`;

function page(title: string, body: string, status = 200): Response {
	const nonce = crypto.randomUUID();
	const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
<h1>${title}</h1>
${body}
<p id="error" role="alert"></p>
</main>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
	return new Response(html, {
		status,
		headers: {
			"content-type": "text/html; charset=utf-8",
			"cache-control": "no-store",
			// Only our own script may run, and no other site may show this page in a frame,
			// so nobody can trick a user into clicking Allow.
			"content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
		},
	});
}
