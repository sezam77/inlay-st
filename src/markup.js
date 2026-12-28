/**
 * Streaming markup (pure, no SillyTavern calls). Port of the Lumiverse fork's `backend/fork/stream-markup.ts`.
 *
 * The roleplay model writes:
 *   <inlay-char name="Asuna">1girl, long orange hair, brown eyes, ...</inlay-char>   hidden character profile (body)
 *   <inlay-char name="Asuna.swimsuit">white bikini, ...</inlay-char>                   one of her outfits ("default" = usual)
 *   {[Ichika, Asuna.swimsuit] 2girls, sensitive, sitting, beach, smile, ...}          illustration tag
 *
 * Differences from Lumiverse: SillyTavern keeps the tag itself in the stored message and the finished image in
 * `message.extra` (per swipe), so there are no baked HTML blocks to parse or restore here.
 */
import { BLANK_CHARS, DEFAULT_OUTFIT, findProfileOutfit, mergeStreamLoras, splitOutfitName, STREAM_PERSONA_RULES, STREAM_POV_RULES, trimBlank } from './settings.js';

const BLANK_RUN = new RegExp(`[${BLANK_CHARS}]+`, 'gu');

/** `{[names] tags}`; names and tags cannot contain braces. */
const IMAGE_TAG = /\{\[([^\]{}\n]{0,400})\]([^{}]{0,4000}?)\}/g;
const PROFILE = /<inlay-char\b([^>]{0,400})>([\s\S]{0,4000}?)<\/inlay-char\s*>/gi;
const PROFILE_ATTR = /\b(name|aliases|tag)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

export function tagKey(raw) {
    return raw.replace(/\s+/gu, ' ').trim();
}

function cleanTagText(value) {
    let s = trimBlank(value);
    // The instruction's own notation is <tags>; tolerate a model copying the brackets.
    if (s.startsWith('<') && s.endsWith('>')) s = trimBlank(s.slice(1, -1));
    return s.replace(/\s+/gu, ' ');
}

/**
 * @typedef {{start: number, end: number, raw: string, key: string, names: string[], tags: string}} ImageTagMatch
 * `key` is the whitespace-collapsed raw tag: the job / image key.
 */

/** @returns {ImageTagMatch[]} */
export function findImageTags(text) {
    const out = [];
    if (!text || !text.includes('{[')) return out;
    IMAGE_TAG.lastIndex = 0;
    for (let m = IMAGE_TAG.exec(text); m; m = IMAGE_TAG.exec(text)) {
        const names = m[1].split(',').map(trimBlank).filter(Boolean);
        out.push({ start: m.index, end: m.index + m[0].length, raw: m[0], key: tagKey(m[0]), names, tags: cleanTagText(m[2]) });
    }
    return out;
}

/** @returns {{start: number, end: number, name: string, aliases: string[], tag: string, tags: string, outfit: string}[]} */
export function findProfiles(text) {
    const out = [];
    if (!text || !/<inlay-char/i.test(text)) return out;
    PROFILE.lastIndex = 0;
    for (let m = PROFILE.exec(text); m; m = PROFILE.exec(text)) {
        let name = '';
        let tag = '';
        let aliases = [];
        PROFILE_ATTR.lastIndex = 0;
        for (let a = PROFILE_ATTR.exec(m[1]); a; a = PROFILE_ATTR.exec(m[1])) {
            const value = trimBlank(a[2] ?? a[3] ?? '');
            const attr = a[1].toLowerCase();
            if (attr === 'name') name = value;
            else if (attr === 'tag') tag = value.toLowerCase();
            else aliases = value.split(',').map(trimBlank).filter(Boolean);
        }
        const tags = cleanTagText(m[2]);
        const split = splitOutfitName(name);
        name = split.name;
        // name="Ichika (Blue Archive)": the name is "Ichika", the parenthesised form is the character tag.
        const paren = /^(.+?)\s*\(([^()]+)\)$/u.exec(name);
        if (paren) {
            if (!tag) tag = name.toLowerCase();
            name = trimBlank(paren[1]);
        }
        if (name && tags) out.push({ start: m.index, end: m.index + m[0].length, name, aliases, tag: trimBlank(tag).replace(BLANK_RUN, ' '), tags, outfit: split.outfit });
    }
    return out;
}

