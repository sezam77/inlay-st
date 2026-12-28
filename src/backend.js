/**
 * Image backends. All reuse what the user already configured in SillyTavern's built-in Image Generation extension
 * (`extension_settings.sd`), so ComfyUI and NovelAI are set up once.
 *
 * - "comfy": the same requests the Image Generation extension makes for ComfyUI (load the selected workflow through
 *   `/api/sd/comfy/workflow`, fill its %placeholders%, run it through `/api/sd/comfy/generate`), but with our prompt
 *   only: no common prompt prefix, no character prefix, no toast, no chat message. Aborting the request makes ST's
 *   server call ComfyUI's /interrupt. RunPod serverless ComfyUI works the same way. LoRAs are added to the filled workflow.
 * - "novelai": the same request the Image Generation extension makes for NovelAI (`/api/novelai/generate-image`, with its
 *   model, sampler, steps, ... and Anlas guard), with our prompt only. Needs NovelAI as the Image Generation source.
 * - "imagine": the `/imagine quiet=true` command, for any other Image Generation source. The Image Generation extension
 *   then adds its common prompt prefix / negative prompt and shows its own progress toast, and a cancel only stops
 *   waiting for the result.
 */
import { fetchLoraNames, insertLoras } from './loras.js';

/**
 * @typedef {object} ImageTarget What the prompt composer needs to know about the image backend.
 * @property {boolean} novelai No `\(…\)` escaping, sizes in multiples of 64.
 * @property {boolean} characterCaptions NovelAI V4 or newer: per-character prompts are possible.
 * @property {boolean} loras LoRAs can be added.
 *
 * @typedef {object} ImageRequest
 * @property {string} prompt
 * @property {string} negativePrompt
 * @property {string[]} characters NovelAI character prompts
 * @property {import('./settings.js').StreamLora[]} loras ComfyUI LoRAs
 * @property {number} width
 * @property {number} height
 * @property {AbortSignal} signal
 *
 * @typedef {{url: string, seed: string, model: string}} ImageResult `url`: the saved image (under user/images/).
 */

/** NovelAI takes one image at a time per account; a request we stopped waiting for keeps the account busy. */
const NOVELAI_TIMEOUT_MS = 120_000;
const NOVELAI_HOLD_MS = 60_000;
const NOVELAI_RETRY_WAITS_MS = [2000, 4000, 6000];

const ctx = () => SillyTavern.getContext();

function sdSettings() {
    return ctx().extensionSettings?.sd ?? {};
}

/** @returns {ImageTarget} */
export function imageTarget(settings) {
    const sd = sdSettings();
    return {
        novelai: settings.backend === 'novelai' || (settings.backend === 'imagine' && sd.source === 'novel'),
        characterCaptions: settings.backend === 'novelai' && /^nai-diffusion-(?:4|5)(?:-|$)/u.test(String(sd.model ?? '').trim()),
        loras: settings.backend === 'comfy',
    };
}

/** The size that is really sent: NovelAI wants multiples of 64, and the Anlas guard keeps images within the free size. */
export function imageSize(settings) {
    let { width, height } = settings;
    if (!imageTarget(settings).novelai) return { width, height };
    const round64 = (value) => Math.min(2048, Math.max(64, Math.round(value / 64) * 64));
    width = round64(width);
    height = round64(height);
    if (sdSettings().novel_anlas_guard) {
        const maxPixels = 1024 * 1024;
        if (width * height > maxPixels) {
            const ratio = Math.sqrt(maxPixels / (width * height));
            width = Math.max(64, Math.floor((width * ratio) / 64) * 64);
            height = Math.max(64, Math.floor((height * ratio) / 64) * 64);
        }
    }
    return { width, height };
}

/** What the "novelai" backend would use; for the settings panel. */
export function describeNovel() {
    const sd = sdSettings();
    return { ready: sd.source === 'novel', model: sd.model || '', sampler: sd.sampler || '', anlasGuard: !!sd.novel_anlas_guard };
}

/** Installed LoRAs of the ComfyUI in the Image Generation settings; null when it can't be asked (no URL, RunPod). */
export async function listLoras() {
    const comfy = describeComfy();
    if (!comfy.url || comfy.runpod) return null;
    return fetchLoraNames(comfy.url, ctx().getRequestHeaders());
}

/** What the "comfy" backend would use; for the settings panel. */
export function describeComfy() {
    const sd = sdSettings();
    const runpod = sd.comfy_type === 'runpod_serverless';
    return {
        url: runpod ? sd.comfy_runpod_url : sd.comfy_url,
        workflow: sd.comfy_workflow || '',
        runpod,
        source: sd.source || '',
    };
}

