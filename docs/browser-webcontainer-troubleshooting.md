# Browser and WebContainer Troubleshooting

This guide explains the browser-side runtime used by the Nexus project preview. It is intended for users and contributors diagnosing preview startup, terminal, blank-page, and stale-file problems. It does not replace the external-service setup in the [README](../README.md#required-external-service-accounts).

## 1. Browser and runtime prerequisites

For the most reliable integrated preview and terminal, use a current desktop Chromium-based browser such as Chrome, Edge, Brave, or Vivaldi. The [official WebContainer browser-support guide](https://webcontainers.io/guides/browser-support) lists desktop Chromium browsers as supported out of the box, Firefox as alpha/experimental, and Safari as beta in Safari Technology Preview. Firefox can have limitations with preview iframes and third-party assets. Stable Safari and mobile browsers should not be assumed to have the same support level.

WebContainers require the page to be a secure, cross-origin-isolated context:

- Use `https://` for a deployed site, or `http://localhost:3000` for local development.
- Do not use a plain-HTTP LAN address such as `http://192.168.1.20:3000` for local testing.
- The browser must expose `SharedArrayBuffer` and WebAssembly support.
- Browser privacy features, third-party-cookie blocking, and aggressive content-blocking shields can interfere with WebContainer startup. Chrome and Brave users should check these settings if startup fails. Prefer a site-specific exception or a clean test profile rather than disabling browser protection globally.

Nexus already sends `Cross-Origin-Embedder-Policy: credentialless` and `Cross-Origin-Opener-Policy: same-origin` from [`next.config.ts`](../next.config.ts), and the runtime uses the matching `WebContainer.boot({ coep: "credentialless" })` option. If the app is behind a CDN or reverse proxy, verify that both response headers reach the browser unchanged.

### Verify the browser environment

Open Developer Tools on a Nexus project page, choose the Console, and run:

    console.table({
      secureContext: window.isSecureContext,
      crossOriginIsolated: window.crossOriginIsolated,
      sharedArrayBuffer: typeof window.SharedArrayBuffer !== "undefined",
      webAssembly: typeof window.WebAssembly !== "undefined",
    });

For WebContainer startup, all four values should be `true`. If either `crossOriginIsolated` or `sharedArrayBuffer` is false, diagnose the origin and response headers before changing project code.

You can inspect the response headers from a terminal:

    # Local development
    curl -I http://localhost:3000

    # Deployed environment
    curl -I https://your-nexus-domain.example

Look for:

    Cross-Origin-Embedder-Policy: credentialless
    Cross-Origin-Opener-Policy: same-origin

If you changed headers or proxy configuration, restart the Next.js server and hard-refresh the page (`Ctrl+Shift+R` on Windows/Linux or `Cmd+Shift+R` on macOS).

## 2. What runs in the browser

The [`useWebContainer` hook](../src/features/preview/hooks/use-webcontainer.ts) boots a singleton WebContainer in the browser, mounts the project file tree received by the frontend, and then runs these processes:

1. The configured install command (defaults to `npm install`).
2. The configured development command (defaults to `npm run dev`).
3. An interactive `jsh` shell connected to the preview terminal.

When the development server announces a listening port, WebContainer emits `server-ready`. Nexus stores the returned URL and displays the project in an iframe. The [`PreviewView`](../src/features/projects/components/preview-view.tsx) also exposes controls to restart the container, toggle the terminal, copy the preview URL, or open the URL in a separate tab. The terminal uses [xterm.js](../src/features/preview/components/preview-terminal.tsx) to display process output and forward typed input to the `jsh` shell.

This is a browser-side development environment using the visitor's browser and machine resources. It is not a remote shell on the Nexus server, a full virtual machine, or a replacement for the configured Convex/Clerk services. WebContainer cannot load native Node.js addons that require unsupported native binaries; prefer packages implemented in JavaScript or WebAssembly.

### Preview readiness is not the same as the page loading

The preview lifecycle has distinct stages:

| UI / runtime state | Meaning |
| :--- | :--- |
| **Starting / Booting** | The WebContainer runtime is being initialized in the browser. |
| **Installing** | Project files are mounted and the configured install command is running. |
| **Preview URL appears / Running** | WebContainer emitted `server-ready` and Nexus received a port URL. |
| **The project page renders** | The application inside the preview iframe has also served a usable page. This happens after the runtime reports a listening port. |

The toolbar text **Ready to preview** is a placeholder shown when there is no loading state, preview URL, or runtime error. It is not proof that a development server has started. Treat the preview as running only after a URL is displayed and the UI reports the running state. A URL can appear before the project has successfully rendered its first page, so a blank iframe still needs investigation.

The terminal is a separate panel. It can show install logs and server output even before a preview URL exists. Hiding the terminal only hides the panel; use the terminal toggle in the preview toolbar to show it again.

## 3. Common frontend troubleshooting

| Symptom | Likely cause | Checks and actions |
| :--- | :--- | :--- |
| **Container does not start, stays booting, or reports a `SharedArrayBuffer` / `postMessage` error** | The page is not secure or cross-origin isolated, headers were stripped, or browser privacy controls blocked startup. | Run the console checks above. Use HTTPS or localhost, verify both COOP/COEP response headers, check browser cookie/shield settings, restart the dev server, and hard-refresh. |
| **Toolbar stays at “Ready to preview” or no preview URL appears** | Boot/install has not completed, the install command failed, or the dev server never announced a listening port. | Open the terminal and inspect the install and dev-server output. Check that the configured commands exist in `package.json`, fix dependency or syntax errors, and confirm the server keeps running. For Vite or similar servers, try `npm run dev -- --host` in Preview Settings. |
| **Terminal panel is missing or appears blank** | The panel is hidden, the runtime has not started emitting output, or the shell was not created successfully. | Use the terminal toggle in the preview toolbar. Wait for boot/install to progress, click inside the terminal to focus it, and inspect the browser console. Use **Restart Container** if the shell remains unavailable. Clearing terminal output does not restart the shell. |
| **A preview URL is visible but the iframe is blank or shows an error** | `server-ready` only confirms that a port was detected; it does not guarantee the app route rendered successfully. | Read the dev-server output for runtime/build errors. Open the preview URL in a separate tab using the toolbar control, then inspect that tab's console and Network panel. Check the project entry route and the framework's host/port configuration. |
| **Preview shows old files or “Preview may be out of date”** | Incremental file synchronization failed or the browser is still showing an older preview document. | When the synchronization warning appears, use **Retry sync**. If the content is still stale, click **Restart Container** to remount the current project files; then reload the preview URL. If the project view itself is stale, reload the Nexus project page. |
| **Preview or terminal startup fails only in one browser** | Browser support level, third-party-cookie blocking, tracking protection, extensions, or limited available memory. | Re-test in a current desktop Chromium browser with a clean profile. For Brave, check Shields for the Nexus site. Close other WebContainer-heavy tabs before retrying. Use the official [browser-support](https://webcontainers.io/guides/browser-support) and [troubleshooting](https://webcontainers.io/guides/troubleshooting) guides for browser-specific limitations. |
| **Copy Preview URL does nothing** | Clipboard access is unavailable or denied by browser permissions. | Copy the URL from the toolbar manually, or use **Open preview URL** to launch it in a separate tab. Clipboard permission is not required to run the WebContainer. |

### Command settings gotchas

Preview Settings are stored with the project. Saving valid settings restarts the WebContainer and re-runs installation before starting the dev server. A blank install or dev command falls back to `npm install` or `npm run dev`.

Nexus parses commands into an executable and arguments; it does not pass them through a general-purpose shell. Do not rely on shell chaining or redirection such as `&&`, `|`, `>`, `;`, environment expansion such as `$PORT`, or globbing. See the [Preview Settings and Semantics Guide](webcontainer-preview-settings.md) for the exact parser and environment-variable rules.

## 4. Frontend symptoms versus external service configuration

A WebContainer boot, terminal, or preview problem is not automatically a backend outage. Use the boundary below before changing environment variables:

| Area | What it affects | What to check |
| :--- | :--- | :--- |
| **Browser / WebContainer** | Runtime boot, package installation, terminal, preview port detection, and iframe rendering. | Secure context, `crossOriginIsolated`, COOP/COEP headers, browser privacy settings, browser memory, install/dev command output, and file synchronization. |
| **Clerk** | Signing in and authenticated access to Nexus. | Configure the Clerk keys and authentication flow as described in the [README setup](../README.md#step-2-clerk-authentication-setup). A sign-in failure is not repaired by changing the WebContainer command. |
| **Convex** | Loading and synchronizing project files and settings. | Confirm `NEXT_PUBLIC_CONVEX_URL` is configured and `npx convex dev` is running for local development. If the project or file tree cannot load, check Convex connectivity and auth before debugging the preview iframe. |
| **Inngest and OpenAI** | Background assistant workflows and AI responses. | Configure the services for AI assistant features. They are not the browser's WebContainer runtime and do not fix missing cross-origin isolation or an unavailable terminal. |
| **Firecrawl** | Optional URL scraping during Quick Edit. | Configure `FIRECRAWL_API_KEY` only when using the URL-scraping capability. It is unrelated to preview startup. |

For the complete local-service startup sequence and required environment variables, follow the [README](../README.md#running-the-application-locally), [Local Service Topology Guide](local-service-topology.md), and [Environment Variables and Deployment Configuration Guide](architecture.md#environment-variables-and-deployment-configuration).

## 5. Related implementation and contribution references

- [Architecture Guide, Section 9](architecture.md#9-webcontainer-browser-compatibility-and-deployment-guide) — cross-origin isolation, response headers, deployment, and browser compatibility.
- [WebContainer Preview Settings and Semantics](webcontainer-preview-settings.md) — install/dev commands, command parsing, environment variables, restart behavior, and preview URL detection.
- [Preview runtime hook](../src/features/preview/hooks/use-webcontainer.ts) — WebContainer boot, mount, process startup, server-ready event, and file synchronization.
- [Preview UI](../src/features/projects/components/preview-view.tsx) and [xterm terminal](../src/features/preview/components/preview-terminal.tsx) — toolbar, iframe, terminal toggle, keyboard input, and output rendering.
- [Contributing Guidelines](../CONTRIBUTING.md#pull-request-process) — verification and pull-request workflow.
- [README](../README.md) — complete service setup and local development commands.
