import { graphVersion } from "@/lib/instagram/oauth";
import { productFromCaption } from "@/lib/products/page-extract";
import { instagramPost } from "@/lib/instagram/shared-media";

export type InstagramPost = {
	id: string;
	caption: string | null;
	imageUrl: string | null;
	permalink: string | null;
	mediaType: string;
	images?: { id: string; url: string }[];
};

export type InstagramProductCandidate = {
	externalId: string;
	name: string;
	description: string | null;
	price: number;
	currency: string;
	imageUrl: string | null;
	permalink: string | null;
};

export type InstagramScanFrame = {
	id: string;
	imageUrl: string | null;
	preview: string;
	found: { name: string; price: number; currency: string } | null;
};

const FIELD_SETS = [
	"id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}",
	"id,caption,media_type,media_url,permalink",
];
const PAGE_LIMIT = 25;
const MAX_PAGES = 4;
const MAX_POSTS = 100;

export function postsFromMediaPage(payload: unknown): { posts: InstagramPost[]; next: string | null } {
	if (!payload || typeof payload !== "object") return { posts: [], next: null };
	const body = payload as { data?: unknown; paging?: { next?: unknown } };
	const next = typeof body.paging?.next === "string" && safeGraphUrl(body.paging.next) ? body.paging.next : null;
	if (!Array.isArray(body.data)) return { posts: [], next };
	const posts: InstagramPost[] = [];
	for (const item of body.data) {
		if (!item || typeof item !== "object") continue;
		const row = item as Record<string, unknown>;
		const id = typeof row.id === "string" ? row.id : "";
		if (!/^[0-9]{5,40}$/.test(id)) continue;
		const mediaType = typeof row.media_type === "string" ? row.media_type : "";
		posts.push({
			id,
			caption: typeof row.caption === "string" ? row.caption.slice(0, 8000) : null,
			imageUrl: pickImage(row, mediaType),
			permalink: typeof row.permalink === "string" ? row.permalink.slice(0, 500) : null,
			mediaType,
			...(mediaType === "CAROUSEL_ALBUM" && row.children && typeof row.children === "object"
				? { images: carouselImages(row.children) } : {}),
		});
	}
	return { posts, next };
}

export function scanFramesFromPosts(posts: InstagramPost[]): InstagramScanFrame[] {
	return posts.map((post) => {
		const product = productsFromPosts([post])[0] ?? null;
		return {
			id: post.id,
			imageUrl: product?.imageUrl || safeImage(post.imageUrl),
			preview: captionPreview(post.caption),
			found: product
				? { name: product.name, price: product.price, currency: product.currency }
				: null,
		};
	});
}

export function productsFromPosts(posts: InstagramPost[]): InstagramProductCandidate[] {
	const products: InstagramProductCandidate[] = [];
	for (const post of posts) {
		const draft = productFromCaption(post.caption, post.imageUrl);
		if (!draft?.name || draft.price == null) continue;
		products.push({
			externalId: `ig:${post.id}`,
			name: draft.name,
			description: draft.description,
			price: draft.price,
			currency: draft.currency || "ALL",
			imageUrl: draft.imageUrl,
			permalink: instagramPermalink(post.permalink),
		});
	}
	return products;
}

export async function fetchInstagramMedia(
	token: string,
	fetchImpl: typeof fetch = fetch,
): Promise<{ posts: InstagramPost[]; truncated: boolean } | { error: string }> {
	const clean = token.trim();
	if (!clean) return { error: "Lidhja e Instagram nuk lexohet. Lidhe përsëri llogarinë." };

	const posts: InstagramPost[] = [];
	let fieldIndex = 0;
	let next: string | null = mediaUrl(FIELD_SETS[0], clean);
	let pages = 0;

	while (next && pages < MAX_PAGES && posts.length < MAX_POSTS) {
		const target = safeGraphUrl(next);
		if (!target) break;
		const result = await readJson(fetchImpl, target);
		if ("error" in result) {
			if (pages === 0 && posts.length === 0 && result.retry && fieldIndex === 0) {
				fieldIndex = 1;
				next = mediaUrl(FIELD_SETS[1], clean);
				continue;
			}
			if (!posts.length) return { error: result.error };
			break;
		}
		pages += 1;
		posts.push(...result.posts);
		next = result.next;
	}

	const truncated = posts.length > MAX_POSTS || Boolean(next);
	return { posts: posts.slice(0, MAX_POSTS), truncated };
}

/**
 * The business's own recent posts behind these shared links (compared by shortcode): their media id and caption.
 * Reads at most `maxPages` of the newest posts and stops once every link is found; a failure finds nothing.
 */
