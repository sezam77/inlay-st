/**
 * Settings panel (Extensions → Inlay Stream) and the prompt review dialog. Mirrors the Lumiverse fork's streaming
 * settings page and profile editor (`frontend/overlay/settings/fork.tsx`).
 */
import {
    DEFAULT_LORA_STRENGTH, DEFAULT_OUTFIT, DEFAULT_STREAM_INSTRUCTION, defaultSettings, MAX_PRESETS, MAX_STREAM_LORAS, newPreset, normalizeStreamLoras,
    presetMatches, presetValues, STREAM_PLACEHOLDER,
} from './settings.js';
import { escapeHtml, findImageTags, splitCsv } from './markup.js';
import { describeComfy, describeNovel, imageSize, imageTarget, listLoras } from './backend.js';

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
 * @property {(tag: object) => Promise<{url: string, prompt: string}>} testRender
 * @property {(tag: object, settings: object) => object} composeRequest
 * @property {() => {avatar: string, name: string, loras: object[]}[]} getCards
 * @property {(avatar: string, loras: object[]) => void} setCardLoras
 * @property {object[]} inspectorEntries Newest first; changes are announced through `inspectorAppended`.
 */

/** @type {UiApi} */
let api;
let root;
let sample = null;
let profileDraft = [];
let profileSaveTimer = null;
let pendingProfileRefresh = false;
/** LoRA rows as edited: rows without a LoRA stay here until one is chosen, the rest is saved at once. */
let loraDraft = [];
/** @type {{avatar: string, name: string, loras: object[]}[]} */
let cardDraft = [];
/** Installed LoRAs of `loraUrl`; empty = unknown, the rows then take typed file names. */
let loraNames = [];
let loraUrl = null;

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

      <h4>Settings profiles</h4>
      <small class="inlay-hint">Picking a profile loads its settings into this panel. Not part of a profile: the streaming on / off switch, the braille blank and prompt inspector switches, and the LoRAs of character cards.</small>
      <div class="inlay-preset-row"><select class="text_pole inlay-preset"></select><span class="inlay-badge inlay-preset-modified" title="The settings below differ from the saved profile.">modified</span></div>
      <div class="inlay-buttons">
        <div class="menu_button inlay-preset-update" title="Store the current settings in this profile">Update profile</div>
        <div class="menu_button inlay-preset-new" title="Save the current settings as a new profile">Save as new…</div>
        <div class="menu_button inlay-preset-rename">Rename</div>
        <div class="menu_button inlay-preset-delete">Delete</div>
      </div>

      <h4>Mode</h4>
      ${check('enabled', 'Streaming mode', 'Inject the instruction and render images from the tags the model writes.')}
      ${row('Where the instruction goes', `<select class="text_pole" data-key="injection">
          <option value="depth">System message at depth</option>
          <option value="system-start">Append to the main system prompt</option>
          <option value="placeholder-only">Only where I put the placeholder</option>
        </select>`, `A <code>${STREAM_PLACEHOLDER}</code> placeholder anywhere in your prompt (preset prompt, lorebook entry, author's note, …) is always replaced with the instruction. Without one, this setting decides.`)}
      <div class="inlay-depth-row">${row('Depth', '<input class="text_pole inlay-num" type="number" min="0" max="50" step="1" data-key="depth">', '0 = after the last message, 1 = before your latest message.')}</div>

      <h4>Instruction for the roleplay model</h4>
      <small class="inlay-hint">Placeholders: <code>{{known_characters}}</code> (stored profiles), <code>{{rating_tags}}</code>, <code>{{max_images}}</code>, <code>{{persona_rules}}</code> (point-of-view rules or persona rules, see the persona switch below), <code>{{user}}</code>.</small>
      <textarea class="text_pole inlay-mono" rows="12" data-key="instruction"></textarea>
      <div class="inlay-buttons">
        <div class="menu_button inlay-reset-instruction">Reset to default</div>
        <div class="menu_button inlay-preview-instruction">Preview for the current chat</div>
      </div>
      ${check('personaProfiles', 'Persona profiles', 'The model also writes a profile and outfits for your persona (from the persona description it already has) and can draw your persona in the illustrations. Off: your persona is the camera and never drawn. The rules go where the instruction has {{persona_rules}}; an instruction without it gets nothing added.')}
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
      <div class="inlay-composed-head"><b class="inlay-composed-title">Sent prompt</b><span class="inlay-missing"></span><span class="menu_button fa-solid fa-copy inlay-copy-composed" title="Copy"></span></div>
      <pre class="inlay-pre inlay-composed"></pre>

      <h4>NovelAI</h4>
      <small class="inlay-hint inlay-novel-info"></small>
      ${check('novelaiCharacterPrompts', 'Character prompts', 'V4 and newer: each named character gets their own character prompt (look, outfit, character tag), so their traits don\'t mix. The base prompt keeps quality, rating, counts, artist and scene. SillyTavern can only send them inside the prompt, separated by |. Off: one prompt, as for ComfyUI.')}
      ${row('One character prompt', '<input class="text_pole" type="text" data-key="novelaiCharacterTemplate">', '{gender} = girl / boy / other from the profile\'s count tag · {name} · {tag} (character tag) · {tags} (body) · {outfit}. Without {outfit}, the outfit goes into {tags}. At most 6 characters.')}

      <h4>LoRAs (ComfyUI)</h4>
      <small class="inlay-hint"><span class="inlay-lora-unused">Used when the image backend is ComfyUI. The current one isn't. </span>These apply to every image. The character card's own LoRAs are below. Your workflow needs no LoRA nodes: the extension adds the loaders when it sends an image. LoRAs already in the workflow stay active. Add trigger words to the quality, artist or body tags yourself.</small>
      <div class="inlay-loras" data-list="global"></div>
      <small class="inlay-hint inlay-warn inlay-lora-error"></small>
      <div class="inlay-buttons"><div class="menu_button inlay-lora-reload" title="Ask ComfyUI again which LoRAs are installed">Reload list</div></div>
      <div class="inlay-card-loras"></div>

      <h4>Images</h4>
      ${row('Image backend', `<select class="text_pole" data-key="backend">
          <option value="comfy">ComfyUI (from Image Generation settings)</option>
          <option value="novelai">NovelAI (from Image Generation settings)</option>
          <option value="imagine">Image Generation extension, any source (/imagine)</option>
        </select>`)}
      <small class="inlay-hint inlay-backend-info"></small>
      <div class="inlay-buttons"><div class="menu_button inlay-test-render">Render the sample above</div></div>
      ${row('Size', '<span class="inlay-size"><input class="text_pole inlay-num" type="number" min="64" max="4096" step="8" data-key="width"> × <input class="text_pole inlay-num" type="number" min="64" max="4096" step="8" data-key="height"></span>', 'Width × height in pixels. <span class="inlay-size-note"></span>')}
      ${row('Images per reply', '<input class="text_pole inlay-num" type="number" min="1" max="12" step="1" data-key="maxImagesPerReply">', 'Tags beyond this are dropped.')}
      ${check('reviewPrompts', 'Review each prompt before sending', 'A dialog shows the composed prompt. You can edit it, then send or skip.')}
      ${check('escapeParentheses', 'Escape parentheses in tags', 'amiya (arknights) → amiya \\(arknights\\). ComfyUI reads bare parentheses as weights. Never applied on NovelAI.')}
      ${check('blankToSpace', 'Replace ⠀ with normal spaces', 'Turns braille blanks (U+2800) into spaces in every prompt sent to the image model.')}
      ${check('keepTagsInHistory', 'Keep tags in chat history', 'Older replies show the model their tags instead of nothing, so it keeps the format. Off = tags are removed from the prompt.')}

      <h4>Prompt inspector</h4>
      ${check('inspectorEnabled', 'Record image prompts', 'Keeps the last 40 image prompts in memory, with the tag the model wrote. They are gone after a page reload.')}
      <div class="inlay-buttons"><div class="menu_button inlay-open-inspector">Open the prompt inspector</div></div>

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

    loraDraft = structuredClone(api.settings().loras);
    fillSettings();
    // The Image Generation settings (ComfyUI URL / workflow) may have changed since: refresh when the drawer opens.
    el('.inline-drawer-toggle').addEventListener('click', () => setTimeout(() => {
        updateDependent();
        refreshCards();
        loadLoraNames();
    }, 0));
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
        updateDependent();
    });
    el('.inlay-preset').addEventListener('change', (e) => usePreset(e.target.value));
    el('.inlay-preset-update').addEventListener('click', updatePreset);
    el('.inlay-preset-new').addEventListener('click', createPreset);
    el('.inlay-preset-rename').addEventListener('click', renamePreset);
    el('.inlay-preset-delete').addEventListener('click', deletePreset);
    root.addEventListener('input', onLoraInput);
    root.addEventListener('change', onLoraInput);
    root.addEventListener('click', onLoraClick);
    el('.inlay-lora-reload').addEventListener('click', () => loadLoraNames(true));
    el('.inlay-open-inspector').addEventListener('click', openInspector);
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
    refreshCards();
}

