# Research and product decisions

Research checked on 2026-10-21. Sources were public product/help pages and primary educational references. No authenticated competitor walkthrough or learner usability study was performed. Product choices below are design inferences, not measured outcomes for this app.

## Useful precedents

| Source | Observed pattern | Product decision |
| --- | --- | --- |
| [Brilliant](https://brilliant.org/faq/) | Hands-on problems, visual models and contextual feedback | Keep learning steps short and give meaningful feedback after learner action. |
| [Learn Your Way](https://research.google/blog/learn-your-way-reimagining-textbooks-with-generative-ai/) | Alternative content representations and personalized examples | Adapt level/examples while maintaining source meaning; do not generate every modality just because it is available. |
| [NotebookLM source inputs](https://support.google.com/gemininotebook/answer/16215270?hl=en) | Mixed source types, source selection, documented extraction limitations | Show what was imported and what could not be read; make source scope inspectable. |
| [NotebookLM practice](https://blog.google/innovation-and-ai/models-and-research/google-labs/notebooklm-app-quizzes-flashcards/) | Source-based, configurable practice | Build practice around the selected learning objective, not trivia from every supplied page. |
| [Bret Victor](https://worrydream.com/ExplorableExplanations/) | Manipulable assumptions beside an explanation | Give controls a causal learning purpose. |
| [Ciechanowski](https://ciechanow.ski/mechanical-watch/) | Progressive visual decomposition and motion controls | Explain a mechanism in stages and preserve pause/step/reset. |
| [PhET research](https://phet.colorado.edu/en/research) | Iterative evaluation of simulations and exploration | A visualization needs a learning task and usability validation; polish alone is insufficient. |
| [RemNote search](https://help.remnote.com/en/articles/6030721-searching-your-knowledge-base) | Global and within-document search | Search inside guides and jump to the matching section. |
| [RemNote backups](https://help.remnote.com/en/articles/6301627-remnote-backups) | Different backup/transfer scopes and duplicate risks | Make export contents explicit and imports independent; preserve guide assets with their content. |
| [Khanmigo](https://www.khanmigo.ai/) | Contextual guidance and hints | Offer a route through the reasoning without immediately disclosing an answer. |

## Learning principles

The [IES practice guide](https://ies.ed.gov/ncee/wwc/PracticeGuide/1) recommends graphics paired with explanations, connecting concrete and abstract representations, worked examples with practice, spaced learning and explanatory questions. Evidence strength varies by recommendation; these do not prove this app's effectiveness.

Adopt useful elements of the reference skill: a consistent running example, focused chapters, predict/reveal checks, inspectable structures, broken/fixed scenarios and teach-back. Build a new application design and implementation rather than copying its portable HTML template or animation engine.

## Sidebar decisions

[W3C hover/focus guidance](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html) explains why transient content needs to be dismissible, hoverable and persistent during relevant pointer/focus interaction. Auto mode must not hide while the learner is operating the panel.

[W3C accordion guidance](https://www.w3.org/WAI/ARIA/apg/patterns/accordion/) informs keyboard-operable section groups and expanded/collapsed state. Grouped outlines use this pattern; they must not create an excessive set of landmarks.

[GOV.UK's multiple-task guidance](https://design-system.service.gov.uk/patterns/complete-multiple-tasks/) illustrates explicit task names, grouping and completion states. The app adapts these principles to learning; a service task list is not a replacement for a learning sequence.

## Theme decisions

Three appearance choices cover the selected dark workspace, a neutral light workspace and a warm light reading workspace. All retain the same component structure and typography. Diagram colors retain physical/semantic meaning. There is no claim that a particular palette improves memory, prevents eye strain or matches a learner type.

Theme token contrast is calculated in the design pack. Browser-level contrast, keyboard behavior, reflow and actual diagram readability remain implementation checks.
