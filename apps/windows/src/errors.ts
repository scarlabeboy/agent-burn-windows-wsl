import { CLI_FAILED, CLI_MISSING, SIGN_IN_ENDED } from "./api";
import { t } from "./i18n";

/**
 * A read's error in the interface language. The messages come from the Rust side (`cli.rs`,
 * `sources.rs`) in English; the page shows a short sentence instead, and keeps the original for
 * a tooltip, so a reported problem can still be traced.
 */
export function errorText(message: string): string {
  const text = t().errors;
  if (message.includes(CLI_MISSING)) return t().status.cliMissing;
  if (message.includes("ai-usage-radar-cli timed out")) return text.timedOut;
  if (message.includes(CLI_FAILED)) return text.cliFailed;
  const ended = SIGN_IN_ENDED.exec(message);
  if (ended) return ended[1] === "codex" ? text.codexSignInEnded : text.signInEnded;
  if (message.startsWith("could not start ai-usage-radar-cli")) return text.cliStart;
  if (message.includes("output is too large") || message.includes("unsupported report")) return text.badReport;
  if (message.includes("WSL could not be listed") || message.includes("WSL files do not answer")) return text.wslSilent;
  if (/^WSL distribution '.*' is stopped$/.test(message)) return text.distroStopped;
  if (/^WSL distribution '.*' is unavailable$/.test(message)) return text.distroMissing;
  return text.unexpected;
}
