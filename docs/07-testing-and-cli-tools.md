# 07. Testing & CLI Tools

This document covers the **Kovo automated test suite**, the **zero-config emulator launcher**, and **deploying to physical Xiaomi smartwatches**.

---

## 🧪 1. Compiler Unit Test Suite

Kovo ships with **250+ automated tests** across five test files that exhaustively validate every compiler transformation, edge case, and error path.

### Running Tests

```bash
bun test
```

Expected output:

```text
scripts\babel-plugin-vela-ux.test.js:
(pass) React Functional Components > functional component with useState...
(pass) React Functional Components > custom hook inlining (useCounter)...
(pass) CRUEL: conditional rendering > ternary with if/else...
...

scripts\hpd.test.js:
(pass) HPD: Producción > 1. app.tsx sin template...
(pass) HPD: Producción > 2. contador completo...
...

 168 pass
 0 fail
Ran 168 tests across 2 files. [540.00ms]
```

### Test File Structure

| File | Purpose | Test Count |
| :--- | :--- | :--- |
| `scripts/babel-plugin-vela-ux.test.js` | Core compiler transformations, edge cases, error paths, React hooks, dynamic components, event handlers, unicode, fragments, boolean attributes | ~125 |
| `scripts/hpd.test.js` | Full production integration tests: real-world app scenarios, lifecycle hooks, watchers, computed, cross-file components, source maps | ~43 |

### Test Categories Covered

- **State & Hooks**: `useState` inlining, `useRef` DOM access, custom hook composition
- **JSX Serialization**: Conditional rendering (`if`/`else`/`elif`), `.map()` loops, fragments, dynamic `<component is="..." />`
- **Event Handlers**: `onClick`, `onChange`, multi-argument handlers, anonymous functions
- **Style Extraction**: Multiline CSS strings, template literals, error on non-string styles
- **VM Compliance**: Top-level methods (NOT inside `methods: {}`), lifecycle hooks (`onInit`, `onReady`, `onShow`, `onHide`, `onDestroy`)
- **Import Resolution**: `@system.*` modules, extensionless component imports, `<import>` tag positioning
- **Error Handling**: Friendly error messages with filename, line numbers, invalid patterns (spread, missing imports)
- **Source Maps**: `sectionRanges` generation, `lineMap` `.ux` → `.tsx` line mapping

### Writing a New Test

