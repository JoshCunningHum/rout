# Detection

Detection nodes look at the screen for images, text or pixels, and say whether they are there. Each can look for [several things](#several-at-once), with
an output for each and then `notFound`. They look when a flow gets to them, or all the time [in the background](#in-the-background).

| Field | Used by | Meaning |
| --- | --- | --- |
| `images` | image | What to find. Each has an `id`, `label?`, `screenshotId`, `target` and `tolerance` |
| `texts` | text | What to find. Each has an `id`, `label?` and `text?` |
| `pixels` | pixel | What to find. Each has an `id`, `label?`, `color` and `tolerance` |
| `screenshotId` | all | The screenshot it was set up on. Each image has its own. The other nodes have one, which is optional |
| `region?` | all | Where to look. Without it, the whole screen. A pixel in an area needs one |
| `target` | image, text | What to find: a smaller box inside `region`, in pixels of the screenshot. Optional for text |
| `text?` | text | The text to find, as a [regular expression](./values.md#regular-expressions). Without it, any text counts as found |
| `where`, `at` | pixel | Whether it's at one `point`, which is `at`, or anywhere in the `area` of `region` |
| `tolerance` | image, pixel | How different a match may be, from 0 (exact) to 100 |
| `matchCase` | text | Off by default |
| `saveTextTo?` | text | A text variable that receives what was read |
| `savePositionTo?` | all | A position variable that receives where the match was, so a later `click` can use it |
| `waitTimeoutMS` | all | `-1` looks forever, `0` checks once, above `0` keeps checking for that many ms. A new image node starts with 100, so one picture that is still changing doesn't decide |

## Several at once

One node can tell states apart, such as a blue and a yellow button, and a panel that isn't open at all.

- **Every look checks all of them on the same picture of the screen.** When none is there, it looks again until the wait is over.
- **Images:** the first one in the list that matches continues, also when a later one matches better.
- **Texts:** the highest one in the list that was read continues. One without a text stands for any text, so at the end it catches everything else.
- **Pixels:** the first one in the list that is there continues. In an area, its topmost place counts, then the leftmost.
- **Shared:** where to look, the wait, and what is saved. Images and pixels have a tolerance, each its own.
- **Outputs** are named after the label. Without one, an image has its number, such as `Image 2`, and a text or pixel what it looks for. A single one without a label is called `Found`.
- **Add an image** copies the tolerance of the last one and starts on its screenshot, with nothing drawn yet. Taking a screenshot again only changes that image.
- The output has the `id` of its image or text, so its wire stays when the order changes. Removing one removes its wires.

## In the background

Looking takes time. When it only starts with a key press, the app waits for its key until the search is over. These two look all the time
instead, so the answer is there already:

- **A Find node in front of a trigger** decides whether that trigger works, like an If. It's a [guard](./node-structure.md#guards). When it doesn't hold, the app gets
  the key as usual, and nothing was captured for it.
- **On screen** (`triggerScreen`) starts a flow when one of its images, texts or pixels appears, also when it's there from the start. It can start again once that was gone. In the middle
  of a flow, it waits for that like other triggers.

| | In front of a trigger | On screen |
| --- | --- | --- |
| How often it looks | Every 100 ms | `every`, a formula in ms. At least 10 |
| `waitTimeoutMS` | Not used | Only in the middle of a flow |
| `savePositionTo`, `saveTextTo` | Filled right before the first step of the flow | The same |
| While its flow runs | | What appears is skipped |

- **Only while needed:** nothing is captured while the space is stopped or its apps aren't in front.
- **The answer can be as old as one look.** Until the first one is done, nothing holds, not even `notFound`.
- **A slow look rests longer**, just like a [search that waits](./tools.md#keeping-it-fast). Text takes longer than images.
- **Variables** in the region, a color or a tolerance are checked five times a second, and a change starts a new search.
- Nodes that look for the same thing share one search.

`runtime/watch.ahk` keeps a [pipe](./tools.md#the-pipe) open for each of them, and `routd` only writes to it when something changed. The check of a key reads what is
in there, and never waits.

## Setting one up

Detection nodes are set up from a screenshot:

```mermaid
flowchart LR
  open["Open the dialog"] --> which["Choose a screen or an open window"]
  which --> take["Take a screenshot"]
  take --> look["Draw where to look"]
  look --> find["Draw what to find"]
  find --> test["Test"]
  test -. not right .-> take
```

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 410" role="img" aria-label="The dialog of an image detection node: a screenshot with a large box for where to look and a smaller box inside it for what to find" font-family="system-ui, sans-serif" font-size="13" fill="currentColor">
  <rect x="20" y="20" width="940" height="370" rx="12" fill="none" stroke="currentColor"/>
  <text x="40" y="48" font-weight="600">Edit: Find the enemy base</text>
  <path d="M20 64H960" fill="none" stroke="currentColor" opacity="0.35"/>
  <rect x="40" y="84" width="620" height="286" rx="4" fill="none" stroke="currentColor" opacity="0.35"/>
  <text x="52" y="106" opacity="0.6">Screenshot</text>
  <rect x="330" y="130" width="300" height="210" rx="4" fill="none" stroke="currentColor" stroke-dasharray="6 4"/>
  <text x="330" y="122">Where to look</text>
  <rect x="440" y="210" width="90" height="60" rx="4" fill="none" stroke="currentColor" stroke-width="2.5"/>
  <text x="440" y="202">What to find</text>
  <text x="690" y="102" opacity="0.6">Taken from</text>
  <rect x="690" y="112" width="240" height="32" rx="6" fill="none" stroke="currentColor"/>
  <text x="704" y="133">Screen: Main monitor ▾</text>
  <rect x="690" y="158" width="240" height="32" rx="6" fill="none" stroke="currentColor"/>
  <text x="704" y="179">Take again</text>
  <text x="690" y="222" opacity="0.6">Tolerance</text>
  <rect x="690" y="232" width="240" height="32" rx="6" fill="none" stroke="currentColor"/>
  <text x="704" y="253">10</text>
  <rect x="690" y="290" width="240" height="32" rx="6" fill="none" stroke="currentColor"/>
  <text x="704" y="311">Test now</text>
  <text x="690" y="350" opacity="0.6">Found at (485, 240)</text>
</svg>
```

1. **Open the dialog** with the button at the top of the node's form.
2. **Choose what to capture:** a screen, or one of the open windows. This works even if the space and its triggers aren't
   limited to that application.
3. **Take a screenshot.** For a screen, rout's own windows hide first. It can also wait for the
   [capture key](./settings.md#detection), to capture a certain moment while the game is in front.
4. **Draw where to look**, which becomes `region`.
5. **Draw what to find** inside it, which becomes `target`. Zoom in with the buttons or Ctrl and the mouse wheel, and drag with
   Space held down to move around.
6. **Choose another one** in the list at the top to draw that, when there are several. Its name is below the list.
7. **Take it again** as often as needed. This keeps `target` when the new screenshot has the same size.

For a pixel, clicking takes its color from the screenshot, and for a point also the place.

The form of an image node shows what it looks for. Clicking that opens the dialog too.

A node that is copied to another space loses its screenshot and `target` there, since the screenshot belongs to the first
space.

### The screenshot is only a basis

It is there to draw on. It never decides when or where a flow runs, and capturing an application doesn't limit the node
to it. For that, use a [guard](./node-structure.md#guards) or `onlyIn`.

At run time only the boxes and the cut-out target matter: `detectImage` searches the live screen for the part inside `target`, and `detectText`
reads the live screen inside `region`.

- `region` is measured from what was captured: that screen, or the active window for an application. One that was already
  measured from something else keeps that. See [Positions](./windows-and-screens.md#positions).
- For `detectText`, the text inside `target` is read and filled in as the text that is chosen in the dialog, to correct if needed. Moving the box
  afterwards keeps a corrected text, and drawing a new one replaces it.

## Testing

"Test now" in the dialog runs the detection once without running the space. It uses the same
[command](./tools.md#commands) as the finished script, on the live screen, and shows whether it matched, where, how
closely, and how long it took. A close miss therefore shows which tolerance would have worked. Changing the tolerance or
a box and testing again takes a moment, with no need to start the flow.

It looks once, while rout's windows are hidden. Every image, text and pixel is listed with how it did: the score of its best place in percent, or the text that was read. Those within their
tolerance are marked, and the one that the flow would continue with stands out. The others say which tolerance would find them.

Where to look and the tolerance can be any formula. The app works it out first (`app/lib/formula/evaluate.ts`), with:

- **the values that the variables have now**, while the space runs. `routd values` asks the script for them, and flows go on.
- **the starting values** otherwise, and for a variable that the running script doesn't have yet.

The result says which values were used and where it looked. That region is also drawn on the screenshot, but what to find can be drawn
outside of it, since it can be somewhere else later.

It can't be tested when the result isn't usable: an empty region, another type, a mistake such as dividing by zero, or something that only
a running flow knows, such as `mouse_position()`.

### Variables on the screenshot

The list under the form has every position and region variable of the space. The ticked ones are drawn on the screenshot, each
with its name and its own color, and only to look at. They show what the running script has right now, asked again every
second, so they can only be ticked while the space runs. One that is measured from the focused window is drawn from the
window that had the focus on the screenshot.

Inside of a function, its parameters are in the list too. They only have another value while the function runs, so they are
drawn at their starting value.

## Finding an image

The image has to be on the screen at the same size as on the screenshot. That makes a search possible that is exact and still
fast (`src-tauri/crates/detect/src/image.rs`):

- Every position is compared at full size and in color, so nothing is missed by scaling down. A position is dropped as soon
  as it can't be the best anymore.
- The image is split into tiles of 8 × 8 pixels, and the **worst tile** decides the score. With an average, one changed
  digit on a large button would hardly count.
- The best position wins. If several are equally good, it's the topmost one, then the leftmost.

## Finding a pixel

The difference of two colors is the sum of their three parts, out of 765. A tolerance of 10 allows 76 of that (`src-tauri/crates/detect/src/pixel.rs`).

## Capturing

Each type has its own way to take pictures of the screen, under **Screen capture** in the space's settings (`overrides.capture`). Nodes, guards, triggers and **Test now** all follow it.

| Way | How |
| --- | --- |
| **Standard** | GDI copies the region from the screen |
| **Desktop Duplication** | Windows keeps the latest picture of each screen on the graphics card, and only the region is copied from there |

- Which one is lighter on a game isn't measured yet. Hovering a search in the [log](./running.md#logs) says which way was used and how long the picture took.
- When Windows doesn't allow Desktop Duplication, such as on a rotated screen, the standard way is used and the log says so once.
- `routd` has one duplication for each screen, whatever number of searches use it, and closes it after five unused seconds (`src-tauri/crates/screen/src/duplication.rs`).

## Text recognition

AHK has no text recognition, so `routd` reads the text with two small PP-OCR models: `PP-OCRv6_det_tiny` finds the lines, and
`en_PP-OCRv5_rec_mobile` reads them. It reads English letters, digits, and common signs.

On 158 made-up pictures of game text, small, outlined, faint, and on busy backgrounds:

| Engine | Read without a mistake |
| --- | --- |
| **PP-OCR, v6 tiny and v5 English** | 153 |
| PP-OCR, v5 mobile and v5 English | 152 |
| PP-OCR, v6 small for both | 149, and slower |
| PP-OCR, v6 tiny for both | 145 |
| Tesseract | 109 |

The models are under the Apache License 2.0, which fits version 3 of the GPL but not version 2. rout is "version 2 or later",
so a build that contains them is distributed under version 3.

## Speed

Measured on an M5 Mac, without capturing the screen. Windows isn't measured yet.

| | Usual | Slowest |
| --- | --- | --- |
| Image, 800 × 600 region | 0.3 to 0.8 ms | 23 ms, a large plain image on an almost empty screen |
| Image, whole 4K screen | 0.7 to 5.8 ms | 18 ms |
| Text, one short line | 8 ms | 13.5 ms for large text |
| Text, 800 × 600 region | 78 ms | 94 ms |

Run `bench_image` and `bench_text` in `src-tauri/crates/detect/examples` to measure again.

## To test on Windows

- Capturing games in exclusive full screen, which can come out black. The same goes for searching them.
- Whether the capture key works while a game has focus.
- Desktop Duplication on several screens and graphics cards, and after a game changes the resolution.
- How long a picture takes each way, and whether games stutter.
- That a key behind a Find node is as fast as without rout.
- Whether HDR changes the colors of a screenshot compared with what the script sees.
