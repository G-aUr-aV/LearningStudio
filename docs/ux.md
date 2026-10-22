# UX specification

Updated: 2026-10-21. Design status: selected workspace plus revised theme/sidebar concepts. This is a behavior specification, not a claim of implemented functionality.

## Information architecture

Primary surfaces: Library, Create guide, Learning workspace, Review and Settings.

A saved guide has an overview, source references, ordered lessons, lesson activities and practice. A guide may contain many questions. A task here means a learning activity, not a personal Todo item.

The main workspace follows the selected experiment-led design: a thin utility header; generous lesson canvas with a short heading/explanation; visualization controls; and an optional right panel. The guide remains the primary surface.

## Create a guide

1. Enter a topic/question. Optional links, notes and attachment chips are immediately available.
2. Choose an outcome, starting knowledge and time budget with suggested defaults. Ask for clarification only if the topic is materially ambiguous.
3. See attachment states: processing, ready, partially read or failed. Open an extraction preview with provenance. Remove or retry individual sources without losing the topic.
4. Review an editable outline, running example, learning objective and selected sources. Exclude sources or change emphasis.
5. Generate with truthful phase labels. Preserve the request, source selections and outline on failure. Cancellation stops further work while keeping the request reusable.
6. Open the first ready guide only after its content and interactions are valid. Do not substitute a fake finished guide when generation fails.

A missing or inaccessible source should be visible and should not erase other valid inputs. A source conflict should be surfaced with the relevant claim, not resolved by silently choosing a convenient statement.

## Library and search

The Library starts with continue-learning and recent guides rather than a metrics dashboard. New guide is the primary creation action; import is a secondary library action.

Search titles, tags, lesson content and notes. Group section matches under guide titles. Show useful excerpts, the matching lesson and its position. Selecting a match opens that section without changing its completion state.

Offer progress/tag filters, recent sorting and bookmarks without requiring a folder hierarchy. No-results state keeps the query editable. Search does not generate a new guide unless explicitly requested.

## Right sidebar: modes and geometry

Modes are Auto (default), Pinned and Hidden. Remember the owner's choice; do not reset it on every lesson.

- Auto closed: main guide uses the full available width. Keep a clearly labelled edge handle and a toolbar button available. If practice exists, the guide still shows an unobtrusive practice count/action.
- Auto reveal: deliberate pointer hover over the edge handle can reveal it after approximately 250 ms. Clicking the handle/toolbar or activating it with the keyboard opens it explicitly. Auto reveal overlays the guide rather than repeatedly resizing it.
- Auto dismiss: pointer-only reveal may close after approximately 500 ms outside both trigger and panel. Suspend dismissal while pointer/focus is inside, a field is being edited, a menu/dialog is open or text is being selected. Explicitly opened content remains until dismissal or intentional return to the guide. No arbitrary inactivity timeout.
- Escape/close: dismiss and return focus to the opener when appropriate. Escape also suppresses immediate hover reopening until pointer leaves and re-enters the trigger.
- Pinned: panel docks and reserves width. Initial width about 360 px, resizable roughly 320-480 px subject to viewport constraints. Re-measure the visualization after layout changes without resetting its state.
- Hidden: panel stays closed until the explicit toolbar action; incidental edge hover does not open it.
- Never auto-open the panel just because a new question becomes available. A clear practice action lets the learner open it intentionally.
- Never auto-submit an answer or discard drafts on close, theme change or resize.

A keyboard-accessible open control is always present. Hover is only an additional convenience. On smaller screens, replace edge-hover behavior with an explicit drawer or sheet; do not shrink the guide into a narrow strip. Modal drawers need appropriate focus handling, background interaction blocking and focus restoration.

## Outline view: many lessons and activities

Outline and Practice are separate tabs, not two long sections stacked in one panel.

The Outline has a sticky header, search/status controls, an independently scrolling list and a compact footer action. Use semantic named groups for longer guides. Expand the current lesson group by default; preserve manually opened groups and browsing position.

Rows show a readable lesson/activity title, position and explicit status. Long titles wrap. A status icon must have text or an accessible label. Completed, active, to do and revisit are distinct. Completion is not a mastery score.

Only the current lesson's child activities expand by default. Provide group counts and a route to resume. Search expands matching groups and shows matching activity titles. Status filters distinguish unfinished and revisit items. Keep filters and query visible even with no results.

