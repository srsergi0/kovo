# Browser Simulator v1

Preview a Kovo app in the browser and rebuild it on every save.

```bash
kovo dev --sim                 # http://localhost:4466
kovo dev --sim --port 4470 --open
```

`kovo dev --sim` compiles `src-tsx/`, runs `aiot build --complete-feature`, and
serves the toolkit output from `build/`. Saving a source file rebuilds its
importers and queues one toolkit build at a time. Successful builds reload the
app. The server stays up after a compiler or toolkit error and retries on the
next save.

Use `kovo sim [--dir <build dir>] [--port <port>] [--open]` to serve an existing
toolkit build. If you have not built the app yet, run `kovo aiot-build` first.
In the Kovo repository, the equivalent direct commands are `bun run dev --sim`
and `bun run sim`.

## How it works

The simulator does not re-implement the `.ux` compiler. It runs the exact JavaScript that `aiot build` writes to `build/` — the same code that is packed into the `.rpk`:

- Each page is a bundle whose template is a render function calling `aiot.__ce__` (element), `__cf__` (for), `__ci__` (if), `__cb__` (block) and `__cc__` (component). `simulator/public/runtime.js` implements those primitives on the DOM.
- The ViewModel (`data`/`protected`, `computed`, `$watch`, `$emit`, `$element`, lifecycles) is rebuilt on a small reactivity core (`simulator/public/reactivity.js`), batched per microtask like the device.
- Compiled CSS (`$app_style$`) is turned back into scoped CSS; Vela layout defaults are applied with zero specificity (every element is a flex container, `row`, `align-items: stretch` as measured on the device).
- `@system.*` modules are simulated in `simulator/public/system.js`: `router` (real page stack, params as strings), `fetch` (real requests through a CORS-free dev-server proxy, `res.data.data` with promises), `storage` (localStorage), `prompt`, `vibrator` (frame shake), `device` (current profile), `app`, `interconnect` (phone panel in the sidebar), `sensor` (synthetic values), `battery`, `network`. Unknown modules log "not simulated" and call `fail`.

In standalone mode the page reloads automatically when the watched build directory changes.

Device profiles: round 466, rect 432×514 (Vela emulator), rect 390×450, band 212×520. `designWidth` from the manifest scales `px` as on the watch.

### Scripted checks

`?run=` drives taps for automated screenshots, e.g.

```
http://localhost:4466/?device=rect-432x514&static=1&run=click:.btn-step;wait:300;click:.btn-toggle
```

`static=1` disables live reload (needed for headless Chrome `--screenshot`). Steps: `click:<css selector>`, `wait:<ms>`, `back`.

## Verified

Against the Vela emulator: the review self-check page renders the same 5/5 `OK` and quoting results, and the demo app matches the emulator layout (including the `LIST` button overflow) with working `if`, lists, events, page navigation and `fetch`.

## Simulator v1 browser features

The v1 rollout includes the following browser UI and runtime work. The
availability of these features depends on the simulator assets in your build.

- Stateful custom components (`__cc__`) have their own ViewModel. Kovo inlines stateless components during compilation.
- Vela widgets include `swiper`, `picker`, `slider`, `progress`, `marquee`, `qrcode` and `chart`.
- CSS `@keyframes` and animation declarations render in the browser.
- Hardware controls simulate crown input and back presses. Expanded watch and band profiles let you preview more screen sizes and shapes.
- The build-error overlay uses live build events. The dev server retains the latest compiler or toolkit error for newly opened tabs and clears it on a successful rebuild. The terminal also shows the error. With browser assets that only handle reload events, use the terminal for build errors.

Use the Vela emulator or a watch before release to verify exact font metrics,
LVGL rendering, device performance and memory use. The device runs QuickJS
with an 8 MB limit and closes apps that exceed it.
