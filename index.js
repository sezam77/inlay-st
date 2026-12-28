/**
 * Inlay Stream: the roleplay model writes hidden character profiles and `{[Names] tags}` image tags while it streams;
 * each finished tag is composed into an image prompt and rendered at once (port of the Lumiverse Inlay Illustrator
 * fork's streaming mode, `backend/fork/streaming.ts`).
 *
 * How it maps onto SillyTavern:
 * - Instruction: `generate_interceptor` (manifest) sets an extension prompt (depth / main prompt) each generation.
 *   A `[[INLAY_IMAGE_RULES]]` placeholder in the final prompt (CHAT_COMPLETION_PROMPT_READY /
 *   GENERATE_AFTER_COMBINE_PROMPTS) gets the instruction instead, and the injected copy is dropped.
 * - Streaming: STREAM_TOKEN_RECEIVED carries the reply so far; completed profiles are stored in chat metadata at once,
 *   completed tags are queued for the image backend while the text keeps streaming.
 * - Display: MessageFormatter hooks (ST 1.19+) hide profiles and half-written markup and draw placeholders or the
 *   finished image over each tag. Display only: the stored message keeps the tag text, the image lives in
 *   `message.extra.inlay_stream.images[tagKey]`, which SillyTavern keeps per swipe. So images survive re-renders,
 *   edits (an edited tag offers to render again), swipes and reloads, and the model sees its own tags in history.
 * - MESSAGE_RECEIVED: profiles are removed from the stored reply; dropped / cancelled tags too.
 * - Stop / swipe / regenerate / delete / chat change cancel the unfinished images of that reply.
 */
import { blankToSpace, chatCardLoras, mergeModelProfiles, MODULE, normalizeCardLoras, normalizeProfiles, normalizeSettings, STREAM_PLACEHOLDER } from './src/settings.js';
import {
    composeStreamPrompt,
    findImageTags,
    findProfiles,
    hideIncomplete,
    isUserName,
    mapImageTags,
    removeImageTags,
    renderInstruction,
    renderPlaceholder,
    renderStreamImage,
    stripProfiles,
} from './src/markup.js';
import { generateImage, imageSize, imageTarget } from './src/backend.js';
import { copyText, initSettingsUi, inspectorAppended, refreshCards, refreshProfiles, reviewPrompt, updateComposed } from './src/ui.js';

const ctx = () => SillyTavern.getContext();
const LOG = '[Inlay Stream]';
const EXTENSION_PROMPT_KEY = 'inlay_stream_instruction';
const IN_PROMPT = 0;
const IN_CHAT = 1;
const ROLE_SYSTEM = 0;
/** Invisible markers around the injected instruction, so it can be dropped when a placeholder takes its place. */
const MARK_START = '⁣⁤⁣';
const MARK_END = '⁤⁣⁤';
const MARKED = /⁣⁤⁣([\s\S]*?)⁤⁣⁤/g;
const SKIP_TYPES = new Set(['quiet', 'impersonate']);
const ACTIVE = new Set(['queued', 'review', 'rendering']);
const INSPECTOR_LIMIT = 40;

/* ------------------------------------------------------------------------------------------------
 * Settings and profiles
 * ---------------------------------------------------------------------------------------------- */

function settings() {
    const all = ctx().extensionSettings;
    if (!all[MODULE] || all[MODULE].__normalized !== true) {
        all[MODULE] = normalizeSettings(all[MODULE]);
        Object.defineProperty(all[MODULE], '__normalized', { value: true, enumerable: false });
    }
    return all[MODULE];
}

function saveSettings() {
    ctx().saveSettingsDebounced();
}

function hasChat() {
    return !!ctx().getCurrentChatId();
}

function getProfiles() {
    return normalizeProfiles(ctx().chatMetadata?.[MODULE]?.profiles);
}

function setProfiles(list, { fromUi = false } = {}) {
    const c = ctx();
    if (!c.getCurrentChatId() || !c.chatMetadata) return;
    c.chatMetadata[MODULE] = { ...(c.chatMetadata[MODULE] ?? {}), profiles: normalizeProfiles(list) };
    c.saveMetadataDebounced();
    if (!fromUi) refreshProfiles();
}

