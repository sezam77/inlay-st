/**
 * Image backends. Both reuse what the user already configured in SillyTavern's built-in Image Generation extension
 * (`extension_settings.sd`), so ComfyUI is set up once.
 *
 * - "comfy": the same requests the Image Generation extension makes for ComfyUI (load the selected workflow through
 *   `/api/sd/comfy/workflow`, fill its %placeholders%, run it through `/api/sd/comfy/generate`), but with our prompt
 *   only: no common prompt prefix, no character prefix, no toast, no chat message. Aborting the request makes ST's
 *   server call ComfyUI's /interrupt. RunPod serverless ComfyUI works the same way.
 * - "imagine": the `/imagine quiet=true` command, for any other Image Generation source. The Image Generation extension
 *   then adds its common prompt prefix / negative prompt and shows its own progress toast, and a cancel only stops
 *   waiting for the result.
 */

const ctx = () => SillyTavern.getContext();

function sdSettings() {
    return ctx().extensionSettings?.sd ?? {};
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
 * @param {'comfy'|'imagine'} backend
 * @param {{prompt: string, negativePrompt: string, width: number, height: number, signal: AbortSignal}} request
 * @returns {Promise<string>} URL of the saved image (under user/images/)
 */
export async function generateImage(backend, request) {
    if (request.signal.aborted) throw abortError();
    return backend === 'imagine' ? generateWithImagine(request) : generateWithComfy(request);
}

async function generateWithComfy({ prompt, negativePrompt, width, height, signal }) {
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

    const response = await fetch(runpod ? '/api/sd/comfyrunpod/generate' : '/api/sd/comfy/generate', {
        method: 'POST',
        headers: getRequestHeaders(),
        signal,
        body: JSON.stringify({ url, prompt: `{"prompt": ${workflow}}` }),
    });
    if (!response.ok) throw new Error(await errorText(response));
    const { format, data } = await response.json();
    if (!data) throw new Error('ComfyUI returned no image.');
    if (signal.aborted) throw abortError();
    return saveImage(data, format || 'png');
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
        return url;
    } finally {
        signal.removeEventListener('abort', onAbort);
    }
}
