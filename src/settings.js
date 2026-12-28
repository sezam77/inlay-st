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

/** The default of version 1.0 (kept to migrate settings that still hold it unchanged). */
const LEGACY_STREAM_INSTRUCTION = `[Illustration directives]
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

export const DEFAULT_STREAM_INSTRUCTION = `[Illustration directives]
You can place illustrations inside your reply. An anime image model that understands Danbooru tags renders them; the reader only sees the finished picture, never these tags.

{{persona_rules}}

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
- First the count tags of the visible characters (1girl, 2girls, 1boy, solo, ...).
- Then exactly one rating tag from: {{rating_tags}}.
- Then the scene, as Danbooru tags, in this order:
  a. camera: pov, framing (close-up, upper body, cowboy shot, full body, wide shot), angle (from above, from below, dutch angle) when it matters;
  b. background: indoors or outdoors, the exact place (classroom, cafe, alley, bedroom, city street, ...), at least four concrete things in it (brick wall, window, desk, trees, crowd, neon lights, ...), time of day, weather, lighting (sunlight, backlighting, dim lighting, sunset, ...);
  c. each visible character's expression, gaze, pose and action (smile, blush, looking at viewer, sitting, holding phone, reaching towards viewer, ...), and the state of their clothes (wet clothes, open jacket, ...).
- Tags only: no names and no sentences anywhere in the tags. Write "sleeve grab", not "she grabs my sleeve". Never repeat body, outfit or character tags; they are inserted automatically.
- At most {{max_images}} illustrations per reply. Never mention profiles, tags or illustrations in the story text.`;

/** `{{persona_rules}}` with persona profiles off: {{user}} is the camera and never drawn. */
export const STREAM_POV_RULES = `Point of view: every illustration shows what {{user}} sees, through {{user}}'s own eyes. {{user}} is the camera, not a character: never write a profile for {{user}}, never put {{user}} inside [ ], never describe {{user}}'s looks, never count {{user}} in the count tags. If part of {{user}}'s body is in frame, tag only that part (pov hands, holding hands, ...).`;

/** `{{persona_rules}}` with persona profiles on: {{user}} gets profiles and outfits like any other character. */
export const STREAM_PERSONA_RULES = `{{user}} (the user's own character) is drawn like every other character. Their look comes from {{user}}'s persona description you already have.
- If {{user}} is not in the known list below, write {{user}}'s profiles in this reply, even before {{user}} appears in an illustration: body tags as <inlay-char name="{{user}}">...</inlay-char> and their usual outfit as <inlay-char name="{{user}}.default">...</inlay-char>, following the same rules as for the other characters. New outfits for {{user}} work the same way too.
- When {{user}} is visible in an illustration, put {{user}} inside [ ] (with .outfit when needed) and count them in the count tags.
- An illustration may also show the scene through {{user}}'s own eyes: then leave {{user}} out of [ ] and the count tags, and tag only the parts of their body in frame (pov hands, holding hands, ...).`;

/** Anima order: quality, rating, counts, character (series), artist, appearance, scene tags, then the sentences. */
export const DEFAULT_COMPOSE_TEMPLATE = '{quality}, {rating}, {before}, {character_tags}, {artist}, {appearance}, {after}. {description}';
export const DEFAULT_CHARACTER_TEMPLATE = '{tag}, {tags}, {outfit}';

/** NovelAI character prompts start with girl / boy / other (NovelAI's V4 prompting guide). */
export const DEFAULT_NOVELAI_CHARACTER_TEMPLATE = '{gender}, {tag}, {tags}, {outfit}';

export const INJECTIONS = ['depth', 'system-start', 'placeholder-only'];
export const BACKENDS = ['comfy', 'novelai', 'imagine'];

export const MAX_STREAM_LORAS = 20;
export const DEFAULT_LORA_STRENGTH = 0.8;
export const MAX_PRESETS = 30;

/**
 * @typedef {{name: string, strength: number}} StreamLora
 * A ComfyUI LoRA: the file name exactly as ComfyUI lists it, and its strength (model and text encoder).
 * @typedef {StreamLora & {character: string}} CardLora
 * A LoRA of a character card. `character`: only when this character is in the picture; "" = every image (in a group
 * chat: when the card's own character is in it).
 * @typedef {{id: string, name: string, values: object, updatedAt: string}} Preset
 * A settings profile: the values of `presetValues`.
 */

