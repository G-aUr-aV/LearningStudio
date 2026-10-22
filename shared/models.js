export const THEMES = ['nightfall', 'daylight', 'parchment'];
export const PANEL_MODES = ['auto', 'pinned', 'hidden'];
export const VISUAL_TYPES = ['sequence', 'comparison', 'cause-effect', 'timeline', 'payload', 'moon-phases', 'retry-simulator'];
export const idPattern = /^(?!(?:__proto__|prototype|constructor)$)[a-zA-Z0-9_-]{1,80}$/;
export const phaseNames = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
export const phaseName = angle => phaseNames[Math.round((((angle % 360) + 360) % 360) / 45) % 8];
export const illumination = angle => (1 - Math.cos(angle * Math.PI / 180)) / 2;
export function retrySchedule({ attempts = 4, base = 500, jitter = true, seed = 7 }) {
  let value = seed; let elapsed = 0;
  return Array.from({ length: attempts }, (_, index) => {
    value = (value * 1664525 + 1013904223) >>> 0;
    const wait = index === 0 ? 0 : Math.round(Math.min(8000, base * 2 ** (index - 1)) * (jitter ? value / 4294967296 : 1));
    elapsed += wait; return { attempt: index + 1, wait, elapsed };
  });
}
export function retryHistogram(options = {}) {
  const worst = retrySchedule({ ...options, jitter: false }).at(-1).elapsed;
  const windowMs = Math.max(250, Math.ceil((worst + 1) / 16 / 250) * 250);
  const events = Array.from({ length: 24 }, (_, index) => retrySchedule({ ...options, seed: index * 7829 + 17 })).flat().filter(event => event.attempt > 1);
  const bins = Array.from({ length: 16 }, (_, index) => events.filter(event => Math.floor(event.elapsed / windowMs) === index).length);
  return { bins, windowMs };
}
export function questionList(guide) { return guide.lessons.flatMap(lesson => lesson.questions.map(question => ({ ...question, lessonId: lesson.id, lessonTitle: lesson.title }))); }
export function learningCounts(guide, state = {}) {
  const questions = questionList(guide); const answers = state.answers ?? {};
  return {
    lessons: guide.lessons.length,
    read: guide.lessons.filter(l => state.lessons?.[l.id]?.read).length,
    questions: questions.length,
    answered: questions.filter(q => answers[q.id]?.status === 'answered').length,
    flagged: questions.filter(q => answers[q.id]?.flagged).length,
    revisit: questions.filter(q => answers[q.id]?.flagged || answers[q.id]?.attempts?.at(-1)?.correct === false || answers[q.id]?.selfAssessment === 'revisit').length,
  };
}