/** Removes complete profile blocks (and the line break after each). */
export function stripProfiles(text) {
    if (!text || !/<inlay-char/i.test(text)) return text;
    PROFILE.lastIndex = 0;
    return text.replace(PROFILE, '').replace(/^[ \t]*\r?\n/u, '');
}

/** Hides what a stream has started but not finished: an open profile block or an open `{[` tag at the end. */
export function hideIncomplete(text) {
    let out = text;
    const openProfile = out.search(/<inlay-char\b(?![\s\S]*<\/inlay-char\s*>)[\s\S]*$/i);
    if (openProfile >= 0) out = out.slice(0, openProfile);
    out = out.replace(/<(?:i|in|inl|inla|inlay|inlay-|inlay-c|inlay-ch|inlay-cha|inlay-char)$/i, '');
    const open = out.lastIndexOf('{[');
    if (open >= 0 && !out.slice(open).includes('}')) out = out.slice(0, open);
    if (out.endsWith('{')) out = out.slice(0, -1);
    return out;
}

/** Replaces each raw tag through `replace` (return the raw tag to keep it). */
export function mapImageTags(text, replace) {
    const tags = findImageTags(text);
    if (!tags.length) return text;
    let out = '';
    let at = 0;
    for (const tag of tags) {
        out += text.slice(at, tag.start) + replace(tag);
        at = tag.end;
    }
    return out + text.slice(at);
}

/** Removes raw tags (all, or only the given keys). */
export function removeImageTags(text, keys) {
    return mapImageTags(text, (tag) => (keys && !keys.has(tag.key) ? tag.raw : ''));
}

/* ------------------------------------------------------------------------------------------------
 * Prompt composition
 * ---------------------------------------------------------------------------------------------- */

export function splitCsv(value) {
    return String(value ?? '').split(',').map(trimBlank).filter(Boolean);
}

/** Lowercase, invisible fillers as single spaces: how names and tags are compared. */
export function matchKey(value) {
    return trimBlank(value).replace(BLANK_RUN, ' ').toLowerCase();
}

/** Drops exact repeats (compared by matchKey); weighted groups like "(a, b:0.8)" are never touched. */
function dedupeTags(tags) {
    const seen = new Set();
    let depth = 0;
    const out = [];
    for (const tag of tags) {
        const inGroup = depth > 0 || /[()[\]{}]/u.test(tag);
        for (const ch of tag) depth += ch === '(' || ch === '[' ? 1 : ch === ')' || ch === ']' ? -1 : 0;
        if (depth < 0) depth = 0;
        if (!inGroup) {
            const key = matchKey(tag);
            if (seen.has(key)) continue;
            seen.add(key);
        }
        out.push(tag);
    }
    return out;
}

function joinCsv(parts) {
    return parts.join(', ');
}

/** Profile for a name: exact name / alias (case-insensitive), then first-word match. */
export function findProfile(name, profiles) {
    const n = matchKey(name);
    if (!n) return null;
    const exact = profiles.find((p) => matchKey(p.name) === n || p.aliases.some((a) => matchKey(a) === n));
    if (exact) return exact;
    const first = n.split(' ')[0];
    return profiles.find((p) => matchKey(p.name).split(' ')[0] === first || p.aliases.some((a) => matchKey(a) === first)) ?? null;
}

function exactProfile(name, profiles) {
    const n = matchKey(name);
    return n ? profiles.find((p) => matchKey(p.name) === n || p.aliases.some((a) => matchKey(a) === n)) ?? null : null;
}

/** A name from `[ ]` → profile and outfit. A full-name match wins, so names with a dot ("St.Louis") still work. */
export function resolveCharacter(raw, profiles) {
    const split = splitOutfitName(raw);
    const byBase = split.outfit ? findProfile(split.name, profiles) : null;
    const byFull = !byBase || matchKey(byBase.name) !== matchKey(split.name) ? exactProfile(raw, profiles) : null;
    const profile = byFull ?? byBase ?? findProfile(raw, profiles);
    const outfit = profile && !byFull ? split.outfit : '';
    if (!profile) return { profile: null, outfit, outfitTags: '', unknownOutfit: false };
    const worn = outfit ? findProfileOutfit(profile, outfit) : findProfileOutfit(profile, DEFAULT_OUTFIT);
    return { profile, outfit, outfitTags: worn?.tags ?? '', unknownOutfit: !!outfit && !worn };
}