Preserve list scroll separately from the main guide and question content. Returning to the outline should not jump the reader to its top. Auto-scroll to a newly selected lesson only when needed and when the learner has not intentionally browsed elsewhere.

## Practice view: multiple questions

Show the current lesson/group, Question X of N, and answered/flagged counts. Present one question at a time so long guides do not become huge sidebar forms.

For up to eight questions, a compact labelled navigator can expose all positions. For larger sets, use a searchable jump list with status labels, not dozens of tiny dots. Question status distinguishes untouched, draft, answered, skipped and flagged. Correct/incorrect feedback is shown only after checking; a check icon for answered must not imply correctness.

Previous/next navigation preserves drafts and does not submit. Skip/flag remain available. Show a hint on request. Check answer is the primary action; show an explanation and the relevant source or worked reasoning afterward. Do not forcibly advance before the feedback can be read.

A sticky footer preserves navigation for long questions. Only the central content scrolls. Do not put nested scroll areas around individual answer choices. Show the full accessible question label and normal-size controls.

Long free-text responses, code exercises, sortable sequences or complex comparisons can open in the main workspace. Return to guide preserves the simulation checkpoint and question position. Render descriptive activity types appropriately rather than forcing every question into a radio group.

Practice summary: answered, skipped and flagged items, explanations and revisit links. A correct response to an already-revealed answer is recorded separately from a fresh attempt. Finishing reading and finishing practice remain separate.

## Theme behavior

Nightfall, Daylight and Parchment share layout, typography and interaction behavior. Nightfall is proposed as the initial default because it preserves the selected direction. Appearance is changeable from the header/settings.

Apply a theme without reload, losing an answer, resetting animation or moving scroll. Remember the chosen appearance. A System option may map OS light/dark to Daylight/Nightfall; Parchment is an explicit preference. Do not add a theme choice to a portable guide as a requirement for viewing it elsewhere.

Maintain semantic colors for errors, success, warnings, code and data series; never recolor physical lesson facts solely to match an accent. Theme changes must also update focus rings, disabled controls, form fields, diagrams and code readability.

## Motion, accessibility and responsive behavior

Use short panel transitions (roughly 180-220 ms) and respect reduced motion. Reduced motion removes sliding/animated reflow while preserving state and controls.

The guide must be useful at rest. Play, pause, step and reset are meaningful controls with descriptive labels. Do not initiate autoplay merely when a panel opens or a theme changes.

Use visible keyboard focus, accessible tab/accordion state, meaningful headings, labels and persistent feedback. A sidebar collapse while focus is inside must be intentional and restore focus appropriately. At narrow widths and 200% zoom, prioritize reading and explicit drawer controls over fixed desktop geometry.

## Review and transfer

Review offers small sets of missed/flagged concepts and a new application scenario. Do not build a competitive streak system.

Export is reachable from the guide menu; import is reachable from the Library. The transfer UX and package contents are specified in import-export.md.

## Verification scenarios for implementation

- Play an interaction, open/close the panel, switch theme and resume with the same model state.
- Move from hover trigger into the panel; it stays open. Escape dismisses without reopening under the same stationary pointer.
- Focus a long response and move pointer outside: the draft stays visible and editable.
- Explicitly close after typing; reopen, switch questions and refresh: the draft remains.
- Navigate 40 lessons, 240 activities and 30 questions in a chapter using search, filters, groups and jump navigation.
- Check an incorrect response, read feedback, skip another, flag another and return from the summary to the exact item.
- Expand an exercise into the workspace and return without losing the lesson checkpoint.
- Use keyboard only, touch-sized controls, reduced motion, 320/375 px widths and 200% zoom.
- Import into a fresh instance and use the guide without origin access or AI regeneration.

Static concept images are visual references only. All runtime verification remains outstanding until implementation exists.


## Private phone access

One owner passphrase protects the full private API when remote access is enabled. No username, email or extra account is required. First visit offers Pair this browser, shows an eight-digit code and waits for server-side approval. Only that browser can then create and confirm a passphrase. The user enters it over HTTPS; it never passes through chat. Returning visits offer passphrase login with password-manager autocomplete, a show/hide control and a clear mismatch/retry message. Sessions persist for 30 days across app restarts. Settings offers passphrase replacement and browser sign-out, separately from ChatGPT disconnect. Sign-out preserves the library and location; reauthentication returns to that route. Loading/network errors offer Retry rather than posing as a sign-in failure.