function userName() {
    return ctx().name1 || '';
}

function currentInstruction() {
    const c = ctx();
    return c.substituteParams(renderInstruction(settings(), getProfiles(), userName()));
}

/** The open chat's character card(s) with their LoRAs; a group chat has several. */
function getCards() {
    const c = ctx();
    const group = c.groupId ? c.groups?.find((g) => String(g.id) === String(c.groupId)) : null;
    const avatars = group ? group.members ?? [] : [c.characters?.[c.characterId]?.avatar].filter(Boolean);
    const all = settings().cardLoras;
    return avatars.map((avatar) => ({
        avatar,
        name: c.characters?.find((x) => x.avatar === avatar)?.name ?? '',
        loras: Object.hasOwn(all, avatar) ? all[avatar] : [],
    }));
}

function setCardLoras(avatar, list) {
    const loras = normalizeCardLoras(list);
    const all = settings().cardLoras;
    if (loras.length) all[avatar] = loras;
    else delete all[avatar];
    saveSettings();
}

/** SillyTavern identifies a card by its avatar file, which changes when the character is renamed. */
function onCharacterRenamed(oldAvatar, newAvatar) {
    const all = settings().cardLoras;
    if (Object.hasOwn(all, oldAvatar)) {
        setCardLoras(newAvatar, all[oldAvatar]);
        setCardLoras(oldAvatar, []);
    }
}

/** A new card may get the deleted one's file name: it must not inherit its LoRAs. */
function onCharacterDeleted(data) {
    const avatar = data?.character?.avatar;
    if (avatar && Object.hasOwn(settings().cardLoras, avatar)) setCardLoras(avatar, []);
}

/* ------------------------------------------------------------------------------------------------
 * State
 * ---------------------------------------------------------------------------------------------- */

/**
 * @typedef {object} Gen One reply being generated.
 * @property {string} type
 * @property {object|null} message The chat message object (stays the same object across swipes).
 * @property {number} swipeId
 * @property {number} lastLength
 * @property {Set<string>} seenTags
 * @property {Set<string>} seenProfiles
 * @property {Set<string>} overCap Tags beyond the per-reply limit (dropped).
 * @property {number} count
 * @property {boolean} streaming
 * @property {boolean} stopped
 * @property {boolean} finalized
 */

/**
 * @typedef {object} Job One illustration.
 * @property {string} key
 * @property {import('./src/markup.js').ImageTagMatch} tag
 * @property {object|null} message
 * @property {number} swipeId
 * @property {Gen|null} gen null for a manual render / reroll.
 * @property {'queued'|'review'|'rendering'|'done'|'failed'|'cancelled'} state
 * @property {{url: string, width: number, height: number, prompt: string}|null} result
 * @property {string} error
 * @property {AbortController} abort
 * @property {boolean} manual
 * @property {number} width
 * @property {number} height
 */

/** @type {Gen|null} */
let gen = null;
/** @type {Job[]} */
let jobs = [];
let queue = Promise.resolve();
/** Prompt inspector: the last image requests, newest first (memory only). */
const inspectorEntries = [];
/** Instruction for the current generation (for the placeholder); set by the interceptor. */
let pendingInstruction = '';

function newGen(type) {
    return { type, message: null, swipeId: 0, lastLength: 0, seenTags: new Set(), seenProfiles: new Set(), overCap: new Set(), count: 0, streaming: true, stopped: false, finalized: false };
}

function swipeOf(message) {
    return typeof message?.swipe_id === 'number' ? message.swipe_id : 0;
}

function prune() {
    if (jobs.length > 200) jobs = jobs.filter((j) => ACTIVE.has(j.state) || jobs.indexOf(j) >= jobs.length - 100);
}

function latestJob(message, swipeId, key) {
    for (let i = jobs.length - 1; i >= 0; i--) {
        const j = jobs[i];
        if (j.message === message && j.swipeId === swipeId && j.key === key) return j;
    }
    return null;
}

function storedImage(message, key) {
    return message?.extra?.inlay_stream?.images?.[key] ?? null;
}

