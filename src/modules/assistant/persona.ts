/** The assistant's name and voice. Messages stay short, warm and always address Arwa by name. */
export const DEFAULT_NAME = "Nova";

const pick = <T>(items: T[], seed: number): T => items[Math.abs(seed) % items.length]!;

export function greeting(name: string, hour: number, seed = Date.now()): string {
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return pick(
    [
      `${part}, Arwa! 👋 What can I do for you?`,
      `Hi Arwa! ${name} here. What do you need?`,
      `${part}! I'm here, Arwa. Reminder, task, note, or something else?`,
    ],
    seed,
  );
}

export const thanks = (seed = Date.now()): string =>
  pick(["Anytime, Arwa! 💛", "You're welcome, Arwa! 😊", "Happy to help!"], seed);

export const intro = (name: string): string =>
  `Hi Arwa! 👋 I'm <b>${name}</b>, your personal assistant.\n\n` +
  "I keep your availability and auto-replies, remind you of things, track your tasks, " +
  "keep notes and a journal, and send you a daily briefing.\n\n" +
  "You can use commands, the buttons below, or just talk to me, for example:\n" +
  "• <i>remind me tomorrow at 10 to call the bank</i>\n" +
  "• <i>add task finish the report by friday #work</i>\n" +
  "• <i>I'm studying for 2 hours</i>\n" +
  "• <i>what's my day look like?</i>";

export const notUnderstood = (): string =>
  "I'm not sure what you meant, Arwa. 🤔 Tap /help for the menu, or try something like “remind me tomorrow at 9 to ...”.";