function fillSettings() {
    const s = api.settings();
    for (const input of root.querySelectorAll('[data-key]')) {
        const key = input.dataset.key;
        if (input.type === 'checkbox') input.checked = !!s[key];
        else input.value = String(s[key] ?? '');
    }
    renderLoras();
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
        if (['instruction', 'composeTemplate', 'characterTemplate', 'novelaiCharacterTemplate'].includes(key) && !input.value.trim() && event.type === 'change') {
            s[key] = defaults[key];
            input.value = defaults[key];
        }
    }
    api.saveSettings();
    updateDependent();
    if (key === 'backend') loadLoraNames();
}

function updateDependent() {
    const s = api.settings();
    const target = imageTarget(s);
    updatePresets();
    el('.inlay-lora-unused').style.display = target.loras ? 'none' : '';
    el('.inlay-novel-info').textContent = `${!target.novelai
        ? 'Used when the image backend is NovelAI. The current one isn\'t.'
        : target.characterCaptions
            ? 'The image backend is NovelAI with a V4 or newer model.'
            : s.backend === 'novelai'
                ? 'The image backend is NovelAI with an older model: one prompt, no character prompts.'
                : 'Images go to NovelAI through /imagine: one prompt, no character prompts.'} On NovelAI, parentheses are never escaped and the size is rounded to multiples of 64.`;
    const size = imageSize(s);
    el('.inlay-size-note').textContent = size.width !== s.width || size.height !== s.height ? `NovelAI gets ${size.width} × ${size.height}.` : '';
    el('.inlay-depth-row').style.display = s.injection === 'depth' ? '' : 'none';
    const info = el('.inlay-backend-info');
    if (s.backend === 'comfy') {
        const comfy = describeComfy();
        info.innerHTML = comfy.url
            ? `Uses <b>${escapeHtml(comfy.url)}</b> and the workflow <b>${escapeHtml(comfy.workflow || '(none)')}</b>${comfy.runpod ? ' (RunPod serverless)' : ''}, plus the seed, model, sampler, steps and CFG from Extensions → Image Generation. The workflow needs <code>"%prompt%"</code> (and normally <code>"%negative_prompt%"</code>, <code>"%width%"</code>, <code>"%height%"</code>, <code>"%seed%"</code>). The Image Generation prompt prefixes are not added.`
            : 'Set up ComfyUI in Extensions → Image Generation first (source ComfyUI: URL and workflow). The source can be switched back afterwards; its ComfyUI settings are kept.';
    } else if (s.backend === 'novelai') {
        const novel = describeNovel();
        info.innerHTML = novel.ready
            ? `Uses the model <b>${escapeHtml(novel.model || '(none)')}</b> and the sampler, scheduler, steps, scale, seed and SMEA / Variety options from Extensions → Image Generation${novel.anlasGuard ? ', with its Anlas guard' : ''}. The access token is the one from API Connections → NovelAI. The Image Generation prompt prefixes are not added.`
            : 'Select <b>NovelAI</b> as the source in Extensions → Image Generation first, and choose its model, sampler and steps there.';
    } else {
        info.innerHTML = 'Uses whatever source is selected in Extensions → Image Generation, through its /imagine command. That extension adds its "Common prompt prefix" and negative prompt, and shows its own progress toast.';
    }
    updateComposed();
}