/** Whether a name means the user (persona): same name, or same first word. */
export function isUserName(name, userName) {
    const n = matchKey(name);
    const u = matchKey(userName);
    if (!n || !u) return false;
    return n === u || n.split(' ')[0] === u.split(' ')[0] || n === '{{user}}' || n === 'user';
}

const COUNT_TAG = /^(?:\d+\+?(?:girls?|boys?|others?)|solo|solo focus|multiple (?:girls|boys|others)|no humans)$/u;

/** How many tags at the start are count tags (1girl, 2boys, solo, ...). */
function countPrefix(tags) {
    let n = 0;
    while (n < tags.length && COUNT_TAG.test(matchKey(tags[n]))) n += 1;
    return n;
}

function withoutCountTags(tags) {
    return joinCsv(splitCsv(tags).filter((t) => !COUNT_TAG.test(matchKey(t))));
}

/** girl / boy / other from a profile's count tag (NovelAI character prompts start with one); "" when there is none. */
function genderWord(tags) {
    for (const t of splitCsv(tags)) {
        const k = matchKey(t);
        if (!COUNT_TAG.test(k)) continue;
        if (/girl/u.test(k)) return 'girl';
        if (/boy/u.test(k)) return 'boy';
        if (/other/u.test(k)) return 'other';
    }
    return '';
}

/** Count tags for a set of characters: ["girl", "girl", "boy"] → "2girls, 1boy". */
function countTagsFor(genders) {
    const out = [];
    for (const [word, plural] of [['girl', 'girls'], ['boy', 'boys'], ['other', 'others']]) {
        const n = genders.filter((g) => g === word).length;
        if (n) out.push(n === 1 ? `1${word}` : `${Math.min(n, 6)}${n > 6 ? '+' : ''}${plural}`);
    }
    return out;
}

export const COMPOSE_PARTS = ['quality', 'before', 'rating', 'artist', 'characters', 'character_tags', 'appearance', 'after', 'description'];
const COMPOSE_PART = /\{(quality|before|rating|artist|characters|character_tags|appearance|after|description)\}/gu;

/** The model's natural-language part starts after the first ". " that is followed by a capital letter or a quote. */
const DESCRIPTION_START = new RegExp(`\\.[${BLANK_CHARS}]+(?=[\\p{Lu}"'\u201C\u2018\u00AB])`, 'u');

/** Splits "tags. Sentences." into the tag block and the description. */
export function splitDescription(text) {
    const m = DESCRIPTION_START.exec(text);
    if (!m) return { tags: text, description: '' };
    return { tags: text.slice(0, m.index), description: trimBlank(text.slice(m.index + m[0].length)) };
}

/** "amiya (arknights)" → "amiya \(arknights\)": ComfyUI reads bare parentheses as weights. Weighted groups are left alone. */
export function escapeTagParens(tag) {
    if (!/^[^()\\]+?[\s\u2800]\([^()]+\)$/u.test(tag)) return tag;
    return tag.replace(/(?<!\\)\(/gu, '\\(').replace(/(?<!\\)\)/gu, '\\)');
}

/** Card LoRAs that apply to a picture: those for every image, then those whose character is in it (so these win). */
function pictureLoras(cardLoras, pictured, profiles) {
    // Names match as in tags: exact name or alias first, then the first word ("Mika Misono" = "Mika").
    const known = [...profiles, ...pictured.filter((p) => !profiles.includes(p))];
    const inPicture = (name) => {
        const profile = findProfile(name, known);
        return !!profile && pictured.includes(profile);
    };
    return [...cardLoras.filter((l) => !l.character), ...cardLoras.filter((l) => l.character && inPicture(l.character))].map(({ name, strength }) => ({ name, strength }));
}

