# Requirements and scope

Updated: 2026-10-21.

## Owner-confirmed requirements

- Build a proper standalone web app in an independent repository.
- Cover both technical and nontechnical learning topics.
- Use the Visual Learning skill as reference, not as a dependency, copied starter or directly invoked guide-generation workflow.
- Research useful existing products before deciding scope.
- Complete requirements and UX before application coding.
- Generate a guide from a topic or question using AI research into reliable web sources.
- Accept optional links, pasted notes and common attachments.
- Persist guides and provide search and reopening.
- One personal library, without multiple accounts or hosted shared guides.
- Export/import a guide so another person running the service on another machine can use it.
- Follow the selected experiment-led Open Lab workspace, the second original concept.
- Auto-hide and reveal the right sidebar so the guide can occupy full width.
- Provide a carefully chosen set of selectable themes.
- Handle long lists of lesson activities and multiple questions.
- Use a Codex-powered backend with ChatGPT subscription sign-in; check feasibility before implementation.
- Open-source app code is acceptable. Personal guides, attachments and credentials remain private. Public publication still needs an explicit instruction.

## Proposed first-release behavior

Creation: ask for topic, desired outcome, existing knowledge and available time, with lightweight defaults. Optional inputs are supplementary material; web research is the main workflow. Show a small editable plan before building the guide.

Inputs: PDF including scanned pages, DOCX, PPTX, EPUB, TXT/Markdown, XLSX/CSV, PNG/JPEG/WebP and safe plain-text source-code/configuration files. Show extraction success, relevant excerpts and extraction limits. Preserve page, slide, sheet or section provenance when available. Do not silently ignore unreadable pages. Audio/video ingestion and old binary Office formats are extensions unless explicitly added to the scope.

Learning: short lessons and a coherent running example where appropriate. Use a topic-appropriate visual, worked example or meaningful interaction rather than forcing every subject into an animated network diagram. Technical subjects can use payload inspectors, state transitions and failure drills; other subjects can use annotated illustrations, timelines, scenario comparisons and causal models.

Help: contextual simplification, another example, hints and optional depth, grounded in the guide's source material.

Practice: predictions, explanatory feedback, application to a new scenario and teach-back. Track viewed, answered and correct as separate states. Do not infer mastery from opening a lesson, selecting an answer or a completion check.

Return: full-text search across titles, tags, lesson text and personal notes, with snippets and direct section links. Support recent guides, resume and a small review queue of flagged or missed concepts.

Persistence: save lesson location, answers, attempts, flags and personal notes. A refresh, sidebar transition or theme change must not discard work.

Trust: show sources close to relevant claims, dates/versions where needed, uncertainties and contradictions. Label simulated examples and model assumptions. Do not present a plausible animation as proof of factual correctness.

Recovery: understandable research/generation phases, cancellation, recoverable errors and deliberate retry. Existing guides must remain available independently of new AI requests. Regeneration must not silently overwrite the prior guide or personal annotations.

Transfer: versioned self-contained guide packages, with optional personal data and optional original attachments. Imported guides are independent local copies.

## Deferred scope

Multiple accounts, teams, hosted sharing, public publishing, marketplace, billing, generated videos, avatars, competitive gamification and a graph-based primary navigation.

## Representative outcomes

1. Create a guide about safe API retries using an ecommerce example; change timeout/retry assumptions and apply the idea to a new failure scenario.
2. Create a guide about lunar phases using an editable, internally consistent model and explanations.
3. Create a history guide whose timeline distinguishes sourced events from interpretive causal explanations.
4. Return after a refresh and resume the same lesson with drafts intact.
5. Search for a concept absent from the guide title and jump directly to its explanation.
6. Export a guide, import it into another empty installation and use its interactions and practice without regeneration.
7. Use a guide with 40 lessons, 240 activities and a chapter containing 30 questions without losing navigation, drafts or reachable controls.