```javascript
// scripts/babel-plugin-vela-ux.test.js
const { transformVelaUx } = require('./babel-plugin-vela-ux');

test('my new feature works correctly', () => {
  const input = `
    import { useState } from 'kovo-ux';

    export const style = \`
      .page { width: 466px; height: 466px; }
    \`;

    export default function MyPage() {
      const [value, setValue] = useState(42);

      function increment() {
        setValue(value + 1);
      }

      return (
        <div className="page">
          <text>{value}</text>
          <input type="button" value="Inc" onClick={increment} />
        </div>
      );
    }
  `;

  const result = transformVelaUx(input, { filename: 'test.tsx' });

  // Verify template output
  expect(result.template).toContain('<text>{{value}}</text>');
  expect(result.template).toContain('@click="increment"');

  // Verify script output
  expect(result.script).toContain('data: { value: 42 }');
  expect(result.script).toContain('increment()');
  expect(result.script).toContain('this.value = this.value + 1');

  // Vela OS compliance: methods must NOT be inside methods: {}
  expect(result.script).not.toMatch(/methods\s*:\s*\{/);
});
```

---

## 🚀 2. Zero-Config Emulator Launcher & Hot-Redeploy (`kovo dev:emulator`)

The emulator launcher (`scripts/dev-emulator.js`, exposed as `kovo dev:emulator` / `bun run dev:emulator`) handles the full loop from TSX compilation to live `.rpk` hot-redeploy on the smartwatch emulator.

### What It Does (In Order)

1. **Initial TSX & `.rpk` Build**: Runs `copy-static.js` + `build-jsx.js` + `aiot build --complete-feature` to generate `dist/*.debug.*.rpk`.
2. **VVD Auto-Configuration**: Detects installed Vela Virtual Devices (VVD) and auto-patches `config.ini` when `image.sysdir.1` or `image.sysdir.2` is missing.
3. **Profile / VVD Selection**: Picks an existing VVD (`--vvd <name>`) or selects/auto-creates one matching a target Xiaomi Vela profile (`--device <id>`, e.g. `round-466`, `rect-432x514`, `band-212x520`). Falls back to auto-creating `Vela_Virtual_Device` if none exist.
4. **Install & Launch**: Pushes the debug `.rpk`, installs via `pm install` (never `pm uninstall`), and starts the app.
5. **True Hot-Redeploy Loop**: Watches `src-tsx/` with serialized rebuilds — every save recompiles affected files, rebuilds the debug `.rpk`, pushes, installs, and relaunches the app automatically. Compiler or toolkit errors are logged without stopping the watcher and recover on the next valid save.

### Usage

```bash
# Default emulator + live hot-redeploy
kovo dev:emulator

# Target a specific device profile or VVD
kovo dev:emulator --device round-466
kovo dev:emulator --vvd Vela_Virtual_Device

# Inspect available device profiles & installed VVDs
kovo dev:emulator --list-devices

# Build, install, and launch once without keeping a watcher open
kovo dev:emulator --no-watch
```

---

## ⌚ 3. Deploying to Physical Xiaomi Smartwatches (`kovo deploy`)

Xiaomi smartwatches do not have USB ports — physical watch deployment uses your **Android phone (Mi Fitness Developer Tools) as a Bluetooth bridge** over your local Wi-Fi network. `kovo deploy` also supports direct **ADB deployment** for emulators and ADB-capable devices.

### Prerequisites (QR / Bluetooth Bridge)

- Android phone with **Mi Fitness** app installed and **Developer Mode** enabled (`Profile → Settings → About` → tap version 7 times)
- Xiaomi smartwatch paired via Bluetooth to your phone
- Your PC and phone connected to the **same Wi-Fi network**

### Deploy via QR Code (Default — Physical Watches)

```bash
# Serve the built .rpk over LAN Wi-Fi with a scannable terminal QR code
kovo deploy

# Build first, check compatibility against Watch S4, or serve a signed release build
kovo deploy --build --device round-466
kovo deploy --release --port 8090
```

`kovo deploy` prints a Unicode QR code in your terminal and starts a local HTTP server:
- `GET /` — Mobile download page with direct `.rpk` download button, SHA-256 hash, SVG QR, and Mi Fitness Bluetooth-bridge steps
- `GET /app.rpk` (and `/<filename>.rpk`) — Binary `.rpk` package download
- `GET /manifest.json` — Package metadata JSON

Scan the QR code with your phone, download the `.rpk`, and push it to your watch via **Mi Fitness → Developer Tools → Install RPK**.

### Deploy via ADB (Emulators / USB / Wi-Fi ADB)

```bash
# Push, install, stop, and launch on the connected ADB device (never runs pm uninstall)
kovo deploy --adb

# Target a specific serial, connect over Wi-Fi ADB, or preview commands without executing
kovo deploy --adb --serial emulator-5554
kovo deploy --adb --connect 192.168.1.50:5555
kovo deploy --adb --dry-run
```

### Device Profiles & Compatibility Checks

```bash
kovo deploy --list-devices
```

Passing `--device <id>` checks `manifest.json` for device compatibility (for example, warning when `system.fetch` is declared for Redmi Watch 4 or Smart Band models, or when `designWidth` differs from the target screen).

| Profile ID | Device | Resolution | `@system.fetch` | Budget |
| :--- | :--- | :--- | :--- | :--- |
| `round-466` | Watch S3 / S4 | 466×466 (circle) | ✅ Supported | 1024 KB RPK / 8 MB RAM |
| `round-480` | Watch 2 / S4 Sport | 480×480 (circle) | ✅ Supported | 1024 KB RPK / 8 MB RAM |
| `rect-432x514` | Vela Emulator | 432×514 (rect) | ✅ Supported | 1024 KB RPK / 8 MB RAM |
| `rect-390x450` | Redmi Watch 4 / 5 | 390×450 (rect) | ⚠️ Watch 5+ only | 1024 KB RPK / 8 MB RAM |
| `rect-336x480` | Smart Band 8 / 9 Pro | 336×480 (rect) | ❌ Not supported | 512 KB RPK / 6 MB RAM |
| `band-212x520` | Smart Band 9 | 212×520 (pill) | ❌ Not supported | 512 KB RPK / 6 MB RAM |
| `band-192x490` | Smart Band 8 | 192×490 (pill) | ❌ Not supported | 512 KB RPK / 6 MB RAM |

> [!WARNING]
> **Network fetch (`@system.fetch`) is NOT available on all devices.** Redmi Watch 4 and all Xiaomi Band models do not support network requests. Always check device compatibility before relying on network features.

---

## 📊 4. Build & Memory Budget Profiling (`kovo profile`)

Xiaomi Vela apps run on QuickJS with a tight **~8 MB RAM budget** (6 MB on bands), and large unindexed PNGs or oversized textures are the #1 cause of OOM kills on physical watches.

`kovo profile` (alias `kovo analyze`) inspects `dist/*.rpk`, `build/`, and image headers (PNG IHDR, JPEG SOF, WebP) with zero external dependencies:

- **`.rpk` archive weight**: Compressed size, ZIP entry count, uncompressed size, and compression ratio
- **Per-page JS breakdown**: `app.js`, every page bundle under `build/pages/`, and stateful custom component (`__cc__`) count
- **Image audit**: File size, pixel dimensions, PNG-8 vs PNG-32 detection, and **decoded RGBA RAM** (`width × height × 4`)
- **QuickJS ~8 MB budget heuristic**: Transparent estimate of runtime baseline + JS bytecode/heap + ViewModels + decoded image textures (`ok` < 70%, `warn` 70–90%, `fail` > 90%)

### Usage

```bash
# Full terminal report for the current build
kovo profile

# Validate against a specific device profile and fail CI if over budget
kovo profile --device band-212x520 --strict

# Machine-readable JSON output or custom thresholds
kovo profile --json
kovo profile --max-rpk-kb 512 --max-memory-mb 6 --max-image-kb 150

# Automatically print a compact budget summary after a build or release
kovo aiot-build --profile
kovo release
```
