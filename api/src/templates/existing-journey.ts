// The journey that index.js runs today, drawn as a flow graph.
// Endpoints, payload fields and wording come from index.js. Where the diagram simplifies
// something, it is listed in TEMPLATE_NOTES and in the README.

import { ApiOutcome, FlowEdge, FlowGraph, FlowNode, NodeData, NodeType } from '../engine/types.js';

export const EXISTING_JOURNEY_KEY = 'existing-journey';

export const TEMPLATE_NOTES = [
  'Lists from the API (lead sources, products, pay plans, pumps) are numbered from 1 and picked by position. index.js numbers lead sources from 0 and picks pumps by their option number.',
  'Provider search shows every match in pages of 6 with "98. More", where index.js shows the first 10. The 2-letter minimum, "No matching provider found" and "99. Search again" work as in index.js.',
  'Wrong answers are asked again with no limit. index.js ends the session after a second wrong phone number, a wrong name or a second failed registration.',
  'Location answers can be up to 160 characters (index.js allows 80).',
  'The main menu greeting has a space after the agent name (index.js runs "Jane!Select" together).',
  'Agent verification (check-agent) happens before the flow starts in index.js. The simulator fills in agentId, agentName and agentPhone instead.',
];

const COL = 340;
const ROW = 290;

class Builder {
  nodes: FlowNode[] = [];
  edges: FlowEdge[] = [];

  add(id: string, type: NodeType, label: string, col: number, row: number, data: NodeData = {}) {
    this.nodes.push({ id, type, position: { x: col * COL, y: row * ROW }, data: { label, ...data } });
  }

  link(from: string, handle: string, to: string) {
    this.edges.push({
      id: `e:${from}:${handle}:${to}`,
      source: from,
      target: to,
      sourceHandle: handle,
    });
  }

  next(from: string, to: string) {
    this.link(from, 'next', to);
  }

  menu(
    id: string,
    label: string,
    col: number,
    row: number,
    message: string,
    options: Array<string | [string, string]>,
    saveAs?: string,
  ) {
    this.add(id, 'menu', label, col, row, {
      message,
      saveAs,
      options: options.map((o, i) => ({
        id: `o${i + 1}`,
        label: Array.isArray(o) ? o[0] : o,
        value: Array.isArray(o) ? o[1] : undefined,
      })),
    });
  }

  listMenu(
    id: string,
    label: string,
    col: number,
    row: number,
    message: string,
    list: Partial<NodeData>,
    saveAs: string,
  ) {
    this.add(id, 'menu', label, col, row, { message, saveAs, options: [], ...list });
  }

  input(
    id: string,
    label: string,
    col: number,
    row: number,
    message: string,
    saveAs: string,
    validator: NodeData['validator'] = 'none',
    extra: Partial<NodeData> = {},
  ) {
    this.add(id, 'input', label, col, row, { message, saveAs, validator, ...extra });
  }

  api(
    id: string,
    label: string,
    col: number,
    row: number,
    method: 'GET' | 'POST',
    path: string,
    outcomes: ApiOutcome[],
    extra: Partial<NodeData> = {},
  ) {
    this.add(id, 'api', label, col, row, { method, path, outcomes, ...extra });
  }

  cond(id: string, label: string, col: number, row: number, variable: string, value: string, operator: NodeData['operator'] = 'equals') {
    this.add(id, 'condition', label, col, row, { variable, operator, value });
  }

  end(id: string, label: string, col: number, row: number, message: string) {
    this.add(id, 'end', label, col, row, { message });
  }

  /** Save to the backend, with duplicate / system-down / retry exits. Returns the API node id. */
  submit(
    key: string,
    label: string,
    col: number,
    row: number,
    path: string,
    body: string,
    onSuccess: string,
    duplicateMessage: string,
    failMessage: string,
    extra: Partial<NodeData> = {},
    mockResponse = '{}',
  ): string {
    const id = `${key}-submit`;
    this.api(id, label, col, row, 'POST', path, ['success', 'duplicate', 'systemDown', 'error'], {
      body,
      mockOutcome: 'success',
      mockResponse,
      ...extra,
    });
    this.end(`${key}-dup`, 'Already exists', col, row + 1, duplicateMessage);
    this.end(`${key}-down`, 'System down', col + 1, row + 1, 'System is temporarily down. Please try again later');
    this.menu(`${key}-retry`, 'Retry?', col + 2, row + 1, failMessage, ['Retry', 'Return to main menu']);

    this.link(id, 'success', onSuccess);
    this.link(id, 'duplicate', `${key}-dup`);
    this.link(id, 'systemDown', `${key}-down`);
    this.link(id, 'error', `${key}-retry`);
    this.link(`${key}-retry`, 'opt:o1', id);
    this.link(`${key}-retry`, 'opt:o2', 'main');
    return id;
  }
}

