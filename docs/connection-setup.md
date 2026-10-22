# Connect Learning Studio to your ChatGPT plan

The default backend uses a **Codex-managed ChatGPT session dedicated to this installation**. Sign in from a phone or computer; no API key, desktop Node.js helper or SSH credential transfer is needed for this route. The owner's existing Codex sign-in is preserved.

## Phone or computer sign-in

1. Open **Settings → Sign in with ChatGPT** in Learning Studio.
2. Open the displayed OpenAI verification link, enter the one-time code and approve the Codex sign-in. The OpenAI page identifies the provider as Codex.
3. If requested by OpenAI, enable device code login in ChatGPT **Settings → Security** (or the workspace's administrator permissions).
4. Return to Learning Studio. Settings checks for completion automatically; it shows **ChatGPT plan connected** after reading the approved account state.

The code is only an approval code, never an access token. Cancel an unwanted attempt or start again after expiry. Learning Studio closes an unfinished attempt after ten minutes. Closing Settings does not discard an in-progress approval; reopening it checks the same attempt.

On a headless server, the instance manager can start this same local API ceremony and display the verification link/code in chat. The owner completes approval on OpenAI's site. The web app can remain bound to loopback throughout sign-in. Accessing the learning UI from another device is a separate private-network/deployment choice; device sign-in does not expose the library.

## Private credential lifecycle

Codex owns OAuth, private storage and renewal. The child process receives an explicit app-specific home at `~/.config/learning-studio/codex/` and uses Codex's native provider. Learning Studio never extracts that session's tokens, forwards them to public SIWC endpoints, or reads the owner's ordinary `~/.codex/auth.json`. The app-home directory is owner-only and is rejected if it aliases another directory through a symlink.

Model discovery uses the authenticated app-server's `model/list`; the account's returned default is selected, without hard-coding model entitlement. Generation/refresh is serialized. Disconnect is disabled during active work. **Disconnect this installation** calls Codex's supported logout operation and preserves the library. Reconnecting does not sign out the owner's other Codex installation.

`GET /api/connection` returns safe status and, only during an approval attempt, its official verification link/code. Same-origin protected POST endpoints start, cancel and disconnect. Tokens, account emails, account IDs, login IDs and raw provider bodies are not returned by these APIs. Connection responses are not cached.

This installation's phone approval and restart persistence were verified on 21 October 2026. Completed inference/research evidence and remaining lifecycle checks are tracked in verification.

The implementation follows official OpenAI documentation for [headless authentication](https://learn.chatgpt.com/docs/auth), [app-server managed device sign-in and model discovery](https://learn.chatgpt.com/docs/app-server), and [credential-store configuration](https://learn.chatgpt.com/docs/config-file/config-reference). Device-code availability depends on the account/workspace settings.

## Alternative: app-specific SIWC registration and desktop helper

The earlier standalone SIWC route is retained for installations explicitly configured with `STUDIO_AUTH_MODE=app-grant`. It uses a different credential/protocol boundary and Learning Studio's own registration. It is not required by the default phone flow. The CLI `connect`, `connection`, `models` and `probe` commands below operate on this alternative route; they do not inspect or manage the native Codex session. Do not mix credentials between the two routes.

## On this VM

Repository: `~/workspace/repos/LearningStudio`.

The VM app needs Node.js 24 or newer and Codex CLI **0.163.0**, the version used for this proof of concept. PDF text extraction uses the official Ubuntu `poppler-utils` package. These dependencies are installed on the owner's instance.

```sh
cd ~/workspace/repos/LearningStudio
npm ci --ignore-scripts
npm run doctor
npm run connection -- init
npm run build:helper
```

`connection init` creates the VM's stable host identity. It performs no sign-in or inference. `doctor` reports runtime availability, without reading or printing provider credentials.

## On the computer with your browser

Use Node.js 22.12 or newer and the SSH alias you normally use for this VM. The alias can contain your existing key, port and host settings in your SSH configuration. The helper needs no npm installation on that computer.

Copy the built helper and accompanying notices from the VM. Replace `your-ec2-alias` with your actual SSH destination:

```sh
scp your-ec2-alias:~/workspace/repos/LearningStudio/dist/learning-studio-connect.mjs .
scp your-ec2-alias:~/workspace/repos/LearningStudio/dist/THIRD_PARTY_NOTICES.txt .
node learning-studio-connect.mjs --vm your-ec2-alias
```

The helper obtains the VM's host identity and existing app registration over SSH. It opens a local page with **Continue with ChatGPT**. On OpenAI's page, choose your account and workspace, and review permission to use your ChatGPT plan. The callback listener runs on `127.0.0.1` on the computer with your browser.

After validating the callback and identity, the helper transfers the protected connection to the VM over SSH stdin. It removes local tokens only after the VM confirms import. The VM then owns renewal. Tokens are never arguments, copied into the repo, displayed, or requested in chat.

If the browser does not open automatically, open the **local** address printed by the helper on the same computer. `--no-open` suppresses automatic browser launching. `--remote-repo /absolute/path` supports another checkout location.

If transfer confirmation is lost, rerun the same command. The saved transfer ID makes this retry idempotent, including after the VM renews its tokens. The helper blocks local AI use while transfer is pending. A different destination is rejected until that transfer is resolved.

If the ID token expires before the initial transfer can be verified, or you need a fresh sign-in, use:

```sh
node learning-studio-connect.mjs --vm your-ec2-alias --reconnect
```

This reuses the VM registration and VM host identity, with a fresh browser authorization. It does not create another app account. If OpenAI returns an identity-only grant, Learning Studio keeps inference disabled and reports that plan permission is required.

## Run the small checks on the VM

After the helper confirms success:

```sh
cd ~/workspace/repos/LearningStudio
npm run connection -- status
npm run models
npm run probe -- --topic "Why do seasons happen?"
npm run probe -- --topic "Explain the water cycle using these notes" --file fixtures/sample-notes.pdf --research
npm run probe -- --topic "Teach a beginner to identify the left-to-right order of the three colors in this image" --file fixtures/color-order.png
npm run probe -- --topic "Why do seasons happen?" --research --lifecycle
```

The model list comes from the account-specific public endpoint. By default, the probe selects its first visible model; `--model SLUG` selects another returned model. A model appearing in the list is not a completed access check.

These commands consume ChatGPT plan usage. A guide is saved only after a completed Codex turn, JSON/schema checks, valid question indexes and valid source references. Research additionally requires page-open events for its cited web URLs and cited claims. This checks reference provenance, not factual entailment or the quality of each explanation. Review those separately.

The optional lifecycle probe restarts the worker, resumes its thread and attempts to interrupt a subsequent turn. An output that finishes before cancellation is reported as inconclusive, rather than passed. Ctrl+C interrupts an active probe. Failed, partial and cancelled turns never become finished guides.

Reports and validated guide JSON stay in `~/.local/share/learning-studio/probes/`. Credentials and the VM host record stay in `~/.config/learning-studio/` with owner-only permissions. Codex can also retain its normal private thread history; per-process database and log paths are scoped to the probe directory. These probe commands install no server or public endpoint. The app's separately managed loopback service is described in operations.

## Disconnect

On the VM:

```sh
npm run connection -- signout
```

This attempts remote refresh-token revocation and clears local tokens. If remote revocation is not confirmed, the command says so. You can also manage access and usage from ChatGPT Settings → Usage. Signing out preserves the app registration and host identity for a later sign-in.

The official integration references are [registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [Codex app-server](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server), [self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms), and [accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).