function cancelJob(job, reason) {
    if (!ACTIVE.has(job.state)) return false;
    job.state = 'cancelled';
    job.error = reason;
    job.abort.abort();
    return true;
}

/* ------------------------------------------------------------------------------------------------
 * Scanning the stream
 * ---------------------------------------------------------------------------------------------- */

function scan(g, text) {
    // Profiles first: an image tag later in the same chunk must see them.
    const fresh = findProfiles(text).filter((p) => !g.seenProfiles.has(profileSeenKey(p)));
    if (fresh.length) storeProfiles(g, fresh);
    if (!g.message) return;
    const s = settings();
    for (const tag of findImageTags(text)) {
        if (g.seenTags.has(tag.key)) continue;
        g.seenTags.add(tag.key);
        // Already rendered (a continued reply): nothing to do.
        if (storedImage(g.message, tag.key)) continue;
        if (g.count >= s.maxImagesPerReply) {
            g.overCap.add(tag.key);
            continue;
        }
        g.count += 1;
        startJob({ message: g.message, swipeId: g.swipeId, gen: g }, tag);
    }
}

function profileSeenKey(p) {
    return `${p.name} ${p.outfit}`.toLowerCase();
}

/** Merges profiles the model just wrote into the chat's list (the user's own is skipped unless persona profiles are on). */
function storeProfiles(g, found) {
    for (const p of found) g.seenProfiles.add(profileSeenKey(p));
    const name = userName();
    const fresh = name && !settings().personaProfiles ? found.filter((p) => !isUserName(p.name, name)) : found;
    if (!fresh.length || !hasChat()) return;
    const items = fresh.map((p) => ({ name: p.name, aliases: p.aliases, tag: p.tag, tags: p.tags, outfit: p.outfit }));
    setProfiles(mergeModelProfiles(getProfiles(), items));
    console.info(LOG, `Stored ${fresh.length} character profile(s): ${fresh.map((p) => (p.outfit ? `${p.name}.${p.outfit}` : p.name)).join(', ')}`);
}

/* ------------------------------------------------------------------------------------------------
 * Jobs
 * ---------------------------------------------------------------------------------------------- */

/** @param {{message: object, swipeId: number, gen: Gen|null}} owner */
function startJob(owner, tag, { manual = false } = {}) {
    const previous = latestJob(owner.message, owner.swipeId, tag.key);
    if (previous) cancelJob(previous, 'replaced');
    /** @type {Job} */
    const job = {
        key: tag.key,
        tag,
        message: owner.message,
        swipeId: owner.swipeId,
        gen: owner.gen,
        state: 'queued',
        result: null,
        error: '',
        abort: new AbortController(),
        manual,
        ...imageSize(settings()),
    };
    jobs.push(job);
    prune();
    queue = queue.then(() => runJob(job)).catch((error) => console.error(LOG, error));
    rerender(job);
    return job;
}

/** Hover text of a finished image: the base prompt, then each NovelAI character prompt. */
function promptTitle({ prompt, characters }) {
    return [prompt, ...characters.map((c, i) => `Character ${i + 1}: ${c}`)].join('\n');
}

/** Everything the image backend needs for one tag, with the open chat's profiles and card LoRAs. */
function composeRequest(tag, s) {
    const composed = composeStreamPrompt(tag, s, getProfiles(), { userName: userName(), target: imageTarget(s), cardLoras: chatCardLoras(getCards()) });
    const clean = (value) => (s.blankToSpace ? blankToSpace(value) : value);
    return {
        prompt: clean(composed.prompt),
        negativePrompt: clean(composed.negativePrompt),
        characters: composed.characters.map(clean),
        loras: composed.loras,
        missingProfiles: composed.missingProfiles,
        ...imageSize(s),
    };
}

