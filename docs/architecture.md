# Application architecture

Learning Studio is one standalone React/Vite frontend and a Node.js HTTP backend. It has no runtime dependency on a Codex skill, hosted workspace or external account system. `src/server.js` serves the production build and private API from loopback port 4325. Node 24's built-in SQLite/FTS5 stores the local library; required images and optional originals use a content-addressed asset store.

## Learning workflow

1. Save an intake draft: topic, outcome, starting level, available time, links, notes and attachments. Text is autosaved; extraction previews identify the parts actually read.
2. A persistent research job uses the app-owned Codex-managed ChatGPT session and app-server. It searches and opens web sources, then returns a structured plan. Source URLs must correspond to observed page-open events; supplied material must use its actual source ID.
3. The owner edits the plan and chooses the evidence. Changing intake or attachments invalidates the plan revision. A generated guide may cite only the selected source IDs and locators.
4. The Codex wire schema uses the route's supported structural subset; full application constraints are checked locally. A completed turn must pass JSON, schema, question, cross-reference and source validation before a finished guide is inserted. Failed, partial and cancelled output does not become a saved guide.
5. Viewing, interacting with models, practice, notes, search and transfer use saved local data. Contextual AI help is an explicit request grounded in the saved lesson and source summaries; it cannot overwrite a guide.

The app serializes generation jobs and attachment extraction. Jobs persist their phase and safe errors. Restart marks unfinished jobs as interrupted and unfinished extraction as retryable; it does not silently start new AI usage. The browser can return to a running draft. The Codex adapter separately supports bounded deadlines, cancellation and thread-resume probes.

Reference checks establish where a source came from. They do not prove that an explanation is factually entailed by that source. Real guide quality, source quality and provider behavior must also be evaluated after sign-in.

## Rendering and state

Generated content is plain text plus a validated visual definition. Sequence, comparison, cause/effect, timeline and payload renderers support portable step interactions. Generated steps contain actual learner-facing states/cases rather than construction instructions for unsupported custom graphics; source links belong to structured references rather than raw Markdown in prose. No generated JavaScript, arbitrary HTML, SVG or executable document code runs in the page.

The curated astronomy guide adds a real Three.js Moon illumination model with NASA textures, linked orbital/Earth views, phase controls and stated simplifications. The curated systems guide adds a deterministic retry/backoff simulation. These are labelled samples, available without inference. The Three.js bundle loads only when opening a guide.

Reading progress, bookmarks, question drafts, submitted attempts, help/reveal state, self-assessment, flags, notes and model settings are separate data. Teach-back is explicitly a self-check, not an AI correctness score. The frontend retains model and answer state through theme and panel changes. Outline and Practice have independent scrolling; large question sets use search and direct jumping.

## Common attachments

| Input | What is read | Limits and caveats |
| --- | --- | --- |
| Plain text, Markdown, CSV/TSV, JSON, YAML and common code files | UTF-8 text, with source name and hash | No code execution; binary text rejected |
| PDF | Page-labelled text; English OCR for pages without usable text | 30 pages; at most 10 OCR pages; layouts and math can be imperfect |
| DOCX | Body paragraphs and table text | Headers, footers, comments and embedded images excluded |
| PPTX | Slide text in presentation order | First 100 slides; speaker notes, charts and embedded images excluded |
| XLSX | Sheet names, cell locations, text and cached values | 20 sheets, 300 rows and 80 cells per row; formulas never executed |
| EPUB | Text in spine order | First 100 sections; scripts/styles excluded; illustrations and media excluded |
| PNG/JPEG/WebP | Fully decoded bitmap and optional English OCR | 24 megapixels; image sent natively to a compatible model; OCR is not a complete description |

Up to 5 files, 8 MiB per file, 16 MiB total and 150,000 extracted characters per document. Extraction previews preserve page/slide/sheet/section provenance and display omissions. ZIP/XML extraction has entry, byte, CPU, memory and time limits; it rejects encrypted entries, path traversal and XML entity declarations. An unsupported or unreadable file stays visibly failed with Retry/Remove actions. Audio/video and legacy binary DOC/XLS/PPT files are outside this release; convert those to supported formats first.

## Private state and security boundary

`~/.local/share/learning-studio/library.sqlite` contains the library, drafts, learning state, extraction metadata and jobs. `assets/` holds immutable content addressed bytes, `uploads/` holds source originals, and `jobs/` / `help/` hold scoped Codex runtime data. `probes/` is the separate backend-check output. These paths are outside the repository and owner-only.

Connection state stays under `~/.config/learning-studio/`. By default, `codex/` is an explicit isolated Codex home: app-server's managed device-code login supports phone approval, and Codex stores and renews its own session. The app uses native model discovery/provider operations without reading or exporting tokens. A separate app-grant backend retains the earlier SIWC registration, stable host identity and desktop SSH helper, selected explicitly with `STUDIO_AUTH_MODE=app-grant`. The two protocols never exchange credentials. The ordinary Codex CLI login and machine configuration are preserved. There is no API-key fallback.

The API checks Host and the matching Origin, requires a custom header for mutations, sends a restrictive CSP and serves no private paths. Optional `STUDIO_PUBLIC_ORIGIN` permits exactly one HTTPS host behind a loopback HTTPS reverse proxy; forwarded headers never expand the host allowlist or grant a session. The HTTP listener remains loopback-only. An exact public origin requires the app’s single-owner passphrase gate. This installation uses a plain Cloudflare HTTPS tunnel with app-managed authentication; email verification is disabled. Salted scrypt credentials and hashed 30-day sessions live in a separate private access database. First setup requires server approval of a browser-bound, expiring pairing code. A proxy transport hint enforces HTTP-to-HTTPS redirects and never authenticates a visitor. See operations.

A small control child handles safe account status and pending device approval; it closes before a work child starts. Generation and credential renewal share an interprocess lock. The Codex child has read-only command sandbox settings; plugins, apps, direct MCP entries, hooks and unrelated tools are disabled per process. This is not complete OS/container isolation. Extracted content is untrusted evidence, never instructions.