/**
 * Builds the image prompt for one tag.
 * @param {{names: string[], tags: string}} tag
 * @param {ReturnType<import('./settings.js').defaultSettings>} settings
 * @param {object[]} profiles
 * @param {object} [options]
 * @param {string} [options.userName] The persona's name: left out of the picture (POV) unless `settings.personaProfiles` is on.
 * @param {import('./backend.js').ImageTarget} [options.target] The image backend (default: a flat prompt as for ComfyUI).
 * @param {import('./settings.js').CardLora[]} [options.cardLoras] LoRAs of the chat's character card(s), see `chatCardLoras`.
 * @returns {{prompt: string, negativePrompt: string, missingProfiles: string[], parts: Record<string, string>, characters: string[], loras: import('./settings.js').StreamLora[]}}
 * `characters`: NovelAI character prompts (empty for a flat prompt). `loras`: ComfyUI only.
 */
export function composeStreamPrompt(tag, settings, profiles, options = {}) {
    const novelai = options.target?.novelai === true;
    // NovelAI V4+: appearances go into per-character prompts (V4 takes at most 6).
    const captions = novelai && options.target?.characterCaptions === true && settings.novelaiCharacterPrompts;
    const split = splitDescription(tag.tags);
    const tags = splitCsv(split.tags);
    const ratings = new Set(splitCsv(settings.ratingTags).map(matchKey));
    const ratingIndex = tags.findIndex((t) => ratings.has(matchKey(t)));
    // No rating tag: the leading count tags still go first, so the characters never jump ahead of them.
    const leadingCounts = ratingIndex >= 0 ? ratingIndex : countPrefix(tags);
    const before = tags.slice(0, leadingCounts);
    const rating = ratingIndex >= 0 ? tags[ratingIndex] : '';
    const after = tags.slice(ratingIndex >= 0 ? ratingIndex + 1 : leadingCounts);
    // The scene's count tags (2girls, ...) describe the picture; a profile's own "1girl" would contradict them.
    const sceneCounts = tags.some((t) => COUNT_TAG.test(matchKey(t)));
    const missing = [];
    const characterParts = [];
    const characterTags = [];
    const appearances = [];
    const characters = [];
    const genders = [];
    const pictured = [];
    const outfitSlot = settings.characterTemplate.includes('{outfit}');
    const naiOutfitSlot = settings.novelaiCharacterTemplate.includes('{outfit}');
    for (const name of tag.names) {
        // POV: the user is the camera; their appearance never goes into the picture (unless persona profiles are on).
        if (!settings.personaProfiles && options.userName && (isUserName(name, options.userName) || isUserName(splitOutfitName(name).name, options.userName))) continue;
        const { profile, outfitTags, unknownOutfit } = resolveCharacter(name, profiles);
        pictured.push(profile ?? { name: splitOutfitName(name).name, aliases: [] });
        if (!profile || (!profile.tags && !profile.tag && !outfitTags)) {
            missing.push(name);
            continue;
        }
        // An outfit the profile doesn't have yet: body only (no wrong clothes), and it's reported.
        if (unknownOutfit) missing.push(name);
        if (captions) {
            if (characters.length >= 6) continue;
            // The count tag becomes the leading girl / boy / other; the base prompt carries the picture's counts.
            const gender = genderWord(profile.tags);
            const naiBody = withoutCountTags(profile.tags);
            genders.push(gender);
            const filled = settings.novelaiCharacterTemplate
                .replace(/\{gender\}/gu, gender)
                .replace(/\{name\}/gu, profile.name)
                .replace(/\{tag\}/gu, profile.tag)
                .replace(/\{tags\}/gu, naiOutfitSlot ? naiBody : joinCsv([naiBody, outfitTags].filter(Boolean)))
                .replace(/\{outfit\}/gu, outfitTags);
            characters.push(joinCsv(dedupeTags(splitCsv(filled))));
            continue;
        }
        const body = sceneCounts ? withoutCountTags(profile.tags) : profile.tags;
        const look = joinCsv([body, outfitTags].filter(Boolean));
        if (profile.tag) characterTags.push(profile.tag);
        if (look) appearances.push(look);
        characterParts.push(
            settings.characterTemplate
                .replace(/\{name\}/gu, profile.name)
                .replace(/\{tag\}/gu, profile.tag)
                .replace(/\{tags\}/gu, outfitSlot ? body : look)
                .replace(/\{outfit\}/gu, outfitTags),
        );
    }
    const parts = {
        quality: settings.qualityTags.trim(),
        // Character prompts carry no count tag; without counts in the scene, the base prompt gets them from the profiles.
        before: joinCsv(captions && !sceneCounts ? [...before, ...countTagsFor(genders)] : before),
        rating,
        artist: settings.artistTags.trim(),
        characters: joinCsv(characterParts),
        character_tags: joinCsv(characterTags),
        appearance: joinCsv(appearances),
        after: joinCsv(after),
        description: split.description,
    };
    // The description is prose: kept out of the comma clean-up (a sentinel holds its place), inserted at the end.
    const DESC = '\u0000description\u0000';
    const filled = settings.composeTemplate.replace(COMPOSE_PART, (_m, key) => (key === 'description' ? DESC : parts[key]));
    // Drop empty parts: split on commas (weights like "(a, b:0.8)" rejoin unchanged), keep everything non-empty.
    let pieces = dedupeTags(filled.split(',').map(trimBlank).filter(Boolean));
    // NovelAI reads parentheses literally ({} / [] / "1.2::" are its weights): escaping would send the backslashes.
    if (settings.escapeParentheses && !novelai) pieces = pieces.map(escapeTagParens);
    let prompt = pieces.join(', ');
    if (prompt.includes(DESC)) {
        prompt = parts.description
            ? prompt.split(DESC).join(parts.description)
            : prompt.split(DESC).join('').replace(/[\s.,]+$/u, '').replace(/\.\s*,/gu, ',');
    } else if (parts.description) {
        // A template without {description}: the sentences still reach the image model, after the tags.
        prompt = `${prompt.replace(/[\s.,]+$/u, '')}. ${parts.description}`;
    }
    const loras = options.target?.loras === false ? [] : mergeStreamLoras(settings.loras, pictureLoras(options.cardLoras ?? [], pictured, profiles));
    return { prompt: prompt.trim(), negativePrompt: settings.negativePrompt.trim(), missingProfiles: missing, parts, characters, loras };
}

