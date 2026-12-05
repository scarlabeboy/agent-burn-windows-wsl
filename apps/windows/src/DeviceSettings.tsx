import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { checkDeviceFolder } from "./api";
import {
  DEVICE_KINDS,
  MAX_DEVICES,
  MAX_NAME,
  cleanName,
  folderTaken,
  nameProblem,
  newDeviceId,
  type Device,
  type DeviceKind,
} from "./devices";
import { t } from "./i18n";
import { SettingRow } from "./SettingsUi";
import { Glyph } from "./TitleIcons";
import type { Settings, UpdateSettings } from "./types";

/** The device being added (no `id`) or changed; its kind is set once, when it is added. */
interface Draft {
  id?: string;
  kind: DeviceKind;
  name: string;
  folder: string;
}

export const deviceIcon = (kind: DeviceKind) => <Glyph kind={kind === "hermes" ? "server" : "monitor"} size={16} />;

/**
 * Other devices (Settings › Other devices): this computer's name, then the other computers, each
 * with its kind, name and the folder where the user puts its copies. A folder that is not one of
 * that kind is refused with a message, checked again on the Rust side (`devices.rs`).
 */
export function DeviceSettings({ settings, updateSettings }: { settings: Settings; updateSettings: UpdateSettings }) {
  const text = t().settings;
  const devices = settings.devices ?? [];
  const defaultName = t().app.computer;
  const thisName = settings.thisDeviceName ?? defaultName;

  const [ownName, setOwnName] = useState(settings.thisDeviceName ?? "");
  const [ownProblem, setOwnProblem] = useState<string | undefined>();
  useEffect(() => setOwnName(settings.thisDeviceName ?? ""), [settings.thisDeviceName]);
  const [draft, setDraft] = useState<Draft | null>(null);
  // The form as it is now: a folder check that ends after Cancel or a change is not used.
  const shownDraft = useRef(draft);
  shownDraft.current = draft;
  const [problem, setProblem] = useState<string | undefined>();
  const [checking, setChecking] = useState(false);

  const nameText = (kind: "empty" | "long" | "taken") =>
    kind === "empty" ? text.devicesNameEmpty : kind === "long" ? text.devicesNameLong(MAX_NAME) : text.devicesNameTaken;

  // Empty gives the default name back; a name another device has is refused.
  const saveOwnName = () => {
    const shown = cleanName(ownName);
    const refused = shown === "" ? undefined : nameProblem(shown, devices, "");
    setOwnProblem(refused ? nameText(refused) : undefined);
    if (refused) return;
    updateSettings((current) => ({ ...current, thisDeviceName: shown === "" ? undefined : shown }));
  };

  // Any change to the form clears the last message, which no longer matches what is filled in.
  const start = (next: Draft) => {
    setDraft(next);
    setProblem(undefined);
  };

  const browse = async () => {
    if (!draft) return;
    const picked = await open({ directory: true, multiple: false, title: text.devicesFolderTitle });
    if (typeof picked !== "string") return;
    setDraft((current) => (current ? { ...current, folder: picked } : current));
    setProblem(undefined);
  };

  const submit = async () => {
    if (!draft || checking) return;
    const refusedName = nameProblem(draft.name, devices, thisName, draft.id);
    if (refusedName) return setProblem(nameText(refusedName));
    if (draft.folder.trim() === "") return setProblem(text.devicesFolderMissing);
    if (folderTaken(draft.folder, devices, draft.id)) return setProblem(text.devicesFolderTaken);
    const submitted = draft;
    setChecking(true);
    try {
      await checkDeviceFolder(draft.kind, draft.folder);
    } catch (error) {
      if (shownDraft.current === submitted) setProblem(text.devicesRefused(String(error), draft.kind));
      return;
    } finally {
      setChecking(false);
    }
    if (shownDraft.current !== submitted) return;
    const shown = cleanName(draft.name);
    // Applied to the settings of the moment: the check may end after another change.
    updateSettings((current) => {
      const list = current.devices ?? [];
      const saved: Device = { id: draft.id ?? newDeviceId(list), kind: draft.kind, name: shown, folder: draft.folder };
      return {
        ...current,
        devices: draft.id ? list.map((device) => (device.id === draft.id ? saved : device)) : [...list, saved],
      };
    });
    setDraft(null);
  };

  const remove = (id: string) =>
    updateSettings((current) => {
      const left = (current.devices ?? []).filter((device) => device.id !== id);
      return { ...current, devices: left.length > 0 ? left : undefined };
    });

  return (
    <>
      <SettingRow title={text.devicesThisName} description={text.devicesThisNameHint}>
        <input
          type="text"
          className="multi-name"
          value={ownName}
          maxLength={MAX_NAME}
          placeholder={defaultName}
          aria-label={text.devicesThisName}
          onChange={(event) => {
            setOwnName(event.target.value);
            setOwnProblem(undefined);
          }}
          onBlur={saveOwnName}
          onKeyDown={(event) => event.key === "Enter" && saveOwnName()}
        />
      </SettingRow>
      {ownProblem && <p className="small set-note folder-refused">{ownProblem}</p>}

      <SettingRow title={text.devicesList} description={text.devicesListHint}>
        {devices.length < MAX_DEVICES && (
          <button
            type="button"
            className="btn"
            disabled={draft !== null}
            onClick={() => start({ kind: "windows", name: "", folder: "" })}
          >
            {text.devicesAdd}
          </button>
        )}
      </SettingRow>
      {devices.map((device) => (
        <div key={device.id} className="set-row folder-row">
          <span className="device-icon">{deviceIcon(device.kind)}</span>
          <span className="device-name">{device.name}</span>
          <span className="folder-path muted" title={device.folder}>
            {text.devicesKindShort[device.kind]} · {device.folder}
          </span>
          <button
            type="button"
            className="btn multi-remove"
            disabled={draft !== null}
            aria-label={text.devicesEdit(device.name)}
            title={text.devicesEdit(device.name)}
            onClick={() => start({ id: device.id, kind: device.kind, name: device.name, folder: device.folder })}
          >
            ✎
          </button>
          <button
            type="button"
            className="btn multi-remove"
            disabled={draft !== null}
            aria-label={text.devicesRemove(device.name)}
            title={text.devicesRemove(device.name)}
            onClick={() => remove(device.id)}
          >
            ×
          </button>
        </div>
      ))}

      {draft && (
        <div className="device-form">
          <SettingRow title={text.devicesKind}>
            <select
              value={draft.kind}
              disabled={draft.id !== undefined}
              aria-label={text.devicesKind}
              onChange={(event) => start({ ...draft, kind: event.target.value as DeviceKind })}
            >
              {DEVICE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {text.devicesKinds[kind]}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow title={text.devicesName}>
            <input
              type="text"
              className="multi-name"
              value={draft.name}
              maxLength={MAX_NAME}
              placeholder={text.devicesNamePlaceholder[draft.kind]}
              aria-label={text.devicesName}
              onChange={(event) => start({ ...draft, name: event.target.value })}
            />
          </SettingRow>
          <SettingRow title={text.devicesFolder} description={text.devicesHelp[draft.kind]}>
            <button type="button" className="btn" onClick={() => void browse()}>
              {text.devicesBrowse}
            </button>
          </SettingRow>
          {draft.folder && (
            <div className="set-row folder-row">
              <span className="folder-path" title={draft.folder}>
                {draft.folder}
              </span>
            </div>
          )}
          {problem && <p className="small set-note folder-refused">{problem}</p>}
          <div className="set-row multi-add">
            <button type="button" className="btn" onClick={() => setDraft(null)}>
              {text.devicesCancel}
            </button>
            <button type="button" className="btn primary" disabled={checking} onClick={() => void submit()}>
              {draft.id ? text.devicesSave : text.devicesConfirm}
            </button>
          </div>
        </div>
      )}
      <p className="muted small set-note">{text.devicesNote}</p>
    </>
  );
}