/** Sends a composed request to the image backend and records it for the prompt inspector. */
async function renderImage(s, request, purpose, tag) {
    const { prompt, negativePrompt, characters, loras, missingProfiles, width, height } = request;
    const started = Date.now();
    const entry = { at: new Date().toISOString(), purpose, tag: tag.raw, backend: s.backend, prompt, negativePrompt, characters, loras, missingProfiles, width, height, model: '', seed: '', url: '', error: '' };
    console.info(LOG, 'Rendering', { tag: tag.raw, prompt, negativePrompt, characters, loras, missingProfiles });
    try {
        const result = await generateImage(s.backend, request);
        Object.assign(entry, result);
        return result;
    } catch (error) {
        entry.error = String(error?.message ?? error);
        throw error;
    } finally {
        if (settings().inspectorEnabled) {
            entry.durationMs = Date.now() - started;
            inspectorEntries.unshift(entry);
            inspectorEntries.length = Math.min(inspectorEntries.length, INSPECTOR_LIMIT);
            inspectorAppended();
        }
    }
}

async function runJob(job) {
    if (job.state === 'cancelled') return afterJob(job);
    // A copy: switching settings profiles meanwhile must not mix two setups in one image.
    const s = { ...settings() };
    const request = { ...composeRequest(job.tag, s), signal: job.abort.signal };
    const { missingProfiles } = request;
    if (missingProfiles.length) console.warn(LOG, `No profile for ${missingProfiles.join(', ')}; rendering without their appearance.`);
    job.width = request.width;
    job.height = request.height;
    try {
        if (s.reviewPrompts) {
            job.state = 'review';
            rerender(job);
            const decision = await reviewPrompt({ ...request, tag: job.tag.raw }, job.abort.signal);
            if (job.state === 'cancelled') return afterJob(job);
            if (decision.action === 'skip') {
                job.state = 'cancelled';
                job.error = 'Skipped in review.';
                return afterJob(job);
            }
            request.prompt = decision.prompt || request.prompt;
            request.negativePrompt = decision.negativePrompt;
            request.characters = decision.characters;
        }
        job.state = 'rendering';
        rerender(job);
        const { url } = await renderImage(s, request, 'stream', job.tag);
        if (job.state !== 'rendering') return afterJob(job);
        job.result = { url, width: request.width, height: request.height, prompt: promptTitle(request) };
        job.state = 'done';
    } catch (error) {
        if (job.state === 'cancelled' || error?.name === 'AbortError') {
            job.state = 'cancelled';
        } else {
            job.state = 'failed';
            job.error = String(error?.message ?? error);
            console.warn(LOG, 'Illustration failed:', job.error);
            toastr.error(job.error.slice(0, 300), 'Inlay Stream: illustration failed');
        }
    }
    return afterJob(job);
}

/** A job reached a final state. Before the reply is stored the formatter shows it from memory; after, it's written into the message. */
function afterJob(job) {
    if (job.gen && !job.gen.finalized) return rerender(job);
    const c = ctx();
    const index = c.chat.indexOf(job.message);
    if (index < 0) return;
    if (job.state === 'done' && job.result) {
        storeImage(job.message, job.swipeId, job.key, job.result);
        c.saveChat();
    } else if (job.state === 'cancelled' && !job.manual) {
        editSwipeText(job.message, job.swipeId, (text) => dropTag(text, job.key));
        c.saveChat();
    }
    rerender(job);
}

function storeImage(message, swipeId, key, result) {
    const write = (extra) => {
        extra.inlay_stream ??= {};
        extra.inlay_stream.images ??= {};
        extra.inlay_stream.images[key] = { url: result.url, width: result.width, height: result.height, prompt: result.prompt };
    };
    if (swipeOf(message) === swipeId) {
        message.extra ??= {};
        write(message.extra);
    }
    const info = Array.isArray(message.swipe_info) ? message.swipe_info[swipeId] : null;
    if (info && typeof info === 'object') {
        info.extra ??= {};
        write(info.extra);
    }
}

/** Removes one tag from a reply (a cancelled illustration), with the blank lines around it. */
function dropTag(text, key) {
    return removeImageTags(text, new Set([key])).replace(/\n{3,}/gu, '\n\n');
}

/** Changes the text of one swipe of a message (and `mes` when it's the shown swipe). */
function editSwipeText(message, swipeId, transform) {
    if (swipeOf(message) === swipeId) message.mes = transform(message.mes);
    if (Array.isArray(message.swipes) && typeof message.swipes[swipeId] === 'string') message.swipes[swipeId] = transform(message.swipes[swipeId]);
}

