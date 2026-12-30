# @opc/core

Electron-independent business runtime, SQLite storage, and host-injected native capabilities. The package exports workspace TypeScript sources, matching `@opc/shared` conventions.

Core is the single source of business logic for the standalone server version. `services/server` runs it on Node. `apps/remote-desktop` reuses `apps/renderer` as a mandatory remote client, and `apps/mobile` connects to the same server workspace. The computer bridge provides windows, external links, file transfers, a local browser, and optional desktop execution. Desktop task planning, risk checks, and approvals stay in core on the server. See the [server deployment guide](../../services/server/README.md) and [Computer Use guide](../../../docs/computer-use-remote.md).

## Runtime boundary

Production sources import only Node built-ins, declared portable runtime dependencies, and files inside this package. No Electron, desktop renderer imports, or bundler aliases are required. The AST boundary test verifies static imports, re-exports, type imports, dynamic imports, and literal `require` calls; Electron remains forbidden even if someone adds it to package dependencies.

- `@opc/core/data/*`: database open/repair/schema, task/thread/usage/model configuration/realtime/schedule/system event/watchdog repositories, and optional sqlite-vec loading.
- `@opc/core/security/keyCipher`: `SecretCipher`, `configureSecretCipher`, `encryptSecret`, and `decryptSecret`.
- `@opc/core/remote/remoteDeviceRepository`: device settings, paired-device records, encrypted host signing identity.
- Pure schedule/thread-key/realtime validation and token-cost helpers are kept inside core to close repository dependencies.
- `@opc/core/<module>` exposes business modules (without `.ts`): models, work, router, network, MCP, skills, extensions, channels, realtime, preview, remote, runtime, observatory, sandbox, browser, and Douyin. Exported contracts do not imply a native capability is available in the server host.
- `@opc/core/appPaths` and `@opc/core/assistantRuntime` provide host-independent filesystem layout and assistant startup wiring.

Schema migrations and repository APIs live here. They are not duplicated in a local desktop backend.

Business implementations are moved, not copied. The server imports core directly; the remote computer client has only its minimal native bridge and encrypted transport.

## Native capability seams

- `ports/ocr`: the structural `OcrEngine` contract; this version does not supply an Electron OCR implementation.
- `ports/desktop` defines the desktop broker contract and screenshot error formatting. Policy, task tools, and vision math remain portable core modules. The server injects `RemoteDesktopBroker`, which binds tasks to authorized computers. The native executor lives in `apps/remote-desktop/desktop`.
- `ports/protocol`: a structural session registration interface. Media/document token authorization and HTTP streaming are portable; Node gateways call their handlers directly without a custom protocol.
- `work/imageProcessor.configureNativeImageLoader` accepts an optional host-injected image decoder. Plain Node defaults to bounded passthrough for supported image formats and returns unsupported when a required conversion cannot be performed. The desktop capability service injects Electron's decoder on the executing computer and returns prepared screenshots to the server. Core keeps its Electron-independent import boundary.
- `extensions/shim.configureExtensionRuntimePaths`: inject a packaged resources directory if the host has one; Node uses its normal module discovery paths.

Native brokers remain optional service dependencies. An absent/unavailable capability is not reported as a successful action.

## Initialize encryption in the host

```ts
import { configureSecretCipher } from '@opc/core/security/keyCipher';

configureSecretCipher({
  encrypt: (plain) => hostEncryption.encrypt(plain),
  decrypt: (blob) => hostEncryption.decrypt(blob),
});
```

Initialize once before using credential services. The provider is synchronous because repositories and current credential services are synchronous. An absent provider throws; core never stores plaintext as a fallback. Encryption and decryption errors propagate unchanged. `configureSecretCipher(undefined)` clears the provider for shutdown or test cleanup. Call-time provider lookup allows services to import core before bootstrap.

The server host installs its own authenticated cipher using the deployment master key and imports core directly. It does not rely on Electron `safeStorage` or an OS-keychain wrapper. Back up the server data volume and its master key together; do not replace the key for an existing volume. `RemoteDeviceRepository` additionally accepts an explicit `SecretCipher` constructor argument for host-local isolation. Its existing on-disk identity format and corrupt-key recovery behavior are unchanged.

## Validation

```powershell
node node_modules/typescript/bin/tsc -p packages/core/tsconfig.json --noEmit
```

Core regressions cover the production import boundary, missing providers, provider errors, authenticated Node encryption, native SQLite initialization, scoped encrypted credentials, and explicit remote identity cipher injection. Applicable business tests are maintained with core, not compatibility facades. Historical regression figures are recorded in the server guide; removing the old local mode requires a fresh regression run and does not imply all tests or GUI/Docker hardware validation have passed.