export function defaultSettings() {
    return {
        version: 1,
        enabled: false,
        /** Where the instruction goes when no `[[INLAY_IMAGE_RULES]]` placeholder is in the prompt. */
        injection: 'depth',
        depth: 1,
        instruction: DEFAULT_STREAM_INSTRUCTION,
        knownWithTags: false,
        /** The user's persona gets profiles and outfits too and can be drawn. Off: the persona is the camera. */
        personaProfiles: false,
        ratingTags: 'general, sensitive, questionable, explicit, sfw, nsfw, safe',
        composeTemplate: DEFAULT_COMPOSE_TEMPLATE,
        characterTemplate: DEFAULT_CHARACTER_TEMPLATE,
        artistTags: '',
        qualityTags: '',
        negativePrompt: '',
        /** Never applied on NovelAI. */
        escapeParentheses: true,
        /** NovelAI V4 and newer: each named character gets their own character prompt (`novelaiCharacterTemplate`). */
        novelaiCharacterPrompts: true,
        novelaiCharacterTemplate: DEFAULT_NOVELAI_CHARACTER_TEMPLATE,
        blankToSpace: true,
        width: 832,
        height: 1216,
        /**
         * "comfy": ComfyUI through ST's server with the Image Generation extension's ComfyUI URL + workflow. "novelai": NovelAI
         * through ST's server with the Image Generation extension's NovelAI settings. "imagine": ST's /imagine command (any source).
         */
        backend: 'comfy',
        maxImagesPerReply: 3,
        /** ComfyUI: LoRAs of every image (character cards can add their own, see `cardLoras`). */
        loras: [],
        keepTagsInHistory: true,
        reviewPrompts: false,
        /** Keep the last image prompts in memory for the prompt inspector. */
        inspectorEnabled: true,
        /** LoRAs per character card (avatar file name → CardLora[]), used in every chat with the card. */
        cardLoras: {},
        /** Named setups (see `presetValues`); using one copies its values into the settings. */
        presets: [],
        /** Id of the preset last used or saved; "" = none. */
        activePreset: '',
    };
}

/** Settings that are not part of a settings profile. */
const NOT_IN_PRESETS = ['version', 'enabled', 'blankToSpace', 'inspectorEnabled', 'cardLoras', 'presets', 'activePreset'];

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

function isLegacyInstruction(value) {
    return value.replace(/\r\n?/gu, '\n').trim() === LEGACY_STREAM_INSTRUCTION;
}

export function normalizeSettings(value) {
    const d = defaultSettings();
    const s = rec(value);
    return {
        version: 1,
        enabled: bool(s.enabled, d.enabled),
        injection: INJECTIONS.includes(s.injection) ? s.injection : d.injection,
        depth: int(s.depth, d.depth, 0, 50),
        instruction: !text(s.instruction).trim() || isLegacyInstruction(s.instruction) ? d.instruction : s.instruction,
        knownWithTags: bool(s.knownWithTags, d.knownWithTags),
        personaProfiles: bool(s.personaProfiles, d.personaProfiles),
        ratingTags: typeof s.ratingTags === 'string' ? s.ratingTags : d.ratingTags,
        composeTemplate: text(s.composeTemplate).trim() ? text(s.composeTemplate) : d.composeTemplate,
        characterTemplate: text(s.characterTemplate).trim() ? text(s.characterTemplate) : d.characterTemplate,
        artistTags: text(s.artistTags),
        qualityTags: text(s.qualityTags),
        negativePrompt: text(s.negativePrompt),
        escapeParentheses: bool(s.escapeParentheses, d.escapeParentheses),
        novelaiCharacterPrompts: bool(s.novelaiCharacterPrompts, d.novelaiCharacterPrompts),
        novelaiCharacterTemplate: text(s.novelaiCharacterTemplate).trim() ? text(s.novelaiCharacterTemplate) : d.novelaiCharacterTemplate,
        blankToSpace: bool(s.blankToSpace, d.blankToSpace),
        width: int(s.width, d.width, 64, 4096),
        height: int(s.height, d.height, 64, 4096),
        backend: BACKENDS.includes(s.backend) ? s.backend : d.backend,
        maxImagesPerReply: int(s.maxImagesPerReply, d.maxImagesPerReply, 1, 12),
        loras: normalizeStreamLoras(s.loras),
        keepTagsInHistory: bool(s.keepTagsInHistory, d.keepTagsInHistory),
        reviewPrompts: bool(s.reviewPrompts, d.reviewPrompts),
        inspectorEnabled: bool(s.inspectorEnabled, d.inspectorEnabled),
        cardLoras: normalizeCardLoraMap(s.cardLoras),
        ...normalizePresets(s.presets, s.activePreset),
    };
}

