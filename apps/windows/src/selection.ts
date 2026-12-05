import type { Device } from "./devices";
import type { TabId } from "./types";

/**
 * What the side bar has chosen, kept from one launch to the next: every device, the other devices
 * together, this computer or one of its two parts, another device or one of its two parts
 * (`device:<id>:windows`, `…:wsl`).
 */
export type Selection = TabId | "all" | "others" | `device:${string}`;

const DEVICE_SELECTION = /^device:[a-z0-9]{8}(:windows|:wsl)?$/;

/** A stored selection, or null for one this version does not know. */
export function readSelection(raw: string | null): Selection | null {
  if (raw === "windows" || raw === "wsl" || raw === "computer" || raw === "all" || raw === "others")
    return raw;
  return raw !== null && DEVICE_SELECTION.test(raw) ? (raw as Selection) : null;
}

/**
 * The selection as it applies now: a device removed since, or "all" and "others" without any device,
 * falls back to this computer.
 */
export type Choice =
  | { kind: "all" }
  | { kind: "others" }
  | { kind: "this"; tab: TabId }
  | { kind: "device"; device: Device; part?: "windows" | "wsl" };

/** A device's Windows sources, or its WSL ones: exactly these, whatever a distribution is called. */
const partIds = (deviceId: string, ids: string[], part: "windows" | "wsl") =>
  part === "windows"
    ? ids.filter((id) => id === `device:${deviceId}:windows`)
    : ids.filter((id) => id.startsWith(`device:${deviceId}:wsl:`));

/**
 * `deviceIds`: the sources found for each device once read. A part it no longer has (its WSL
 * gone from the copy) gives the whole device, instead of a page that waits for nothing.
 */
export function choiceOf(
  selection: Selection | null,
  devices: Device[],
  hasWsl: boolean,
  deviceIds: Record<string, string[]> = {},
): Choice {
  if ((selection === "all" || selection === "others") && devices.length > 0) return { kind: selection };
  if (selection?.startsWith("device:")) {
    const [, id, part] = selection.split(":");
    const device = devices.find((entry) => entry.id === id);
    // Only another Windows computer has two parts; a Hermes server has none.
    if (device) {
      const read = deviceIds[device.id];
      const split =
        device.kind === "windows" &&
        (part === "windows" || part === "wsl") &&
        (read === undefined || partIds(device.id, read, part).length > 0)
          ? part
          : undefined;
      return split ? { kind: "device", device, part: split } : { kind: "device", device };
    }
  }
  const tab = selection === "windows" || selection === "wsl" ? selection : "computer";
  // Windows alone when WSL is off or absent.
  return { kind: "this", tab: hasWsl ? tab : "windows" };
}

/**
 * The sources shown for a choice. `thisIds`: this computer's sources; `activeWsl`: the
 * distribution chosen on this computer; `deviceIds`: the sources found for each other device.
 */
export function idsOf(
  choice: Choice,
  thisIds: string[],
  activeWsl: string | undefined,
  deviceIds: Record<string, string[]>,
): string[] {
  if (choice.kind === "all") return [...thisIds, ...Object.values(deviceIds).flat()];
  if (choice.kind === "others") return Object.values(deviceIds).flat();
  if (choice.kind === "device") {
    const ids = deviceIds[choice.device.id] ?? [];
    return choice.part ? partIds(choice.device.id, ids, choice.part) : ids;
  }
  if (choice.tab === "windows") return ["windows"];
  if (choice.tab === "wsl") return activeWsl ? [`wsl:${activeWsl}`] : [];
  return thisIds;
}

/** Whether a selection points at `choice`'s device, or one of its parts. */
export const isDeviceChoice = (choice: Choice, deviceId: string) =>
  choice.kind === "device" && choice.device.id === deviceId;