export async function findOwnInstagramPosts(
	token: string,
	permalinks: string[],
	{ maxPages = 2, timeoutMs = 3000, fetchImpl = fetch }: { maxPages?: number; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<Map<string, { id: string; caption: string | null }>> {
	const found = new Map<string, { id: string; caption: string | null }>();
	const wanted = new Set(permalinks.flatMap((link) => instagramPost(link)?.permalink ?? []));
	const clean = token.trim();
	if (!clean || !wanted.size) return found;
	let next: string | null = mediaUrl("id,caption,permalink", clean);
	for (let page = 0; next && page < maxPages && found.size < wanted.size; page += 1) {
		const target = safeGraphUrl(next);
		if (!target) break;
		const result = await readJson(fetchImpl, target, timeoutMs);
		if ("error" in result) break;
		for (const post of result.posts) {
			const link = instagramPost(post.permalink)?.permalink;
			if (link && wanted.has(link)) found.set(link, { id: post.id, caption: post.caption });
		}
		next = result.next;
	}
	return found;
}

function carouselImages(raw: unknown): { id: string; url: string }[] {
	const rows = (raw as { data?: unknown }).data;
	if (!Array.isArray(rows)) return [];
	return rows.slice(0, 10).flatMap((item) => {
		if (!item || typeof item !== "object") return [];
		const row = item as Record<string, unknown>;
		const url = safeImage(pickImage(row, String(row.media_type ?? "")));
		return typeof row.id === "string" && /^[0-9]{5,40}$/.test(row.id) && url
			? [{ id: row.id, url }] : [];
	});
}

function mediaUrl(fields: string, token: string): string {
	const params = new URLSearchParams({
		fields,
		limit: String(PAGE_LIMIT),
		access_token: token,
	});
	return `https://graph.instagram.com/${graphVersion()}/me/media?${params}`;
}

function safeGraphUrl(value: string): URL | null {
	try {
		const url = new URL(value);
		if (url.protocol !== "https:" || url.hostname !== "graph.instagram.com") return null;
		if (url.username || url.password) return null;
		return url;
	} catch {
		return null;
	}
}

async function readJson(
	fetchImpl: typeof fetch,
	url: URL,
	timeoutMs = 6000,
): Promise<{ posts: InstagramPost[]; next: string | null } | { error: string; retry?: boolean }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchImpl(url, {
			signal: controller.signal,
			cache: "no-store",
			headers: { accept: "application/json" },
		});
		const body: unknown = await response.json().catch(() => null);
		if (!response.ok) {
			const code = errorCode(body);
			return { error: mediaError(code), retry: code === 100 };
		}
		return postsFromMediaPage(body);
	} catch {
		return { error: "Instagram nuk u përgjigj. Provo përsëri." };
	} finally {
		clearTimeout(timer);
	}
}

function errorCode(body: unknown): number | null {
	if (!body || typeof body !== "object" || !("error" in body)) return null;
	const code = (body as { error?: { code?: unknown } }).error?.code;
	return typeof code === "number" ? code : null;
}

function mediaError(code: number | null): string {
	if (code === 190) return "Lidhja e Instagram ka skaduar. Lidhe përsëri llogarinë.";
	if (code === 10 || code === 200) {
		return "Instagram nuk lejoi leximin e postimeve. Lidhe përsëri llogarinë.";
	}
	return "Postimet nuk u lexuan. Provo përsëri.";
}

function pickImage(row: Record<string, unknown>, mediaType: string): string | null {
	const media = typeof row.media_url === "string" ? row.media_url : "";
	const thumb = typeof row.thumbnail_url === "string" ? row.thumbnail_url : "";
	if (mediaType === "VIDEO") return thumb || null;
	if (media && !/\.(mp4|mov|m4v)(\?|$)/i.test(media)) return media;
	return thumb || null;
}

function captionPreview(caption: string | null): string {
	const line =
		(caption ?? "")
			.replace(/#[\p{L}\p{N}_]+/gu, " ")
			.split("\n")
			.map((part) => part.replace(/\s+/g, " ").trim())
			.find((part) => part.length >= 2) ?? "";
	if (line.length <= 90) return line;
	return `${line.slice(0, 89).trimEnd()}…`;
}

function safeImage(value: string | null): string | null {
	if (!value) return null;
	try {
		const url = new URL(value);
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		if (url.username || url.password) return null;
		return url.toString();
	} catch {
		return null;
	}
}

function instagramPermalink(value: string | null): string | null {
	if (!value) return null;
	try {
		const url = new URL(value);
		if (url.protocol !== "https:") return null;
		if (url.hostname !== "www.instagram.com" && url.hostname !== "instagram.com") return null;
		return url.toString();
	} catch {
		return null;
	}
}

/** One of the business's own media read by id: a story a customer replied to, or an ad shown in stories. */
export type OwnMedia = { productType: "STORY" | "AD" | "FEED" | "REELS" | "OTHER"; mediaType: string; caption: string | null; imageUrl: string | null;
	/** The post's public instagram.com link, when Meta gives one (stories have none). */
	permalink?: string | null };

/**
 * The business's own media by id, with the business's own token: what Meta lets that account read (an id of another
 * account, or one Meta no longer serves, reads as null). Read only, one request, with a timeout; never retried.
 */
export async function readOwnMedia(
	token: string,
	mediaId: string,
	{ timeoutMs = 3000, fetchImpl = fetch }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ media: OwnMedia } | { failed: "not_readable" | "unavailable" }> {
	const clean = token.trim();
	if (!clean || !/^[0-9]{5,40}$/.test(mediaId)) return { failed: "not_readable" };
	const url = new URL(`https://graph.instagram.com/${graphVersion()}/${mediaId}`);
	url.searchParams.set("fields", "id,media_type,media_product_type,caption,media_url,thumbnail_url,permalink");
	url.searchParams.set("access_token", clean);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchImpl(url, { signal: controller.signal, cache: "no-store", headers: { accept: "application/json" } });
		const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
		// Meta answers 400 for an id this account cannot read (code 100): not readable, not an outage.
		if (!response.ok || !body || body.id !== mediaId) return { failed: response.status >= 500 ? "unavailable" : "not_readable" };
		const mediaType = typeof body.media_type === "string" ? body.media_type : "";
		const product = typeof body.media_product_type === "string" ? body.media_product_type : "";
		const caption = typeof body.caption === "string" && body.caption.trim() ? body.caption.trim().slice(0, 2200) : null;
		return { media: {
			productType: product === "STORY" || product === "AD" || product === "FEED" || product === "REELS" ? product : "OTHER",
			mediaType, caption, imageUrl: safeImage(pickImage(body, mediaType)),
			permalink: instagramPost(body.permalink)?.permalink ?? null,
		} };
	} catch {
		return { failed: "unavailable" };
	} finally {
		clearTimeout(timer);
	}
}
