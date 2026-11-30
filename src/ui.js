/**
 * Settings panel (Extensions → Inlay Stream) and the prompt review dialog. Mirrors the Lumiverse fork's streaming
 * settings page and profile editor (`frontend/overlay/settings/fork.tsx`).
 */
import { blankToSpace, DEFAULT_OUTFIT, DEFAULT_STREAM_INSTRUCTION, defaultSettings, STREAM_PLACEHOLDER } from './settings.js';
import { composeStreamPrompt, escapeHtml, findImageTags, splitCsv } from './markup.js';
import { describeComfy } from './backend.js';

const ctx = () => SillyTavern.getContext();
const SAMPLE_TAG = '{[Ichika, Asuna] 2girls, {rating}, pov, upper body, indoors, cafe, window, potted plant, wooden table, coffee cup, afternoon, sunlight, smile, looking at viewer, sitting}';

/**
 * @typedef {object} UiApi
 * @property {() => ReturnType<typeof defaultSettings>} settings
 * @property {() => void} saveSettings
 * @property {() => object[]} getProfiles
 * @property {(list: object[]) => void} setProfiles
 * @property {() => boolean} hasChat
 * @property {() => string} instructionPreview
 * @property {(prompt: string, negativePrompt: string) => Promise<string>} testRender
 */

/** @type {UiApi} */
let api;
let root;
let sample = null;
let profileDraft = [];
let profileSaveTimer = null;
let pendingProfileRefresh = false;

function el(selector) {
    return root.querySelector(selector);
}

