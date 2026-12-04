import { useMemo } from "react";
import changelog from "../CHANGELOG.md?raw";
import { t, type Lang } from "./i18n";
import { changelogVersions } from "./releaseNotes";
import { SettingsCard } from "./SettingsUi";
import { Glyph } from "./TitleIcons";

/**
 * What every version brought, newest first and in the interface language, from the CHANGELOG
 * built into the app: readable offline, and always the notes of the versions up to this one.
 */
export function VersionHistory({ lang, appVersion }: { lang: Lang; appVersion: string }) {
  const text = t().settings;
  // Read once per language: the settings page renders again every few seconds.
  const versions = useMemo(() => changelogVersions(changelog, lang), [lang]);
  if (versions.length === 0) return null;
  return (
    <SettingsCard id="versions" title={text.versionHistory} icon={<Glyph kind="about" size={16} />}>
      <p className="muted small history-hint">{text.versionHistoryHint}</p>
      <div className="history">
        {versions.map(({ version, sections }, index) => (
          <details key={version} className="history-version" open={index === 0}>
            <summary>
              <span className="history-name">{text.version(version)}</span>
              {version === appVersion && <span className="chip">{text.installed}</span>}
            </summary>
            <div className="notes">
              {sections.map((section, at) => (
                <section key={at}>
                  {section.title && <h3>{section.title}</h3>}
                  <ul>
                    {section.items.map((item, line) => (
                      <li key={line}>{item}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </details>
        ))}
      </div>
    </SettingsCard>
  );
}
