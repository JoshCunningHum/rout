# Detection

Detection nodes look at the screen and leave through `found` or `notFound`.

| Field | Used by | Meaning |
| --- | --- | --- |
| `screenshotId` | image, text | The screenshot the boxes were drawn on. Optional for text |
| `region?` | image, text | Where to look. Without it, the whole screen |
| `target` | image, text | What to find: a smaller box inside `region`. Optional for text |
| `text?` | text | The text to find. Without it, any text counts as found |
| `at`, `color` | pixel | The point to check and its color |
| `tolerance` | image, pixel | How different a match may be, from 0 (exact) to 100 |
| `matchCase` | text | Off by default |
| `saveTextTo?` | text | A text variable that receives what was read |
| `savePositionTo?` | all | A position variable that receives where the match was, so a later `click` can use it |
| `waitTimeoutMS` | all | `-1` looks forever, `0` checks once, above `0` keeps checking for that many ms |

## Setting one up

Image and text nodes are set up from a screenshot:

```mermaid
flowchart LR
  select["Select the node"] --> key["Press the capture key"]
  key --> which["Pick the screen, if there are several"]
  which --> look["Draw where to look"]
  look --> find["Draw what to find"]
  find --> test["Test"]
  test -. not right .-> key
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

1. **Select the node.** While it's selected, rout listens for the [capture key](./settings.md#detection), even when the
   game is in front.
2. **Press the key.** The screenshot is saved for this node. With several screens, rout asks which one to use.
3. **Draw where to look**, which becomes `region`.
4. **Draw what to find** inside it, which becomes `target`.
5. **Take it again** as often as needed.

The node can also be set to capture one application instead of a screen, picked from the open windows. This works even if
the space and its triggers aren't limited to that application.

### The screenshot is only a basis

It is there to draw on. It never decides when or where a flow runs, and capturing an application doesn't limit the node
to it. For that, use a [guard](./node-structure.md#guards) or `onlyIn`.

At run time only the boxes and the cut-out target matter: `detectImage` searches the live screen for the part inside `target`, and `detectText`
reads the live screen inside `region`.

*Proposed details:*

- With several screens, all of them are captured when the key is pressed, and the question comes after. The moment isn't
  lost while choosing.
- Boxes are measured from what was captured: that screen, or the active window for an application. See
  [Positions](./windows-and-screens.md#positions).
- For `detectText`, the text inside `target` is read once and filled in as `text`, to correct if needed.
- Taking it again keeps the boxes when the new screenshot has the same size.

## Testing

*Proposed.* "Test now" in the dialog runs the detection once without running the space. It uses the same
[command](./tools.md#commands) as the finished script, on the live screen, and shows whether it matched, where, how
closely, and how long it took. A close miss therefore shows which tolerance would have worked. Changing the tolerance or
a box and testing again takes a moment, with no need to start the flow.

## Text recognition

AHK has no text recognition, so `detectText` uses the `rout-ocr` [tool](./tools.md).

| Engine | For | Against |
| --- | --- | --- |
| **PP-OCR mobile**, through ONNX Runtime | Small, and made for text in pictures, so it suits game screens | Comes as a separate helper program |
| Tesseract | Well known | Made for scanned pages, weaker on game screens |
| Windows' own OCR | Nothing to ship | Windows only, and depends on the installed languages |

*Proposed.* PP-OCR mobile. Small regions matter even more here than for images.

To check before choosing: the model's size and licence, how well it reads small game text at 4K, and its speed.

## To test on Windows

- Capturing games in exclusive full screen, which can come out black. The same goes for searching them.
- Whether the capture key works while a game has focus.
- Whether HDR changes the colors of a screenshot compared with what the script sees.
