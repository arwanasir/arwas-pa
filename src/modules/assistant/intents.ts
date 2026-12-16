import { parseDuration } from "../../core/duration.js";

/**
 * Rule-based understanding of plain sentences. No AI and no cost.
 * An intent is either a slash command to run for Arwa, or a direct reply.
 * Reminders, tasks and notes are understood by their own modules.
 */
export type Intent =
  | { kind: "command"; command: string }
  | { kind: "greeting" }
  | { kind: "thanks" };

const STATUS_WORDS: Record<string, string> = {
  online: "online", back: "online", offline: "offline", busy: "busy", studying: "studying", study: "studying",
  working: "working", work: "working", sleeping: "sleeping", sleep: "sleeping", class: "class", quiet: "quiet", detox: "detox", vacation: "vacation", holiday: "vacation",
};

function durationFrom(text: string): string | null | undefined {
  // returns undefined = no duration given, null = given but unreadable, string = e.g. "2h"
  const m = text.match(/\b(?:for|next)\s+(.+)$/);
  if (!m) return undefined;
  let d = m[1]!.trim();
  d = d.replace(/\ban?\s+hour\b/, "1h").replace(/\bhalf an hour\b/, "30m");
  d = d.replace(/(\d+)\s*(?:hours?|hrs?)\b/g, "$1h").replace(/(\d+)\s*(?:minutes?|mins?)\b/g, "$1m").replace(/(\d+)\s*days?\b/g, "$1d");
  d = d.replace(/\band\b/g, "");
  return parseDuration(d) ? d.replace(/\s+/g, "") : null;
}

const clean = (s: string) => s.toLowerCase().trim().replace(/[.!?]+$/g, "").replace(/\s+/g, " ");