/* ------------------------------------------------------------------------------------------------
 * LoRAs
 * ---------------------------------------------------------------------------------------------- */

/** Drops unnamed and repeated entries; strengths are limited to -5..5 (ComfyUI accepts negative ones). */
export function normalizeStreamLoras(value) {
    const out = [];
    for (const item of Array.isArray(value) ? value : []) {
        const r = rec(item);
        const name = text(r.name).trim();
        if (!name || out.some((l) => l.name === name)) continue;
        const strength = typeof r.strength === 'number' && Number.isFinite(r.strength) ? r.strength : DEFAULT_LORA_STRENGTH;
        out.push({ name, strength: Math.min(5, Math.max(-5, strength)) });
    }
    return out.slice(0, MAX_STREAM_LORAS);
}

/** One list for one image. A LoRA in several lists is used once, with the last strength (cards override the settings). */
export function mergeStreamLoras(...lists) {
    const out = new Map();
    for (const list of lists) for (const lora of list ?? []) if (lora.name) out.set(lora.name, lora);
    return [...out.values()];
}

/** Like `normalizeStreamLoras`, but the same LoRA may be listed once per character. */
export function normalizeCardLoras(value) {
    const out = [];
    for (const item of Array.isArray(value) ? value : []) {
        const [lora] = normalizeStreamLoras([item]);
        const character = trimBlank(text(rec(item).character));
        if (!lora || out.some((l) => l.name === lora.name && l.character.toLowerCase() === character.toLowerCase())) continue;
        out.push({ ...lora, character });
    }
    return out.slice(0, MAX_STREAM_LORAS);
}

function normalizeCardLoraMap(value) {
    const out = {};
    for (const [avatar, list] of Object.entries(rec(value))) {
        const loras = normalizeCardLoras(list);
        if (loras.length) out[avatar] = loras;
    }
    return out;
}

/**
 * The card LoRAs of a chat. In a group chat a LoRA for "every image" of one card is limited to that card's character.
 * @param {{name: string, loras: CardLora[]}[]} cards
 * @returns {CardLora[]}
 */
export function chatCardLoras(cards) {
    if (cards.length < 2) return cards.flatMap((card) => card.loras);
    return cards.flatMap((card) => card.loras.map((l) => (l.character ? l : { ...l, character: card.name })).filter((l) => l.character));
}

/* ------------------------------------------------------------------------------------------------
 * Settings profiles (presets)
 * ---------------------------------------------------------------------------------------------- */

/** The settings a preset holds: everything but the on / off switch, the card LoRAs and the presets themselves. */
export function presetValues(settings) {
    // Without its own presets, so normalizing a preset never recurses into others.
    const values = normalizeSettings({ ...rec(settings), presets: [], cardLoras: {} });
    for (const key of NOT_IN_PRESETS) delete values[key];
    return values;
}

/** Whether the settings hold exactly the preset's values. */
export function presetMatches(settings, preset) {
    return JSON.stringify(presetValues(settings)) === JSON.stringify(presetValues(preset.values));
}

export function newPreset(name, settings) {
    return {
        id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        name: name.trim().slice(0, 80),
        values: presetValues(settings),
        updatedAt: new Date().toISOString(),
    };
}

function normalizePresets(list, active) {
    const presets = [];
    const ids = new Set();
    for (const item of Array.isArray(list) ? list : []) {
        const r = rec(item);
        if (!text(r.name).trim()) continue;
        const preset = newPreset(r.name, r.values);
        if (text(r.id).trim()) preset.id = r.id.trim();
        if (text(r.updatedAt)) preset.updatedAt = r.updatedAt;
        if (ids.has(preset.id)) continue;
        ids.add(preset.id);
        presets.push(preset);
        if (presets.length >= MAX_PRESETS) break;
    }
    return { presets, activePreset: ids.has(active) ? active : '' };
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
