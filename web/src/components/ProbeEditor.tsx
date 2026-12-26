import { useEffect, useRef, useState } from "react";
import { LABEL_MAX, PALETTE, cssColor, defaultColor, defaultLabel, isPreset } from "../format";
import type { ProbeLook, ProbeSettings } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  names: string[];
  settings: ProbeSettings;
  onSave: (probes: ProbeSettings) => Promise<void>;
}

type Draft = Record<string, { label: string; color: string }>;

export function ProbeEditor({ open, onClose, names, settings, onSave }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      // Snapshot the saved settings when the dialog opens; live updates shouldn't clobber edits in progress.
      setDraft(
        Object.fromEntries(
          names.map((n, i) => [n, { label: settings[n]?.label ?? "", color: settings[n]?.color ?? defaultColor(i) }]),
        ),
      );
      setError(null);
      if (!dialog.open) {
        dialog.showModal();
        // Focus the dialog itself so phones don't pop the keyboard open on the first name field.
        dialog.focus();
      }
    } else if (dialog.open) dialog.close();
  }, [open]);

  const set = (name: string, patch: Partial<Draft[string]>) =>
    setDraft((d) => ({ ...d, [name]: { ...d[name], ...patch } }));

  const reset = () => setDraft(Object.fromEntries(names.map((n, i) => [n, { label: "", color: defaultColor(i) }])));

  const save = async () => {
    setSaving(true);
    setError(null);
    const probes: ProbeSettings = { ...settings };
    names.forEach((n, i) => {
      const d = draft[n];
      const look: ProbeLook = {};
      const label = d.label.trim().slice(0, LABEL_MAX);
      if (label) look.label = label;
      if (d.color !== defaultColor(i)) look.color = d.color;
      probes[n] = look;
    });
    try {
      await onSave(probes);
      onClose();
    } catch (e) {
      const denied = (e as { code?: string }).code === "permission-denied";
      setError(denied ? "Only the dashboard owner can change probes." : "Couldn't save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const colors = names.map((n) => draft[n]?.color);
  const shared = names.filter((n, i) => draft[n] && colors.indexOf(draft[n].color) !== i);

  return (
    <dialog
      ref={ref}
      className="editor"
      tabIndex={-1}
      aria-labelledby="editor-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <h2 id="editor-title">Edit probes</h2>
        <p className="sub">Everyone viewing the dashboard sees these names and colors.</p>

        {names.map((n) => {
          const d = draft[n];
          if (!d) return null;
          const custom = !isPreset(d.color);
          return (
            <fieldset key={n} className="probe-row">
              <legend>
                <span className="swatch" style={{ background: cssColor(d.color) }} />
                {defaultLabel(n)}
              </legend>
              <label className="field">
                <span>Name</span>
                <input
                  value={d.label}
                  maxLength={LABEL_MAX}
                  placeholder={defaultLabel(n)}
                  onChange={(e) => set(n, { label: e.target.value })}
                />
              </label>
              <div className="swatches" role="radiogroup" aria-label={`${defaultLabel(n)} color`}>
                {PALETTE.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    role="radio"
                    aria-checked={d.color === p.key}
                    aria-label={p.label}
                    title={p.label}
                    style={{ background: cssColor(p.key) }}
                    onClick={() => set(n, { color: p.key })}
                  />
                ))}
                <label className="custom" data-checked={custom} title="Custom color" style={custom ? { background: d.color } : undefined}>
                  <input
                    type="color"
                    aria-label="Custom color"
                    value={custom ? d.color : "#888888"}
                    onChange={(e) => set(n, { color: e.target.value })}
                  />
                </label>
              </div>
            </fieldset>
          );
        })}

        {shared.length > 0 && (
          <p className="note">
            {shared.map(defaultLabel).join(", ")} {shared.length === 1 ? "shares a color" : "share colors"} with another
            probe, which makes the charts harder to read.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <div className="actions">
          <button type="button" className="btn link" onClick={reset}>
            Reset to defaults
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
