<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Render Kit turns one captured walkthrough manifest into interactive and motion outputs without content drift.">
</p>

# render-kit

Unified HTML→PNG asset render harness for social bugs, video cards, apparel mockups, and any screenshot-based asset pipeline.

## Agents: read CLAUDE.md first

Render work in a governed repo is **dispatched to a model tier, not run inline**. [CLAUDE.md](CLAUDE.md)
carries the one-command check for whether the current repo routes, what to do in each case, and the
one-file recipe for adopting it. Read it before your first render.

## What it replaces

This tool consolidates the hand-rolled pattern that was rebuilt independently across:

- `flickdaymedia/scripts/story-assets/render-*.mjs` — social bugs, reel overlays, logos
- `letspepper/scripts/story-assets/render-*.mjs` — social bugs, highlight cards, standings
- `letspepper/scripts/apparel/render-apparel.mjs` — DTF print art + mockups

Every script launched a headless browser, loaded an HTML template, injected data, and saved a PNG. render-kit makes the next one a single command, not a new script.

## Output routes

| Job | Route | Boundary |
| --- | --- | --- |
| Render a still asset | HTML template + data → PNG | Uses the consuming project's brand and content gates. |
| Publish a captured walkthrough | [Walkthrough manifest](templates/walkthrough/CONTRACT.md) → interactive player or tutorial video | Both outputs use the same captured stills. |
| Prepare footage for a promo | `render-kit clips` → named clips | The authored promo belongs in HyperFrames. |
| Package sheets and notes for a recipient | [Deck builder](#a-deck-someone-else-can-open) → PowerPoint and PDF | Image slides stay images; row slides contain native text and tables. |
| Edit a supplied PowerPoint deck | Use the existing presentation editor and the [preservation check](#existing-powerpoint-decks) | The deck builder assembles a new file; it does not import an existing deck or template. |

```bash
# interactive click-through (self-contained folder: index.html + copied stills)
render-kit walkthrough create-tournament.interactive.json --emit interactive --out-dir out/create-tournament

# same player in the app's colors (gold by default)
render-kit walkthrough create-tournament.interactive.json --emit interactive \
  --tokens brand-tokens.json --out-dir out/create-tournament

# check each step's timing first: prints a table, renders nothing
render-kit walkthrough create-tournament.interactive.json --emit video --plan

# motion video over the stills (Ken-Burns push + spotlight + captions; silent; also writes create-tournament.timeline.json and create-tournament.sheet.png)
render-kit walkthrough create-tournament.interactive.json --emit video --out out/create-tournament.mp4 --canvas 1920x1080

# stock portrait tutorial look for a phone app, recolored to the app's brand
render-kit walkthrough today.interactive.json --emit video --canvas 1080x1920 \
  --template portrait --tokens brand-tokens.json --out out/today-tutorial.mp4
```

The manifest comes from an app-specific capture harness. Two reference producers: rally-hq's `tests/e2e/record-interactive.spec.ts` (web, Playwright) and Minder's `MarketingTourUITests.swift` + `scripts/record-tour.sh` (native iOS, XCUITest). [templates/walkthrough/CONTRACT.md](templates/walkthrough/CONTRACT.md) covers both, plus the optional `at`/`beat`/`captions` step fields, capture gotchas, and the tutorial/hype/sizzle mode table. Per-step motion is decided by `lib/hotspot-motion.mjs` — pure and unit-tested (`node lib/hotspot-motion.mjs --selftest`). Capture at 3× DPI when the stills feed the video emitter, so deep zooms stay crisp. Narrated promo video is a different tool (`forge-signal/templates/demo-reel`), not this lane.

Cutting short scenes for a hype or sizzle reel (a different lane — an authored HyperFrames composition, not a per-step render) starts with `render-kit clips`, which turns a producer's screen recording plus the manifest's step `at` times into named, jump-cuttable clips:

```bash
render-kit clips today.interactive.json --master master.mp4 --spec scenes.json --out-dir out/clips
```

See CONTRACT.md's "`render-kit clips`" section for the scene-spec shape and what `clips.json` records.

## Install

```bash
cd /Users/nino/Workspace/dev/tools/render-kit
npm install
chmod +x bin/render-kit.mjs
npm link  # global symlink, optional
```

Or run directly:
```bash
node /Users/nino/Workspace/dev/tools/render-kit/bin/render-kit.mjs [options]
```

## Quick start

Render a single asset:

```bash
render-kit templates/example/social-card.html \
  --data templates/example/data.json \
  --out /tmp/render-kit-test.png
```

Render multiple variants:

```bash
render-kit templates/example/social-card.html \
  --out-dir ./output \
  --variants templates/example/variants.json
```

## CLI Usage

```
render-kit <template.html> [options]

Options:
  --data <file.json>        Inject JSON data (exposed as RENDER_DATA global)
  --out <file.png>          Output single PNG file
  --out-dir <dir>           Output directory (use with --variants)
  --selector <selector>     CSS selector of element to crop (default: full page)
  --scale <N>               Device scale factor (default: 1, e.g. 2 for 2x)
  --width <N>               Viewport width in pixels
  --height <N>              Viewport height in pixels
  --variants <file.json>    Array of variants [{name, data}, ...] to render
  --help                    Show help
```

## Viewport specification

**Option 1: CLI flags (required)**

```bash
render-kit template.html --width 1080 --height 1920 --out output.png
```

**Option 2: HTML comment in template (optional)**

Add to the `<head>` of your template:

```html
<!-- viewport: 1080x1920 -->
```

Then omit `--width` and `--height`.

## Data injection

### Expose data as a global

Your template receives JSON data as `window.RENDER_DATA`. Use it to populate dynamic content:

```html
<script>
  if (window.RENDER_DATA) {
    const { title, subtitle } = window.RENDER_DATA;
    document.getElementById('title').textContent = title;
  }
</script>
```

**CLI:**

```bash
render-kit template.html --data data.json --out output.png
```

**data.json:**

```json
{
  "title": "My Title",
  "subtitle": "Subtitle"
}
```

### Multi-variant rendering

Use `--variants` to render one PNG per array entry. Each entry can override data:

```bash
render-kit template.html --out-dir ./output --variants variants.json
```

**variants.json:**

```json
[
  {
    "name": "card-a",
    "title": "Variant A",
    "subtitle": "First output"
  },
  {
    "name": "card-b",
    "title": "Variant B",
    "subtitle": "Second output"
  }
]
```

Renders: `output/card-a.png`, `output/card-b.png`

## Element cropping

Crop to a specific element (useful for transparent alpha assets):

```bash
render-kit template.html --selector ".pill" --out output.png
```

Requires the selector to exist in your HTML. Screenshots with `omitBackground: true` for transparency.

## Device scale factor

Render at higher DPI for print-ready assets (2x = double resolution):

```bash
render-kit template.html --scale 2 --out output.png
```

## Porting an existing render script

**Steps:**

1. **Extract the HTML template** from the script's functions into a standalone `.html` file
2. **Convert data injection** from template literals to `window.RENDER_DATA`:
   - Old: `const greeting = (name) => `<div>${name}</div>`  `
   - New: Template + `document.getElementById('name').textContent = window.RENDER_DATA.name`
3. **Move the jobs array** to a `variants.json` file with `{name, ...dataFields}`
4. **Replace the script** with a single `render-kit` command

**Example: Porting social-bugs**

Old script (render-social-bugs.mjs):

```javascript
const HANDLES = [
  { slug: 'letspepper', handle: 'letspepper.open' },
  { slug: 'flickday', handle: 'flickday.media' },
]
// ... loop over HANDLES, build jobs, screenshot
```

New approach:

- **social-card.html** — template with `${handle}` placeholder replaced by `window.RENDER_DATA.handle`
- **variants.json** — `[{name: 'ig-letspepper', handle: 'letspepper.open'}, ...]`
- **Command**: `render-kit social-card.html --out-dir ./output --variants variants.json`

## Font handling

### Google Fonts (recommended for most projects)

Use `@import url()` in your CSS (same as the existing scripts):

```css
@style
  @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono&display=swap');
</style>
```

render-kit waits for `document.fonts.ready` before screenshotting, so fonts always load.

### Embedded fonts

If you need offline rendering, embed fonts as data URIs in your CSS (as done in flickdaymedia/_brand-v2.mjs):

```css
@font-face {
  font-family: 'MyFont';
  src: url('data:application/font-woff2;base64,...');
}
```

## Typical workflows

### Social media bugs (transparent PNGs)

```bash
render-kit templates/social-pill.html \
  --data bug-data.json \
  --selector ".pill" \
  --scale 2 \
  --out ./social-bugs/ig-handle.png
```

### Video highlight cards (full-frame, no transparency)

```bash
render-kit templates/highlight-intro.html \
  --out-dir ./highlights \
  --variants teams.json
```

### Garment mockups at true size

```bash
render-kit mockup spec.json --out-dir ./mockups
```

Places print files on a crewneck or tee photo, scaled from the real garment's chest width. Spec format and limits: [`templates/mockup/README.md`](templates/mockup/README.md).

### Halftones for DTF

```bash
render-kit halftone photo.jpg --width-in 11 --ink '#ffffff' --on dark --out print.png
```

Turns a photo into one-ink dots with hard edges and a minimum dot size. Options and limits: [`docs/halftone.md`](docs/halftone.md).

### Print assets (with DPI metadata)

```bash
render-kit templates/apparel-back.html \
  --scale 1 \
  --out ./print/back-12in.png

# Then stamp DPI if needed:
# magick ./print/back-12in.png -density 300 ./print/back-12in.png
```

### Pose blocking sheets

```bash
node lib/pose-layout.mjs build poses.json variants.json
render-kit templates/pose-diagram/blocking.html --out-dir ./sheets --variants variants.json --scale 2
```

A figure declares where it stands and who it is touching. Nothing about contact
is inferred from position — two people standing next to each other are not
necessarily holding on to each other, and guessing draws arms the photographer
never asked for.

```json
{
  "role": "Big sis", "height": "child-tall", "x": 49, "depth": 0,
  "contact": [{ "to": "Dad", "at": "waist" }, "Mom"]
}
```

`at` is `shoulder` (the default, so a bare `"Mom"` means a hand on her
shoulder), `waist`, or `hand`. A carried child says `carriedBy` plus
`carry: "hip" | "shoulders"`, and a hip carry says `carrySide: "left" | "right"`
— the distance from the adult is derived from both bodies, so the child always
clears the silhouette instead of vanishing behind it at some scales.

`x` is relative blocking, not final position: real family spacing is tight, so
the laid-out group is scaled up to fill the sheet with the spacing intact.

The gate refuses a contact nobody could reach, a contact with someone who is not
in the pose, two figures drawn on top of each other, a child taller than the
adult carrying them, a duplicate role, and any geometry that lands off the
sheet. `node lib/pose-layout.mjs --selftest` covers it.

### A deck someone else can open

Rendered sheets plus companion notes become a `.pptx` and a `.pdf`:

```bash
node lib/deck-build.mjs build deck.json --out-dir ./deck
```

The `.pptx` opens in PowerPoint and Keynote and carries the notes in the
format's own speaker-notes field; Google Slides imports `.pptx`. The `.pdf` is
one page per sheet with its notes printed underneath — the copy you read on a
phone. Neither needs a server or this repo on the far end.

A slide is either a rendered sheet or a table of labelled rows:

```json
{
  "title": "Danada — operator playbook",
  "slug": "danada-operator-deck",
  "aspect": { "w": 2000, "h": 1440 },
  "slides": [
    { "id": "map", "image": "../assets/site-map.png", "notes": "Gate opens 6:52." },
    {
      "id": "access",
      "title": "No permit, because nobody is paying",
      "lede": "Only when money changes hands.",
      "rows": [{ "k": "Gate opens", "v": "**6:52 a.m.**" }],
      "notes": "Read this before the morning, not during it."
    }
  ]
}
```

`aspect` is the canvas the sheets were rendered at, so they land full-bleed;
a sheet of a different shape is fitted and centred, never stretched. Image
paths are relative to the spec file. `**bold**` works in `lede`, `rows`, and
`title`.

The gate refuses to build a deck with a missing sheet, a duplicate id, a slide
that is both kinds, or a sheet so far off the deck's shape that a quarter of the
slide would be blank. Notes are required — a slide that genuinely needs none
says `"notes": null`, so the omission is visible in the spec rather than silent.

Run the checks with `npm test`.

### Existing PowerPoint decks

Keep the source deck when the task is to edit its notes or selected slides.
Work on a copy in the existing presentation editor. Choose the pages and
objects allowed to change before editing; retain the source's masters,
layouts, media, and native objects where the editor supports them.

Check appearance and structure separately after export:

- Render the source and output with the same renderer and compare the affected
  slides. For a notes-only edit, compare every slide; none should change visibly.
- Check that tables, charts, and text remain native where required. Matching
  pixels alone cannot distinguish editable objects from a flattened image.
- If the job requires untouched native parts to survive exactly, compare those
  PowerPoint package parts by bytes. ZIP metadata and directory entries are not
  slide content. Rewritten XML can still render identically; report that
  distinction instead of calling every package difference a visual defect.
- Verify the requested change in the exported file. For a notes-only edit,
  compare note content on every slide: unchanged notes must match the source,
  and edited notes must match the intended change. Ignore serialization-only
  differences; do not treat a matching marker as proof that the rest survived.

This check adapts [PPT Master's native editing approach](https://github.com/hugohe3/ppt-master/blob/8070d3df1f6f54b5fb60a9ae66e79c664f050212/skills/ppt-master/workflows/edit-native-pptx.md).
In the [2026-10-14 probe](docs/benchmarks/ppt-master-preservation-20261014.json),
both editors left all nine rendered slides unchanged after one speaker-note edit.
PPT Master also retained the original slide, master, and layout XML; the existing
editor rewrote those parts. The input contained eight image slides and one native
table slide, so this does not establish fidelity for complex charts, animations,
or multiple masters. It supports adopting the check, not replacing the editor or
installing another global workflow.

## Technical details

- **Browser**: Playwright's chromium
- **File handling**: Renders to a temp HTML file via `file://` URL
- **Fonts**: Waits for `document.fonts.ready` + 250ms buffer
- **Cleanup**: Temp files removed after each render
- **Concurrency**: Sequential renders (one page at a time)

## License

MIT
