// The Worker answers on three Custom Domains. https://web9.tijiai.com is canonical (astro.config `site`) since
// 2026-12-25: the web9.ai domain is being retired, and until it is released a request on web9.ai or www.web9.ai is
// sent to the canonical origin, keeping the path and query. So is plain http on any of the three. Any other host
// (workers.dev, local wrangler dev) passes through untouched.
export const CANONICAL_ORIGIN = "https://web9.tijiai.com";
/** The domain the site left. Its hosts only redirect; site-notice.mjs names it in the notice on every page. */
export const RETIRED_DOMAIN = "web9.ai";
const PRODUCTION_HOSTS = new Set(["web9.tijiai.com", RETIRED_DOMAIN, `www.${RETIRED_DOMAIN}`]);

/** The redirect target for a request on a production host that is not the canonical origin, else null. */
export function canonicalRedirect(requestUrl) {
	let url;
	try {
		url = new URL(requestUrl);
	} catch {
		return null; // workerd always hands the Worker a parseable request.url; anything else passes through
	}
	if (!PRODUCTION_HOSTS.has(url.hostname) || url.origin === CANONICAL_ORIGIN) return null;
	return CANONICAL_ORIGIN + url.pathname + url.search;
}

/**
 * The redirect response for `request`, or null. GET and HEAD get 301, which browsers and crawlers expect; any other
 * method gets 308, so an API client that follows it repeats the method and body instead of turning a write into a GET.
 */
export function canonicalResponse(request) {
	const location = canonicalRedirect(request.url);
	if (!location) return null;
	const status = request.method === "GET" || request.method === "HEAD" ? 301 : 308;
	return new Response(null, { status, headers: { Location: location } });
}
