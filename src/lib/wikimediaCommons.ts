export interface WikimediaPhotoResult {
  pageId: number;
  title: string;
  thumbUrl: string;
  fullUrl: string;
  width: number;
  height: number;
}

interface MediaWikiImageInfo {
  url?: string;
  thumburl?: string;
  mime?: string;
  width?: number;
  height?: number;
}

interface MediaWikiPage {
  pageid: number;
  title?: string;
  index?: number;
  imageinfo?: MediaWikiImageInfo[];
}

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function formatFileTitle(rawTitle?: string): string {
  if (!rawTitle) return 'Wikimedia photo';
  return rawTitle
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/_/g, ' ')
    .trim();
}

/**
 * Search Wikimedia Commons for bitmap photos matching `query`.
 * Uses MediaWiki's CORS-enabled Action API (`origin=*`) with no auth required.
 */
export async function searchWikimediaCommonsPhotos(
  query: string,
  limit = 12
): Promise<WikimediaPhotoResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const params = new URLSearchParams({
    action: 'query',
    origin: '*',
    format: 'json',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `${trimmed} filetype:bitmap`,
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|mime|size',
    iiurlwidth: '640',
  });

  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`);
  if (!res.ok) {
    throw new Error(`Wikimedia search failed (${res.status})`);
  }

  const data = (await res.json()) as {
    query?: { pages?: Record<string, MediaWikiPage> };
  };
  const pages = Object.values(data.query?.pages ?? {});
  pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

  const results: WikimediaPhotoResult[] = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info?.url || !info.mime || !ALLOWED_MIMES.has(info.mime)) continue;
    if (info.width && info.width < 250) continue;

    results.push({
      pageId: page.pageid,
      title: formatFileTitle(page.title),
      thumbUrl: info.thumburl || info.url,
      fullUrl: info.url,
      width: info.width ?? 0,
      height: info.height ?? 0,
    });
  }

  return results;
}