export function detectIntent(raw: string): Intent | null {
  const t = clean(raw);
  if (!t || t.startsWith("/")) return null;

  if (/^(hi|hello|hey|hiya|salam|selam|good (morning|afternoon|evening))( there| nova)?$/.test(t)) return { kind: "greeting" };
  if (/^(thanks|thank you|thx|ty|thanks a lot|thank you so much)( nova)?$/.test(t)) return { kind: "thanks" };

  if (/^(help|menu|what can you do|what do you do|who are you|show me the menu)$/.test(t)) return { kind: "command", command: "/help" };

  // --- scheduled messages (original text: names are case-sensitive for people) ---
  const sch = raw.trim().match(/^(?:please\s+)?schedule\s+(?:a\s+)?(?:message|text)\s+(.+)$/i);
  if (sch) return { kind: "command", command: `/schedule ${sch[1]}` };
  if (/^(show|list|see|what are) (my )?(scheduled|waiting) (messages|texts)$|^what messages are scheduled$/.test(t)) return { kind: "command", command: "/scheduled" };

  // --- website monitoring ---
  // uses the original text: web addresses are case-sensitive
  const mon = raw.trim().replace(/[!?]+$/, "").match(/^(?:please )?(?:monitor|watch|keep an eye on)\s+(?:my (?:website|site)\s+)?(\S+\.\S+|https?:\/\/\S+)(.*)$/i);
  if (mon) return { kind: "command", command: `/monitor add ${mon[1]}${mon[2] ?? ""}`.trimEnd() };
  if (/^(are|is) (my )?(websites?|sites?) (up|down|ok|working)( right now)?$|^(show|list|see) (my )?(websites?|monitors|sites)$|^website status$/.test(t)) return { kind: "command", command: "/monitors" };

  // --- focus mode ---
  if (/^(stop|end|cancel|finish) (my )?(focus|pomodoro)( session| mode)?$|^i'?m done focusing$/.test(t)) return { kind: "command", command: "/focus stop" };
  if (/^(focus|pomodoro)( stats| statistics)$|^(how much|how long) (did i|have i) (focus|focused)( today| this week)?$/.test(t)) return { kind: "command", command: "/focus stats" };
  if (/^(start |begin )?(a )?(focus|pomodoro)( session| mode| time)?$|^(how much )?time left( in focus)?$|^how long (is|until) (left|my focus ends)$/.test(t)) return { kind: "command", command: "/focus" };
  const fo = t.match(/^(?:start |begin )?(?:a )?(?:focus(?: session| mode)?|pomodoro)(?: for)? (\d.*|an? hour.*|half an hour.*)$|^(?:let'?s |i want to |i'?m going to |i will )?focus for (\d.*|an? hour.*|half an hour.*)$/);
  if (fo) return { kind: "command", command: `/focus ${(fo[1] ?? fo[2])!.trim()}` };

  // --- availability ---
  if (/^(what'?s my status|what is my status|am i online|am i offline|my status|status)$/.test(t)) return { kind: "command", command: "/status" };
  if (/^(i'?m|i am) back$|^back online$/.test(t)) return { kind: "command", command: "/online" };

  // phrases that do not name the status word directly
  const PHRASES: [RegExp, string][] = [
    [/^(?:i'?m|i am|i will be|i'?ll be)\s+(?:now\s+)?(?:in|attending|joining|going to)\s+(?:a\s+|an\s+|my\s+)?(?:classes|class|lectures?|lessons?|online (?:classes|class|sessions?|lectures?)|sessions?|zoom (?:class|session|lecture))\b(.*)$/, "class"],
    [/^(?:i'?m|i am)\s+(?:now\s+)?not\s+(?:in the mood|up for (?:talking|chatting|texting))(?:\s+(?:to talk|for talking|to chat|to text))?\b(.*)$/, "quiet"],
    [/^(?:i do not|i don'?t) feel like (?:talking|chatting|texting)\b(.*)$/, "quiet"],
    [/^(?:do not|don'?t) disturb(?: me)?\b(.*)$/, "quiet"],
    [/^(?:i'?m|i am|i will be|i'?ll be)\s+(?:now\s+)?(?:taking|having|on|doing)\s+(?:a\s+|an\s+)?(?:internet|digital|social media|phone)?\s*(?:break|detox)\b(.*)$/, "detox"],
    [/^(?:i'?m|i am|i'?ll be)\s+(?:going\s+)?off (?:the )?(?:internet|net|social media|phone)\b(.*)$/, "detox"],
  ];
  for (const [re, status] of PHRASES) {
    const p = t.match(re);
    if (!p) continue;
    const rest = (p[1] ?? "").trim();
    if (!rest) return { kind: "command", command: "/" + status };
    const d = durationFrom(rest);
    return d ? { kind: "command", command: "/" + status + " " + d } : null;
  }

  const set = t.match(
    /^(?:i'?m|i am|i will be|i'?ll be|set me|set my status to|mark me(?: as)?|going|i'?m going|i am going)\s+(?:to\s+|now\s+|on\s+)?(?:be\s+)?(online|offline|busy|studying|study|working|work|sleeping|sleep|vacation|holiday|quiet|detox)\b(.*)$/,
  );
  if (set) {
    const status = STATUS_WORDS[set[1]!]!;
    const rest = set[2]!.trim();
    if (!rest) return { kind: "command", command: `/${status}` };
    const d = durationFrom(rest);
    // a trailing description ("working on my thesis") is not a status change request
    if (d) return { kind: "command", command: `/${status} ${d}` };
    return null;
  }

  // --- views ---
  if (/^(what'?s|what is|show me|show) (my )?(day|today|plan)( look like| like)?$|^(what do i have|what have i got|what'?s on|what is on|what'?s planned) (for )?today$|^(brief me|my briefing|daily briefing|give me my briefing)$/.test(t))
    return { kind: "command", command: "/briefing now" };
  if (/^(show|list|see|what are|what'?s|what is|give me)( me)?( all)?( my)?( pending| open)? tasks$|^what do i (need|have) to do$|^what'?s pending$|^what is pending$/.test(t))
    return { kind: "command", command: "/tasks" };
  if (/^(what'?s|what is|show|show me|list) (my )?overdue( tasks| stuff)?$|^what am i late (on|with)$/.test(t)) return { kind: "command", command: "/overdue" };
  if (/^(show|list|see|what are|give me)( me)?( all)?( my)?( upcoming| active)? reminders$|^what reminders do i have$/.test(t)) return { kind: "command", command: "/reminders" };
  if (/^(who (messaged|wrote to|texted) me|what did i miss|did i miss anything|any (new )?messages|who wrote( to me)?)$/.test(t)) return { kind: "command", command: "/missed" };

  // --- search ---
  const sn = t.match(/^(?:find|search|look up|look for|show)\s+(?:my\s+)?notes?\s+(?:about|on|for|with)\s+(.+)$|^what did i (?:note|write down|save)\s+(?:about|on)\s+(.+)$/);
  if (sn) return { kind: "command", command: `/notes ${(sn[1] ?? sn[2])!.trim()}` };
  const sj = t.match(/^(?:find|search|look up|look for|show)\s+(?:my\s+)?(?:journal|entries)\s+(?:about|on|for|with)\s+(.+)$/);
  if (sj) return { kind: "command", command: `/entries ${sj[1]!.trim()}` };

  // anything else: search everything saved
  const sa = t.match(/^(?:find|search|look up|look for)\s+(?:my\s+)?(?:stuff|anything|everything|things|info|information)?\s*(?:about|on|for|with)\s+(.+)$|^(?:do i have|have i (?:saved|written|noted))\s+anything\s+(?:about|on|for)\s+(.+)$|^where did i (?:put|write|save|note|mention)\s+(.+)$/);
  if (sa) return { kind: "command", command: `/find ${(sa[1] ?? sa[2] ?? sa[3])!.trim()}` };

  return null;
}