function html() {
    const row = (label, control, hint = '') => `<div class="inlay-row"><span class="inlay-label">${label}</span>${control}</div>${hint ? `<small class="inlay-hint">${hint}</small>` : ''}`;
    const check = (key, label, hint = '') => `<label class="checkbox_label" title="${escapeHtml(hint)}"><input type="checkbox" data-key="${key}"><span>${label}</span></label>${hint ? `<small class="inlay-hint">${hint}</small>` : ''}`;
    return `
<div class="inlay-stream-settings">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>Inlay Stream</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <small class="inlay-hint">Your roleplay model writes the image tags itself while it replies. At the start of a reply it writes a hidden profile for every new character (<code>&lt;inlay-char name="…"&gt;look&lt;/inlay-char&gt;</code>) and their outfits (<code>name="Mika.swimsuit"</code>). Where a picture fits it writes <code>{[Names] tags}</code>. Each finished tag goes to the image model at once, and the picture replaces the tag. Stopping, swiping or regenerating cancels the images that aren't done.</small>

      <h4>Mode</h4>
      ${check('enabled', 'Streaming mode', 'Inject the instruction and render images from the tags the model writes.')}
      ${row('Where the instruction goes', `<select class="text_pole" data-key="injection">
          <option value="depth">System message at depth</option>
          <option value="system-start">Append to the main system prompt</option>
          <option value="placeholder-only">Only where I put the placeholder</option>
        </select>`, `A <code>${STREAM_PLACEHOLDER}</code> placeholder anywhere in your prompt (preset prompt, lorebook entry, author's note, …) is always replaced with the instruction. Without one, this setting decides.`)}
      <div class="inlay-depth-row">${row('Depth', '<input class="text_pole inlay-num" type="number" min="0" max="50" step="1" data-key="depth">', '0 = after the last message, 1 = before your latest message.')}</div>

      <h4>Instruction for the roleplay model</h4>
      <small class="inlay-hint">Placeholders: <code>{{known_characters}}</code> (stored profiles), <code>{{rating_tags}}</code>, <code>{{max_images}}</code>, <code>{{user}}</code>.</small>
      <textarea class="text_pole inlay-mono" rows="12" data-key="instruction"></textarea>
      <div class="inlay-buttons">
        <div class="menu_button inlay-reset-instruction">Reset to default</div>
        <div class="menu_button inlay-preview-instruction">Preview for the current chat</div>
      </div>
      ${check('knownWithTags', 'List appearance tags of known characters', 'Show the model each stored profile\'s tags, not just the names. Costs more tokens.')}

      <h4>Prompt composition</h4>
      <small class="inlay-hint">The model writes <code>{[Names] count tags, rating, scene}</code>. The first rating tag splits its tags into <code>{before}</code> and <code>{after}</code>. The template then places your artist tags and each named character's stored look.</small>
      ${row('Rating tags', '<input class="text_pole" type="text" data-key="ratingTags">')}
      ${row('Prompt template', '<input class="text_pole" type="text" data-key="composeTemplate">', '{quality} · {rating} · {before} = count tags before the rating · {character_tags} = e.g. amiya (arknights) · {artist} · {appearance} · {characters} = per-character template · {after} = scene tags after the rating · {description} = sentences after the tags\' period. Empty parts and extra commas are dropped.')}
      ${row('One character', '<input class="text_pole" type="text" data-key="characterTemplate">', '{name} {tag} (character tag) {tags} (body) {outfit} (the outfit worn: Mika.swimsuit, else default). Without {outfit}, the outfit goes into {tags}.')}
      ${row('Artist tags', '<textarea class="text_pole" rows="2" data-key="artistTags"></textarea>')}
      ${row('Quality tags', '<textarea class="text_pole" rows="2" data-key="qualityTags"></textarea>')}
      ${row('Negative prompt', '<textarea class="text_pole" rows="2" data-key="negativePrompt"></textarea>')}
      ${row('Try it: a tag as the model would write it', '<input class="text_pole inlay-sample" type="text">', 'Uses this chat\'s profiles below.')}
      <div class="inlay-composed-head"><b>Sent prompt</b><span class="inlay-missing"></span><span class="menu_button fa-solid fa-copy inlay-copy-composed" title="Copy"></span></div>
      <pre class="inlay-pre inlay-composed"></pre>

      <h4>Images</h4>
      ${row('Image backend', `<select class="text_pole" data-key="backend">
          <option value="comfy">ComfyUI (from Image Generation settings)</option>
          <option value="imagine">Image Generation extension, any source (/imagine)</option>
        </select>`)}
      <small class="inlay-hint inlay-backend-info"></small>
      <div class="inlay-buttons"><div class="menu_button inlay-test-render">Render the sample above</div></div>
      ${row('Size', '<span class="inlay-size"><input class="text_pole inlay-num" type="number" min="64" max="4096" step="8" data-key="width"> × <input class="text_pole inlay-num" type="number" min="64" max="4096" step="8" data-key="height"></span>', 'Width × height in pixels.')}
      ${row('Images per reply', '<input class="text_pole inlay-num" type="number" min="1" max="12" step="1" data-key="maxImagesPerReply">', 'Tags beyond this are dropped.')}
      ${check('reviewPrompts', 'Review each prompt before sending', 'A dialog shows the composed prompt. You can edit it, then send or skip.')}
      ${check('escapeParentheses', 'Escape parentheses in tags', 'amiya (arknights) → amiya \\(arknights\\). ComfyUI reads bare parentheses as weights.')}
      ${check('blankToSpace', 'Replace ⠀ with normal spaces', 'Turns braille blanks (U+2800) into spaces in every prompt sent to the image model.')}
      ${check('keepTagsInHistory', 'Keep tags in chat history', 'Older replies show the model their tags instead of nothing, so it keeps the format. Off = tags are removed from the prompt.')}

      <h4 class="inlay-profiles-title">Character profiles</h4>
      <small class="inlay-hint">The model writes these, and each chat has its own list. If you edit one, it's marked yours and the model can't overwrite it (it can still add outfits). Names are matched to the names inside <code>[ ]</code>, case-insensitive, then by first name. <code>[Mika.swimsuit]</code> uses her body tags plus the "swimsuit" outfit; <code>[Mika]</code> uses "default". Keep clothing out of the body tags, or it mixes with every outfit.</small>
      <div class="inlay-profiles"></div>
      <div class="inlay-buttons"><div class="menu_button inlay-add-profile">Add profile</div></div>
    </div>
  </div>
</div>`;
}

/** @param {UiApi} uiApi */
export function initSettingsUi(uiApi) {
    api = uiApi;
    const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    const wrapper = document.createElement('div');
    wrapper.innerHTML = html();
    root = wrapper.firstElementChild;
    host.append(root);

    fillSettings();
    // The Image Generation settings (ComfyUI URL / workflow) may have changed since: refresh when the drawer opens.
    el('.inline-drawer-toggle').addEventListener('click', () => setTimeout(updateDependent, 0));
    root.addEventListener('input', onSettingInput);
    root.addEventListener('change', onSettingInput);
    el('.inlay-sample').addEventListener('input', (e) => {
        sample = /** @type {HTMLInputElement} */ (e.target).value;
        updateComposed();
    });
    el('.inlay-reset-instruction').addEventListener('click', () => {
        api.settings().instruction = DEFAULT_STREAM_INSTRUCTION;
        el('[data-key="instruction"]').value = DEFAULT_STREAM_INSTRUCTION;
        api.saveSettings();
    });
    el('.inlay-preview-instruction').addEventListener('click', showInstructionPreview);
    el('.inlay-copy-composed').addEventListener('click', () => copyText(el('.inlay-composed').textContent));
    el('.inlay-test-render').addEventListener('click', testRender);
    el('.inlay-add-profile').addEventListener('click', () => {
        if (!api.hasChat()) return toastr.info('Open a chat first: profiles are stored per chat.');
        profileDraft.push({ name: '', aliases: [], tag: '', tags: '', outfits: [{ name: DEFAULT_OUTFIT, tags: '' }], source: 'user', updatedAt: new Date().toISOString() });
        renderProfiles();
    });
    const profiles = el('.inlay-profiles');
    profiles.addEventListener('input', onProfileInput);
    profiles.addEventListener('click', onProfileClick);
    profiles.addEventListener('focusout', () => {
        setTimeout(() => {
            if (pendingProfileRefresh && !profiles.contains(document.activeElement)) refreshProfiles();
        }, 0);
    });
    refreshProfiles();
}

function fillSettings() {
    const s = api.settings();
    for (const input of root.querySelectorAll('[data-key]')) {
        const key = input.dataset.key;
        if (input.type === 'checkbox') input.checked = !!s[key];
        else input.value = String(s[key] ?? '');
    }
    updateDependent();
}

function onSettingInput(event) {
    const input = event.target;
    const key = input?.dataset?.key;
    if (!key) return;
    const s = api.settings();
    const defaults = defaultSettings();
    if (input.type === 'checkbox') {
        s[key] = input.checked;
    } else if (input.type === 'number') {
        const n = Math.round(Number(input.value));
        if (!Number.isFinite(n)) return;
        s[key] = Math.min(Number(input.max) || n, Math.max(Number(input.min) || 0, n));
    } else {
        s[key] = input.value;
        // Empty templates fall back to the default (as the settings normalization does on load).
        if (['instruction', 'composeTemplate', 'characterTemplate'].includes(key) && !input.value.trim() && event.type === 'change') {
            s[key] = defaults[key];
            input.value = defaults[key];
        }
    }
    api.saveSettings();
    updateDependent();
}

function updateDependent() {
    const s = api.settings();
    el('.inlay-depth-row').style.display = s.injection === 'depth' ? '' : 'none';
    const info = el('.inlay-backend-info');
    if (s.backend === 'comfy') {
        const comfy = describeComfy();
        info.innerHTML = comfy.url
            ? `Uses <b>${escapeHtml(comfy.url)}</b> and the workflow <b>${escapeHtml(comfy.workflow || '(none)')}</b>${comfy.runpod ? ' (RunPod serverless)' : ''}, plus the seed, model, sampler, steps and CFG from Extensions → Image Generation. The workflow needs <code>"%prompt%"</code> (and normally <code>"%negative_prompt%"</code>, <code>"%width%"</code>, <code>"%height%"</code>, <code>"%seed%"</code>). The Image Generation prompt prefixes are not added.`
            : 'Set up ComfyUI in Extensions → Image Generation first (source ComfyUI: URL and workflow). The source can be switched back afterwards; its ComfyUI settings are kept.';
    } else {
        info.innerHTML = 'Uses whatever source is selected in Extensions → Image Generation, through its /imagine command. That extension adds its "Common prompt prefix" and negative prompt, and shows its own progress toast.';
    }
    updateComposed();
}

function composedSample() {
    const s = api.settings();
    const text = sample ?? SAMPLE_TAG.replace('{rating}', splitCsv(s.ratingTags)[0] ?? 'safe');
    const tag = findImageTags(text)[0];
    if (!tag) return { text, composed: null };
    const out = composeStreamPrompt(tag, s, api.getProfiles(), { userName: ctx().name1 });
    if (s.blankToSpace) {
        out.prompt = blankToSpace(out.prompt);
        out.negativePrompt = blankToSpace(out.negativePrompt);
    }
    return { text, composed: out };
}

export function updateComposed() {
    if (!root) return;
    const { text, composed } = composedSample();
    const input = el('.inlay-sample');
    if (document.activeElement !== input) input.value = text;
    const pre = el('.inlay-composed');
    const missing = el('.inlay-missing');
    if (!composed) {
        pre.textContent = 'The sample is not a valid tag. The format is {[Names] tags}.';
        missing.textContent = '';
        return;
    }
    pre.textContent = composed.prompt + (composed.negativePrompt ? `\n\nNegative: ${composed.negativePrompt}` : '') || '(empty)';
    missing.textContent = composed.missingProfiles.length ? ` · no profile: ${composed.missingProfiles.join(', ')}` : '';
}

async function testRender() {
    const { composed } = composedSample();
    if (!composed) return toastr.warning('The sample is not a valid tag.');
    const button = el('.inlay-test-render');
    if (button.classList.contains('disabled')) return;
    button.classList.add('disabled');
    button.textContent = 'Rendering…';
    try {
        const url = await api.testRender(composed.prompt, composed.negativePrompt);
        const { Popup, POPUP_TYPE } = ctx();
        const content = document.createElement('div');
        content.innerHTML = `<img src="${escapeHtml(url)}" style="max-width:100%;max-height:75vh;border-radius:8px;"><pre class="inlay-pre">${escapeHtml(composed.prompt)}</pre>`;
        await new Popup(content, POPUP_TYPE.TEXT, '', { wide: true, allowVerticalScrolling: true }).show();
    } catch (error) {
        toastr.error(String(error?.message ?? error), 'Inlay Stream: test render failed');
    } finally {
        button.classList.remove('disabled');
        button.textContent = 'Render the sample above';
    }
}

async function showInstructionPreview() {
    const { Popup, POPUP_TYPE } = ctx();
    const text = api.instructionPreview();
    const content = document.createElement('div');
    const enabled = api.settings().enabled;
    content.innerHTML = `<h3>Instruction for this chat</h3>${enabled ? '' : '<p><b>Streaming mode is off</b>, so nothing is injected right now.</p>'}<pre class="inlay-pre" style="text-align:left;max-height:60vh;"></pre>`;
    content.querySelector('pre').textContent = text;
    const popup = new Popup(content, POPUP_TYPE.TEXT, '', { wide: true, okButton: 'Close', customButtons: [{ text: 'Copy', result: 2, action: () => copyText(text) }], allowVerticalScrolling: true });
    await popup.show();
}

function copyText(text) {
    navigator.clipboard?.writeText(text).then(() => toastr.success('Copied.'), () => toastr.warning('Could not copy.'));
}

/* ------------------------------------------------------------------------------------------------
 * Profiles
 * ---------------------------------------------------------------------------------------------- */

/** Reloads the profile list from the chat (skipped while you're typing in it; done when you leave the field). */
export function refreshProfiles() {
    if (!root) return;
    const box = el('.inlay-profiles');
    if (box.contains(document.activeElement)) {
        pendingProfileRefresh = true;
        return;
    }
    pendingProfileRefresh = false;
    profileDraft = structuredClone(api.getProfiles());
    renderProfiles();
    updateComposed();
}

function renderProfiles() {
    const box = el('.inlay-profiles');
    const c = ctx();
    const label = !api.hasChat() ? '' : c.groupId ? ' · this group chat' : c.name2 ? ` · this chat with ${c.name2}` : ' · this chat';
    el('.inlay-profiles-title').textContent = `Character profiles${label}`;
    if (!api.hasChat()) {
        box.innerHTML = '<small class="inlay-hint">Open a chat to see its profiles.</small>';
        return;
    }
    if (!profileDraft.length) {
        box.innerHTML = '<small class="inlay-hint">No profiles yet. The model adds them as new characters appear.</small>';
        return;
    }
    box.innerHTML = profileDraft.map((p, i) => `
<div class="inlay-profile" data-index="${i}">
  <div class="inlay-profile-head">
    <input class="text_pole" data-field="name" placeholder="Name" value="${escapeHtml(p.name)}">
    <input class="text_pole" data-field="aliases" placeholder="Aliases (comma-separated)" value="${escapeHtml(p.aliases.join(', '))}">
    <input class="text_pole" data-field="tag" placeholder="Character tag, e.g. ichika (blue archive)" value="${escapeHtml(p.tag)}">
    <span class="inlay-badge ${p.source === 'user' ? 'inlay-badge-user' : ''}">${p.source === 'user' ? 'yours' : 'model'}</span>
    <span class="menu_button fa-solid fa-trash-can" data-action="delete-profile" title="Delete profile"></span>
  </div>
  <textarea class="text_pole" rows="2" data-field="tags" placeholder="Body tags (permanent look, no clothes)">${escapeHtml(p.tags)}</textarea>
  ${p.outfits.map((o, j) => `
  <div class="inlay-outfit" data-outfit="${j}">
    <input class="text_pole" data-field="outfit-name" placeholder="Outfit name" value="${escapeHtml(o.name)}">
    <textarea class="text_pole" rows="1" data-field="outfit-tags" placeholder="Outfit tags (clothes and accessories)">${escapeHtml(o.tags)}</textarea>
    <span class="menu_button fa-solid fa-xmark" data-action="delete-outfit" title="Delete outfit"></span>
  </div>`).join('')}
  <div class="inlay-buttons"><div class="menu_button" data-action="add-outfit">Add outfit</div></div>
</div>`).join('');
}

function onProfileInput(event) {
    const input = event.target;
    const card = input.closest('.inlay-profile');
    const field = input.dataset.field;
    if (!card || !field) return;
    const p = profileDraft[Number(card.dataset.index)];
    if (!p) return;
    const outfitRow = input.closest('.inlay-outfit');
    const outfit = outfitRow ? p.outfits[Number(outfitRow.dataset.outfit)] : null;
    if (field === 'name') p.name = input.value;
    else if (field === 'aliases') p.aliases = input.value.split(',').map((a) => a.trim()).filter(Boolean);
    else if (field === 'tag') p.tag = input.value;
    else if (field === 'tags') p.tags = input.value;
    else if (field === 'outfit-name' && outfit) outfit.name = input.value;
    else if (field === 'outfit-tags' && outfit) outfit.tags = input.value;
    markYours(p, card);
    scheduleProfileSave();
}

function markYours(p, card) {
    p.source = 'user';
    p.updatedAt = new Date().toISOString();
    const badge = card?.querySelector('.inlay-badge');
    if (badge) {
        badge.textContent = 'yours';
        badge.classList.add('inlay-badge-user');
    }
}

function onProfileClick(event) {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const card = button.closest('.inlay-profile');
    const index = Number(card?.dataset.index);
    const p = profileDraft[index];
    if (!p) return;
    const action = button.dataset.action;
    if (action === 'delete-profile') {
        profileDraft.splice(index, 1);
    } else if (action === 'add-outfit') {
        p.outfits.push({ name: p.outfits.some((o) => o.name.toLowerCase() === DEFAULT_OUTFIT) ? '' : DEFAULT_OUTFIT, tags: '' });
        markYours(p);
    } else if (action === 'delete-outfit') {
        p.outfits.splice(Number(button.closest('.inlay-outfit').dataset.outfit), 1);
        markYours(p);
    }
    renderProfiles();
    scheduleProfileSave();
}

function scheduleProfileSave() {
    clearTimeout(profileSaveTimer);
    profileSaveTimer = setTimeout(() => {
        // Nameless rows stay in the editor until they get a name; everything else is saved to the chat.
        const keep = profileDraft.filter((p) => p.name.trim());
        api.setProfiles(keep, { fromUi: true });
        updateComposed();
    }, 400);
}

/* ------------------------------------------------------------------------------------------------
 * Review dialog
 * ---------------------------------------------------------------------------------------------- */

/**
 * Asks before an image is sent. Resolves { action: 'send', prompt, negativePrompt } or { action: 'skip' }.
 * @param {{prompt: string, negativePrompt: string, tag: string, missing: string[]}} request
 * @param {AbortSignal} signal Closes the dialog (as a skip) when the job is cancelled.
 */
export async function reviewPrompt(request, signal) {
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
    const content = document.createElement('div');
    content.className = 'inlay-review';
    content.innerHTML = `
<h3>Review illustration prompt</h3>
<small class="inlay-hint">Tag the model wrote:</small>
<pre class="inlay-pre"></pre>
${request.missing.length ? `<small class="inlay-hint inlay-warn">No profile for: ${escapeHtml(request.missing.join(', '))}</small>` : ''}
<small class="inlay-hint">Prompt</small>
<textarea class="text_pole inlay-mono" rows="6" data-field="prompt"></textarea>
<small class="inlay-hint">Negative prompt</small>
<textarea class="text_pole inlay-mono" rows="2" data-field="negative"></textarea>`;
    content.querySelector('pre').textContent = request.tag;
    const promptBox = content.querySelector('[data-field="prompt"]');
    const negativeBox = content.querySelector('[data-field="negative"]');
    promptBox.value = request.prompt;
    negativeBox.value = request.negativePrompt;
    const popup = new Popup(content, POPUP_TYPE.CONFIRM, '', { okButton: 'Send', cancelButton: 'Skip', wide: true, leftAlign: true, allowVerticalScrolling: true });
    const onAbort = () => popup.complete(POPUP_RESULT.CANCELLED);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
        const result = await popup.show();
        if (signal.aborted || result !== POPUP_RESULT.AFFIRMATIVE) return { action: 'skip' };
        return { action: 'send', prompt: promptBox.value.trim(), negativePrompt: negativeBox.value.trim() };
    } finally {
        signal.removeEventListener('abort', onAbort);
    }
}
