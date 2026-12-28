# Inlay Stream for SillyTavern

Illustrations that your roleplay model places itself, rendered while the reply is still streaming.

The model writes hidden markup into its reply:

```
<inlay-char name="Mika" tag="mika (blue archive)">1girl, pink hair, side bun, yellow eyes, halo, white wings</inlay-char>
<inlay-char name="Mika.default">white dress, capelet, blue ribbon</inlay-char>
<inlay-char name="Mika.swimsuit">white bikini, frilled bikini</inlay-char>
…story text…
{[Mika.swimsuit, Hoshino] 2girls, safe, pov, beach, ocean, palm tree, sunlight, smile}
…story text…
```

- `<inlay-char>` blocks are **character profiles**: `name="Mika"` is the body (permanent look, no clothes),
  `name="Mika.default"` the usual outfit, `name="Mika.swimsuit"` an extra outfit. They are stored per chat and never shown.
- `{[Names] tags}` is an **illustration**. `Mika.swimsuit` wears that outfit, a bare `Mika` wears `default`, `[]` is scenery.
  You, the user, are the camera: your name is ignored inside `[ ]` (unless you turn on **Persona profiles**).
- As soon as a tag is complete (mid-stream), the extension builds the final prompt (quality, rating, count tags, character tags,
  artist, each character's body + outfit, scene tags) and sends it to ComfyUI or NovelAI. A placeholder ("Rendering illustration… · Mika")
  shows meanwhile, and the image replaces it. Half-written markup at the end of the stream is never shown.
- Stop, swipe, regenerate or delete cancel the images that aren't done (ComfyUI is interrupted).
- **LoRAs** (ComfyUI) can be set for every image and per character card.

This is a port of the streaming mode of the Inlay Illustrator fork for Lumiverse. Nothing else from Inlay is included.

## Requirements

- SillyTavern **1.19.0 or newer** (it uses the message formatter hooks added in 1.19).
- A streaming-capable chat model. Without streaming it still works, the images just start when the reply is complete.
- ComfyUI or NovelAI, set up once in SillyTavern's built-in **Image Generation** extension (or any other Image Generation source,
  see below).

## Install

1. In SillyTavern open **Extensions** (the stacked cubes icon) → **Install extension**.
2. Paste the repository URL and install.
3. Reload the page. A new **Inlay Stream** drawer appears in the Extensions panel.

## Set up the image backend (ComfyUI)

Inlay Stream reuses the ComfyUI connection of SillyTavern's Image Generation extension, so it's configured in one place.

1. **Extensions → Image Generation**: choose source **ComfyUI**, enter the ComfyUI URL (e.g. `http://127.0.0.1:8188`) and press
   **Connect**.
2. Add the workflow: click the **+** next to the workflow list, name it e.g. `Anima_Inlay.json`, and paste the contents of
   [`workflows/Anima_Inlay.json`](workflows/Anima_Inlay.json) from this repository. Select it.
   - It's an Anima API workflow (model `Anima\anima29b-p1-turbo1.1-INT8-ConvRot.safetensors`, `qwen_3_600m` text encoder,
     `qwen_image_vae`, 12 steps, CFG 1, euler / sgm_uniform). Change the file names in it if yours differ.
   - Using your own workflow instead: export it from ComfyUI with **Save (API format)** and replace the values SillyTavern should
     fill with placeholders, quotes included: the positive prompt text with `"%prompt%"`, the negative with `"%negative_prompt%"`,
     the latent size with `"%width%"` / `"%height%"`, the sampler seed with `"%seed%"`. Without `"%prompt%"` nothing can be inserted.
3. **Seed**: the Image Generation extension's seed is used (`-1` = random every time).
4. You can switch the Image Generation source to something else afterwards; its ComfyUI settings are kept and Inlay Stream keeps
   using them.
5. In **Inlay Stream → Images**, keep the backend on **ComfyUI (from Image Generation settings)**, set the size
   (832 × 1216 by default), then press **Render the sample above** to check that an image comes back.

