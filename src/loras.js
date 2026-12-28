/**
 * ComfyUI LoRAs: adding loaders to a workflow and listing the installed ones (port of the Lumiverse fork's
 * `backend/fork/comfy-loras.ts`). The workflow needs no LoRA nodes of its own: the loaders go right after the node that
 * loads the model.
 *
 * @typedef {[string, number]} Link A node input connected to an output: [node id, output index].
 * @typedef {{class_type: string, inputs: Record<string, any>}} ApiNode
 * @typedef {Record<string, ApiNode>} ApiWorkflow
 */

/** @returns {value is Link} */
function isLink(value) {
    return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number';
}

/** Follows `field` links upstream (LoRA loaders, model patches, CLIP skip, ...) to the output that first provides it. */
function traceRoot(workflow, start, field) {
    let link = start;
    const seen = new Set();
    while (!seen.has(link[0])) {
        seen.add(link[0]);
        const next = workflow[link[0]]?.inputs[field];
        if (!isLink(next) || !workflow[next[0]]) break;
        link = next;
    }
    return link;
}

function uniqueRoots(workflow, field, starts) {
    const roots = new Map();
    for (const node of Object.values(workflow)) {
        const link = node.inputs[field];
        if (!isLink(link) || !workflow[link[0]] || !starts(node)) continue;
        const root = traceRoot(workflow, link, field);
        roots.set(`${root[0]}:${root[1]}`, root);
    }
    return [...roots.values()];
}

/** Samplers and guiders: they take the model together with the conditioning. */
function usesModelToSample(node) {
    return isLink(node.inputs.positive) || isLink(node.inputs.conditioning) || isLink(node.inputs.latent_image);
}

/**
 * Inserts a chain of LoRA loaders behind every model the workflow samples with (and its text encoder, when there is one).
 * @param {string} workflowJson The filled workflow (ComfyUI's API format)
 * @param {import('./settings.js').StreamLora[]} loras
 * @returns {string} The workflow with the loaders
 */
export function insertLoras(workflowJson, loras) {
    if (!loras.length) return workflowJson;
    /** @type {ApiWorkflow} */
    const workflow = JSON.parse(workflowJson);
    const nodes = Object.values(workflow);
    if (!nodes.length || !nodes.every((n) => typeof n?.class_type === 'string')) {
        throw new Error('LoRAs need the workflow in ComfyUI\'s API format. Export it from ComfyUI with "Save (API format)".');
    }
    for (const node of nodes) node.inputs ??= {};

    let models = uniqueRoots(workflow, 'model', usesModelToSample);
    if (!models.length) models = uniqueRoots(workflow, 'model', () => true);
    if (!models.length) {
        throw new Error('Could not find where the ComfyUI workflow loads its model, so the LoRAs can\'t be added. Remove the LoRAs or use another workflow.');
    }
    const clips = uniqueRoots(workflow, 'clip', () => true);
    // With several models or text encoders it isn't known which belong together: LoRAs then go to the models only.
    const clip = models.length === 1 && clips.length === 1 ? clips[0] : null;
    let nextId = Object.keys(workflow).reduce((max, id) => (/^\d+$/u.test(id) ? Math.max(max, Number(id)) : max), 0) + 1;

    const rewire = (from, to) => {
        for (const node of nodes) {
            for (const [name, value] of Object.entries(node.inputs)) {
                if (isLink(value) && value[0] === from[0] && value[1] === from[1]) node.inputs[name] = [...to];
            }
        }
    };

    for (const root of models) {
        let model = root;
        let text = clip;
        for (const lora of loras) {
            const id = String(nextId++);
            workflow[id] = text
                ? { class_type: 'LoraLoader', inputs: { model: [...model], clip: [...text], lora_name: lora.name, strength_model: lora.strength, strength_clip: lora.strength } }
                : { class_type: 'LoraLoaderModelOnly', inputs: { model: [...model], lora_name: lora.name, strength_model: lora.strength } };
            model = [id, 0];
            if (text) text = [id, 1];
        }
        rewire(root, model);
        if (clip && text) rewire(clip, text);
    }
    return JSON.stringify(workflow);
}

/** LoRA file names of a ComfyUI `/object_info/LoraLoader` answer (old and new COMBO formats). */
export function parseLoraNames(objectInfo) {
    const field = objectInfo?.LoraLoader?.input?.required?.lora_name;
    if (!Array.isArray(field)) return [];
    const options = Array.isArray(field[0]) ? field[0] : field[1]?.options;
    return Array.isArray(options) ? options.filter((o) => typeof o === 'string' && o) : [];
}

/**
 * Asks ComfyUI which LoRAs are installed. SillyTavern's server has no route for that, and ComfyUI refuses requests from
 * other web pages. The server's stable-diffusion.cpp route does work: it fetches `<url>/v1/models` and returns the JSON as
 * it is; the "#" turns its "/v1/models" into a fragment, which is never sent. So the list is read by the same server, over
 * the same connection, as the images.
 */
export async function fetchLoraNames(comfyUrl, headers) {
    const response = await fetch('/api/sd/sdcpp/models', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: `${comfyUrl.replace(/\/+$/u, '')}/object_info/LoraLoader#` }),
    });
    if (!response.ok) throw new Error('Could not read the LoRA list from ComfyUI. Is it running?');
    return parseLoraNames(await response.json());
}