function abortError() {
    const error = new Error('Cancelled');
    error.name = 'AbortError';
    return error;
}

async function errorText(response) {
    const body = await response.text().catch(() => '');
    return body || `${response.status} ${response.statusText}`;
}

/**
 * Generates one image.
 * @param {'comfy'|'novelai'|'imagine'} backend
 * @param {ImageRequest} request
 * @returns {Promise<ImageResult>}
 */
export async function generateImage(backend, request) {
    if (request.signal.aborted) throw abortError();
    if (backend === 'imagine') return generateWithImagine(request);
    return backend === 'novelai' ? generateWithNovel(request) : generateWithComfy(request);
}

/** @param {ImageRequest} request */
async function generateWithComfy({ prompt, negativePrompt, loras, width, height, signal }) {
    const sd = sdSettings();
    const { substituteParams, getRequestHeaders } = ctx();
    const runpod = sd.comfy_type === 'runpod_serverless';
    const url = runpod ? sd.comfy_runpod_url : sd.comfy_url;
    if (!url) throw new Error('No ComfyUI URL. Set it in Extensions → Image Generation (source ComfyUI) first.');
    if (!sd.comfy_workflow) throw new Error('No ComfyUI workflow selected in Extensions → Image Generation.');

    const workflowResponse = await fetch('/api/sd/comfy/workflow', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ file_name: sd.comfy_workflow }),
        signal,
    });
    if (!workflowResponse.ok) throw new Error(`Could not load the ComfyUI workflow: ${await errorText(workflowResponse)}`);
    /** @type {string} */
    let workflow = await workflowResponse.json();
    if (!workflow.includes('"%prompt%"')) {
        throw new Error(`The workflow "${sd.comfy_workflow}" has no "%prompt%" placeholder, so the prompt can't be inserted. See the README.`);
    }

    // Same placeholders as the Image Generation extension, but %prompt%, %negative_prompt%, %width% and %height% are ours.
    const values = {
        prompt,
        negative_prompt: negativePrompt,
        seed: sd.seed >= 0 ? sd.seed : Math.round(Math.random() * Number.MAX_SAFE_INTEGER),
        denoise: sd.denoising_strength === undefined ? 1.0 : sd.denoising_strength,
        clip_skip: isNaN(sd.clip_skip) ? -1 : -sd.clip_skip,
        width,
        height,
    };
    const fromSettings = runpod ? ['steps', 'scale'] : ['model', 'vae', 'sampler', 'scheduler', 'steps', 'scale'];
    for (const key of fromSettings) values[key] = sd[key];
    for (const [key, value] of Object.entries(values)) workflow = workflow.replaceAll(`"%${key}%"`, JSON.stringify(value));
    for (const ph of sd.comfy_placeholders ?? []) {
        if (ph?.find) workflow = workflow.replaceAll(`"%${ph.find}%"`, JSON.stringify(substituteParams(ph.replace ?? '')));
    }
    if (/%(user|char)_avatar%/i.test(workflow)) {
        throw new Error('Workflows with %user_avatar% / %char_avatar% are not supported by Inlay Stream.');
    }
    workflow = insertLoras(workflow, loras);

    const response = await fetch(runpod ? '/api/sd/comfyrunpod/generate' : '/api/sd/comfy/generate', {
        method: 'POST',
        headers: getRequestHeaders(),
        signal,
        body: JSON.stringify({ url, prompt: `{"prompt": ${workflow}}` }),
    });
    if (!response.ok) {
        const message = await errorText(response);
        // ComfyUI's reason for refusing a workflow only reaches the server console; a missing LoRA is the likely one here.
        const hint = loras.length && message === 'ComfyUI returned an error.' ? ` Check that these LoRAs are installed: ${loras.map((l) => l.name).join(', ')}.` : '';
        throw new Error(message + hint);
    }
    const { format, data } = await response.json();
    if (!data) throw new Error('ComfyUI returned no image.');
    if (signal.aborted) throw abortError();
    return { url: await saveImage(data, format || 'png'), seed: String(values.seed), model: sd.comfy_workflow };
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Rejects as soon as `signal` aborts; `promise` itself keeps running. */
function raceAbort(promise, signal) {
    if (signal.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(abortError());
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
}

/** Settles when NovelAI is done with the requests we stopped waiting for. */
let novelBusy = Promise.resolve();

/**
 * One request. SillyTavern's server doesn't stop a NovelAI request when the browser goes away, so an abort (or our timeout)
 * only stops waiting, and the next request waits until this one is done.
 */
async function requestNovel(body, signal) {
    const pending = fetch('/api/novelai/generate-image', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body) })
        .then(async (response) => ({ ok: response.ok, status: response.status, text: await response.text() }));
    let settled = false;
    const done = pending.then(() => { settled = true; }, () => { settled = true; });
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`NovelAI did not answer within ${NOVELAI_TIMEOUT_MS / 1000} s.`)), NOVELAI_TIMEOUT_MS);
    });
    try {
        return await raceAbort(Promise.race([pending, timeout]), signal);
    } catch (error) {
        if (!settled) novelBusy = Promise.race([done, sleep(NOVELAI_HOLD_MS)]);
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

/** @param {ImageRequest} request */
async function generateWithNovel({ prompt, negativePrompt, characters, width, height, signal }) {
    const sd = sdSettings();
    if (sd.source !== 'novel') throw new Error('Select NovelAI as the source in Extensions → Image Generation first (its model, sampler and steps are used).');
    if (!sd.model) throw new Error('No NovelAI model selected in Extensions → Image Generation.');
    const noSmea = sd.sampler === 'ddim' || ['nai-diffusion-4-curated-preview', 'nai-diffusion-4-full'].includes(sd.model);
    const steps = Math.min(Number(sd.steps) || 28, sd.novel_anlas_guard ? 28 : 50);
    const seed = sd.seed >= 0 ? sd.seed : crypto.getRandomValues(new Uint32Array(1))[0];
    const body = {
        // SillyTavern's server has no field for character prompts; NovelAI V4+ also takes them in the prompt, after a "|".
        prompt: [prompt, ...characters].join(' | '),
        negative_prompt: negativePrompt,
        model: sd.model,
        sampler: sd.sampler,
        scheduler: ['karras', 'native', 'exponential', 'polyexponential'].includes(sd.scheduler) ? sd.scheduler : 'karras',
        steps,
        scale: sd.scale,
        width,
        height,
        upscale_ratio: sd.hr_scale,
        decrisper: sd.novel_decrisper,
        variety_boost: sd.novel_variety_boost,
        sm: noSmea ? false : sd.novel_sm,
        sm_dyn: noSmea ? false : sd.novel_sm_dyn,
        seed,
    };
    for (let attempt = 0; ; attempt++) {
        await raceAbort(novelBusy, signal);
        const { ok, status, text } = await requestNovel(body, signal);
        if (ok && text) return { url: await saveImage(text, 'png'), seed: String(seed), model: sd.model };
        if (status === 400) throw new Error('No NovelAI access token. Add it in API Connections → NovelAI.');
        // SillyTavern hides NovelAI's reason. "Another image is being drawn on this account" is worth waiting for.
        if (attempt >= NOVELAI_RETRY_WAITS_MS.length) throw new Error('NovelAI returned an error. The SillyTavern server console shows the reason.');
        await raceAbort(sleep(NOVELAI_RETRY_WAITS_MS[attempt]), signal);
    }
}

/** Stores a base64 image like the Image Generation extension does (character gallery folder). */
async function saveImage(base64, format) {
    const c = ctx();
    const folder = c.groupId ? (c.groups?.find((g) => g.id === c.groupId)?.name ?? 'group') : (c.name2 || 'inlay');
    const response = await fetch('/api/images/upload', {
        method: 'POST',
        headers: c.getRequestHeaders(),
        body: JSON.stringify({ image: base64, format, ch_name: folder, filename: `inlay_${c.humanizedDateTime()}_${Math.random().toString(36).slice(2, 6)}`.replace(/\./g, '_') }),
    });
    if (!response.ok) throw new Error(`Could not save the image: ${await errorText(response)}`);
    const { path } = await response.json();
    return path;
}

/** @param {ImageRequest} request */
async function generateWithImagine({ prompt, negativePrompt, width, height, signal }) {
    const command = ctx().SlashCommandParser?.commands?.imagine;
    if (!command) throw new Error('The Image Generation extension is not enabled (no /imagine command).');
    const listeners = [];
    const args = {
        quiet: 'true',
        extend: 'false',
        edit: 'false',
        width: String(width),
        height: String(height),
        negative: negativePrompt,
        // The Image Generation extension listens for 'abort' here once the request starts.
        _abortController: {
            addEventListener: (_type, fn) => {
                listeners.push(fn);
                if (signal.aborted) fn();
            },
        },
    };
    const onAbort = () => listeners.forEach((fn) => fn());
    signal.addEventListener('abort', onAbort, { once: true });
    try {
        const url = await command.callback(args, prompt);
        if (signal.aborted) throw abortError();
        if (!url) throw new Error('The Image Generation extension returned no image (see its error message).');
        return { url, seed: '', model: '' };
    } finally {
        signal.removeEventListener('abort', onAbort);
    }
}
