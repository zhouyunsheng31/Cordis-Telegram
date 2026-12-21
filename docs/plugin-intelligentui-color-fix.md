# Intelligent UI sandbox default-color regression

A sandbox document without a declared color scheme gets a default canvas only if both `html` and `body` have fully transparent computed colors and neither has a background image. Explicit backgrounds (including gradients, translucent colors, and non-RGB CSS colors) and text colors are preserved. Documents that declare a scheme still follow the detected host theme.

## Chromium evidence

[Recorded results](plugin-intelligentui-color-fix-evidence.json) exercise the real message-rendering chain with all 300 built-in plugins active and trusted `fromId=9089737807`. The host sets only its background (dark `#0b1220` or light `#fff`), with no `night` marker or color-scheme meta. The browser stays in light mode to isolate host-theme detection. No console or page errors and no external requests were recorded.

| Case | Result |
| --- | --- |
| White text, transparent html/body | `#111` canvas; **18.88:1** on either host |
| Explicit `#093f4a` on html and body, or on just one | Explicit colors stay `rgb(9, 63, 74)`; transparent elements are left alone |
| A gradient on either element | Gradient preserved; no fill on either element |
| q1 original Bot envelope (360px/720px) | White canvas, black body/title **21:1** on either host (previous dark replay **1.12:1**); card labels **18.10:1**, least-contrasting colored readout **4.59:1**, note **19.61:1**, buttons **18.26:1**; no clipping and SVG geometry remains visible |
| M3 trig fixture (360px/720px) | Dark host: dark background and light text **16.28:1**. Light host: light background and dark text **18.88:1**. Geometry remains visible |

The untouched q1 sample has 3,696 UTF-16 code units, under Telegram's 4,096-character limit for a text message after entities parsing. Its 4,284 UTF-8 bytes are not the length limit.

To reproduce with repository dependencies and Chromium installed, run `CHROME=/path/to/chrome node scripts/plugin-intelligentui-color-fix-check.mjs`. The script boots a temporary loopback-only Vite E2E server (`TWEB_PREVIEW=1 TWEB_E2E=1`, no typecheck watch) and cleans up after use. By default it reads `../intelligentui-blindtest/inbox/blind-q1.txt` and saves the screenshots under `../intelligentui-blindtest/out/colors-fix-*.png`; use `Q1_SAMPLE` and `COLOR_CHECK_OUT` to override those paths. The q1 fixture is not included in this repository; the script checks its hash against the recorded original before replay.
