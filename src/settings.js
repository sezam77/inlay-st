/**
 * Settings, defaults, profiles and outfits (pure; port of the Lumiverse fork's `shared/contract/fork.ts`, streaming part).
 */

export const MODULE = 'inlay_stream';
export const STREAM_PLACEHOLDER = '[[INLAY_IMAGE_RULES]]';
export const DEFAULT_OUTFIT = 'default';

/** Invisible "space" characters some setups use instead of spaces (braille blank, hangul fillers, zero-width, ...). */
export const BLANK_CHARS = '\\s\\u2800\\u3164\\u115f\\u1160\\uffa0\\u200b-\\u200d\\u2060';
const EDGE_BLANKS = new RegExp(`^[${BLANK_CHARS}]+|[${BLANK_CHARS}]+$`, 'gu');

/** `trim()` that also removes braille blanks and other invisible fillers. */
export function trimBlank(value) {
    return String(value ?? '').replace(EDGE_BLANKS, '');
}

/** Braille blanks → spaces, then tidy the spacing ("a ,  b" → "a, b"). */
export function blankToSpace(value) {
    if (!value.includes('⠀')) return value;
    return value.replace(/⠀/gu, ' ').replace(/[ \t]{2,}/gu, ' ').replace(/ +,/gu, ',').trim();
}

export const DEFAULT_STREAM_INSTRUCTION = `[Illustration directives]
You can place illustrations inside your reply. An anime image model that understands Danbooru tags renders them; the reader only sees the finished picture, never these tags.

Point of view: every illustration shows what {{user}} sees, through {{user}}'s own eyes. {{user}} is the camera, not a character: never write a profile for {{user}}, never put {{user}} inside [ ], never describe {{user}}'s looks. If part of {{user}}'s body is in frame, tag only that part (pov hands, holding hands, ...).

1. Character profiles. At the very start of your reply, for every character who will appear in an illustration and is NOT in the known list below, write two hidden profiles, their look and their usual outfit:
<inlay-char name="Name" tag="character tag">body tags</inlay-char>
<inlay-char name="Name.default">outfit tags</inlay-char>
- tag: only for a character from an existing anime, game, manga or other franchise: their Danbooru character tag, lowercase, normally the name followed by the franchise in parentheses, e.g. tag="ichika (blue archive)". Leave tag out for original characters.
- Body tags: Danbooru tags, comma-separated, permanent look only, 6 to 12 tags. First the count tag (1girl, 1boy or 1other), then hair colour, length and style, eye colour, distinctive features (halo, horns, wings, ...), body type. No clothing.
- Outfit tags: only clothes and accessories, 4 to 10 tags.
- When a character changes into an outfit that is not among their known outfits (swimsuit, pajamas, yukata, ...), write it before the illustration that shows it: <inlay-char name="Name.swimsuit">outfit tags</inlay-char>. Outfit names are one lowercase word.
- No pose, expression, action, place or anything else that belongs to a scene.
Known characters and their outfits (already stored, do not describe again): {{known_characters}}

2. Illustrations. At a moment worth showing, on its own line, write:
{[Name1, Name2.outfit] count tags, rating, scene tags}
- Inside [ ]: the profiled characters visible in the picture, comma-separated. Add .outfit to a name for what they wear right now, e.g. [Ichika.swimsuit, Asuna]; a name without .outfit wears their default outfit. Use [] when no character is visible (scenery).
- First the count tags of the visible characters (1girl, 2girls, 1boy, solo, ...). {{user}} is never counted.
- Then exactly one rating tag from: {{rating_tags}}.
- Then the scene, as Danbooru tags, in this order:
  a. camera: pov, framing (close-up, upper body, cowboy shot, full body, wide shot), angle (from above, from below, dutch angle) when it matters;
  b. background: indoors or outdoors, the exact place (classroom, cafe, alley, bedroom, city street, ...), at least four concrete things in it (brick wall, window, desk, trees, crowd, neon lights, ...), time of day, weather, lighting (sunlight, backlighting, dim lighting, sunset, ...);
  c. each visible character's expression, gaze, pose and action (smile, blush, looking at viewer, sitting, holding phone, reaching towards viewer, ...), and the state of their clothes (wet clothes, open jacket, ...).
- Tags only: no names and no sentences anywhere in the tags. Write "sleeve grab", not "she grabs my sleeve". Never repeat body, outfit or character tags; they are inserted automatically.
- At most {{max_images}} illustrations per reply. Never mention profiles, tags or illustrations in the story text.`;

