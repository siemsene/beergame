// Session-settings editor for experiment mode: the treatment arms teams are
// randomised to. Arms only change what students see (the order advisor,
// inventory position, upstream backorders), never the rules or the costs.
import React from "react";
import { ADVISOR_MODES, AdvisorMode, ExperimentArm, GameConfig } from "../logic/gameModel";
import { ADVISOR_LABELS, defaultArms, MAX_ARMS, MIN_ARMS } from "../logic/experiment";

interface Props {
  draft: GameConfig;
  setDraft: React.Dispatch<React.SetStateAction<GameConfig>>;
  /** Teams are playing: arms cannot change until the round ends. */
  locked: boolean;
}

function nextArmId(arms: ExperimentArm[]): string {
  for (let i = 0; i < 26; i++) {
    const id = String.fromCharCode(65 + i);
    if (!arms.some((a) => a.id === id)) return id;
  }
  return `X${arms.length}`;
}

const ExperimentSettings: React.FC<Props> = ({ draft, setDraft, locked }) => {
  const experiment = draft.experiment ?? { enabled: false, arms: [] };
  const arms = experiment.arms.length >= MIN_ARMS ? experiment.arms : defaultArms();
  const enabled = experiment.enabled === true;

  const setArms = (next: ExperimentArm[]) =>
    setDraft((p) => ({ ...p, experiment: { enabled: p.experiment?.enabled === true, arms: next } }));
  const updateArm = (id: string, patch: Partial<ExperimentArm>) =>
    setArms(arms.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  return (
    <div className="experiment-settings">
      <label className="checkbox-control" htmlFor="cfg-experiment">
        <input
          id="cfg-experiment"
          type="checkbox"
          checked={enabled}
          disabled={locked}
          onChange={(e) =>
            setDraft((p) => ({ ...p, experiment: { enabled: e.target.checked, arms } }))
          }
        />
        Run as an experiment: randomly assign teams to different conditions
      </label>
      <p className="field-help">
        When the game starts, teams are shuffled and dealt evenly to the conditions below (teams formed later join
        the smallest condition). Each condition decides what its students see: the order advisor, their inventory
        position and their supplier&apos;s backorders. Costs, demand and rules stay the same, so team costs can be
        compared fairly; the results page then compares the conditions with a statistical test. Students never see
        which condition they are in. Teams keep their condition in later rounds.
        {locked ? " Conditions cannot change while teams are playing." : ""}
      </p>

      {enabled && (
        <div className="table-wrap">
          <table className="data-table experiment-arms-table">
            <thead>
              <tr>
                <th>Condition</th>
                <th>Order advisor</th>
                <th>Inventory position</th>
                <th>Upstream backorders</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {arms.map((arm, i) => (
                <tr key={arm.id}>
                  <td>
                    <input
                      className="input"
                      aria-label={`Name of condition ${i + 1}`}
                      value={arm.name}
                      maxLength={40}
                      disabled={locked}
                      onChange={(e) => updateArm(arm.id, { name: e.target.value })}
                    />
                    {i === 0 && <div className="field-help">Compared against the others</div>}
                  </td>
                  <td>
                    <select
                      className="select"
                      aria-label={`Order advisor for ${arm.name}`}
                      value={arm.advisor}
                      disabled={locked}
                      onChange={(e) => updateArm(arm.id, { advisor: e.target.value as AdvisorMode })}
                    >
                      {ADVISOR_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {ADVISOR_LABELS[mode]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Show inventory position in ${arm.name}`}
                      checked={arm.showInventoryPosition}
                      disabled={locked}
                      onChange={(e) => updateArm(arm.id, { showInventoryPosition: e.target.checked })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Show upstream backorders in ${arm.name}`}
                      checked={arm.displayUpstreamBackorders}
                      disabled={locked}
                      onChange={(e) => updateArm(arm.id, { displayUpstreamBackorders: e.target.checked })}
                    />
                  </td>
                  <td>
                    <button
                      className="btn-subtle"
                      disabled={locked || arms.length <= MIN_ARMS}
                      onClick={() => setArms(arms.filter((a) => a.id !== arm.id))}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="actions-row">
            <button
              className="btn-subtle"
              disabled={locked || arms.length >= MAX_ARMS}
              onClick={() =>
                setArms([
                  ...arms,
                  {
                    id: nextArmId(arms),
                    name: `Condition ${arms.length + 1}`,
                    advisor: "off",
                    showInventoryPosition: false,
                    displayUpstreamBackorders: false,
                  },
                ])
              }
            >
              Add condition
            </button>
          </div>
          <p className="field-help">
            Comparisons need several teams per condition: with 3 teams or fewer in a condition, only large
            differences show up as more than chance. Two conditions give the most teams per condition.
          </p>
        </div>
      )}
    </div>
  );
};

export default ExperimentSettings;
