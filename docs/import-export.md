# Portable guide transfer

## Product contract

A person can export a guide and give it to someone running a compatible independent instance. The recipient can open, navigate, animate and practise the guide without AI regeneration or access to the originating server.

The normal export is a versioned self-contained guide package, suggested filename Title.guide.zip. The implemented schema and validation limits are documented in [package format 1](package-format.md).

## Contents

Always preserve guide metadata, ordered lessons, explanations, interaction definitions/models, required visual assets, questions, answer explanations, citations and relevant source/model version information.

Offer optional inclusions for personal notes, bookmarks, draft answers, attempts and progress. These are off for a shareable guide copy by default. A move-my-learning export may include them explicitly.

Original source attachments are optional and excluded by default; include assets required to render the guide itself regardless. References/excerpts in the guide remain readable when an original web page or attachment is unavailable.

Never export API keys, service credentials, host paths or server configuration. A guide package does not grant access to the sender's machine.

## Export UX

The guide menu opens a small contents summary: guide-only default, optional personal learning history, optional original source files and resulting size. Download the package using a clear filename.

Do not call a static PDF a complete interactive guide export. A reading-only print/PDF export may be added separately and should identify its scope.

## Import UX

1. Select a guide package from the Library import action.
2. Show title, lesson/question counts, version compatibility and included optional data.
3. Validate required assets and supported interaction definitions before making a usable guide entry.
4. Create an independent local guide with fresh progress by default; restore personal state only if it was included and selected.
5. If the same version exists, offer Open existing or Import another copy. Never silently replace or delete the current guide.
6. Unsupported or corrupt packages get a concrete explanation; keep the existing library untouched.

Do not claim a complete import while silently dropping unsupported interactions. Offer a clearly labelled reading-only fallback only if the remaining content can be preserved coherently.

## Acceptance

Export a guide with diagrams, at least two question types, sources and a required visual asset. Import it into a fresh instance with no access to the sender. Confirm all sections, assets and interactions work; optional private state is absent by default. Repeat with explicitly included progress/notes and confirm those restore. Check duplicate, missing-asset and incompatible-version behavior.