/** Re-renders the job's message when it's on screen and not mid-stream (the stream re-renders on every token anyway). */
function rerender(job) {
    const message = job.message;
    if (!message || swipeOf(message) !== job.swipeId) return;
    if (gen && gen.streaming && gen.message === message) return;
    const c = ctx();
    const index = c.chat.indexOf(message);
    if (index >= 0) c.updateMessageBlock(index, message);
}

/** The reply is stored: remove profiles, dropped and cancelled tags, and write finished images into it. */
function finalize(g, messageId) {
    const c = ctx();
    const message = c.chat[messageId];
    g.streaming = false;
    if (!message || message.is_user) {
        g.finalized = true;
        return;
    }
    if (g.message && g.message !== message) console.warn(LOG, 'The finished reply is not the streamed message; using the finished one.');
    g.message = message;
    g.swipeId = swipeOf(message);
    for (const job of jobs) {
        if (job.gen !== g) continue;
        job.message = message;
        job.swipeId = g.swipeId;
    }
    if (settings().enabled && !g.stopped) scan(g, message.mes);
    g.finalized = true;
    if (gen === g) gen = null;

    const hadProfiles = /<inlay-char/i.test(message.mes);
    editSwipeText(message, g.swipeId, (text) => {
        let out = stripProfiles(text);
        out = mapImageTags(out, (tag) => {
            if (g.overCap.has(tag.key)) return '';
            const job = latestJob(message, g.swipeId, tag.key);
            if (job && job.gen === g && job.state === 'cancelled') return '';
            return tag.raw;
        });
        if (g.stopped) out = hideIncomplete(out);
        out = out.replace(/\n{3,}/gu, '\n\n');
        return hadProfiles ? out.replace(/^\s+/u, '') : out;
    });
    for (const job of jobs) {
        if (job.gen === g && job.state === 'done' && job.result) storeImage(message, g.swipeId, job.key, job.result);
    }
    c.updateMessageBlock(messageId, message);
    c.saveChat();
}

/* ------------------------------------------------------------------------------------------------
 * Events
 * ---------------------------------------------------------------------------------------------- */

function onGenerationStarted(type, _params, dryRun) {
    // A quiet prompt (another extension) or an impersonation is not a reply: leave the reply being tracked alone.
    if (dryRun || SKIP_TYPES.has(type)) return;
    if (!settings().enabled) {
        gen = null;
        return;
    }
    gen = newGen(type);
    if (type === 'swipe') {
        // A new swipe starts with the previous swipe's `extra`; its images belong to that swipe (kept in its swipe_info).
        const last = ctx().chat.at(-1);
        if (last?.extra?.inlay_stream) {
            last.extra = { ...last.extra };
            delete last.extra.inlay_stream;
        }
    }
    if (type === 'continue') {
        // The continued text is already handled: only new tags and profiles count.
        const last = ctx().chat.at(-1);
        for (const tag of findImageTags(last?.mes ?? '')) gen.seenTags.add(tag.key);
        for (const p of findProfiles(last?.mes ?? '')) gen.seenProfiles.add(profileSeenKey(p));
    }
}

function onStreamToken(text) {
    const g = gen;
    if (!g || g.finalized || g.stopped || typeof text !== 'string') return;
    if (!g.message) {
        const c = ctx();
        const message = c.chat.at(-1);
        if (!message || message.is_user) return;
        g.message = message;
        g.swipeId = swipeOf(message);
    }
    const chunk = text.length >= g.lastLength ? text.slice(g.lastLength) : text;
    g.lastLength = text.length;
    // Only a closing character can complete a tag or a profile.
    if (!chunk.includes('}') && !chunk.includes('>')) return;
    scan(g, text);
}

function onMessageReceived(messageId, type) {
    const id = Number(messageId);
    if (!Number.isInteger(id) || id < 0) return;
    let g = gen;
    if (!g || g.finalized) {
        // A reply that didn't announce itself (e.g. streaming mode switched on mid-generation).
        if (!settings().enabled || type === 'first_message' || SKIP_TYPES.has(type)) return;
        const text = ctx().chat[id]?.mes ?? '';
        if (!text.includes('{[') && !/<inlay-char/i.test(text)) return;
        g = newGen(String(type ?? ''));
    }
    finalize(g, id);
}