What this backend does: exactly the requests the Image Generation extension makes for ComfyUI, but with Inlay Stream's prompt only.
It does **not** add the Image Generation "Common prompt prefix", character prefixes or negative prompt, shows no toast and posts no
message. Images are saved like Image Generation images (in the character's gallery folder). RunPod serverless ComfyUI works too.

**Other sources** (Automatic1111, …): set the backend to **Image Generation extension, any source (/imagine)**. That path
goes through the `/imagine` command, so the Image Generation extension adds its common prompt prefix and negative prompt to every
image and shows its own progress toast; clear those fields there if you don't want them. Cancelling only stops waiting for the result.

## Use NovelAI

1. Add your NovelAI access token in SillyTavern's API Connections (NovelAI).
2. **Extensions → Image Generation**: choose the source **NovelAI**, then its model, sampler and steps. The source has to stay on
   NovelAI, because SillyTavern forgets these when you switch it.
3. **Inlay Stream → Images**: set the backend to **NovelAI (from Image Generation settings)**.

It uses the Image Generation model, sampler, scheduler, steps, scale, seed, upscale, SMEA, Decrisper, Variety and **Anlas guard**
settings, but not its prompt prefixes. Parentheses are never escaped and the size is rounded to multiples of 64.

With V4 and newer models, each named character gets their own **character prompt**, so their traits don't mix. SillyTavern's server
has no separate field for these, so they are sent inside the prompt with NovelAI's `base prompt | character 1 | character 2` syntax.
If that gives you odd pictures, turn off **Character prompts** in the NovelAI section.

NovelAI draws one image at a time per account. A cancelled image is still finished on their side, so the next one waits for it.
Errors are tried again up to three times.

## LoRAs (ComfyUI)

- **LoRAs (ComfyUI)** apply to every image. **LoRAs of** *(character)* belong to the character card: every chat with that card uses
  them. A group chat shows one list per card.
- Your workflow needs no LoRA nodes. The loaders are added behind the node that loads the model when an image is sent; LoRAs already
  in the workflow stay active. The workflow file isn't changed.
- Strength goes from -5 to 5 (default 0.8) and applies to the model and the text encoder. If a LoRA is in both lists, the card's
  strength is used.
- **Only with** (card LoRAs): use the LoRA only when that character is in the picture. Without a name it's used for every image; in a
  group chat, only when the card's own character is in the picture.
- Trigger words are not added: put them in the quality, artist or body tags.
- The list of installed LoRAs comes from ComfyUI. If it can't be read (RunPod, for example), type the file names exactly as ComfyUI
  shows them.
- Card LoRAs are stored in SillyTavern's settings, not in the card file, so exporting a card doesn't include them. They follow a
  renamed card.
- They work with the ComfyUI backend only, not with NovelAI or `/imagine`.

## Turn it on

1. **Inlay Stream → Mode**: tick **Streaming mode**.
2. Choose where the instruction goes:
   - **System message at depth** (default, depth 1 = just before your latest message), or
   - **Append to the main system prompt**, or
   - **Only where I put the placeholder**: write `[[INLAY_IMAGE_RULES]]` anywhere in your prompt (a preset prompt, a lorebook entry,
     the author's note, the character description, …). A placeholder is always used when present, whatever this setting says, and
     the instruction is then not injected anywhere else.
3. Start chatting. **Preview for the current chat** shows the exact instruction the model gets right now.

## Settings

| Setting | What it does |
|---|---|
| Settings profiles | Named copies of the settings below. Picking one loads it at once; **modified** shows that the settings differ from it. Not included: the on / off switch, **Replace ⠀**, **Record image prompts** and the card LoRAs. |
| Instruction | The text the model gets. Placeholders: `{{known_characters}}` (stored profiles with their outfits, so the model doesn't re-describe them), `{{rating_tags}}`, `{{max_images}}`, `{{persona_rules}}` (see Persona profiles), `{{user}}`. **Reset to default** restores the recommended one. |
| Persona profiles | On: the model also writes a profile and outfits for your persona and can draw your persona. Off: your persona is the camera and never drawn. The matching rules go where the instruction has `{{persona_rules}}`; an instruction without it gets nothing added. |
| List appearance tags of known characters | Also lists each profile's tags in `{{known_characters}}` (more tokens). |
| Rating tags | The first of these found in a tag splits it: tags before it are `{before}` (count tags), tags after it are `{after}` (scene). |
| Prompt template | Default `{quality}, {rating}, {before}, {character_tags}, {artist}, {appearance}, {after}. {description}`. Empty parts and extra commas are dropped, repeated tags are removed. `{description}` = any sentences the model writes after the tags. |
| One character | Per-character part used by `{characters}`: default `{tag}, {tags}, {outfit}`. |
| Character prompts, One character prompt | NovelAI V4 and newer, see [Use NovelAI](#use-novelai). Default `{gender}, {tag}, {tags}, {outfit}`. |
| LoRAs | See [LoRAs](#loras-comfyui). |
| Artist / Quality tags, Negative prompt | Added to every image. |
| Try it | Type a tag as the model would write it and see the exact prompt that would be sent, using this chat's profiles. |
| Images per reply | Tags beyond this are dropped. |
| Review each prompt before sending | A dialog shows each prompt: edit it, then **Send** (Ctrl+Enter) or **Skip**. |
| Escape parentheses in tags | `amiya (arknights)` → `amiya \(arknights\)` (ComfyUI reads bare parentheses as weights). Never applied on NovelAI. |
| Replace ⠀ with normal spaces | For presets that make the model write braille blanks (U+2800) instead of spaces. |
| Keep tags in chat history | On: older replies show the model their original `{[…]}` tags, so it keeps using the format. Off: tags are removed from the prompt. Profiles are never sent back. |
| Prompt inspector | The last 40 image prompts, with the tag the model wrote, the LoRAs, size, seed and any error. Kept in memory until the page is reloaded. |

**Character profiles** (bottom of the drawer) lists this chat's profiles: name, aliases, Danbooru character tag, body tags and
outfit rows. Editing one marks it **yours**: the model can no longer overwrite it, but it can still add new outfits. An outfit the
profile doesn't have (`[Mika.pajamas]` before the model wrote it) renders the body only and is reported in the browser console.

## In the chat

- Hover an image to render it again (**⟳**: same tag, new seed when the seed is -1) or to copy its prompt. Click it to open it.
- Each image belongs to its swipe. The tag text stays in the stored message and the image is kept in the message's data, so images
  survive reloads, re-renders and swipes. If you edit a tag, it shows "Illustration not rendered" with a button to render it.
- With the extension disabled or removed, the raw `{[…]}` tags become visible in old messages.

## Recommended instruction

The default instruction (also what **Reset to default** restores) is the recommended one. It's written for Anima / Danbooru-tag
models, POV illustrations (or your persona in the picture), and per-character outfits:

```
[Illustration directives]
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
- At most {{max_images}} illustrations per reply. Never mention profiles, tags or illustrations in the story text.
```

`{{persona_rules}}` becomes this text:

```
Point of view: every illustration shows what {{user}} sees, through {{user}}'s own eyes. {{user}} is the camera, not a character: never write a profile for {{user}}, never put {{user}} inside [ ], never describe {{user}}'s looks, never count {{user}} in the count tags. If part of {{user}}'s body is in frame, tag only that part (pov hands, holding hands, ...).
```

or, with **Persona profiles** on:

```
{{user}} (the user's own character) is drawn like every other character. Their look comes from {{user}}'s persona description you already have.
- If {{user}} is not in the known list below, write {{user}}'s profiles in this reply, even before {{user}} appears in an illustration: body tags as <inlay-char name="{{user}}">...</inlay-char> and their usual outfit as <inlay-char name="{{user}}.default">...</inlay-char>, following the same rules as for the other characters. New outfits for {{user}} work the same way too.
- When {{user}} is visible in an illustration, put {{user}} inside [ ] (with .outfit when needed) and count them in the count tags.
- An illustration may also show the scene through {{user}}'s own eyes: then leave {{user}} out of [ ] and the count tags, and tag only the parts of their body in frame (pov hands, holding hands, ...).
```

If you wrote your own instruction before version 1.1, it's kept as it is. Add `{{persona_rules}}` to it (in place of its own point of
view rules) if you want to use the persona switch.

Suggested image settings for Anima: quality tags `masterpiece, best quality`, size 832 × 1216, escape parentheses on.

## Troubleshooting

- **"Inlay Stream needs SillyTavern 1.19.0 or newer"**: update SillyTavern.
- **"No ComfyUI URL" / "No ComfyUI workflow selected"**: finish the Image Generation setup above.
- **"The workflow … has no "%prompt%" placeholder"**: add the placeholders to your workflow (see step 2).
- **The model doesn't write tags**: check **Preview for the current chat**, try a lower depth or the placeholder, and keep
  **Keep tags in chat history** on so it sees its own earlier tags.
- **"ComfyUI returned an error. Check that these LoRAs are installed"**: ComfyUI refused the workflow. Its reason is in the
  SillyTavern server console.
- **"NovelAI returned an error"**: SillyTavern shows NovelAI's reason only in its server console (no Anlas, busy account, …).
- The **Prompt inspector** shows exactly what was sent. The browser console (F12) logs every prompt sent (`[Inlay Stream] Rendering`), stored profiles and missing profiles.

## How it hooks into SillyTavern (for the curious)

- Instruction: a `generate_interceptor` sets an extension prompt each generation; the `[[INLAY_IMAGE_RULES]]` placeholder is filled
  in the final prompt (`CHAT_COMPLETION_PROMPT_READY` / `GENERATE_AFTER_COMBINE_PROMPTS`).
- History: the interceptor works on SillyTavern's copy of the chat, so the stored chat is never changed for the prompt.
- Streaming: `STREAM_TOKEN_RECEIVED`; display: `MessageFormatter` hooks (display only); results in `message.extra.inlay_stream`
  (kept per swipe by SillyTavern); profiles in the chat metadata.
- LoRA list: SillyTavern has no route for it, so `/api/sd/sdcpp/models` (which returns the JSON of the address it's given) reads
  ComfyUI's `/object_info/LoraLoader`.
- NovelAI: `/api/novelai/generate-image`.
- Images: `/api/sd/comfy/workflow` + `/api/sd/comfy/generate` (aborting the request interrupts ComfyUI), saved with `/api/images/upload`.
