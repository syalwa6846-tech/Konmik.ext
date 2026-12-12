// ID: ext_thrive_moe
// NAME: Thrive.moe
// TYPE: comic
// VERSION: 1.0.0
// COLOR: #FF5252
// ICON: https://www.google.com/s2/favicons?domain=thrive.moe&sz=64
// REFERER: https://thrive.moe/

/**
 * Ekstensi KonMik untuk Thrive.moe (https://thrive.moe/).
 *
 * Thrive.moe menampilkan label "Powered by MangaDex". Karena itu ekstensi ini
 * membaca data dari API publik MangaDex. ID komik yang dipakai adalah UUID
 * dari URL /title/{UUID}, dan ID bab adalah UUID dari URL /read/{UUID}.
 */

const SITE = 'https://thrive.moe';
const API = 'https://api.mangadex.org';
const COVERS = 'https://uploads.mangadex.org/covers';

// Bahasa terjemahan yang dicoba berurutan. Bahasa pertama yang punya bab dipakai.
const LANGS = ['id', 'en'];
const PAGE_SIZE = 30;
const FEED_PAGE_SIZE = 500;
const MAX_FEED_PAGES = 20;

const headers = {
    'User-Agent': 'KonMik/1.0 (thrive.moe extension)',
    'Accept': 'application/json',
    'Referer': SITE + '/',
};

function buildQuery(params) {
    const parts = [];
    for (const key of Object.keys(params)) {
        const val = params[key];
        if (val === undefined || val === null || val === '') continue;
        const list = Array.isArray(val) ? val : [val];
        for (const v of list) {
            parts.push(key + '=' + encodeURIComponent(String(v)));
        }
    }
    return parts.length ? '?' + parts.join('&') : '';
}

async function apiGet(path, params) {
    const res = await fetch(API + path + buildQuery(params || {}), { headers });
    if (!res.ok) throw new Error('MangaDex HTTP ' + res.status);
    return await res.json();
}

// Ambil teks dari objek bahasa, misalnya { en: "...", id: "..." }.
function pickText(obj, order) {
    if (!obj) return '';
    const keys = order || ['en', 'id', 'ja-ro', 'ja'];
    for (const k of keys) {
        if (obj[k]) return obj[k];
    }
    const vals = Object.values(obj);
    return vals.length ? String(vals[0]) : '';
}

function coverUrl(manga, thumb) {
    const rel = (manga.relationships || []).find(r => r.type === 'cover_art');
    if (!rel || !rel.attributes || !rel.attributes.fileName) return '';
    const suffix = thumb ? '.256.jpg' : '';
    return COVERS + '/' + manga.id + '/' + rel.attributes.fileName + suffix;
}

function relNames(manga, type) {
    return (manga.relationships || [])
        .filter(r => r.type === type && r.attributes && r.attributes.name)
        .map(r => r.attributes.name);
}

function mapManga(m) {
    const attr = m.attributes || {};
    return {
        id: m.id,
        title: pickText(attr.title) || 'Untitled',
        cover_url: coverUrl(m, true),
        latest_chapter: attr.lastChapter ? 'Ch. ' + attr.lastChapter : '-',
        rating: '-',
        views: '-',
    };
}

function chapterNumber(attr) {
    const n = parseFloat(attr.chapter);
    return isNaN(n) ? -1 : n; // oneshot / tanpa nomor diletakkan di awal
}

function chapterTitle(attr) {
    if (attr.chapter) {
        return 'Chapter ' + attr.chapter + (attr.title ? ' - ' + attr.title : '');
    }
    return attr.title || 'Oneshot';
}

async function fetchFeed(mangaId, lang) {
    const all = [];
    let offset = 0;
    for (let i = 0; i < MAX_FEED_PAGES; i++) {
        const data = await apiGet('/manga/' + mangaId + '/feed', {
            limit: FEED_PAGE_SIZE,
            offset: offset,
            'translatedLanguage[]': [lang],
            'contentRating[]': ['safe', 'suggestive'],
            'order[chapter]': 'asc',
        });
        const items = data.data || [];
        all.push(...items);
        offset += items.length;
        if (items.length === 0 || offset >= (data.total || 0)) break;
    }
    return all;
}

async function fetchChapters(mangaId) {
    let feed = [];
    for (const lang of LANGS) {
        feed = await fetchFeed(mangaId, lang);
        if (feed.length) break;
    }

    // Urutkan dari bab terbaru ke terlama (konvensi komik KonMik),
    // lalu buang duplikat nomor bab dari grup scanlation lain.
    feed.sort((a, b) => chapterNumber(b.attributes || {}) - chapterNumber(a.attributes || {}));
    const seen = new Set();
    const chapters = [];
    for (const ch of feed) {
        const attr = ch.attributes || {};
        const key = attr.chapter ? 'c' + attr.chapter : 'id' + ch.id;
        if (seen.has(key)) continue;
        seen.add(key);
        chapters.push({
            id: ch.id,
            title: chapterTitle(attr),
            endpoint: ch.id,
            date: attr.publishAt ? attr.publishAt.slice(0, 10) : '-',
        });
    }
    return chapters;
}

var KonmikExtension = {
    async getList(page, query, filters) {
        page = page || 1;
        const params = {
            limit: PAGE_SIZE,
            offset: (page - 1) * PAGE_SIZE,
            'includes[]': ['cover_art'],
            'contentRating[]': ['safe', 'suggestive'],
            'availableTranslatedLanguage[]': LANGS,
            'hasAvailableChapters': 'true',
        };

        if (query && query.trim().length > 0) {
            params.title = query.trim();
        } else if (filters && filters.sort === 'latest') {
            params['order[latestUploadedChapter]'] = 'desc';
        } else {
            params['order[followedCount]'] = 'desc';
        }

        const data = await apiGet('/manga', params);
        const manga_list = (data.data || []).map(mapManga);
        return { manga_list: manga_list };
    },

    async getDetail(mangaId) {
        const data = await apiGet('/manga/' + mangaId, {
            'includes[]': ['cover_art', 'author', 'artist'],
        });
        const m = data.data || {};
        const attr = m.attributes || {};

        const authors = relNames(m, 'author');
        const artists = relNames(m, 'artist');
        const genres = (attr.tags || [])
            .filter(t => t.attributes && t.attributes.group === 'genre')
            .map(t => pickText(t.attributes.name));

        return {
            title: pickText(attr.title) || 'Untitled',
            cover_url: coverUrl(m, false),
            description: pickText(attr.description, ['id', 'en']),
            author: authors.join(', ') || 'Unknown',
            artist: artists.join(', ') || authors.join(', ') || 'Unknown',
            rating: '-',
            views: '-',
            genres: genres,
            chapters: await fetchChapters(mangaId),
        };
    },

    async getChapterImages(chapterId) {
        const data = await apiGet('/at-home/server/' + chapterId);
        const ch = data.chapter || {};
        const files = (ch.data && ch.data.length) ? ch.data : (ch.dataSaver || []);
        return files.map(f => data.baseUrl + '/data/' + ch.hash + '/' + f);
    }
};
