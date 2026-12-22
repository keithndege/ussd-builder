'use client';

import { Icon } from './Icon';
import { API_OUTCOMES, KIND_LABELS, OUTCOME_LABELS, type RfNode } from '@/lib/graph';
import type { Direction } from '@/lib/graphOps';
import type { ApiOutcome, ConnectionInfo, NodeData, ValidatorKind } from '@/lib/types';

const VALIDATORS: Array<{ value: ValidatorKind; label: string }> = [
  { value: 'none', label: 'Any text' },
  { value: 'phone', label: 'Kenyan phone number (07 or 01)' },
  { value: 'name', label: 'Name (letters only)' },
  { value: 'idNumber', label: 'ID number (6 to 10 digits)' },
  { value: 'measurement', label: 'Measurement (number above 0)' },
  { value: 'integer', label: 'Whole number' },
  { value: 'dateFuture', label: 'Date today or later (YYYY-MM-DD)' },
  { value: 'dateOfBirth', label: 'Date of birth (YYYY-MM-DD)' },
  { value: 'pattern', label: 'My own pattern' },
];

export function Inspector({
  node,
  readOnly,
  onChange,
  onMoveOption,
  onDuplicate,
  onMoveStep,
  connections = [],
}: {
  node: RfNode | null;
  connections?: ConnectionInfo[];
  readOnly: boolean;
  onChange: (id: string, patch: Partial<NodeData>) => void;
  onMoveOption: (nodeId: string, optionId: string, direction: Direction) => void;
  onDuplicate: (nodeId: string) => void;
  onMoveStep: (nodeId: string) => void;
}) {
  if (!node) {
    return (
      <aside className="inspector" aria-label="Step settings">
        <h3>Step settings</h3>
        <p className="inspector-empty">Select a step on the canvas to see and change its settings.</p>
      </aside>
    );
  }

  const d = node.data;
  const type = node.type!;
  const set = (patch: Partial<NodeData>) => onChange(node.id, patch);
  const fid = (name: string) => `${node.id}-${name}`;

  const message = (
    <div className="field">
      <label htmlFor={fid('message')}>Screen text</label>
      <textarea
        id={fid('message')}
        className="textarea"
        value={d.message ?? ''}
        onChange={(e) => set({ message: e.target.value })}
      />
      <span className="hint">Insert saved answers with {'{{variableName}}'}. Phones show about 182 characters.</span>
    </div>
  );

  const saveAs = (hint?: string) => (
    <div className="field">
      <label htmlFor={fid('saveAs')}>Save the answer as</label>
      <input
        id={fid('saveAs')}
        className="input"
        value={d.saveAs ?? ''}
        onChange={(e) => set({ saveAs: e.target.value.replace(/[^\w]/g, '') })}
        placeholder="variableName"
      />
      {hint && <span className="hint">{hint}</span>}
    </div>
  );

  return (
    <aside className="inspector" aria-label="Step settings">
      <h3>{KIND_LABELS[type]} settings</h3>
      {!readOnly && type !== 'start' && (
        <div className="step-actions">
          <button type="button" className="btn btn-sm" onClick={() => onDuplicate(node.id)} title="Duplicate (Ctrl+D)">
            <Icon name="copy" size={14} /> Duplicate
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onMoveStep(node.id)} title="Take this step out and put it on another line">
            <Icon name="move" size={14} /> Move step
          </button>
        </div>
      )}
      <fieldset disabled={readOnly}>
        <div className="field">
          <label htmlFor={fid('label')}>Name on canvas</label>
          <input id={fid('label')} className="input" value={d.label ?? ''} onChange={(e) => set({ label: e.target.value })} />
        </div>

        {type === 'start' && <p className="inspector-empty">Every flow begins here. Connect it to the first screen.</p>}

        {type === 'menu' && (
          <>
            {message}
            <div className="field">
              <span className="label">Options come from</span>
              <div className="radio-row">
                <label>
                  <input type="radio" name={fid('mode')} checked={!d.listVar} onChange={() => set({ listVar: '' })} />
                  Fixed list
                </label>
                <label>
                  <input
                    type="radio"
                    name={fid('mode')}
                    checked={!!d.listVar}
                    onChange={() => set({ listVar: d.listVar || 'items' })}
                  />
                  API result
                </label>
              </div>
            </div>
            {saveAs('The chosen value. The visible text is also saved as variableNameLabel.')}
            {!d.listVar ? (
              <div className="field">
                <span className="label">Options</span>
                {(d.options ?? []).map((option, index, all) => (
                  <div className={`option-row${readOnly ? '' : ' option-row-tools'}`} key={option.id}>
                    <input
                      className="input"
                      aria-label={`Option ${index + 1} text`}
                      value={option.label}
                      onChange={(e) =>
                        set({ options: (d.options ?? []).map((o) => (o.id === option.id ? { ...o, label: e.target.value } : o)) })
                      }
                    />
                    <input
                      className="input"
                      aria-label={`Option ${index + 1} saved value`}
                      placeholder="Saved value"
                      value={option.value ?? ''}
                      onChange={(e) =>
                        set({
                          options: (d.options ?? []).map((o) => (o.id === option.id ? { ...o, value: e.target.value } : o)),
                        })
                      }
                    />
                    {!readOnly && (
                      <>
                        <button
                          type="button"
                          className="icon-btn icon-btn-plain"
                          aria-label={`Move option ${index + 1} up`}
                          disabled={index === 0}
                          onClick={() => onMoveOption(node.id, option.id, 'up')}
                        >
                          <Icon name="up" size={15} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn-plain"
                          aria-label={`Move option ${index + 1} down`}
                          disabled={index === all.length - 1}
                          onClick={() => onMoveOption(node.id, option.id, 'down')}
                        >
                          <Icon name="down" size={15} />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove option ${index + 1}`}
                      onClick={() => set({ options: (d.options ?? []).filter((o) => o.id !== option.id) })}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    set({
                      options: [...(d.options ?? []), { id: `a${Date.now().toString(36)}`, label: `Option ${(d.options ?? []).length + 1}` }],
                    })
                  }
                >
                  <Icon name="plus" size={14} /> Add option
                </button>
                <span className="hint">The second box is what gets saved. Leave it empty to save the option text.</span>
              </div>
            ) : (
              <>
                <div className="field">
                  <label htmlFor={fid('listVar')}>List variable</label>
                  <input id={fid('listVar')} className="input" value={d.listVar ?? ''} onChange={(e) => set({ listVar: e.target.value })} />
                  <span className="hint">
                    Use the &ldquo;Save the answer as&rdquo; name of an API call, for example sources, or sources.items for a nested list.
                  </span>
                </div>
                <div className="field">
                  <label htmlFor={fid('labelField')}>Field shown to the agent</label>
                  <input id={fid('labelField')} className="input" value={d.labelField ?? ''} onChange={(e) => set({ labelField: e.target.value })} placeholder="name" />
                </div>
                <div className="field">
                  <label htmlFor={fid('labelTemplate')}>Or a label format</label>
                  <input
                    id={fid('labelTemplate')}
                    className="input"
                    value={d.labelTemplate ?? ''}
                    onChange={(e) => set({ labelTemplate: e.target.value })}
                    placeholder="{{name}} - KES {{priceKes}}"
                  />
                </div>
                <div className="field">
                  <label htmlFor={fid('valueField')}>Field to save</label>
                  <input id={fid('valueField')} className="input" value={d.valueField ?? ''} onChange={(e) => set({ valueField: e.target.value })} placeholder="id" />
                </div>
                <div className="field">
                  <label htmlFor={fid('filterBy')}>Filter by what the agent typed</label>
                  <input id={fid('filterBy')} className="input" value={d.filterBy ?? ''} onChange={(e) => set({ filterBy: e.target.value })} placeholder="providerSearch" />
                  <span className="hint">Optional. Lists longer than 6 items are paged with 98 for more and 97 for back.</span>
                </div>
                <div className="field">
                  <span className="label">Extra choices under the list</span>
                  {(d.options ?? []).map((option, index) => (
                    <div className="option-row option-row-key" key={option.id}>
                      <input
                        className="input"
                        aria-label={`Extra choice ${index + 1} number`}
                        placeholder="99"
                        inputMode="numeric"
                        value={option.key ?? ''}
                        onChange={(e) =>
                          set({
                            options: (d.options ?? []).map((o) =>
                              o.id === option.id ? { ...o, key: e.target.value.replace(/\D/g, '').slice(0, 3) } : o,
                            ),
                          })
                        }
                      />
                      <input
                        className="input"
                        aria-label={`Extra choice ${index + 1} text`}
                        value={option.label}
                        onChange={(e) =>
                          set({ options: (d.options ?? []).map((o) => (o.id === option.id ? { ...o, label: e.target.value } : o)) })
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove extra choice ${index + 1}`}
                        onClick={() => set({ options: (d.options ?? []).filter((o) => o.id !== option.id) })}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      set({ options: [...(d.options ?? []), { id: `x${Date.now().toString(36)}`, label: 'Search again', key: '99' }] })
                    }
                  >
                    <Icon name="plus" size={14} /> Add extra choice
                  </button>
                  <span className="hint">
                    For example 99 Search again, or 0 Return to main menu. Each gets its own exit. Use 0, 7 to 96 or 99.
                  </span>
                </div>
              </>
            )}
          </>
        )}

        {type === 'input' && (
          <>
            {message}
            {saveAs()}
            <div className="field">
              <label htmlFor={fid('validator')}>Accept only</label>
              <select
                id={fid('validator')}
                className="select"
                value={d.validator ?? 'none'}
                onChange={(e) => set({ validator: e.target.value as ValidatorKind })}
              >
                {VALIDATORS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            {(d.validator === 'integer' || d.validator === 'measurement') && (
              <div className="field">
                <span className="label">Allowed range</span>
                <div className="option-row" style={{ gridTemplateColumns: '1fr 1fr' }}>
                  <input
                    className="input"
                    type="number"
                    aria-label="Smallest value"
                    placeholder="Min"
                    value={d.min ?? ''}
                    onChange={(e) => set({ min: e.target.value === '' ? undefined : Number(e.target.value) })}
                  />
                  <input
                    className="input"
                    type="number"
                    aria-label="Largest value"
                    placeholder="Max"
                    value={d.max ?? ''}
                    onChange={(e) => set({ max: e.target.value === '' ? undefined : Number(e.target.value) })}
                  />
                </div>
                {d.validator === 'measurement' && <span className="hint">Set Min to 0 to let agents skip with 0.</span>}
              </div>
            )}
            {d.validator === 'pattern' && (
              <div className="field">
                <label htmlFor={fid('pattern')}>Pattern</label>
                <input
                  id={fid('pattern')}
                  className="input textarea-code"
                  value={d.pattern ?? ''}
                  onChange={(e) => set({ pattern: e.target.value })}
                  placeholder="^.{2,}$"
                  spellCheck={false}
                />
                <span className="hint">
                  A regular expression the whole answer must match. ^.{'{'}2,{'}'}$ means &ldquo;at least 2 characters&rdquo;, ^\d{'{'}4{'}'}$ means
                  &ldquo;exactly 4 digits&rdquo;. Write the message below.
                </span>
              </div>
            )}
            {d.validator === 'dateOfBirth' && (
              <div className="field">
                <label htmlFor={fid('minAge')}>Minimum age</label>
                <input
                  id={fid('minAge')}
                  className="input"
                  type="number"
                  value={d.minAge ?? 18}
                  onChange={(e) => set({ minAge: Number(e.target.value) })}
                />
              </div>
            )}
            <div className="field">
              <label htmlFor={fid('errorMessage')}>Message when the answer is wrong</label>
              <input
                id={fid('errorMessage')}
                className="input"
                value={d.errorMessage ?? ''}
                onChange={(e) => set({ errorMessage: e.target.value })}
                placeholder="Leave empty to use the standard message"
              />
            </div>
          </>
        )}

        {(type === 'confirm' || type === 'message' || type === 'end') && message}

        {(type === 'menu' || type === 'input' || type === 'confirm' || type === 'message') && (
          <label className="check" style={{ marginBottom: 14 }}>
            <input type="checkbox" checked={!!d.allowBack} onChange={(e) => set({ allowBack: e.target.checked })} />
            Offer &ldquo;0. Back&rdquo; to the previous screen
          </label>
        )}

        {type === 'api' && (
          <>
            <div className="field">
              <label htmlFor={fid('connection')}>Connection</label>
              <select
                id={fid('connection')}
                className="select"
                value={d.connection || 'agent'}
                onChange={(e) => set({ connection: e.target.value === 'agent' ? undefined : e.target.value })}
              >
                {[...new Set(['agent', ...connections.map((c) => c.name), d.connection || 'agent'])].map((name) => {
                  const info = connections.find((c) => c.name === name);
                  return (
                    <option key={name} value={name}>
                      {name}
                      {info ? (info.test ? '' : ' (no test address yet)') : connections.length ? ' (not set up on this server)' : ''}
                    </option>
                  );
                })}
              </select>
              <span className="hint">Which backend to call. Its addresses, key and timeout live in api/.env; only the name is stored here.</span>
            </div>
            <div className="field">
              <span className="label">Method</span>
              <div className="radio-row">
                {(['GET', 'POST'] as const).map((m) => (
                  <label key={m}>
                    <input type="radio" name={fid('method')} checked={(d.method ?? 'GET') === m} onChange={() => set({ method: m })} />
                    {m}
                  </label>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor={fid('path')}>Path</label>
              <input
                id={fid('path')}
                className="input"
                value={d.path ?? ''}
                onChange={(e) => set({ path: e.target.value })}
                placeholder="/api/v1/ussd/check-lead?phoneNumber={{clientPhone}}"
              />
              <span className="hint">Starts with /. The server adds the base address and key, so they never appear here.</span>
            </div>
            {d.method === 'POST' && (
              <div className="field">
                <label htmlFor={fid('body')}>Request body (JSON)</label>
                <textarea
                  id={fid('body')}
                  className="textarea textarea-code"
                  value={d.body ?? ''}
                  onChange={(e) => set({ body: e.target.value })}
                  spellCheck={false}
                />
                <span className="hint">Put text variables in quotes. Use {'{{name:number}}'} without quotes for numbers.</span>
              </div>
            )}
            {saveAs('The response is saved under this name so later steps can read it.')}
            <div className="field">
              <span className="label">Exits to draw</span>
              {API_OUTCOMES.map((outcome) => {
                const checked = (d.outcomes ?? []).includes(outcome);
                return (
                  <label className="check" key={outcome}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        set({
                          outcomes: e.target.checked
                            ? API_OUTCOMES.filter((o) => (d.outcomes ?? []).includes(o) || o === outcome)
                            : (d.outcomes ?? []).filter((o) => o !== outcome),
                        })
                      }
                    />
                    {OUTCOME_LABELS[outcome]}
                  </label>
                );
              })}
            </div>
            <label className="check">
              <input type="checkbox" checked={!!d.omitEncryptedHeader} onChange={(e) => set({ omitEncryptedHeader: e.target.checked })} />
              Send without the is_encrypted header
            </label>
            <div className="field" style={{ marginTop: 14 }}>
              <label htmlFor={fid('mockOutcome')}>In mock mode, pretend the result is</label>
              <select
                id={fid('mockOutcome')}
                className="select"
                value={d.mockOutcome ?? 'success'}
                onChange={(e) => set({ mockOutcome: e.target.value as ApiOutcome })}
              >
                {API_OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {OUTCOME_LABELS[o]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={fid('mockResponse')}>Mock response (JSON)</label>
              <textarea
                id={fid('mockResponse')}
                className="textarea textarea-code"
                value={d.mockResponse ?? ''}
                onChange={(e) => set({ mockResponse: e.target.value })}
                spellCheck={false}
              />
            </div>
          </>
        )}

        {type === 'condition' && (
          <>
            <div className="field">
              <label htmlFor={fid('variable')}>Variable</label>
              <input
                id={fid('variable')}
                className="input"
                value={d.variable ?? ''}
                onChange={(e) => set({ variable: e.target.value })}
                placeholder="lead.coreLead.leadId"
              />
              <span className="hint">Use dots to reach into a saved API response.</span>
            </div>
            <div className="field">
              <label htmlFor={fid('operator')}>Check</label>
              <select
                id={fid('operator')}
                className="select"
                value={d.operator ?? 'equals'}
                onChange={(e) => set({ operator: e.target.value as NodeData['operator'] })}
              >
                <option value="equals">is equal to</option>
                <option value="notEquals">is not equal to</option>
                <option value="contains">contains</option>
                <option value="exists">has a value</option>
                <option value="notExists">is empty</option>
              </select>
            </div>
            {d.operator !== 'exists' && d.operator !== 'notExists' && (
              <div className="field">
                <label htmlFor={fid('value')}>Value</label>
                <input id={fid('value')} className="input" value={d.value ?? ''} onChange={(e) => set({ value: e.target.value })} />
                <span className="hint">You can compare with another variable, for example {'{{idNumber}}'}.</span>
              </div>
            )}
          </>
        )}
      </fieldset>
    </aside>
  );
}
