# Codex backend feasibility

Checked 21 October 2026 for this open-source, single-owner Learning Studio installation on the owner's EC2 instance.

## Decision and current evidence

The Codex backend with ChatGPT subscription sign-in is feasible and implemented. The owner approved OpenAI's device-code ceremony from a phone; the dedicated app session reports ChatGPT/Plus and survives a Learning Studio service restart. Native model discovery returns the account's available models and default, and a small structured inference completed successfully. Full research/guide evidence is recorded separately in verification.

The owner accepts open-source app code. The repository is independently written and MIT licensed; guides, uploads and credentials remain private. It is a local repository with no remote or publication implied.

## Default connection: Codex-managed device approval

The official [Codex authentication documentation](https://learn.chatgpt.com/docs/auth) recommends device-code login for headless environments and requires enabling that capability in the account/workspace settings. The [app-server protocol](https://learn.chatgpt.com/docs/app-server) exposes `account/login/start` with `chatgptDeviceCode`, approval notifications, account status, logout, and model discovery.

Learning Studio gives Codex its own private home, distinct from the owner's normal login. Codex owns the OAuth/token lifecycle. Learning Studio uses stdio, the native authenticated provider and `model/list`; it does not extract native Codex credentials for another API. No public callback, desktop helper or API key is needed. This removes the desktop-only constraint discovered when the owner confirmed phone-only access.

The earlier [open-source SIWC self-hosted VM procedure](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) remains implemented as an explicit alternative backend. It requires its own application registration and desktop browser/SSH helper, with a public Responses provider and app-owned refreshes. Its grant and model endpoints are separate from the default native Codex mode. That alternative was tested synthetically, not authorized live in this session.

## Feature fit and boundaries

| Requirement | Implementation |
| --- | --- |
| Research technical and nontechnical questions | Codex live web research, observed page-open provenance and source review |
| Plans, short lessons, prediction questions and teach-back | Structured content with full local validation before saving |
| Common documents and scans | Bounded local extraction/OCR with named provenance and omission previews |
| Images | Decoded bitmap inputs forwarded to a compatible model; native interpretation needs a live check |
| Interactive graphics | Application-owned safe renderers, controls and animations |
| Saved library, notes, search and portable packages | Local SQLite/assets; usable independently of AI availability |
| Long work and failures | Persistent app jobs, deadlines, explicit cancellation, interruption recovery |
| Provider renewal and limits | Codex-managed native session; no API-key billing fallback |

A populated model list and successful sign-in do not prove every model/tool capability. Research must complete with attributable retrieval; final content must pass application validation. The first live request exposed a rejected schema `pattern` constraint. The adapter now sends a supported structural schema while retaining IDs, limits and reference checks in the local validator. This observed route restriction is narrower than general API-schema support; do not infer that every public API schema keyword is accepted here.

Audio/video, transcription, arbitrary generated code, hosted publishing, shared accounts and collaboration are outside the agreed release. Rich generated guides use the app's existing renderer vocabulary; they do not generate executable bespoke simulations.

## Runtime and operational boundary

Node 24.22.0, Codex CLI 0.163.0, Python 3, Poppler and English Tesseract are installed. The native protocol adapter is pinned so upgrades can be verified deliberately. The app is a loopback service on port 4325. Sign-in does not create network access to the library.

Credentials are outside repositories and exports. Provider errors are mapped to safe messages; partial/failed/cancelled output is never a completed guide. The worker disables inherited command tools, integrations and hooks, uses a read-only sandbox and declines unexpected approval requests. This is not full OS/container isolation.

An actual usage-limit error preserved the plan and library; an explicit retry after the owner-confirmed reset completed. Forced renewal after expiry, further image interpretation and additional-browser testing remain explicit verification items. See [setup](connection-setup.md), [architecture](architecture.md), historical integration milestone, and verification.