function onGenerationStopped() {
    const g = gen;
    if (!g || g.finalized) return;
    g.stopped = true;
    let cancelled = 0;
    for (const job of jobs) if (job.gen === g && cancelJob(job, 'generation stopped')) cancelled += 1;
    if (cancelled) console.info(LOG, `Generation stopped: cancelled ${cancelled} unfinished illustration(s).`);
}

function onGenerationEnded() {
    // MESSAGE_RECEIVED normally follows; a failed swipe / continue never sends it.
    const g = gen;
    if (!g || g.finalized) return;
    setTimeout(() => {
        if (g.finalized || gen !== g) return;
        for (const job of jobs) if (job.gen === g) cancelJob(job, 'generation ended without a reply');
        const index = g.message ? ctx().chat.indexOf(g.message) : -1;
        if (index >= 0) finalize(g, index);
        else {
            g.finalized = true;
            gen = null;
        }
    }, 1500);
}

function onMessageSwiped(messageId) {
    const message = ctx().chat[Number(messageId)];
    if (!message) return;
    const current = swipeOf(message);
    const touched = new Set();
    for (const job of jobs) {
        if (job.message !== message || job.swipeId === current) continue;
        if (cancelJob(job, 'swiped away') && !job.manual) {
            touched.add(job.swipeId);
            editSwipeText(message, job.swipeId, (text) => dropTag(text, job.key));
        }
    }
    if (touched.size) {
        console.info(LOG, 'Swiped: cancelled the unfinished illustrations of the previous swipe.');
        ctx().saveChat();
    }
}

function onSwipeDeleted({ messageId, swipeId } = {}) {
    const message = ctx().chat[Number(messageId)];
    if (!message) return;
    for (const job of jobs) {
        if (job.message !== message) continue;
        if (job.swipeId === swipeId) cancelJob(job, 'swipe deleted');
        else if (job.swipeId > swipeId) job.swipeId -= 1;
    }
}

function onMessageDeleted() {
    const chat = ctx().chat;
    for (const job of jobs) if (job.message && !chat.includes(job.message)) cancelJob(job, 'message deleted');
    if (gen?.message && !chat.includes(gen.message)) gen = null;
}

function onChatChanged() {
    for (const job of jobs) cancelJob(job, 'chat changed');
    jobs = [];
    gen = null;
    refreshProfiles();
    refreshCards();
}

/* ------------------------------------------------------------------------------------------------
 * Display (MessageFormatter hooks)
 * ---------------------------------------------------------------------------------------------- */

/** Display HTML per slot token: inserted after Markdown, so Markdown and regex scripts never touch it. */
const slots = new Map();
let slotSeq = 0;

function slot(html) {
    if (!html) return '';
    if (slots.size > 500) slots.clear();
    const token = `INLAYSLOT${(slotSeq++).toString(36)}X`;
    slots.set(token, html);
    return `\n\n${token}\n\n`;
}

function displayFor(message, tag, streamingThis) {
    if (streamingThis && gen.overCap.has(tag.key)) return '';
    const swipeId = swipeOf(message);
    const job = message ? latestJob(message, swipeId, tag.key) : null;
    const { width: w, height: h } = job ?? imageSize(settings());
    if (job && ACTIVE.has(job.state)) return renderPlaceholder(job.state, tag.key, tag.names, '', w, h);
    const stored = storedImage(message, tag.key);
    if (stored) return renderStreamImage({ key: tag.key, ...stored });
    if (job?.state === 'done' && job.result) return renderStreamImage({ key: tag.key, ...job.result });
    if (job?.state === 'failed') return renderPlaceholder('failed', tag.key, tag.names, job.error, w, h);
    if (job?.state === 'cancelled' && !job.manual) return '';
    if (streamingThis) return renderPlaceholder('queued', tag.key, tag.names, '', w, h);
    return renderPlaceholder('missing', tag.key, tag.names, '', w, h);
}

