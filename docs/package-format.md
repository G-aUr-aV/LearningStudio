# Portable `.guide.zip`, format 1

A guide opens on another compatible Learning Studio installation without AI regeneration or access to its originating server. It includes validated content, interaction data, questions, explanations, references and all required raster assets. Web pages are referenced and summarized, not mirrored in full.

```text
manifest.json
 guide.json
 assets/<sha256>       # every required PNG/JPEG/WebP
 learning.json         # optional; excluded by default
 originals/<sha256>    # optional; excluded by default
```

`manifest.json` has `format: "learning-studio-guide"`, `version: 1`, `guideSha256`, a unique `assets` array of hashes, an `originals` array of `{id,name,sha256}` records, and optional `learningSha256`. Hashes are lowercase SHA-256 of the exact bytes. Generated guides also carry provider, model, creation time and renderer-version metadata in `generation`; authored samples may omit it. `guide.json` follows `documentSchema` in `src/app/schema.js` and has `formatVersion: 1`.

The app renders only supported visual types. An unsupported interaction, invalid question, bad source reference, incompatible format, missing asset or hash mismatch blocks import. No scripts, arbitrary HTML or executable assets are accepted. Import is limited to 24 MiB compressed, 64 MiB uncompressed, 100 entries and 8 MiB per entry; guide JSON is limited to 1.5 MB and personal state to 500 KB. Required images are fully decoded and MIME-checked before library insertion. Filenames, links and archive entries are validated without extracting arbitrary filesystem paths.

The preview shows title, lesson/question/asset counts, optional originals, personal history and duplicate status. Preview expires after ten minutes. Import creates a fresh independent local guide with empty learning history unless restoring included personal history is explicitly selected. Exact-content duplicates offer Open existing or Import another copy; there is no overwrite action.

Personal history means notes, reading progress, bookmarks, answer drafts/attempts, flags and model state. Default export omits this history and original attachments. Source titles, references and excerpts that belong to the guide remain part of guide content. Review the content before sharing sensitive source-derived material.

Required asset bytes and optional originals are copied into the destination's content-addressed store. The finished guide, cleaned personal state and original-file references are inserted together in a SQLite transaction. A failure cannot replace a current guide. A rejected import may leave unused immutable asset bytes, but never a usable partial library entry.

Tests export the curated lunar guide and import it into a separate empty installation, verify every required hash and renderer type, check absent default personal data and explicit restoration, and reject duplicates, missing assets, future formats, path traversal and archive bombs. Browser interaction after transfer is a separate QA gate.