/** Anima order: quality, rating, counts, character (series), artist, appearance, scene tags, then the sentences. */
export const DEFAULT_COMPOSE_TEMPLATE = '{quality}, {rating}, {before}, {character_tags}, {artist}, {appearance}, {after}. {description}';
export const DEFAULT_CHARACTER_TEMPLATE = '{tag}, {tags}, {outfit}';

export const INJECTIONS = ['depth', 'system-start', 'placeholder-only'];
export const BACKENDS = ['comfy', 'imagine'];

export function defaultSettings() {
    return {
        version: 1,
        enabled: false,
        /** Where the instruction goes when no `[[INLAY_IMAGE_RULES]]` placeholder is in the prompt. */
        injection: 'depth',
        depth: 1,
        instruction: DEFAULT_STREAM_INSTRUCTION,
        knownWithTags: false,
        ratingTags: 'general, sensitive, questionable, explicit, sfw, nsfw, safe',
        composeTemplate: DEFAULT_COMPOSE_TEMPLATE,
        characterTemplate: DEFAULT_CHARACTER_TEMPLATE,
        artistTags: '',
        qualityTags: '',
        negativePrompt: '',
        escapeParentheses: true,
        blankToSpace: true,
        width: 832,
        height: 1216,
        /** "comfy": ComfyUI through ST's server with the Image Generation extension's ComfyUI URL + workflow. "imagine": ST's /imagine command (any source). */
        backend: 'comfy',
        maxImagesPerReply: 3,
        keepTagsInHistory: true,
        reviewPrompts: false,
    };
}

