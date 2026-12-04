import blueLarge from "../src-tauri/icons/128x128@2x.png";
import blueSmall from "../src-tauri/icons/64x64.png";
import amberLarge from "./assets/logo/amber-256.png";
import amberSmall from "./assets/logo/amber-64.png";
import amethystLarge from "./assets/logo/amethyst-256.png";
import amethystSmall from "./assets/logo/amethyst-64.png";
import emeraldLarge from "./assets/logo/emerald-256.png";
import emeraldSmall from "./assets/logo/emerald-64.png";
import graphiteLarge from "./assets/logo/graphite-256.png";
import graphiteSmall from "./assets/logo/graphite-64.png";
import rubyLarge from "./assets/logo/ruby-256.png";
import rubySmall from "./assets/logo/ruby-64.png";
import type { Palette } from "./types";

// The logo inside the app follows the colour theme. The exe, Start menu and pinned taskbar
// icons keep the blue one: Windows takes them from the exe.
const LOGOS: Record<Palette, { small: string; large: string }> = {
  aquamarine: { small: blueSmall, large: blueLarge },
  amber: { small: amberSmall, large: amberLarge },
  emerald: { small: emeraldSmall, large: emeraldLarge },
  amethyst: { small: amethystSmall, large: amethystLarge },
  ruby: { small: rubySmall, large: rubyLarge },
  graphite: { small: graphiteSmall, large: graphiteLarge },
};

/** `small` for the sidebar (64 px), `large` for the About page (256 px). */
export const appLogo = (palette: Palette, size: "small" | "large") => LOGOS[palette][size];
