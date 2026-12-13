// A model whose reading of each message is written in the scenario, so the run tests what the server does with a
// reading and never claims that a real model would read it that way. Messages are matched whole, as test data.
// It answers only from the structured context the server sent: ids, waits and fields are never made up here.
const none = { closure: null, availabilityQuery: null, conditions: [], escalation: { needed: false, reason: 'none', severity: 'mild', evidence: '' },
  staffNeed: { kind: 'none', evidence: '' }, interest: { shown: false, kind: 'none', summary: '', evidence: '' } };
/** The process that waits for the customer. A parent waiting for its own sub-process is listed too, in no fixed order. */
const waiting = context => context.instances.find(item => item.pending?.canRespond);

/** A value for every field the message answers: `facts` maps the end of a field id to [value, words of the message]. */
const readFacts = (fields, facts) => Object.entries(facts).flatMap(([name, [value, evidence]]) => {
  const field = fields.find(item => item.source !== 'server' && (item.id === name || item.id.endsWith(`_${name}`)));
  return field ? [{ fieldId: field.id, value, evidence }] : [];
});
export const steps = {
  /** Starts the process with this id, with what the message already says. */
  start: (definitionId, facts = {}) => (context, message) => {
    const process = context.processes.find(item => item.id === definitionId && item.canStart);
    if (!process) throw new Error(`scenario_process_unavailable:${definitionId}`);
    return [{ kind: 'start', definitionId, versionId: process.versionId, evidence: message, initialFacts: readFacts(process.fields, facts) }];
  },
  tell: facts => context => {
    const active = waiting(context);
    const values = active ? readFacts(active.fields, facts) : [];
    if (!values.length) throw new Error('scenario_no_field_for_facts');
    return [{ kind: 'facts', instanceId: active.id, values }];
  },
  /** Approves the review the customer saw, also when it has expired since, or a wait that the scenario names. */
  approve: ({ waitId } = {}) => (context, message) => {
    const active = waiting(context) ?? context.instances.find(item => item.pending?.kind === 'approval');
    if (!active) throw new Error('scenario_nothing_to_approve');
    return [{ kind: 'approve', instanceId: active.id, waitId: waitId ?? active.pending.id, evidence: message }];
  },
  nothing: () => () => [],
};

/** `missing`: message text → the question its reply reports as not answered by the business's sources.
 * `script`: message text → reading. A message without a reading fails the call, and the test sees it in provider.errors. */
export function scriptedModel(script, missing = {}) {
  const contexts = [];
  const model = async (schema, payload) => {
    if (schema === 'fragment_hint') return { kind: 'close' };
    const input = typeof payload.input === 'string' ? (() => { try { return JSON.parse(payload.input); } catch { return {}; } })() : {};
    if (schema === 'process_observation') {
      contexts.push(input);
      const read = script[input.message];
      if (!read) throw new Error(`scenario_message_unknown:${input.message}`);
      return { revision: input.context.revision, needsClarification: false, commands: read(input.context, input.message), ...none };
    }
    if (schema === 'process_reply') {
      const properties = payload.text.format.schema.properties, targets = Object.keys(properties.prompts.properties);
      const label = id => input.notices.find(notice => notice.targetId === id);
      const optional = { stillRelevant: false, morePhotos: null, unanswered: null, disposition: 'reply', answerEvidence: null };
      if (missing[input.message] && 'unanswered' in properties) Object.assign(optional, { unanswered: { evidence: input.message, question: missing[input.message], requestId: null, acknowledgement: '' } });
      return { ...Object.fromEntries(Object.entries(optional).filter(([key]) => key in properties)), answer: targets.length || optional.unanswered ? '' : 'Përgjigje e skriptuar.', reviewLabels: {},
        prompts: Object.fromEntries(targets.map(id => [id, label(id)?.kind === 'approval' ? 'A e konfirmon?' : `Më duhet edhe: ${label(id)?.text ?? label(id)?.label ?? 'kjo e dhënë'}`])) };
    }
    if (schema === 'catalog_requirements') {
      const empty = { value: null, evidence: null };
      return { domain: 'product', continuePending: false, evidence: '', requirements: Object.fromEntries(Object.keys(payload.text.format.schema.properties.requirements.properties).map(key => [key, empty])) };
    }
    throw new Error(`scenario_schema_unknown:${schema}`);
  };
  return Object.assign(model, { contexts });
}