const LEAD_ID = '{{lead.leadId}}';

export function buildExistingJourney(): FlowGraph {
  const b = new Builder();

  // ---------- Start and main menu ----------
  b.add('start', 'start', 'Agent dials USSD', 0, 0);
  b.menu('main', 'Main menu', 1, 0, 'Hello, {{agentName}}! Select an option:', ['New Client Registration', 'Check Client Status'], 'mainChoice');
  b.next('start', 'main');
  b.link('main', 'opt:o1', 'reg-phone');
  b.link('main', 'opt:o2', 'st-phone');

  // ---------- Registration ----------
  b.input('reg-phone', 'Client phone', 2, 0, 'Enter client phone number (start with 07/01):', 'clientPhone', 'phone');
  b.api('reg-check', 'Check lead by phone', 3, 0, 'GET', '/api/v1/ussd/check-lead?phoneNumber={{clientPhone}}', ['success', 'notFound', 'error'], {
    saveAs: 'lead',
    mockOutcome: 'notFound',
  });
  b.input('reg-exists', 'Lead already exists', 3, 1, 'This Lead exists in our system. Enter another phone number (start with 07/01):', 'clientPhone', 'phone');
  b.end('reg-check-err', 'Lookup failed', 2, 1, 'Unable to check customer details. Please try again later.');
  b.menu('reg-proceed', 'Proceed?', 4, 0, 'Customer not found. Proceed with new customer registration?', ['Yes', 'No'], 'proceed');
  b.end('reg-cancelled', 'Cancelled', 4, 1, 'Registration cancelled. Thank you.');
  b.input('reg-first', 'First name', 5, 0, "Enter customer's First Name:", 'firstName', 'name');
  b.input('reg-last', 'Last name', 6, 0, "Enter customer's Last Name:", 'lastName', 'name');
  b.input('reg-loc', 'Location', 7, 0, "Enter customer's Location:", 'location', 'none');
  b.api('reg-sources', 'Get lead sources', 8, 0, 'GET', '/api/v1/ussd/leadsources?isActive=1&isUssdVisible=1&companyRegionId=1', ['success', 'error'], {
    saveAs: 'sources',
    mockResponse: '[{"id":1,"name":"Stockist"},{"id":2,"name":"IPOS"},{"id":3,"name":"Radio"},{"id":4,"name":"Referral"}]',
  });
  b.end('reg-sources-err', 'No lead sources', 8, 1, 'Unable to retrieve lead sources. Please try again later.');
  b.listMenu('reg-source', 'Lead source', 9, 0, 'Enter lead source', { listVar: 'sources', labelField: 'name', valueField: 'id' }, 'sourceId');

  b.cond('reg-is-stockist', 'Stockist?', 9, 1, 'sourceIdLabel', 'Stockist');
  b.cond('reg-is-ipos', 'IPOS?', 9, 2, 'sourceIdLabel', 'IPOS');
  b.api('reg-prov-stockist', 'Get stockists', 10, 1, 'GET', '/api/v1/ussd/agent-providers?companyRegionId=1&referralType=STOCKIST&limit=500', ['success', 'error'], {
    saveAs: 'providers',
    mockResponse: '[{"tkey":"S1","answer":"Green Valley Stockist"},{"tkey":"S2","answer":"Rift Agro Supplies"},{"tkey":"S3","answer":"Greenfield Traders"}]',
  });
  b.api('reg-prov-ipos', 'Get IPOS', 10, 2, 'GET', '/api/v1/ussd/agent-providers?companyRegionId=1&referralType=IPOS&limit=500', ['success', 'error'], {
    saveAs: 'providers',
    mockResponse: '[{"tkey":"I1","answer":"Nakuru IPOS"},{"tkey":"I2","answer":"Eldoret IPOS"}]',
  });
  b.end('reg-prov-err', 'No providers', 11, 2, 'Unable to retrieve providers. Please try again later.');
  const searchPrompt = 'Search Provider:\nEnter any part of the provider name:';
  const searchCheck: Partial<NodeData> = { pattern: '^.{2,}$', errorMessage: `Enter at least 2 characters.\n${searchPrompt}` };
  b.input('reg-search', 'Search provider', 11, 1, searchPrompt, 'providerSearch', 'pattern', searchCheck);
  b.input('reg-search-none', 'No match', 12, 2, `No matching provider found.\n${searchPrompt}`, 'providerSearch', 'pattern', searchCheck);
  b.listMenu('reg-provider', 'Pick provider', 12, 1, 'Matching providers:', {
    listVar: 'providers', labelField: 'answer', valueField: 'tkey', filterBy: 'providerSearch',
    options: [{ id: 'again', label: 'Search again', key: '99' }],
  }, 'providerId');

  const customerDetails =
    'Confirm Customer Details:\nPhone: {{clientPhone}}\nFirst Name: {{firstName}}\nLast Name: {{lastName}}\nLocation: {{location}}\nLead Source: {{sourceIdLabel}}';
  b.add('reg-confirm', 'confirm', 'Confirm customer', 10, 3, { message: customerDetails });
  b.add('reg-confirm-provider', 'confirm', 'Confirm customer (provider)', 13, 1, {
    message: `${customerDetails}\nProvider: {{providerIdLabel}}`,
  });
  b.end('reg-confirm-cancel', 'Cancelled', 10, 4, 'Registration cancelled. Thank you.');
  // Used by "Retry registration" to send the same kind of request again.
  b.cond('reg-has-provider', 'Has provider?', 11, 3, 'providerIdLabel', '', 'exists');

  const baseBody =
    '"companyRegionId":1,"firstName":"{{firstName}}","lastName":"{{lastName}}","phoneNumber":"{{clientPhone}}","location":"{{location}}","agentId":"{{agentId}}","leadSourceId":{{sourceId:number}},"leadSource":"{{sourceIdLabel}}","customerTypeId":1';
  const registerOutcomes: ApiOutcome[] = ['success', 'duplicate', 'systemDown', 'error'];
  const registerMock = '{"coreLead":{"leadId":"MOCK-1001","firstName":"Jane","lastName":"Wanjiru"}}';
  b.api('reg-submit-provider', 'Register lead (with provider)', 12, 3, 'POST', '/api/v1/ussd/lead', registerOutcomes, {
    saveAs: 'lead',
    body: `{${baseBody},"referralType":"{{sourceIdLabel:upper}}","agentProviderName":"{{providerIdLabel}}"}`,
    mockResponse: registerMock,
  });
  b.api('reg-submit', 'Register lead', 12, 4, 'POST', '/api/v1/ussd/lead', registerOutcomes, {
    saveAs: 'lead',
    body: `{${baseBody}}`,
    mockResponse: registerMock,
  });
  b.menu('reg-done', 'Registered', 13, 3, 'Customer registered successfully!\nProceed to KYC details?', ['Continue to KYC', 'Return to main menu']);
  b.end('reg-dup', 'Already registered', 13, 4, 'This phone number is already registered in our system.');
  b.end('reg-down', 'System down', 13, 5, 'System is temporarily down. Please try again later');
  b.menu('reg-retry', 'Retry?', 14, 4, 'Registration was not completed.', ['Retry registration', 'Cancel']);
  b.end('reg-retry-cancel', 'Cancelled', 14, 5, 'Registration cancelled. Thank you.');

  b.link('reg-phone', 'next', 'reg-check');
  b.link('reg-check', 'success', 'reg-exists');
  b.link('reg-check', 'notFound', 'reg-proceed');
  b.link('reg-check', 'error', 'reg-check-err');
  b.next('reg-exists', 'reg-check');
  b.link('reg-proceed', 'opt:o1', 'reg-first');
  b.link('reg-proceed', 'opt:o2', 'reg-cancelled');
  b.next('reg-first', 'reg-last');
  b.next('reg-last', 'reg-loc');
  b.next('reg-loc', 'reg-sources');
  b.link('reg-sources', 'success', 'reg-source');
  b.link('reg-sources', 'error', 'reg-sources-err');
  b.link('reg-source', 'next', 'reg-is-stockist');
  b.link('reg-source', 'empty', 'reg-sources-err');
  b.link('reg-is-stockist', 'true', 'reg-prov-stockist');
  b.link('reg-is-stockist', 'false', 'reg-is-ipos');
  b.link('reg-is-ipos', 'true', 'reg-prov-ipos');
  b.link('reg-is-ipos', 'false', 'reg-confirm');
  b.link('reg-prov-stockist', 'success', 'reg-search');
  b.link('reg-prov-stockist', 'error', 'reg-prov-err');
  b.link('reg-prov-ipos', 'success', 'reg-search');
  b.link('reg-prov-ipos', 'error', 'reg-prov-err');
  b.next('reg-search', 'reg-provider');
  b.link('reg-provider', 'next', 'reg-confirm-provider');
  b.link('reg-provider', 'empty', 'reg-search-none');
  b.link('reg-provider', 'opt:again', 'reg-search');
  b.next('reg-search-none', 'reg-provider');
  b.link('reg-confirm', 'confirm', 'reg-submit');
  b.link('reg-confirm', 'cancel', 'reg-confirm-cancel');
  b.link('reg-confirm-provider', 'confirm', 'reg-submit-provider');
  b.link('reg-confirm-provider', 'cancel', 'reg-confirm-cancel');
  b.link('reg-has-provider', 'true', 'reg-submit-provider');
  b.link('reg-has-provider', 'false', 'reg-submit');
  for (const id of ['reg-submit-provider', 'reg-submit']) {
    b.link(id, 'success', 'reg-done');
    b.link(id, 'duplicate', 'reg-dup');
    b.link(id, 'systemDown', 'reg-down');
    b.link(id, 'error', 'reg-retry');
  }
  b.link('reg-retry', 'opt:o1', 'reg-has-provider');
  b.link('reg-retry', 'opt:o2', 'reg-retry-cancel');
  b.link('reg-done', 'opt:o1', 'kyc-id');
  b.link('reg-done', 'opt:o2', 'main');

  // ---------- Check client status ----------
  b.input('st-phone', 'Client phone', 0, 6, 'Enter client phone number (start with 07/01):', 'clientPhone', 'phone');
  b.api('st-check', 'Check lead by phone', 1, 6, 'GET', '/api/v1/ussd/check-lead?phoneNumber={{clientPhone}}', ['success', 'notFound', 'error'], {
    saveAs: 'lead',
    mockOutcome: 'success',
    mockResponse: registerMock,
  });
  b.menu('st-notfound', 'Lead not found', 1, 7, 'This Lead does not exist in our system.', ['Back to Main menu', 'Exit']);
  b.end('st-exit', 'Exit', 0, 7, 'Thank you!');
  b.end('st-err', 'Lookup failed', 2, 7, 'Unable to check customer details. Please try again later.');
  b.api('st-status', 'Get lead status', 2, 6, 'GET', '/api/v1/ussd/lead/{{lead.leadId}}/status', ['success', 'error'], {
    saveAs: 'status',
    mockResponse: '{"currentStage":{"order":2,"key":"KYC"}}',
  });
  // One screen per stage, so option 1 can say what comes next. Stage 7 is complete.
  const stageRoutes: Array<[number, string, string]> = [
    [2, 'Perform KYC', 'kyc-id'],
    [3, 'Add TDH', 'tdh-water'],
    [4, 'Add Next of Kin Details', 'nok-first'],
    [5, 'Continue to CDS', 'cds-phone'],
    [6, 'Proceed to conversion', 'conv-pay'],
    [7, 'Back to main menu', 'main'],
  ];
  const statusText = "{{lead.leadName}} exists in the system.\nLead's next stage is {{status.currentStage.key}}";
  stageRoutes.forEach(([order, action], i) => {
    b.cond(`st-is-${order}`, `Stage ${order}?`, 3 + i, 6, 'status.currentStage.order', String(order));
    b.menu(`st-info-${order}`, `Stage ${order} found`, 3 + i, 7, statusText, [action, 'Back to main menu']);
  });
  b.end('st-other', 'Completed or other', 9, 6, "{{lead.leadName}} exists in the system.\nCurrent stage: {{status.currentStage.key}}");

  b.link('st-phone', 'next', 'st-check');
  b.link('st-check', 'success', 'st-status');
  b.link('st-check', 'notFound', 'st-notfound');
  b.link('st-check', 'error', 'st-err');
  b.link('st-notfound', 'opt:o1', 'main');
  b.link('st-notfound', 'opt:o2', 'st-exit');
  b.link('st-status', 'success', 'st-is-2');
  b.link('st-status', 'error', 'st-err');
  stageRoutes.forEach(([order, , target], i) => {
    b.link(`st-is-${order}`, 'true', `st-info-${order}`);
    b.link(`st-is-${order}`, 'false', i + 1 < stageRoutes.length ? `st-is-${stageRoutes[i + 1][0]}` : 'st-other');
    b.link(`st-info-${order}`, 'opt:o1', target);
    b.link(`st-info-${order}`, 'opt:o2', 'main');
  });

  // ---------- KYC ----------
  b.input('kyc-id', 'Customer ID', 0, 9, "Enter customer's ID number:", 'idNumber', 'idNumber');
  b.api('kyc-id-check', 'Check lead by ID', 1, 9, 'GET', '/api/v1/ussd/check-lead?idNumber={{idNumber}}', ['success', 'notFound', 'error'], {
    saveAs: 'idLookup',
    mockOutcome: 'notFound',
  });
  b.input('kyc-id-again', 'ID already used', 1, 10, 'A lead with this ID number already exists. Enter another ID number:', 'idNumber', 'idNumber');
  b.menu('kyc-gender', 'Gender', 2, 9, "Select customer's Gender:", ['Male', 'Female'], 'gender');
  b.input('kyc-dob', 'Date of birth', 3, 9, "Enter customer's Date of Birth (YYYY-MM-DD):", 'dob', 'dateOfBirth', { minAge: 18 });
  b.add('kyc-confirm', 'confirm', 'Confirm KYC', 4, 9, { message: 'Confirm KYC Details:\nID Number: {{idNumber}}\nGender: {{gender}}\nDOB: {{dob}}' });
  b.menu('kyc-done', 'KYC saved', 6, 9, 'KYC details saved successfully!\nProceed to TDH assessment?', ['Continue to TDH', 'Return to main menu']);
  b.submit(
    'kyc', 'Save KYC', 5, 9, '/api/v1/ussd/kyc',
    `{"leadId":"${LEAD_ID}","idNumber":"{{idNumber}}","gender":"{{gender:upper}}","dateOfBirth":"{{dob}}"}`,
    'kyc-done',
    'KYC details for this lead already exist in our system.',
    'KYC details could not be saved.',
  );
  b.link('kyc-id', 'next', 'kyc-id-check');
  b.link('kyc-id-check', 'success', 'kyc-id-again');
  b.link('kyc-id-check', 'notFound', 'kyc-gender');
  b.link('kyc-id-check', 'error', 'kyc-gender');
  b.next('kyc-id-again', 'kyc-id-check');
  b.next('kyc-dob', 'kyc-confirm');
  b.link('kyc-gender', 'opt:o1', 'kyc-dob');
  b.link('kyc-gender', 'opt:o2', 'kyc-dob');
  b.link('kyc-confirm', 'confirm', 'kyc-submit');
  b.link('kyc-confirm', 'cancel', 'main');
  b.link('kyc-done', 'opt:o1', 'tdh-water');
  b.link('kyc-done', 'opt:o2', 'main');

  // ---------- TDH ----------
  b.menu('tdh-water', 'Water source', 0, 12, 'Where does your water come from?', [
    ['Borehole', 'borehole'], ['Well', 'well'], ['River', 'river'], ['Dam', 'dam'], ['Lake', 'lake'], ['Shallow pan', 'pan'],
  ], 'waterSource');
  b.cond('tdh-is-borehole', 'Borehole?', 1, 12, 'waterSource', 'borehole');
  b.cond('tdh-is-well', 'Well?', 1, 13, 'waterSource', 'well');
  b.input('tdh-depth', 'Source depth', 2, 12, 'How deep is your water source? (in meters):', 'depth', 'measurement');
  b.input('tdh-distance', 'Distance to farm', 3, 12, 'How far is your water source from your farm? (in meters):', 'distance', 'measurement');
  b.menu('tdh-slope', 'Land slope', 4, 12, 'How steep is your land?', [
    ['Flat', 'flat'], ['Gentle slope', 'gentle'], ['Moderate slope', 'moderate'], ['Steep slope', 'steep'], ['Very steep', 'very-steep'], ['Extremely steep', 'extremely-steep'],
  ], 'slope');
  b.menu('tdh-tank', 'Storage tank?', 5, 12, 'Do you use a storage tank?', [['Yes', 'yes'], ['No', 'no']], 'hasTank');
  b.cond('tdh-is-tank', 'Has tank?', 6, 12, 'hasTank', 'yes');
  b.input('tdh-tank-height', 'Tank height', 6, 13, 'How high is your tank off the ground? (in meters):', 'tankHeight', 'measurement');
  b.input('tdh-farm', 'Farm size', 7, 12, 'What is your farm size in acres? (Enter 0 to skip):', 'farmSize', 'measurement', { min: 0 });
  b.api('tdh-calc', 'Calculate TDH', 8, 12, 'POST', '/api/v1/ussd/tdh/calculate', ['success', 'systemDown', 'error'], {
    saveAs: 'tdh',
    omitEncryptedHeader: true,
    body: `{"leadId":"${LEAD_ID}","agentId":{{agentId:number}},"waterSource":"{{waterSource}}","depth":{{depth:number}},"distance":{{distance:number}},"slope":"{{slope}}","hasTank":"{{hasTank}}","tankHeight":{{tankHeight:number}},"farmSize":{{farmSize:optional}}}`,
    mockResponse: '{"calculationId":501,"tdh":42.5,"options":[{"option":1,"name":"SunPump 600","priceKes":45000},{"option":2,"name":"SunPump 900","priceKes":62000}]}',
  });
  b.end('tdh-down', 'System down', 8, 13, 'System is temporarily down. Please try again later');
  b.cond('tdh-has-error', 'Backend gave a reason?', 9, 13, 'lastError', '', 'exists');
  b.end('tdh-calc-reason', 'Calculation failed (reason)', 10, 13, '{{lastError}}');
  b.end('tdh-calc-err', 'Calculation failed', 10, 14, 'Failed to calculate TDH. Please try again.');
  b.listMenu('tdh-pump', 'Choose pump', 9, 12, 'Based on a total head of {{tdh.tdh}}m, kindly choose a recommended pump:', {
    listVar: 'tdh.options', labelTemplate: '{{name}} - KES {{priceKes:comma}}', valueField: 'option',
    options: [{ id: 'home', label: 'Return to main menu', key: '0' }],
  }, 'pumpOption');
  b.menu('tdh-no-pumps', 'TDH saved', 9, 14, 'TDH details saved successfully!\nProceed to Next of Kin?', ['Continue to Next of Kin', 'Return to main menu']);
  b.menu('tdh-done', 'Pump saved', 11, 12, 'Pump ({{pumpOptionItem.name}}) saved!\nProceed to Next of Kin?', ['Continue to Next of Kin', 'Return to main menu']);
  b.submit(
    'tdh-pump', 'Save pump choice', 10, 12, '/api/v1/ussd/tdh/select-pump',
    `{"leadId":"${LEAD_ID}","calculationId":{{tdh.calculationId:number}},"option":{{pumpOption:number}}}`,
    'tdh-done',
    'A pump has already been selected for this lead.',
    'Pump selection could not be saved.',
    { omitEncryptedHeader: true },
  );
  b.link('tdh-water', 'opt:o1', 'tdh-is-borehole');
  for (const o of ['o2', 'o3', 'o4', 'o5', 'o6']) b.link('tdh-water', `opt:${o}`, 'tdh-is-borehole');
  b.link('tdh-is-borehole', 'true', 'tdh-depth');
  b.link('tdh-is-borehole', 'false', 'tdh-is-well');
  b.link('tdh-is-well', 'true', 'tdh-depth');
  b.link('tdh-is-well', 'false', 'tdh-distance');
  b.next('tdh-depth', 'tdh-distance');
  b.next('tdh-distance', 'tdh-slope');
  for (let i = 1; i <= 6; i++) b.link('tdh-slope', `opt:o${i}`, 'tdh-tank');
  b.link('tdh-tank', 'opt:o1', 'tdh-is-tank');
  b.link('tdh-tank', 'opt:o2', 'tdh-is-tank');
  b.link('tdh-is-tank', 'true', 'tdh-tank-height');
  b.link('tdh-is-tank', 'false', 'tdh-farm');
  b.next('tdh-tank-height', 'tdh-farm');
  b.next('tdh-farm', 'tdh-calc');
  b.link('tdh-calc', 'success', 'tdh-pump');
  b.link('tdh-calc', 'systemDown', 'tdh-down');
  b.link('tdh-calc', 'error', 'tdh-has-error');
  b.link('tdh-has-error', 'true', 'tdh-calc-reason');
  b.link('tdh-has-error', 'false', 'tdh-calc-err');
  b.link('tdh-pump', 'next', 'tdh-pump-submit');
  b.link('tdh-pump', 'empty', 'tdh-no-pumps');
  b.link('tdh-pump', 'opt:home', 'main');
  b.link('tdh-no-pumps', 'opt:o1', 'nok-first');
  b.link('tdh-no-pumps', 'opt:o2', 'main');
  b.link('tdh-done', 'opt:o1', 'nok-first');
  b.link('tdh-done', 'opt:o2', 'main');

  // ---------- Next of kin ----------
  b.input('nok-first', 'First name', 0, 16, "Enter Next of Kin's First Name:", 'nokFirstName', 'name');
  b.input('nok-last', 'Last name', 1, 16, "Enter Next of Kin's Last Name:", 'nokLastName', 'name');
  b.input('nok-id', 'ID number', 2, 16, "Enter Next of Kin's ID Number:", 'nokIdNumber', 'idNumber');
  b.cond('nok-id-same', 'Same as customer?', 3, 16, 'nokIdNumber', '{{idNumber}}');
  b.input('nok-id-again', 'ID must differ', 3, 17, "Next of Kin ID cannot be the same as customer's ID. Enter another ID Number:", 'nokIdNumber', 'idNumber');
  b.input('nok-phone', 'Phone', 4, 16, "Enter Next of Kin's Phone Number (07/01):", 'nokPhone', 'phone');
  b.cond('nok-phone-same', 'Same as customer?', 5, 16, 'nokPhone', '{{clientPhone}}');
  b.input('nok-phone-again', 'Phone must differ', 5, 17, "Next of Kin phone cannot be the same as customer's phone. Enter another phone number:", 'nokPhone', 'phone');
  b.menu('nok-gender', 'Gender', 6, 16, "Select Next of Kin's Gender:", ['Male', 'Female'], 'nokGender');
  b.input('nok-dob', 'Date of birth', 7, 16, "Enter Next of Kin's Date of Birth (YYYY-MM-DD):", 'nokDob', 'dateOfBirth', { minAge: 18 });
  b.menu('nok-rel', 'Relationship', 8, 16, 'Select Relationship:', ['Sibling', 'Parent', 'Spouse', 'Friend', 'Other'], 'nokRelationship');
  b.add('nok-confirm', 'confirm', 'Confirm next of kin', 9, 16, {
    message: 'Confirm Next of Kin:\nName: {{nokFirstName}} {{nokLastName}}\nID: {{nokIdNumber}}\nPhone: {{nokPhone}}\nGender: {{nokGender}}\nDOB: {{nokDob}}\nRelation: {{nokRelationship}}',
  });
  b.menu('nok-done', 'Next of kin saved', 11, 16, 'Next of kin successfully created.', ['Proceed to CDS 1', 'Return to main menu']);
  b.submit(
    'nok', 'Save next of kin', 10, 16, '/api/v1/ussd/next-of-kin-details',
    `{"leadId":"${LEAD_ID}","firstName":"{{nokFirstName}}","lastName":"{{nokLastName}}","phoneNumber":"{{nokPhone}}","gender":"{{nokGender:upper}}","idNumber":"{{nokIdNumber}}","relationship":"{{nokRelationship}}","dateOfBirth":"{{nokDob}}"}`,
    'nok-done',
    'Next of Kin details for this lead already exist in our system.',
    'Next of Kin details could not be saved.',
  );
  b.next('nok-first', 'nok-last');
  b.next('nok-last', 'nok-id');
  b.next('nok-id', 'nok-id-same');
  b.link('nok-id-same', 'true', 'nok-id-again');
  b.link('nok-id-same', 'false', 'nok-phone');
  b.next('nok-id-again', 'nok-id-same');
  b.next('nok-phone', 'nok-phone-same');
  b.link('nok-phone-same', 'true', 'nok-phone-again');
  b.link('nok-phone-same', 'false', 'nok-gender');
  b.next('nok-phone-again', 'nok-phone-same');
  b.link('nok-gender', 'opt:o1', 'nok-dob');
  b.link('nok-gender', 'opt:o2', 'nok-dob');
  b.next('nok-dob', 'nok-rel');
  for (let i = 1; i <= 5; i++) b.link('nok-rel', `opt:o${i}`, 'nok-confirm');
  b.link('nok-confirm', 'confirm', 'nok-submit');
  b.link('nok-confirm', 'cancel', 'main');
  b.link('nok-done', 'opt:o1', 'cds-phone');
  b.link('nok-done', 'opt:o2', 'main');

  // ---------- CDS1 survey ----------
  b.menu('cds-phone', 'Phone duration', 0, 19, 'How long has the customer had the same phone No.', [
    'Less than a year', '1 year', '2 years', '3 years', '4 years', '5 years', '6 years', '7 years', '8 years', '9 years', '10 years',
  ], 'phoneDuration');
  b.menu('cds-farmer', 'Farming experience', 1, 19, 'How long has the lead been a farmer?', ['0-1 year', '1-2', '2-5', 'More than 5 years'], 'farmerPeriod');
  b.input('cds-deposit', 'Deposit date', 2, 19, 'When is the lead ready to make the deposit (YYYY-MM-DD):', 'depositDate', 'dateFuture');
  b.menu('cds-land', 'Owns land?', 3, 19, 'Does the lead own the land for product installation', ['Yes', 'No'], 'ownsLand');
  b.input('cds-household', 'Household size', 4, 19, "Number of Members in the lead's household:", 'householdMembers', 'integer', { min: 1, max: 50 });
  b.add('cds-confirm', 'confirm', 'Confirm CDS1', 5, 19, {
    message: 'Confirm CDS1 Details:\nPhone Duration: {{phoneDuration}}\nFarmer Period: {{farmerPeriod}}\nDeposit Date: {{depositDate}}\nOwns Land: {{ownsLand}}\nHousehold Size: {{householdMembers}}',
  });
  b.menu('cds-done', 'CDS1 saved', 7, 19, 'CDS1 created successfully.', ['Continue to Conversion', 'Return to main menu']);
  const answer = (tkey: string, value: string) => `{"tkey":"${tkey}","value":"${value}","columnName":null,"tableName":null}`;
  b.submit(
    'cds', 'Save CDS1', 6, 19, '/api/v1/ussd/cds1/submissions',
    `{"formId":30,"leadId":"${LEAD_ID}","formVersion":150,"submittedAt":"{{now}}","submittedBy":"{{agentId}}","answers":[${[
      answer('how_long_have_you_had_the_same_phone_no', '{{phoneDuration}}'),
      answer('how_long_have_you_been_a_farmer', '{{farmerPeriod}}'),
      answer('ready_to_make_the_deposit_on', '{{depositDate}}'),
      answer('own_the_land_for_product_installation', '{{ownsLand}}'),
      answer('number_of_household_members', '{{householdMembers}}'),
    ].join(',')}]}`,
    'cds-done',
    'CDS1 details for this lead already exist in our system.',
    'CDS1 details could not be saved.',
  );
  for (let i = 1; i <= 11; i++) b.link('cds-phone', `opt:o${i}`, 'cds-farmer');
  for (let i = 1; i <= 4; i++) b.link('cds-farmer', `opt:o${i}`, 'cds-deposit');
  b.next('cds-deposit', 'cds-land');
  b.link('cds-land', 'opt:o1', 'cds-household');
  b.link('cds-land', 'opt:o2', 'cds-household');
  b.next('cds-household', 'cds-confirm');
  b.link('cds-confirm', 'confirm', 'cds-submit');
  b.link('cds-confirm', 'cancel', 'main');
  b.link('cds-done', 'opt:o1', 'conv-pay');
  b.link('cds-done', 'opt:o2', 'main');

  // ---------- Conversion ----------
  b.menu('conv-pay', 'Payment method', 0, 22, 'Select payment method:', ['PAYG', 'CASH'], 'paymentMethod');
  b.api('conv-products', 'Get products', 1, 22, 'GET', '/api/v1/ussd/products?paymentType={{paymentMethod}}&companyRegionId=1', ['success', 'error'], {
    saveAs: 'products',
    mockResponse: '[{"id":11,"product":"SunPump 600 Kit"},{"id":12,"product":"SunPump 900 Kit"}]',
  });
  b.end('conv-products-err', 'No products', 1, 23, 'Unable to retrieve products for this payment method. Please try again later.');
  b.listMenu('conv-product', 'Product', 2, 22, 'Select the product:', { listVar: 'products', labelField: 'product', valueField: 'id' }, 'productId');
  b.api('conv-plans', 'Get pay plans', 3, 22, 'GET', '/api/v1/ussd/payplans?paymentType={{paymentMethod}}&productId={{productId}}&companyRegionId=1', ['success', 'error'], {
    saveAs: 'payplans',
    mockResponse: '[{"id":21,"name":"6 months"},{"id":22,"name":"12 months"}]',
  });
  b.end('conv-plans-err', 'No pay plans', 3, 23, 'Unable to retrieve payplans for this product. Please try again later.');
  b.listMenu('conv-plan', 'Pay plan', 4, 22, 'Enter payplan:', { listVar: 'payplans', labelField: 'name', valueField: 'id' }, 'payPlanId');
  b.input('conv-qty', 'Quantity', 5, 22, 'Enter quantity:', 'quantity', 'integer', { min: 1, max: 100 });
  b.add('conv-confirm', 'confirm', 'Confirm conversion', 6, 22, {
    message: 'Confirm Conversion Details:\nPayment: {{paymentMethod}}\nProduct: {{productIdLabel}}\nPayplan: {{payPlanIdLabel}}\nQuantity: {{quantity}}',
  });
  b.end('conv-done', 'Converted', 8, 22, 'Conversion was successful. Thank you.');
  b.submit(
    'conv', 'Convert lead', 7, 22, '/api/v1/ussd/convert',
    `{"leadId":"${LEAD_ID}","productId":"{{productId}}","productQty":"{{quantity}}","paymentMethod":"{{paymentMethod}}","payPlanId":"{{payPlanId}}","createdById":"{{agentId}}","vatValue":"0","externalIdSource":"USSD","externalId":"USSD"}`,
    'conv-done',
    'This lead has already been converted.',
    'Conversion could not be completed.',
  );
  b.link('conv-pay', 'opt:o1', 'conv-products');
  b.link('conv-pay', 'opt:o2', 'conv-products');
  b.link('conv-products', 'success', 'conv-product');
  b.link('conv-products', 'error', 'conv-products-err');
  b.link('conv-product', 'next', 'conv-plans');
  b.link('conv-product', 'empty', 'conv-products-err');
  b.link('conv-plans', 'success', 'conv-plan');
  b.link('conv-plans', 'error', 'conv-plans-err');
  b.link('conv-plan', 'next', 'conv-qty');
  b.link('conv-plan', 'empty', 'conv-plans-err');
  b.next('conv-qty', 'conv-confirm');
  b.link('conv-confirm', 'confirm', 'conv-submit');
  b.link('conv-confirm', 'cancel', 'main');

  return { nodes: b.nodes, edges: b.edges };
}

export interface TemplateInfo {
  key: string;
  name: string;
  description: string;
  notes: string[];
}

export const TEMPLATES: TemplateInfo[] = [
  {
    key: EXISTING_JOURNEY_KEY,
    name: 'Existing USSD journey',
    description:
      'What index.js does today: registration, KYC, TDH, next of kin, CDS1 and conversion, plus the client status check.',
    notes: TEMPLATE_NOTES,
  },
];

export function getTemplateGraph(key: string): FlowGraph | null {
  return key === EXISTING_JOURNEY_KEY ? buildExistingJourney() : null;
}