function composedSample() {
    const s = api.settings();
    const text = sample ?? SAMPLE_TAG.replace('{rating}', splitCsv(s.ratingTags)[0] ?? 'safe');
    const tag = findImageTags(text)[0] ?? null;
    return { text, tag, composed: tag ? api.composeRequest(tag, s) : null };
}

function loraText(loras) {
    return loras.map((l) => `${l.name} (${l.strength})`).join(', ');
}

/** A request as text: prompt, character prompts, negative prompt, LoRAs. */
function requestText({ prompt, characters, negativePrompt, loras }) {
    return [
        prompt || '(empty)',
        ...characters.map((c, i) => `Character ${i + 1}: ${c || '(empty)'}`),
        negativePrompt ? `Negative: ${negativePrompt}` : '',
        loras.length ? `LoRAs: ${loraText(loras)}` : '',
    ].filter(Boolean).join('\n\n');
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
    el('.inlay-composed-title').textContent = composed.characters.length ? 'Base prompt (NovelAI)' : 'Sent prompt';
    pre.textContent = requestText(composed);
    missing.textContent = composed.missingProfiles.length ? ` · no profile: ${composed.missingProfiles.join(', ')}` : '';
}

async function testRender() {
    const { tag } = composedSample();
    if (!tag) return toastr.warning('The sample is not a valid tag.');
    const button = el('.inlay-test-render');
    if (button.classList.contains('disabled')) return;
    button.classList.add('disabled');
    button.textContent = 'Rendering…';
    try {
        const { url, prompt } = await api.testRender(tag);
        const { Popup, POPUP_TYPE } = ctx();
        const content = document.createElement('div');
        content.innerHTML = `<img src="${escapeHtml(url)}" style="max-width:100%;max-height:75vh;border-radius:8px;"><pre class="inlay-pre"></pre>`;
        content.querySelector('pre').textContent = prompt;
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

export function copyText(text) {
    navigator.clipboard?.writeText(text).then(() => toastr.success('Copied.'), () => toastr.warning('Could not copy.'));
}

/* ------------------------------------------------------------------------------------------------
 * Settings profiles (presets)
 * ---------------------------------------------------------------------------------------------- */

function activePreset() {
    const s = api.settings();
    return s.presets.find((p) => p.id === s.activePreset) ?? null;
}

function updatePresets() {
    const s = api.settings();
    const active = activePreset();
    const modified = !!active && !presetMatches(s, active);
    const select = el('.inlay-preset');
    select.innerHTML = `<option value="">${s.presets.length ? 'No profile' : 'No profiles yet'}</option>` + s.presets.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
    select.value = active?.id ?? '';
    el('.inlay-preset-modified').style.display = modified ? '' : 'none';
    el('.inlay-preset-update').classList.toggle('disabled', !modified);
    el('.inlay-preset-new').classList.toggle('disabled', s.presets.length >= MAX_PRESETS);
    el('.inlay-preset-rename').classList.toggle('disabled', !active);
    el('.inlay-preset-delete').classList.toggle('disabled', !active);
}

/** Settings are saved as you change them, so a profile replaces them at once: ask first when they'd be lost. */
async function usePreset(id) {
    const s = api.settings();
    const preset = s.presets.find((p) => p.id === id);
    if (preset) {
        const kept = [{ values: defaultSettings() }, ...s.presets].some((p) => presetMatches(s, p));
        if (!kept && !(await ctx().Popup.show.confirm('Replace the current settings?', `They are not saved in a profile. "${escapeHtml(preset.name)}" will replace them.`))) {
            return updatePresets();
        }
        Object.assign(s, presetValues(preset.values));
        loraDraft = structuredClone(s.loras);
    }
    s.activePreset = preset ? id : '';
    api.saveSettings();
    fillSettings();
    loadLoraNames();
}

function updatePreset() {
    const preset = activePreset();
    if (!preset) return;
    preset.values = presetValues(api.settings());
    preset.updatedAt = new Date().toISOString();
    api.saveSettings();
    updatePresets();
}

/** Asks for a profile name that isn't used yet; null = cancelled. */
async function askPresetName(title, current = null) {
    const name = (await ctx().Popup.show.input(title, 'Profile name', current?.name ?? ''))?.trim().slice(0, 80);
    if (!name) return null;
    if (api.settings().presets.some((p) => p !== current && p.name.toLowerCase() === name.toLowerCase())) {
        toastr.warning('A profile with this name already exists.');
        return null;
    }
    return name;
}

async function createPreset() {
    const name = await askPresetName('Save as a new profile');
    if (!name) return;
    const s = api.settings();
    const preset = newPreset(name, s);
    s.presets.push(preset);
    s.activePreset = preset.id;
    api.saveSettings();
    updatePresets();
}

async function renamePreset() {
    const preset = activePreset();
    const name = preset && await askPresetName('Rename the profile', preset);
    if (!name) return;
    preset.name = name;
    preset.updatedAt = new Date().toISOString();
    api.saveSettings();
    updatePresets();
}

async function deletePreset() {
    const preset = activePreset();
    if (!preset || !(await ctx().Popup.show.confirm('Delete the profile?', `"${escapeHtml(preset.name)}" is deleted. The settings in this panel stay as they are.`))) return;
    const s = api.settings();
    s.presets = s.presets.filter((p) => p !== preset);
    s.activePreset = '';
    api.saveSettings();
    updatePresets();
}

/* ------------------------------------------------------------------------------------------------
 * LoRAs
 * ---------------------------------------------------------------------------------------------- */

/** Reads the installed LoRAs from ComfyUI (once per URL, unless `force`). */
async function loadLoraNames(force = false) {
    const comfy = describeComfy();
    if (!imageTarget(api.settings()).loras || (!force && loraUrl === comfy.url)) return;
    const url = comfy.url;
    loraUrl = url;
    let error = '';
    let names = [];
    try {
        const list = await listLoras();
        names = list ?? [];
        if (!list) error = comfy.runpod ? 'The LoRA list can\'t be read from RunPod. Type the file names exactly as ComfyUI shows them.' : 'Set the ComfyUI URL in Extensions → Image Generation to choose from the installed LoRAs.';
        else if (!list.length) error = 'ComfyUI has no LoRAs installed.';
    } catch (caught) {
        // Asked again the next time the panel is opened.
        if (loraUrl === url) loraUrl = null;
        error = `${caught?.message ?? caught} You can still type a LoRA's file name, exactly as ComfyUI shows it.`;
    }
    if (loraUrl !== null && loraUrl !== url) return;
    loraNames = names;
    el('.inlay-lora-error').textContent = error;
    renderLoras();
}

/** LoRAs of the open chat's card(s); reloaded when another chat is opened or the group changes. */
export function refreshCards() {
    if (!root) return;
    const cards = structuredClone(api.getCards());
    const id = (list) => JSON.stringify(list.map((c) => [c.avatar, c.name]));
    // The same cards: keep the rows being edited.
    if (cards.length && id(cards) === id(cardDraft)) return;
    cardDraft = cards;
    renderLoras();
    updateComposed();
}

function loraRow(lora, index, list, isCard) {
    const known = loraNames.includes(lora.name);
    const options = loraNames.map((name) => {
        const taken = !isCard && name !== lora.name && list.some((l) => l.name === name);
        return `<option value="${escapeHtml(name)}" ${name === lora.name ? 'selected' : ''} ${taken ? 'disabled' : ''}>${escapeHtml(name.replace(/\.[^.]+$/u, ''))}</option>`;
    });
    const control = loraNames.length
        ? `<select class="text_pole" data-lora="name" title="${escapeHtml(lora.name)}"><option value="" ${lora.name ? '' : 'selected'} disabled>Choose a LoRA</option>${lora.name && !known ? `<option value="${escapeHtml(lora.name)}" selected>${escapeHtml(lora.name)} (not installed)</option>` : ''}${options.join('')}</select>`
        : `<input class="text_pole" type="text" data-lora="name" placeholder="File name, e.g. style.safetensors" value="${escapeHtml(lora.name)}">`;
    return `<div class="inlay-lora" data-row="${index}">${control}
  ${isCard ? `<input class="text_pole" type="text" data-lora="character" placeholder="Only with…" title="Optional: use it only when this character is in the picture" value="${escapeHtml(lora.character)}">` : ''}
  <input class="text_pole" type="number" min="-5" max="5" step="0.05" data-lora="strength" title="Strength" value="${lora.strength}">
  <span class="menu_button fa-solid fa-trash-can" data-lora-action="delete" title="Remove LoRA"></span>
</div>`;
}

function loraRows(list, isCard) {
    return list.map((lora, i) => loraRow(lora, i, list, isCard)).join('')
        + `<div class="inlay-buttons"><div class="menu_button ${list.length >= MAX_STREAM_LORAS ? 'disabled' : ''}" data-lora-action="add">Add LoRA</div></div>`;
}

function renderLoras() {
    el('.inlay-loras[data-list="global"]').innerHTML = loraRows(loraDraft, false);
    const box = el('.inlay-card-loras');
    if (!cardDraft.length) {
        box.innerHTML = '<b>LoRAs of the character card</b><small class="inlay-hint">Open a chat to set the LoRAs of its character card.</small>';
        return;
    }
    box.innerHTML = cardDraft.map((card, i) => {
        const name = escapeHtml(card.name || 'this character card');
        const hint = cardDraft.length > 1
            ? `In this group chat, a LoRA without a character name is used only when ${name} is in the picture.`
            : 'A LoRA without a character name is used for every image. For a card with several characters, enter a name to use it only when they are in the picture.';
        return `<div class="inlay-card"><b>LoRAs of ${name}</b><small class="inlay-hint">Saved for the character card: every chat with ${name} uses them. ${hint}</small><div class="inlay-loras" data-list="${i}">${loraRows(card.loras, true)}</div></div>`;
    }).join('');
}

/** The edited list an element belongs to, and how to save it. */
function loraListOf(element) {
    const key = element.closest('.inlay-loras')?.dataset.list;
    if (key === undefined) return null;
    if (key === 'global') {
        return {
            rows: loraDraft,
            save: () => {
                api.settings().loras = normalizeStreamLoras(loraDraft);
                api.saveSettings();
                updateDependent();
            },
        };
    }
    const card = cardDraft[Number(key)];
    return card && {
        rows: card.loras,
        save: () => {
            api.setCardLoras(card.avatar, card.loras);
            updateComposed();
        },
    };
}

function onLoraInput(event) {
    const input = event.target;
    const field = input?.dataset?.lora;
    const list = field && loraListOf(input);
    const lora = list?.rows[Number(input.closest('.inlay-lora').dataset.row)];
    if (!lora) return;
    if (field === 'strength') {
        const strength = Number(input.value);
        if (input.value.trim() && Number.isFinite(strength)) lora.strength = Math.min(5, Math.max(-5, strength));
        if (event.type === 'change') input.value = String(lora.strength);
    } else {
        lora[field] = input.value;
    }
    list.save();
    // A chosen LoRA is no longer offered in the other rows.
    if (input.tagName === 'SELECT' && event.type === 'change') renderLoras();
}

function onLoraClick(event) {
    const button = event.target.closest?.('[data-lora-action]');
    const list = button && loraListOf(button);
    if (!list) return;
    if (button.dataset.loraAction === 'add') {
        list.rows.push({ name: '', strength: DEFAULT_LORA_STRENGTH, character: '' });
    } else {
        list.rows.splice(Number(button.closest('.inlay-lora').dataset.row), 1);
        list.save();
    }
    renderLoras();
}

/* ------------------------------------------------------------------------------------------------
 * Prompt inspector
 * ---------------------------------------------------------------------------------------------- */

/** The open inspector's list; null when it's closed. */
let inspectorBox = null;

function entryHead(entry) {
    return `${entry.backend}${entry.model ? ` · ${entry.model}` : ''} · ${entry.width}×${entry.height} · seed ${entry.seed || 'unknown'}`;
}

function entryText(entry) {
    return [`[${entry.at}] ${entry.purpose} · ${entryHead(entry)}`, `Model tag: ${entry.tag}`, `Prompt: ${requestText(entry)}`, entry.error ? `ERROR: ${entry.error}` : ''].filter(Boolean).join('\n');
}

function inspectorItem(entry) {
    const item = document.createElement('details');
    item.className = 'inlay-inspector-entry';
    const pre = (label, text) => (text ? `<small class="inlay-hint">${label}</small><pre class="inlay-pre">${escapeHtml(text)}</pre>` : '');
    item.innerHTML = `
<summary>
  <span class="inlay-badge">${escapeHtml(entry.purpose)}</span>
  ${entry.error ? '<span class="inlay-badge inlay-warn">failed</span>' : ''}
  ${entry.missingProfiles.length ? `<span class="inlay-badge inlay-warn">no profile: ${escapeHtml(entry.missingProfiles.join(', '))}</span>` : ''}
  <span class="inlay-inspector-prompt">${escapeHtml(entry.prompt)}</span>
  <small>${new Date(entry.at).toLocaleTimeString()} · ${(entry.durationMs / 1000).toFixed(1)}s</small>
  <span class="menu_button fa-solid fa-copy" title="Copy entry"></span>
</summary>
${pre('Tag the model wrote', entry.tag)}
${pre('Prompt', entry.prompt)}
${entry.characters.map((c, i) => pre(`Character ${i + 1}`, c)).join('')}
${pre('Negative prompt', entry.negativePrompt)}
${pre('LoRAs', loraText(entry.loras))}
<small class="inlay-hint">${escapeHtml(entryHead(entry))}${entry.url ? ` · <a href="${escapeHtml(entry.url)}" target="_blank">open image</a>` : ''}</small>
${entry.error ? `<small class="inlay-hint inlay-warn">${escapeHtml(entry.error)}</small>` : ''}`;
    item.querySelector('.menu_button').addEventListener('click', (e) => {
        e.preventDefault();
        copyText(entryText(entry));
    });
    return item;
}

function fillInspector() {
    inspectorBox.replaceChildren(...api.inspectorEntries.map(inspectorItem));
    if (!api.inspectorEntries.length) inspectorBox.innerHTML = '<p class="inlay-hint">Nothing yet. Let the model write an illustration tag.</p>';
}

/** The newest entry was added: shows it in the open inspector (opened entries stay open). */
export function inspectorAppended() {
    if (!inspectorBox) return;
    if (api.inspectorEntries.length === 1) return fillInspector();
    inspectorBox.prepend(inspectorItem(api.inspectorEntries[0]));
    while (inspectorBox.children.length > api.inspectorEntries.length) inspectorBox.lastElementChild.remove();
}

async function openInspector() {
    const { Popup, POPUP_TYPE } = ctx();
    const content = document.createElement('div');
    content.className = 'inlay-inspector';
    content.innerHTML = `<h3>Prompt inspector</h3><small class="inlay-hint">Every prompt sent to the image model, newest first.${api.settings().inspectorEnabled ? '' : ' <b>Recording is off.</b>'}</small><div class="inlay-inspector-list"></div>`;
    inspectorBox = content.querySelector('.inlay-inspector-list');
    fillInspector();
    const clear = () => {
        api.inspectorEntries.length = 0;
        fillInspector();
    };
    try {
        await new Popup(content, POPUP_TYPE.TEXT, '', { wide: true, leftAlign: true, okButton: 'Close', customButtons: [{ text: 'Clear', action: clear }], allowVerticalScrolling: true }).show();
    } finally {
        inspectorBox = null;
    }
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
 * Asks before an image is sent. Resolves { action: 'send', prompt, negativePrompt, characters } or { action: 'skip' }.
 * @param {{prompt: string, negativePrompt: string, characters: string[], tag: string, missingProfiles: string[], width: number, height: number}} request
 * @param {AbortSignal} signal Closes the dialog (as a skip) when the job is cancelled.
 */
export async function reviewPrompt(request, signal) {
    const { Popup, POPUP_TYPE, POPUP_RESULT } = ctx();
    const content = document.createElement('div');
    content.className = 'inlay-review';
    content.innerHTML = `
<h3>Review illustration prompt</h3>
<small class="inlay-hint">${request.width} × ${request.height} · Ctrl+Enter sends</small>
<small class="inlay-hint">Tag the model wrote:</small>
<pre class="inlay-pre"></pre>
${request.missingProfiles.length ? `<small class="inlay-hint inlay-warn">No profile for: ${escapeHtml(request.missingProfiles.join(', '))}</small>` : ''}
<small class="inlay-hint">Prompt</small>
<textarea class="text_pole inlay-mono" rows="6" data-field="prompt"></textarea>
<small class="inlay-hint">Negative prompt</small>
<textarea class="text_pole inlay-mono" rows="2" data-field="negative"></textarea>
${request.characters.map((_, i) => `<small class="inlay-hint">Character ${i + 1}</small><textarea class="text_pole inlay-mono" rows="3" data-field="character"></textarea>`).join('')}`;
    content.querySelector('pre').textContent = request.tag;
    const promptBox = content.querySelector('[data-field="prompt"]');
    const negativeBox = content.querySelector('[data-field="negative"]');
    promptBox.value = request.prompt;
    negativeBox.value = request.negativePrompt;
    const characterBoxes = [...content.querySelectorAll('[data-field="character"]')];
    characterBoxes.forEach((box, i) => { box.value = request.characters[i]; });
    const popup = new Popup(content, POPUP_TYPE.CONFIRM, '', { okButton: 'Send', cancelButton: 'Skip', wide: true, leftAlign: true, allowVerticalScrolling: true });
    content.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        e.stopPropagation();
        popup.complete(POPUP_RESULT.AFFIRMATIVE);
    });
    const onAbort = () => popup.complete(POPUP_RESULT.CANCELLED);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
        const result = await popup.show();
        if (signal.aborted || result !== POPUP_RESULT.AFFIRMATIVE) return { action: 'skip' };
        return { action: 'send', prompt: promptBox.value.trim(), negativePrompt: negativeBox.value.trim(), characters: characterBoxes.map((box) => box.value.trim()).filter(Boolean) };
    } finally {
        signal.removeEventListener('abort', onAbort);
    }
}
