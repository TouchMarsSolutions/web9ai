// The notice on every page since the site moved from web9.ai to web9.tijiai.com (2026-12-25). The hosts of the retired
// domain answer with a redirect (canonical-host.mjs), so nobody ever reads a page there: this line, on the pages they
// land on, is what tells a visitor that the old address is going away. Both names come from canonical-host.mjs, so the
// notice cannot name a host the Worker does not serve. Remove this file, its test and the block in Base.astro once the
// retired domain has been released.
import { CANONICAL_ORIGIN, RETIRED_DOMAIN } from "./canonical-host.mjs";

const HOST = new URL(CANONICAL_ORIGIN).host;

const NOTICES = {
	en: {
		label: "Site notice",
		text: `Web9.AI has moved to ${HOST}. The ${RETIRED_DOMAIN} domain is being retired and all of its content now lives here, so please update your bookmarks and links.`,
	},
	"zh-CN": {
		label: "站点公告",
		text: `本站已迁到 ${HOST}。${RETIRED_DOMAIN} 这个域名今后不再使用，全部内容都搬到了这里，请更新书签和链接。`,
	},
};

/** The notice of `locale`, else en's: `label` names the landmark, `text` is the visible line. */
export function siteNotice(locale) {
	return Object.hasOwn(NOTICES, locale) ? NOTICES[locale] : NOTICES.en;
}