function rec(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function text(value, fallback = '') {
    return typeof value === 'string' ? value : fallback;
}
function bool(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}
function int(value, fallback, min, max) {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function normalizeSettings(value) {
    const d = defaultSettings();
    const s = rec(value);
    return {
        version: 1,
        enabled: bool(s.enabled, d.enabled),
        injection: INJECTIONS.includes(s.injection) ? s.injection : d.injection,
        depth: int(s.depth, d.depth, 0, 50),
        instruction: text(s.instruction).trim() ? text(s.instruction) : d.instruction,
        knownWithTags: bool(s.knownWithTags, d.knownWithTags),
        ratingTags: typeof s.ratingTags === 'string' ? s.ratingTags : d.ratingTags,
        composeTemplate: text(s.composeTemplate).trim() ? text(s.composeTemplate) : d.composeTemplate,
        characterTemplate: text(s.characterTemplate).trim() ? text(s.characterTemplate) : d.characterTemplate,
        artistTags: text(s.artistTags),
        qualityTags: text(s.qualityTags),
        negativePrompt: text(s.negativePrompt),
        escapeParentheses: bool(s.escapeParentheses, d.escapeParentheses),
        blankToSpace: bool(s.blankToSpace, d.blankToSpace),
        width: int(s.width, d.width, 64, 4096),
        height: int(s.height, d.height, 64, 4096),
        backend: BACKENDS.includes(s.backend) ? s.backend : d.backend,
        maxImagesPerReply: int(s.maxImagesPerReply, d.maxImagesPerReply, 1, 12),
        keepTagsInHistory: bool(s.keepTagsInHistory, d.keepTagsInHistory),
        reviewPrompts: bool(s.reviewPrompts, d.reviewPrompts),
    };
}

/* ------------------------------------------------------------------------------------------------
 * Profiles and outfits
 * ---------------------------------------------------------------------------------------------- */

/** How outfit names are compared: "Swim suit", "swim_suit" and "swimsuit" are the same outfit. */
export function outfitKey(name) {
    return trimBlank(name).toLowerCase().replace(new RegExp(`[${BLANK_CHARS}_-]+`, 'gu'), '');
}

const OUTFIT_SUFFIX = new RegExp(`^(.+?)\\.([^.${BLANK_CHARS}][^.]*)$`, 'u');

/** "Mika.swimsuit" → { name: "Mika", outfit: "swimsuit" }. "Dr. Kal'tsit" has no outfit (blank after the dot). */
export function splitOutfitName(raw) {
    const value = trimBlank(raw);
    const m = OUTFIT_SUFFIX.exec(value);
    if (!m) return { name: value, outfit: '' };
    const name = trimBlank(m[1]);
    const outfit = trimBlank(m[2]);
    return name && outfit ? { name, outfit } : { name: value, outfit: '' };
}

export function findProfileOutfit(profile, name) {
    const key = outfitKey(name);
    return key ? profile.outfits.find((o) => outfitKey(o.name) === key) ?? null : null;
}

/**
 * Merges profiles the model wrote into a list (returns a new list). Profiles you edited ("user") keep their look and
 * their outfits, but the model can still add outfits they don't have. An outfit for an unknown character creates it.
 * @param {object[]} list Stored profiles
 * @param {{name: string, aliases: string[], tag: string, tags: string, outfit: string}[]} items Profiles the model wrote
 */
export function mergeModelProfiles(list, items, now = new Date().toISOString()) {
    const out = list.map((p) => ({ ...p, outfits: [...p.outfits] }));
    for (const item of items) {
        const name = trimBlank(item.name);
        const tags = trimBlank(item.tags);
        if (!name || !tags) continue;
        let idx = out.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
        if (!item.outfit) {
            if (idx < 0) {
                out.push({ name, aliases: item.aliases, tag: trimBlank(item.tag), tags, outfits: [], source: 'llm', updatedAt: now });
                continue;
            }
            const old = out[idx];
            if (old.source === 'user') continue;
            out[idx] = { ...old, tags, tag: trimBlank(item.tag) || old.tag, aliases: item.aliases.length ? item.aliases : old.aliases, updatedAt: now };
            continue;
        }
        if (idx < 0) {
            out.push({ name, aliases: [], tag: trimBlank(item.tag), tags: '', outfits: [], source: 'llm', updatedAt: now });
            idx = out.length - 1;
        }
        const base = out[idx];
        const existing = findProfileOutfit(base, item.outfit);
        if (existing && base.source === 'user') continue;
        const outfits = existing
            ? base.outfits.map((o) => (o === existing ? { ...o, tags } : o))
            : [...base.outfits, { name: trimBlank(item.outfit), tags }];
        out[idx] = { ...base, outfits, tag: base.tag || (base.source === 'user' ? '' : trimBlank(item.tag)), updatedAt: now };
    }
    return out;
}

function normalizeOutfits(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    const seen = new Set();
    for (const item of value) {
        const r = rec(item);
        const name = text(r.name).trim();
        const key = outfitKey(name);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ name, tags: text(r.tags).trim() });
    }
    return out.slice(0, 40);
}

export function normalizeProfile(value) {
    const r = rec(value);
    const name = text(r.name).trim();
    if (!name) return null;
    return {
        name,
        aliases: Array.isArray(r.aliases) ? r.aliases.map((a) => text(a).trim()).filter(Boolean).slice(0, 20) : [],
        tag: text(r.tag).trim(),
        tags: text(r.tags).trim(),
        outfits: normalizeOutfits(r.outfits),
        source: r.source === 'user' ? 'user' : 'llm',
        updatedAt: text(r.updatedAt) || new Date(0).toISOString(),
    };
}

export function normalizeProfiles(value) {
    const list = Array.isArray(value) ? value : [];
    const out = [];
    const seen = new Set();
    for (const item of list) {
        const p = normalizeProfile(item);
        if (!p) continue;
        const key = p.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(p);
    }
    return out.slice(0, 500);
}
