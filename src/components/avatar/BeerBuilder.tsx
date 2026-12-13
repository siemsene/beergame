// "Build your beer": a big live preview and a set of fixed choices. Changes
// pour in, bubbles fizz for a few seconds after each change, and the glass
// wobbles when it is swapped. Motion stops on its own and respects
// prefers-reduced-motion.
import React, { useEffect, useRef, useState } from "react";
import {
  BeerAvatar as Avatar,
  BUBBLES,
  describeAvatar,
  FILL_STEP,
  FOAMS,
  GLASSES,
  MAX_FILL,
  MIN_FILL,
  randomAvatar,
  STYLES,
} from "../../logic/avatar";
import BeerAvatarView from "./BeerAvatar";

const FIZZ_MS = 3000;

interface BeerBuilderProps {
  initial: Avatar;
  onDone: (avatar: Avatar) => void;
  onCancel?: () => void;
  /** Heading above the builder. */
  heading?: string;
  /** Text of the main button. */
  doneLabel?: string;
  /** Shown under the main button, e.g. while saving. */
  busy?: boolean;
  error?: string | null;
}

const BeerBuilder: React.FC<BeerBuilderProps> = ({
  initial,
  onDone,
  onCancel,
  heading = "Build your beer",
  doneLabel = "Done",
  busy = false,
  error = null,
}) => {
  const [avatar, setAvatar] = useState<Avatar>(initial);
  const [pourKey, setPourKey] = useState(0);
  const [wobbleKey, setWobbleKey] = useState(0);
  const [fizz, setFizz] = useState(true);
  const fizzTimer = useRef<number | null>(null);

  const startFizz = () => {
    setFizz(true);
    if (fizzTimer.current !== null) window.clearTimeout(fizzTimer.current);
    fizzTimer.current = window.setTimeout(() => setFizz(false), FIZZ_MS);
  };

  useEffect(() => {
    fizzTimer.current = window.setTimeout(() => setFizz(false), FIZZ_MS);
    return () => {
      if (fizzTimer.current !== null) window.clearTimeout(fizzTimer.current);
    };
  }, []);

  const update = (patch: Partial<Avatar>, opts: { pour?: boolean } = {}) => {
    setAvatar((prev) => ({ ...prev, ...patch }));
    if (patch.glass) setWobbleKey((k) => k + 1);
    if (opts.pour) setPourKey((k) => k + 1);
    startFizz();
  };

  const surprise = () => {
    const next = randomAvatar();
    setAvatar(next);
    setWobbleKey((k) => k + 1);
    setPourKey((k) => k + 1);
    startFizz();
  };

  const description = describeAvatar(avatar);

  return (
    <div className="beer-builder">
      <div className="beer-builder-preview">
        <h2>{heading}</h2>
        <div className="beer-builder-stage">
          <div key={wobbleKey} className={wobbleKey > 0 ? "beer-wobble" : undefined}>
            <BeerAvatarView avatar={avatar} size={220} animated fizz={fizz} pourKey={pourKey} />
          </div>
          <div className="beer-builder-coaster" aria-hidden />
        </div>
        <p className="beer-builder-caption" aria-live="polite">
          {description}.
        </p>
        <div className="beer-builder-actions">
          <button type="button" className="btn-subtle" onClick={surprise} disabled={busy}>
            🎲 Surprise me
          </button>
          <button type="button" className="btn-primary" onClick={() => onDone(avatar)} disabled={busy}>
            {busy ? "Saving…" : doneLabel}
          </button>
          {onCancel && (
            <button type="button" className="btn-link" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
          )}
        </div>
        {error && <div className="alert alert-error">{error}</div>}
      </div>

      <div className="beer-builder-controls">
        <fieldset className="beer-builder-group">
          <legend>Glass</legend>
          <div className="beer-tile-row">
            {GLASSES.map((g) => (
              <button
                key={g.id}
                type="button"
                className="beer-tile"
                aria-pressed={avatar.glass === g.id}
                onClick={() => update({ glass: g.id })}
              >
                <BeerAvatarView avatar={{ ...avatar, glass: g.id }} size={56} title={`${g.label} glass`} />
                <span>{g.label}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="beer-builder-group">
          <legend>Beer</legend>
          <div className="beer-swatch-row">
            {STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                className="beer-swatch"
                aria-pressed={avatar.style === s.id}
                onClick={() => update({ style: s.id, haze: s.hazy ? true : avatar.haze }, { pour: true })}
              >
                <span className="beer-swatch-dot" style={{ background: s.beer, borderColor: s.foam }} aria-hidden />
                {s.label}
              </button>
            ))}
          </div>
          <label className="beer-check">
            <input
              type="checkbox"
              checked={avatar.haze}
              onChange={(e) => update({ haze: e.target.checked })}
            />
            Hazy (unfiltered)
          </label>
        </fieldset>

        <fieldset className="beer-builder-group">
          <legend>Foam</legend>
          <div className="beer-tile-row">
            {FOAMS.map((f) => (
              <button
                key={f.id}
                type="button"
                className="beer-tile"
                aria-pressed={avatar.foam === f.id}
                onClick={() => update({ foam: f.id })}
              >
                <BeerAvatarView avatar={{ ...avatar, foam: f.id }} size={56} title={`${f.label} foam`} />
                <span>{f.label}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="beer-builder-group">
          <legend>How full</legend>
          <div className="beer-fill-row">
            <input
              type="range"
              min={MIN_FILL}
              max={MAX_FILL}
              step={FILL_STEP}
              value={avatar.fill}
              aria-label="How full the glass is"
              aria-valuetext={`${avatar.fill} percent`}
              onChange={(e) => {
                const fill = Number(e.target.value);
                update({ fill }, { pour: fill > avatar.fill });
              }}
            />
            <strong>{avatar.fill}%</strong>
          </div>
        </fieldset>

        <fieldset className="beer-builder-group">
          <legend>Bubbles</legend>
          <div className="beer-segment">
            {BUBBLES.map((b) => (
              <button
                key={b.id}
                type="button"
                aria-pressed={avatar.bubbles === b.id}
                onClick={() => update({ bubbles: b.id })}
              >
                {b.label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
};

export default BeerBuilder;