function beforeRegexHook(mes, info) {
    if (info.isUser || info.isReasoning || typeof mes !== 'string') return mes;
    const message = ctx().chat[Number(info.messageId)] ?? null;
    const streamingThis = !!(gen && gen.streaming && !gen.finalized && message && gen.message === message);
    // Fast exit: no tag / profile, and no half-written one at the end of a stream.
    if (!/\{\[|<inlay-char/i.test(mes) && !(streamingThis && /[{<][^{<]{0,11}$/u.test(mes))) return mes;
    let out = stripProfiles(mes);
    if (streamingThis) out = hideIncomplete(out);
    out = mapImageTags(out, (tag) => slot(displayFor(message, tag, streamingThis)));
    return out;
}

function afterMarkdownHook(mes) {
    if (typeof mes !== 'string' || !mes.includes('INLAYSLOT')) return mes;
    const fill = (_match, token) => {
        const html = slots.get(token);
        slots.delete(token);
        return html ?? '';
    };
    // Normally its own paragraph; a token inside a list item or blockquote is replaced where it stands.
    return mes.replace(/<p>\s*(INLAYSLOT[0-9a-z]+X)\s*<\/p>/gu, fill).replace(/(INLAYSLOT[0-9a-z]+X)/gu, fill);
}

/** Render / reroll / cancel / copy buttons on placeholders and images. */
function onChatClick(event) {
    const button = event.target.closest?.('.custom-inlay-stream-action');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const c = ctx();
    const messageId = Number(button.closest('.mes')?.getAttribute('mesid'));
    const message = c.chat[messageId];
    const key = button.dataset.inlayKey;
    if (!message || !key) return;
    const swipeId = swipeOf(message);
    const action = button.dataset.inlayAction;
    if (action === 'cancel') {
        const job = latestJob(message, swipeId, key);
        if (job) {
            cancelJob(job, 'cancelled by you');
            if (job.gen && !job.gen.finalized) rerender(job);
        }
        return;
    }
    if (action === 'copy') return copyText((storedImage(message, key) ?? latestJob(message, swipeId, key)?.result)?.prompt ?? '');
    if (gen && gen.streaming && gen.message === message) return toastr.info('Wait until the reply has finished.');
    const tag = findImageTags(message.mes).find((t) => t.key === key);
    if (!tag) return toastr.warning('That tag is no longer in the message.');
    startJob({ message, swipeId, gen: null }, tag, { manual: true });
}

/* ------------------------------------------------------------------------------------------------
 * Prompt: instruction, placeholder, history
 * ---------------------------------------------------------------------------------------------- */

/** `generate_interceptor` (manifest): runs on a copy of the chat before the prompt is built. */
globalThis.inlayStreamInterceptor = async function (chat, _contextSize, _abort, type) {
    const s = settings();
    const active = s.enabled && !SKIP_TYPES.has(type);
    const keepTags = active && s.keepTagsInHistory;
    for (const message of chat) {
        if (typeof message?.mes !== 'string' || (!message.mes.includes('{[') && !/<inlay-char/i.test(message.mes))) continue;
        // The interceptor gets shallow copies of the messages: changing `mes` here doesn't touch the stored chat.
        let text = stripProfiles(message.mes);
        if (!keepTags) text = removeImageTags(text);
        message.mes = text;
    }
    const c = ctx();
    pendingInstruction = active ? currentInstruction() : '';
    if (!active || s.injection === 'placeholder-only') {
        c.setExtensionPrompt(EXTENSION_PROMPT_KEY, '', IN_CHAT, 0);
        return;
    }
    const value = `${MARK_START}${pendingInstruction}${MARK_END}`;
    if (s.injection === 'system-start') c.setExtensionPrompt(EXTENSION_PROMPT_KEY, value, IN_PROMPT, 0, false, ROLE_SYSTEM);
    else c.setExtensionPrompt(EXTENSION_PROMPT_KEY, value, IN_CHAT, s.depth, false, ROLE_SYSTEM);
};

/** The placeholder gets the instruction; the injected copy is dropped then (otherwise only its markers). */
function fillPlaceholder(text, hasPlaceholder) {
    let out = text.replace(MARKED, (_m, inner) => (hasPlaceholder ? '' : inner));
    if (out.includes(STREAM_PLACEHOLDER)) out = out.split(STREAM_PLACEHOLDER).join(pendingInstruction);
    return out;
}

function needsWork(text) {
    return typeof text === 'string' && (text.includes(STREAM_PLACEHOLDER) || text.includes(MARK_START));
}

function onChatCompletionPromptReady(data) {
    if (!Array.isArray(data?.chat)) return;
    const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => (p?.type === 'text' ? p.text ?? '' : '')).join('\n') : '');
    if (!data.chat.some((m) => needsWork(textOf(m)))) return;
    const hasPlaceholder = data.chat.some((m) => textOf(m).includes(STREAM_PLACEHOLDER));
    const emptied = new Set();
    for (const m of data.chat) {
        if (typeof m?.content === 'string') {
            if (!needsWork(m.content)) continue;
            m.content = fillPlaceholder(m.content, hasPlaceholder);
            if (!m.content.trim()) emptied.add(m);
        } else if (Array.isArray(m?.content)) {
            for (const part of m.content) if (part?.type === 'text' && needsWork(part.text)) part.text = fillPlaceholder(part.text, hasPlaceholder);
        }
    }
    if (emptied.size) {
        for (let i = data.chat.length - 1; i >= 0; i--) if (emptied.has(data.chat[i])) data.chat.splice(i, 1);
    }
}

function onTextCompletionPromptReady(data) {
    if (!needsWork(data?.prompt)) return;
    data.prompt = fillPlaceholder(data.prompt, data.prompt.includes(STREAM_PLACEHOLDER));
}

/* ------------------------------------------------------------------------------------------------
 * Init
 * ---------------------------------------------------------------------------------------------- */

async function testRender(tag) {
    const s = { ...settings() };
    const request = { ...composeRequest(tag, s), signal: new AbortController().signal };
    const { url } = await renderImage(s, request, 'test', tag);
    return { url, prompt: promptTitle(request) };
}

(function init() {
    const c = ctx();
    if (!c.messageFormatter?.addHook) {
        toastr.error('Inlay Stream needs SillyTavern 1.19.0 or newer (message formatter hooks).', 'Inlay Stream', { timeOut: 0 });
        console.error(LOG, 'getContext().messageFormatter is missing; SillyTavern is too old.');
        return;
    }
    settings();
    const formatter = c.messageFormatter;
    formatter.addHook(beforeRegexHook, { stage: formatter.stage.BEFORE_REGEX, order: formatter.order.EARLY });
    formatter.addHook(afterMarkdownHook, { stage: formatter.stage.AFTER_MARKDOWN, order: formatter.order.LATE });

    const { eventSource, eventTypes } = c;
    eventSource.on(eventTypes.GENERATION_STARTED, onGenerationStarted);
    eventSource.on(eventTypes.STREAM_TOKEN_RECEIVED, onStreamToken);
    eventSource.on(eventTypes.MESSAGE_RECEIVED, onMessageReceived);
    eventSource.on(eventTypes.GENERATION_STOPPED, onGenerationStopped);
    eventSource.on(eventTypes.GENERATION_ENDED, onGenerationEnded);
    eventSource.on(eventTypes.MESSAGE_SWIPED, onMessageSwiped);
    eventSource.on(eventTypes.MESSAGE_SWIPE_DELETED, onSwipeDeleted);
    eventSource.on(eventTypes.MESSAGE_DELETED, onMessageDeleted);
    eventSource.on(eventTypes.CHAT_CHANGED, onChatChanged);
    eventSource.on(eventTypes.GROUP_UPDATED, refreshCards);
    eventSource.on(eventTypes.CHARACTER_RENAMED, onCharacterRenamed);
    eventSource.on(eventTypes.CHARACTER_DELETED, onCharacterDeleted);
    eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, onChatCompletionPromptReady);
    eventSource.on(eventTypes.GENERATE_AFTER_COMBINE_PROMPTS, onTextCompletionPromptReady);
    document.getElementById('chat')?.addEventListener('click', onChatClick, true);

    initSettingsUi({
        settings, saveSettings, getProfiles, setProfiles, hasChat, testRender, composeRequest, getCards, setCardLoras,
        instructionPreview: currentInstruction,
        inspectorEntries,
    });
    updateComposed();
    console.info(LOG, 'Loaded.');
})();
