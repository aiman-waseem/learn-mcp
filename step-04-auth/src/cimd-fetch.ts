// Downloads the documents in which AI apps describe themselves (CIMD).
// Better Auth's own downloader needs Node.js: it checks the network address behind a
// name before connecting. A Worker can't do that, so we only contact hosts we know.
const ALLOWED_HOSTS = new Set(["claude.ai", "chatgpt.com"]);
const TIMEOUT_MS = 5_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export function isAllowedMetadataUrl(address: string): boolean {
	if (!URL.canParse(address)) return false;
	const url = new URL(address);
	return url.protocol === "https:" && url.port === "" && ALLOWED_HOSTS.has(url.hostname);
}

export async function fetchClientMetadata(
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<Response> {
	const address = input instanceof Request ? input.url : String(input);
	// Checked here too, because a document can name a second address, for its keys.
	if (!isAllowedMetadataUrl(address)) {
		throw new TypeError("This address is not on the list of allowed app hosts.");
	}

	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const response = await fetch(address, {
		method: "GET",
		headers: init?.headers,
		// "manual" hands a redirect back to us instead of following it to another host.
		redirect: "manual",
		signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
	});
	// 304 (Not Modified) is not a redirect: it means "the copy you have is still good".
	if (REDIRECTS.has(response.status)) {
		await response.body?.cancel();
		throw new TypeError("The app's document tried to redirect, which is not allowed.");
	}
	return response;
}
