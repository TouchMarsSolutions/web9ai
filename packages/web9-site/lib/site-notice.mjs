// The notice on every page since the site moved from web9.ai to web9.tijiai.com (2026-12-25). The hosts of the retired
// domain answer with a redirect (canonical-host.mjs), so nobody ever reads a page there: this line, on the pages they
// land on, is what tells a visitor that the old address is going away. Both names come from canonical-host.mjs, so the
// notice cannot name a host the Worker does not serve. Remove this file, its test and the block in Base.astro once the
// retired domain has been released.
import { CANONICAL_ORIGIN, RETIRED_DOMAIN } from "./canonical-host.mjs";
import { localizeHref } from "./nav.mjs";

const HOST = new URL(CANONICAL_ORIGIN).host;

// A notice is its sentence cut around the host name: Base.astro prints `before`, the host as a link to `href`, then
// `after`, so no string here carries markup. `href` is the home page of the notice's locale on the canonical origin
// (absolute, so the link is right on any host that serves the page). `text` is the whole sentence as it reads.
const notice = (locale, label, before, after) =>
	Object.freeze({ label, before, host: HOST, after, href: `${CANONICAL_ORIGIN}${localizeHref("/", locale)}`, text: `${before}${HOST}${after}` });

const NOTICES = {
	en: notice(
		"en",
		"Site notice",
		"Web9.AI has moved to ",
		`. The ${RETIRED_DOMAIN} domain is being retired and all of its content now lives here, so please update your bookmarks and links.`,
	),
	"zh-CN": notice("zh-CN", "站点公告", "本站已迁到 ", `。${RETIRED_DOMAIN} 这个域名今后不再使用，全部内容都搬到了这里，请更新书签和链接。`),
};

/** The notice of `locale`, else en's: `label` names the landmark; `before`, `host` (linked to `href`) and `after` are the visible line. */
export function siteNotice(locale) {
	return Object.hasOwn(NOTICES, locale) ? NOTICES[locale] : NOTICES.en;
}
