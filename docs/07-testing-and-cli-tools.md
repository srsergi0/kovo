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

Xiaomi smartwatches do not have USB ports — physical watch deployment uses either **AstroBox over PC Bluetooth** (`--astrobox`) or your **Android phone (Mi Fitness Developer Tools) as a Bluetooth bridge** over your local Wi-Fi network (`--qr`, default). `kovo deploy` also supports direct **ADB deployment** (`--adb`) for emulators and ADB-capable devices.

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

### Deploy via AstroBox (Direct PC Bluetooth to Physical Watches)

Install [AstroBox](https://astrobox.online) (`v2.2+`), enable **Local API** (`127.0.0.1:10721`) in AstroBox Settings, and install `astrobox-cli` with **Local API v2** support:

```bash
# Note: npm astrobox-cli@0.1.5 still targets the legacy API and returns 404 on AstroBox v2.2+.
# Until a newer npm release lands, build & install from GitHub main:
git clone --depth 1 https://github.com/AstralSightStudios/AstroBoxCli.git /tmp/AstroBoxCli
cd /tmp/AstroBoxCli && npm install && npm run build && npm install -g "$(npm pack)"
```

Then push your `.rpk` directly from the terminal over PC Bluetooth:

```bash
# Build and install directly onto the watch connected in AstroBox
kovo deploy --astrobox --build

# Auto-connect your saved watch (~/.config/kovo/watch.json) and queue install
kovo deploy --astrobox --astrobox-connect --build --no-wait

# Check compatibility against Watch S4, or target a specific AstroBox device address
kovo deploy --astrobox --device round-466 --astrobox-device 3C:AF:B7:ED:C6:92

# Preview the exact commands without executing (AuthKey is always redacted)
kovo deploy --astrobox --astrobox-connect --dry-run
```

The first time `astrobox-cli` talks to AstroBox Local API v2, approve the Ed25519 pairing prompt inside the AstroBox window (credentials are stored in `~/.config/astrobox-cli/credentials.json`).

#### Fast Reconnect Profile (`~/.config/kovo/watch.json`)

To skip manual re-entry on future sessions, store your watch profile **outside the repository** at `~/.config/kovo/watch.json` (`chmod 600`; never commit AuthKeys to git):

```json
{
  "name": "REDMI Watch 5",
  "addr": "AA:BB:CC:DD:EE:FF",
  "authkey": "<32-char-hex-from-Mi-Fitness>",
  "kind": "xiaomi",
  "connectType": "SPP",
  "sarVersion": "2"
}
```

You can also override fields via environment variables (`KOVO_WATCH_NAME`, `KOVO_WATCH_MAC`, `KOVO_WATCH_AUTHKEY`, `KOVO_WATCH_KIND`, `KOVO_WATCH_TRANSPORT`, `KOVO_WATCH_SAR_VERSION`) or `--watch-config <path>`.

#### Field Notes & Troubleshooting (Verified on macOS + Redmi Watch 5)

| Problem | Cause | Fix |
| :--- | :--- | :--- |
| `404 route not found` from `astrobox-cli` | npm `astrobox-cli@0.1.5` calls legacy routes; AstroBox v2.2+ requires **Local API v2** (Ed25519 + Bearer). | Build & install `astrobox-cli` from `AstralSightStudios/AstroBoxCli` `main` (see snippet above). |
| `Could not reach AstroBox at 127.0.0.1:10721` even when AstroBox is open | Launching AstroBox via `open -a` on macOS can trigger `ServerLink: failed to bind listener: Address already in use (os error 48)`. Local API is enabled by default when opened normally. | Quit AstroBox (`Cmd+Q`) and launch **AstroBox.app manually** from Spotlight/Finder. |
| First `device connect` times out (`exceeded the deadline`) | On macOS, Bluetooth Classic SPP (`--connectType SPP --sarVersion 2`) pairs the watch on the first attempt and can time out on SAR L1 while macOS switches HFP audio. (BLE on macOS hides hardware MACs behind per-Mac UUIDs.) | Disconnect the watch from your phone first (watches accept one active host). Run `device connect` a second time — `--astrobox-connect` retries automatically once. |
| Transfer stalls at `0%` or AstroBox crashes (`local_api.rs:165`) | Two triggers on AstroBox v2.2.6: (1) sending `install` in the exact same second as `device connect` while initial `Status`/`Storage` queries run, or leaving the macOS `"Where is use_default?"` modal notification dialog open; (2) `--wait` polling can hit an upstream Tokio panic in `local_api.rs:165`. | Pass `--no-wait` (`kovo deploy --astrobox --astrobox-connect --build --no-wait`), click **Cancel** immediately if macOS shows `"Where is use_default?"`, and verify completion via `astrobox-cli device app list`. `--astrobox-connect` automatically waits 2.5 s after a fresh connect before pushing. |
| Watch stops answering `L1StartReq` after a failed transfer | An interrupted SAR L1 transfer can wedge the watch's Bluetooth stack until reset. | Reboot the watch, restart AstroBox manually, verify `astrobox-cli device data` answers cleanly, then run `kovo deploy --astrobox --no-wait`. |

- **Global vs. CN firmware support:** Many Global stock firmwares (e.g. Redmi Watch 4/5 Global stock, Band 8/9 Global) disable Xiaomi's `THIRDPARTY_APP` service (Protobuf type `20`), causing `.rpk` installs to time out or return `errorCode = -6`. Direct `.rpk` sideloading via AstroBox requires a device/firmware that exposes `THIRDPARTY_APP` (such as CN firmware, Watch S-series dev/CN builds, or a compatible community regional mod like m0tral's).
- **Extracting `MAC` and `AuthKey` from Mi Fitness logs:** Export logs from Mi Fitness (or inspect `Android/data/com.xiaomi.wearable/files/log/XiaomiFit.device.log*`), find `loadBindDeviceList` → `Detail(mac=..., token=..., encryptKey=...)`. On modern Xiaomi/Redmi Vela watches (e.g., Redmi Watch 5 `miwear.watch.o65w` / `M2427W1`), `token` and `encryptKey` are identical 32-character hex strings and serve as the Bluetooth `authkey`.
- **Verify installation from the terminal:** Run `astrobox-cli device app list` to confirm your package (`com.example.kovo`, etc.) is installed on the watch.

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