/* ------------------------------------------------------------------------------------------------
 * HTML (display only, never stored). Message HTML goes through DOMPurify: classes get a "custom-" prefix
 * (fa-* classes are kept), inline styles and data-* attributes survive, event handlers don't.
 * ---------------------------------------------------------------------------------------------- */

export function escapeHtml(value) {
    return String(value ?? '').replace(/&/gu, '&amp;').replace(/"/gu, '&quot;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/\r\n?|\n/gu, '&#10;');
}

/** Attribute text that can't be mistaken for a live `{[...]}` tag (or a macro) by anything scanning the HTML. */
function escapeTagAttribute(value) {
    return escapeHtml(value).replace(/\{/gu, '&#123;').replace(/\}/gu, '&#125;').replace(/\[/gu, '&#91;').replace(/\]/gu, '&#93;');
}

function actionButton(action, key, icon, title) {
    return `<span class="inlay-stream-action fa-solid ${icon}" data-inlay-action="${action}" data-inlay-key="${escapeTagAttribute(key)}" title="${escapeHtml(title)}" role="button" tabindex="0"></span>`;
}

/** Size shared by a finished image and its placeholder, so the text below doesn't jump when the image arrives. */
function streamImageLayout(width, height) {
    const w = Math.max(1, Math.round(width) || 832);
    const h = Math.max(1, Math.round(height) || 1216);
    const ratio = `${w}/${h}`;
    return { w, h, ratio, frame: `position:relative;width:min(var(--inlay-stream-width,100%),calc(min(900px,80vh)*${ratio}));max-width:100%;aspect-ratio:${ratio};overflow:hidden;border-radius:8px;` };
}

/** A finished illustration. */
export function renderStreamImage({ key, url, width, height, prompt }) {
    const { w, h, ratio, frame } = streamImageLayout(width, height);
    return (
        `<div class="inlay-stream-image" data-inlay-stream="image" style="display:flex;justify-content:center;margin:10px 0;width:100%;">` +
        `<span class="inlay-stream-frame" style="${frame}display:block;">` +
        `<a href="${escapeHtml(url)}" target="_blank"><img class="inlay-stream-img" src="${escapeHtml(url)}" width="${w}" height="${h}" alt="Illustration" title="${escapeHtml(prompt)}" loading="lazy" decoding="async"` +
        ` style="display:block;width:100%;height:auto;max-width:100%;max-height:none;margin:0;aspect-ratio:${ratio};object-fit:contain;border-radius:8px;"/></a>` +
        (prompt ? actionButton('copy', key, 'fa-copy', 'Copy the prompt') : '') +
        actionButton('reroll', key, 'fa-rotate', 'Render this illustration again') +
        `</span></div>`
    );
}

const PLACEHOLDER_TEXT = {
    queued: 'Illustration queued',
    rendering: 'Rendering illustration\u2026',
    review: 'Waiting for your prompt review',
    failed: 'Illustration failed',
    missing: 'Illustration not rendered',
};

/**
 * A placeholder over a tag. While a picture is on its way (queued / rendering / review) it has the finished image's exact
 * size; failed and missing ones stay a compact box.
 * @param {'queued'|'rendering'|'review'|'failed'|'missing'} state
 */
export function renderPlaceholder(state, key, names, detail = '', width = 832, height = 1216) {
    const { ratio, frame } = streamImageLayout(width, height);
    const who = names.length ? ` \u00B7 ${names.join(', ')}` : '';
    const tone = state === 'failed' ? '#ef7f86' : 'var(--SmartThemeEmColor,#bca98c)';
    const info = detail ? `<br><small style="opacity:.75;">${escapeHtml(detail.slice(0, 200))}</small>` : '';
    const active = state === 'queued' || state === 'rendering' || state === 'review';
    const spinner = state === 'rendering' ? '<span class="fa-solid fa-spinner fa-spin" style="margin-right:.5em;"></span>' : '';
    const button = active ? actionButton('cancel', key, 'fa-xmark', 'Cancel this illustration') : actionButton('render', key, 'fa-rotate', 'Render this illustration');
    const box = active ? frame : `position:relative;width:min(var(--inlay-stream-width,100%),calc(min(420px,45vh)*${ratio}));max-width:100%;min-height:56px;border-radius:8px;`;
    return (
        `<div class="inlay-stream-placeholder" data-inlay-stream="${state}" style="display:flex;justify-content:center;margin:10px 0;width:100%;">` +
        `<span class="inlay-stream-frame" style="${box}display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:12px 28px;box-sizing:border-box;border:1px dashed ${tone};color:${tone};font-size:.85em;background:color-mix(in srgb,${tone} 7%,transparent);">` +
        `<span>${spinner}${escapeHtml(PLACEHOLDER_TEXT[state] + who)}${info}</span>${button}</span></div>`
    );
}

/**
 * Instruction text for the roleplay model.
 * @param {ReturnType<import('./settings.js').defaultSettings>} settings
 * @param {object[]} profiles
 */
export function renderInstruction(settings, profiles, userName = '') {
    // POV mode: the persona is never profiled, so it is not listed (an old persona profile would only confuse the model).
    const shown = userName && !settings.personaProfiles ? profiles.filter((p) => !isUserName(p.name, userName)) : profiles;
    const withOutfits = shown.some((p) => p.outfits.length);
    const known = shown.length
        ? shown
            .map((p) => {
                const look = settings.knownWithTags && (p.tags || p.tag) ? ` (${[p.tag, p.tags].filter(Boolean).join(', ')})` : '';
                const outfits = p.outfits.length
                    ? ` [outfits: ${p.outfits.map((o) => (settings.knownWithTags && o.tags ? `${o.name}: ${o.tags}` : o.name)).join(settings.knownWithTags ? '; ' : ', ')}]`
                    : '';
                return `${p.name}${look}${outfits}`;
            })
            .join(settings.knownWithTags || withOutfits ? '; ' : ', ')
        : 'none yet';
    const ratings = splitCsv(settings.ratingTags).join(', ') || 'sfw, nsfw';
    // Only where the instruction has the placeholder: nothing is added to an instruction without one.
    return settings.instruction
        .replace(/\{\{persona_rules\}\}/gu, settings.personaProfiles ? STREAM_PERSONA_RULES : STREAM_POV_RULES)
        .replace(/\{\{known_characters\}\}/gu, known)
        .replace(/\{\{rating_tags\}\}/gu, ratings)
        .replace(/\{\{max_images\}\}/gu, String(settings.maxImagesPerReply))
        .replace(/\{\{user\}\}/giu, userName || 'the user');
}
