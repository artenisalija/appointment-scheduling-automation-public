const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const outDir = path.resolve(__dirname, '..');

const postgresCredential = {
  postgres: {
    id: 'POSTGRES_CREDENTIAL_ID',
    name: 'Postgres',
  },
};

const gmailCredential = {
  gmailOAuth2: {
    id: 'GMAIL_CREDENTIAL_ID',
    name: 'Gmail',
  },
};

const groqCredential = {
  httpHeaderAuth: {
    id: 'GROQ_HEADER_AUTH_CREDENTIAL_ID',
    name: 'Groq API',
  },
};

function workflowNode(name, type, typeVersion, position, parameters, credentials, extra = {}) {
  return {
    id: randomUUID(),
    name,
    type,
    position,
    parameters,
    typeVersion,
    ...(credentials ? { credentials } : {}),
    ...extra,
  };
}

function connect(connections, from, to, outputIndex = 0) {
  if (!connections[from]) connections[from] = { main: [] };
  while (connections[from].main.length <= outputIndex) connections[from].main.push([]);
  connections[from].main[outputIndex].push({ node: to, type: 'main', index: 0 });
}

function webhookParameters(pathName, httpMethod = 'POST') {
  return {
    path: pathName,
    httpMethod,
    responseMode: 'onReceived',
    options: {},
  };
}

function scheduleParameters(interval) {
  return {
    rule: {
      interval: [interval],
    },
  };
}

function postgresParameters(query, queryReplacement) {
  return {
    operation: 'executeQuery',
    query,
    options: queryReplacement ? { queryReplacement } : {},
  };
}

function groqHttpParameters() {
  return {
    method: 'POST',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendHeaders: true,
    headerParameters: {
      parameters: [
        {
          name: 'Content-Type',
          value: 'application/json',
        },
      ],
    },
    sendBody: true,
    contentType: 'json',
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify($json.groqRequest) }}',
    options: {},
  };
}

function gmailParameters(toExpression, subjectExpression, messageExpression) {
  return {
    sendTo: toExpression,
    subject: subjectExpression,
    message: messageExpression,
    emailType: 'html',
    options: {
      appendAttribution: false,
    },
  };
}

function ifEmailExistsParameters() {
  return {
    conditions: {
      options: {
        caseSensitive: true,
        leftValue: '',
        typeValidation: 'strict',
        version: 2,
      },
      conditions: [
        {
          id: randomUUID(),
          leftValue: '={{ $json.email }}',
          rightValue: '',
          operator: {
            type: 'string',
            operation: 'exists',
            singleValue: true,
          },
        },
      ],
      combinator: 'and',
    },
    options: {},
  };
}

const normalizeTallyBookingCode = String.raw`const env = (typeof $env !== 'undefined') ? $env : ((typeof process !== 'undefined' && process.env) ? process.env : {});

const clientConfig = {
  businessName: env.CLIENT_BUSINESS_NAME || 'Your Business',
  timezone: env.CLIENT_TIMEZONE || 'Europe/Tirane',
  defaultServiceType: env.CLIENT_DEFAULT_SERVICE_TYPE || 'appointment',
  tallyFieldMap: {
    name: env.TALLY_FIELD_NAME || 'name',
    email: env.TALLY_FIELD_EMAIL || 'email',
    phone: env.TALLY_FIELD_PHONE || 'phone',
    datetime: env.TALLY_FIELD_DATETIME || 'datetime',
    serviceType: env.TALLY_FIELD_SERVICE_TYPE || 'service_type',
  },
};

// This Code node normalizes Tally's webhook payload into the appointment contract and prepares parameterized Postgres values.
function normalizeKey(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function unwrapValue(value) {
  if (Array.isArray(value)) return value.map(unwrapValue).filter(Boolean).join(', ');
  if (value && typeof value === 'object') {
    return value.value ?? value.label ?? value.text ?? value.email ?? value.phone_number ?? value.name ?? JSON.stringify(value);
  }
  return value;
}

function collectFieldArrays(payload) {
  const arrays = [
    payload?.fields,
    payload?.answers,
    payload?.data?.fields,
    payload?.data?.answers,
    payload?.body?.fields,
    payload?.body?.answers,
    payload?.body?.data?.fields,
    payload?.body?.data?.answers,
    payload?.form_response?.answers,
    payload?.body?.form_response?.answers,
  ];
  return arrays.filter(Array.isArray).flat();
}

function findMappedValue(payload, mappedName) {
  const targets = new Set([mappedName, normalizeKey(mappedName)]);
  const roots = [
    payload,
    payload?.body,
    payload?.data,
    payload?.body?.data,
    payload?.form_response,
    payload?.body?.form_response,
  ].filter(Boolean);

  for (const root of roots) {
    for (const [key, value] of Object.entries(root)) {
      if (targets.has(key) || targets.has(normalizeKey(key))) return unwrapValue(value);
    }
  }

  for (const field of collectFieldArrays(payload)) {
    const identifiers = [
      field.key,
      field.id,
      field.ref,
      field.name,
      field.label,
      field.title,
      field.field?.key,
      field.field?.id,
      field.field?.ref,
      field.field?.label,
      field.field?.title,
    ].map(normalizeKey);

    if (identifiers.some((identifier) => targets.has(identifier))) {
      return unwrapValue(field.value ?? field.answer ?? field.text ?? field.email ?? field.phone_number ?? field.choice ?? field.choices);
    }
  }

  return undefined;
}

function requireValue(payload, mappedName, label) {
  const value = findMappedValue(payload, mappedName);
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new Error('Missing required booking field: ' + label);
  }
  return String(value).trim();
}

return $input.all().map((item) => {
  const payload = item.json;
  const name = requireValue(payload, clientConfig.tallyFieldMap.name, 'name');
  const email = requireValue(payload, clientConfig.tallyFieldMap.email, 'email').toLowerCase();
  const rawDatetime = requireValue(payload, clientConfig.tallyFieldMap.datetime, 'datetime');
  const parsedDatetime = new Date(rawDatetime);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Invalid email address: ' + email);
  if (Number.isNaN(parsedDatetime.getTime())) throw new Error('Invalid appointment datetime: ' + rawDatetime);

  const phone = String(findMappedValue(payload, clientConfig.tallyFieldMap.phone) ?? '').trim();
  const serviceType = String(findMappedValue(payload, clientConfig.tallyFieldMap.serviceType) ?? clientConfig.defaultServiceType).trim();
  const datetime = parsedDatetime.toISOString();

  return {
    json: {
      name,
      email,
      phone,
      service_type: serviceType,
      datetime,
      status: 'pending',
      reminder_24h_sent: false,
      reminder_2h_sent: false,
      review_sent: false,
      followup_count: 0,
      pgParams: [name, email, phone, serviceType, datetime],
      clientConfig,
    },
  };
});`;

function buildGroqRequestCode(kind, comment, extraConfig = '{}', appointmentSource = 'item.json') {
  return String.raw`const env = (typeof $env !== 'undefined') ? $env : ((typeof process !== 'undefined' && process.env) ? process.env : {});

const clientConfig = {
  businessName: env.CLIENT_BUSINESS_NAME || 'Your Business',
  timezone: env.CLIENT_TIMEZONE || 'Europe/Tirane',
  location: env.CLIENT_LOCATION || 'Your appointment location',
  supportEmail: env.CLIENT_SUPPORT_EMAIL || 'support@example.com',
  tone: env.CLIENT_EMAIL_TONE || 'warm, concise, professional',
  cancellationWebhookUrl: env.CANCEL_WEBHOOK_PUBLIC_URL || 'https://n8n.example.com/webhook/appointments/cancel',
  confirmationWebhookUrl: env.CONFIRM_WEBHOOK_PUBLIC_URL || 'https://n8n.example.com/webhook/appointments/confirm',
  rescheduleUrl: env.RESCHEDULE_URL || 'https://example.com/reschedule',
  googleMapsReviewUrl: env.GOOGLE_MAPS_REVIEW_URL || 'https://maps.google.com/?q=your-business',
  waitlistClaimUrl: env.WAITLIST_CLAIM_URL || 'https://example.com/claim-slot',
  serviceInstructionsJson: env.SERVICE_INSTRUCTIONS_JSON || '{}',
  extra: ${extraConfig},
};

// ${comment}
function safeJsonParse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function makeGroqRequest(messageType, appointment, waitlistCandidate) {
  const appointmentId = appointment.id;
  const links = {
    confirm: clientConfig.confirmationWebhookUrl + '?appointment_id=' + encodeURIComponent(appointmentId),
    cancel: clientConfig.cancellationWebhookUrl + '?appointment_id=' + encodeURIComponent(appointmentId),
    reschedule: clientConfig.rescheduleUrl,
    review: clientConfig.googleMapsReviewUrl,
    waitlistClaim: waitlistCandidate?.id
      ? clientConfig.waitlistClaimUrl + '?waitlist_id=' + encodeURIComponent(waitlistCandidate.id) + '&appointment_id=' + encodeURIComponent(appointmentId)
      : clientConfig.waitlistClaimUrl,
  };

  return {
    model: 'llama-3.3-70b-versatile',
    temperature: 0.3,
    max_tokens: 500,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content: [
          'You generate transactional appointment emails.',
          'Return JSON only with exactly these keys: subject, html_body, text_body.',
          'Do not wrap the JSON in markdown fences.',
          'Do not invent policies, prices, addresses, or medical/legal advice.',
          'Use the supplied business configuration and appointment data only.',
        ].join(' '),
      },
      {
        role: 'user',
        content: JSON.stringify({
          message_type: messageType,
          business: {
            name: clientConfig.businessName,
            timezone: clientConfig.timezone,
            location: clientConfig.location,
            support_email: clientConfig.supportEmail,
            tone: clientConfig.tone,
            service_instructions: safeJsonParse(clientConfig.serviceInstructionsJson, {}),
          },
          appointment,
          waitlist_candidate: waitlistCandidate || null,
          links,
          output_contract: {
            subject: 'short email subject',
            html_body: 'complete HTML email body',
            text_body: 'plain text fallback',
          },
        }),
      },
    ],
  };
}

return $input.all().map((item, index) => {
  const appointment = ${appointmentSource};
  const waitlistCandidate = item.json.waitlistCandidate || null;
  return {
    json: {
      ...item.json,
      groqMessageType: '${kind}',
      groqRequest: makeGroqRequest('${kind}', appointment, waitlistCandidate),
    },
    pairedItem: { item: index },
  };
});`;
}

function parseGroqResponseCode(sourceNodeName, comment) {
  return String.raw`const env = (typeof $env !== 'undefined') ? $env : ((typeof process !== 'undefined' && process.env) ? process.env : {});

const clientConfig = {
  parserName: env.CLIENT_EMAIL_JSON_PARSER_NAME || 'groq-email-json-parser',
};

// ${comment}
function stripMarkdownFences(value) {
  const fence = String.fromCharCode(96).repeat(3);
  return String(value ?? '')
    .trim()
    .replace(new RegExp('^' + fence + '(?:json)?\\s*', 'i'), '')
    .replace(new RegExp('\\s*' + fence + '$', 'i'), '')
    .trim();
}

const sourceItems = $('${sourceNodeName}').all();

return $input.all().map((item, index) => {
  const base = sourceItems[index]?.json || {};
  const rawContent =
    item.json?.choices?.[0]?.message?.content ??
    item.json?.body?.choices?.[0]?.message?.content ??
    item.json?.data?.choices?.[0]?.message?.content;

  if (!rawContent) {
    throw new Error('Groq response missing choices[0].message.content');
  }

  let parsed;
  const cleaned = stripMarkdownFences(rawContent);
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    throw new Error('Groq JSON parse failed: ' + error.message + '. Cleaned response preview: ' + cleaned.slice(0, 500));
  }

  for (const field of ['subject', 'html_body', 'text_body']) {
    if (!parsed[field] || typeof parsed[field] !== 'string') {
      throw new Error('Groq JSON missing required string field: ' + field);
    }
  }

  return {
    json: {
      ...base,
      email_subject: parsed.subject,
      email_html: parsed.html_body,
      email_text: parsed.text_body,
      groqParsedBy: clientConfig.parserName,
    },
    pairedItem: { item: index },
  };
});`;
}

const normalizeCancellationCode = String.raw`const env = (typeof $env !== 'undefined') ? $env : ((typeof process !== 'undefined' && process.env) ? process.env : {});

const clientConfig = {
  acceptedIdFields: (env.CANCEL_APPOINTMENT_ID_FIELDS || 'appointment_id,id').split(',').map((value) => value.trim()),
};

// This Code node extracts the appointment id from cancellation webhook query/body data and prepares a parameterized update.
function pickAppointmentId(payload) {
  const roots = [payload?.query, payload?.body, payload?.params, payload].filter(Boolean);
  for (const root of roots) {
    for (const key of clientConfig.acceptedIdFields) {
      if (root[key]) return String(root[key]).trim();
    }
  }
  return '';
}

return $input.all().map((item, index) => {
  const appointmentId = pickAppointmentId(item.json);
  if (!appointmentId) throw new Error('Cancellation request missing appointment_id');
  return {
    json: {
      appointment_id: appointmentId,
      pgParams: [appointmentId],
      clientConfig,
    },
    pairedItem: { item: index },
  };
});`;

const prepareReviewScanCode = String.raw`const env = (typeof $env !== 'undefined') ? $env : ((typeof process !== 'undefined' && process.env) ? process.env : {});

const clientConfig = {
  appointmentDurationMinutes: Number(env.APPOINTMENT_DURATION_MINUTES || 60),
  reviewDelayMinutes: Number(env.REVIEW_DELAY_MINUTES || 120),
};

// This Code node converts client timing config into a review cutoff timestamp used as a Postgres query parameter.
const cutoffMs = Date.now() - ((clientConfig.appointmentDurationMinutes + clientConfig.reviewDelayMinutes) * 60 * 1000);
const reviewCutoffIso = new Date(cutoffMs).toISOString();

return [
  {
    json: {
      reviewCutoffIso,
      pgParams: [reviewCutoffIso],
      clientConfig,
    },
  },
];`;

const prepareWaitlistOfferCode = String.raw`const env = (typeof $env !== 'undefined') ? $env : ((typeof process !== 'undefined' && process.env) ? process.env : {});

const clientConfig = {
  waitlistClaimUrl: env.WAITLIST_CLAIM_URL || 'https://example.com/claim-slot',
};

// This Code node combines the cancelled appointment with the first waitlist candidate before asking Groq to write the offer email.
const cancelledAppointment = $('Cancel Appointment in Postgres').first().json;

return $input.all().map((item, index) => {
  return {
    json: {
      ...cancelledAppointment,
      waitlistCandidate: item.json,
      clientConfig,
    },
    pairedItem: { item: index },
  };
});`;

const buildErrorNotificationCode = String.raw`const env = (typeof $env !== 'undefined') ? $env : ((typeof process !== 'undefined' && process.env) ? process.env : {});

const clientConfig = {
  gotifyBaseUrl: (env.GOTIFY_BASE_URL || 'http://localhost:PORT').replace(/\/$/, ''),
  gotifyAppToken: env.GOTIFY_APP_TOKEN || '',
  priority: Number(env.GOTIFY_PRIORITY || 8),
  n8nPublicUrl: env.N8N_PUBLIC_URL || '',
};

// This Code node formats n8n Error Trigger payloads into Gotify's REST message shape.
if (!clientConfig.gotifyAppToken) {
  throw new Error('GOTIFY_APP_TOKEN is required for Gotify error notifications');
}

return $input.all().map((item, index) => {
  const error = item.json.error || {};
  const workflow = item.json.workflow || {};
  const execution = item.json.execution || {};

  const message = [
    'Workflow: ' + (workflow.name || workflow.id || 'unknown'),
    'Execution: ' + (execution.id || 'unknown'),
    'Node: ' + (error.node?.name || error.nodeName || 'unknown'),
    'Error: ' + (error.message || 'unknown error'),
    clientConfig.n8nPublicUrl && execution.id ? 'Open: ' + clientConfig.n8nPublicUrl.replace(/\/$/, '') + '/execution/' + execution.id : '',
  ].filter(Boolean).join('\n');

  return {
    json: {
      gotifyUrl: clientConfig.gotifyBaseUrl,
      gotifyToken: clientConfig.gotifyAppToken,
      gotifyPayload: {
        title: 'n8n workflow failed: ' + (workflow.name || 'unknown workflow'),
        message,
        priority: clientConfig.priority,
      },
    },
    pairedItem: { item: index },
  };
});`;

const mainNodes = [];
const mainConnections = {};

function addMain(node) {
  mainNodes.push(node);
}

addMain(workflowNode('Tally Booking Webhook', 'n8n-nodes-base.webhook', 2.1, [-980, -520], webhookParameters('appointments/tally-booking')));
addMain(workflowNode('Normalize Tally Booking Payload', 'n8n-nodes-base.code', 2, [-720, -520], { jsCode: normalizeTallyBookingCode }));
addMain(workflowNode('Insert Appointment in Postgres', 'n8n-nodes-base.postgres', 2.6, [-460, -520], postgresParameters(
  `INSERT INTO appointments (
  name,
  email,
  phone,
  service_type,
  datetime,
  status,
  reminder_24h_sent,
  reminder_2h_sent,
  review_sent,
  followup_count,
  created_at
) VALUES (
  $1,
  $2,
  $3,
  $4,
  $5::timestamptz,
  'pending',
  false,
  false,
  false,
  0,
  NOW()
)
RETURNING
  id,
  name,
  email,
  phone,
  service_type,
  datetime,
  status,
  reminder_24h_sent,
  reminder_2h_sent,
  review_sent,
  followup_count,
  created_at;`,
  '={{ $json.pgParams }}'
), postgresCredential));
addMain(workflowNode('Build Confirmation Groq Request', 'n8n-nodes-base.code', 2, [-200, -520], {
  jsCode: buildGroqRequestCode('booking_confirmation', 'This Code node builds the Groq request for a personalized booking confirmation email.'),
}));
addMain(workflowNode('Groq Generate Confirmation Email', 'n8n-nodes-base.httpRequest', 4.2, [60, -520], groqHttpParameters(), groqCredential));
addMain(workflowNode('Parse Confirmation Email JSON', 'n8n-nodes-base.code', 2, [320, -520], {
  jsCode: parseGroqResponseCode('Build Confirmation Groq Request', 'This Code node parses Groq confirmation email JSON, strips markdown fences, and preserves the appointment data.'),
}));
addMain(workflowNode('Send Confirmation Email via Gmail', 'n8n-nodes-base.gmail', 2.1, [580, -520], gmailParameters(
  '={{ $json.email }}',
  '={{ $json.email_subject }}',
  '={{ $json.email_html }}'
), gmailCredential));

connect(mainConnections, 'Tally Booking Webhook', 'Normalize Tally Booking Payload');
connect(mainConnections, 'Normalize Tally Booking Payload', 'Insert Appointment in Postgres');
connect(mainConnections, 'Insert Appointment in Postgres', 'Build Confirmation Groq Request');
connect(mainConnections, 'Build Confirmation Groq Request', 'Groq Generate Confirmation Email');
connect(mainConnections, 'Groq Generate Confirmation Email', 'Parse Confirmation Email JSON');
connect(mainConnections, 'Parse Confirmation Email JSON', 'Send Confirmation Email via Gmail');

addMain(workflowNode('Hourly 24h Reminder Trigger', 'n8n-nodes-base.scheduleTrigger', 1.2, [-980, -180], scheduleParameters({ field: 'hours', hoursInterval: 1, triggerAtMinute: 0 })));
addMain(workflowNode('Select Appointments Needing 24h Reminder', 'n8n-nodes-base.postgres', 2.6, [-720, -180], postgresParameters(
  `SELECT
  id,
  name,
  email,
  phone,
  service_type,
  datetime,
  status,
  reminder_24h_sent,
  reminder_2h_sent,
  review_sent,
  followup_count,
  created_at
FROM appointments
WHERE status IN ('pending', 'confirmed')
  AND reminder_24h_sent = false
  AND datetime >= NOW()
  AND datetime <= NOW() + INTERVAL '24 hours'
ORDER BY datetime ASC;`
), postgresCredential));
addMain(workflowNode('Build 24h Reminder Groq Request', 'n8n-nodes-base.code', 2, [-460, -180], {
  jsCode: buildGroqRequestCode('24h_reminder', 'This Code node builds the Groq request for the 24-hour reminder email using client timing/link config.'),
}));
addMain(workflowNode('Groq Generate 24h Reminder Email', 'n8n-nodes-base.httpRequest', 4.2, [-200, -180], groqHttpParameters(), groqCredential));
addMain(workflowNode('Parse 24h Reminder Email JSON', 'n8n-nodes-base.code', 2, [60, -180], {
  jsCode: parseGroqResponseCode('Build 24h Reminder Groq Request', 'This Code node parses Groq 24-hour reminder JSON, strips markdown fences, and preserves the appointment data.'),
}));
addMain(workflowNode('Send 24h Reminder via Gmail', 'n8n-nodes-base.gmail', 2.1, [320, -180], gmailParameters(
  '={{ $json.email }}',
  '={{ $json.email_subject }}',
  '={{ $json.email_html }}'
), gmailCredential));
addMain(workflowNode('Mark 24h Reminder Sent in Postgres', 'n8n-nodes-base.postgres', 2.6, [580, -180], postgresParameters(
  `UPDATE appointments
SET reminder_24h_sent = true
WHERE id = $1::uuid
RETURNING id, reminder_24h_sent;`,
  "={{ [$('Parse 24h Reminder Email JSON').item.json.id] }}"
), postgresCredential));

connect(mainConnections, 'Hourly 24h Reminder Trigger', 'Select Appointments Needing 24h Reminder');
connect(mainConnections, 'Select Appointments Needing 24h Reminder', 'Build 24h Reminder Groq Request');
connect(mainConnections, 'Build 24h Reminder Groq Request', 'Groq Generate 24h Reminder Email');
connect(mainConnections, 'Groq Generate 24h Reminder Email', 'Parse 24h Reminder Email JSON');
connect(mainConnections, 'Parse 24h Reminder Email JSON', 'Send 24h Reminder via Gmail');
connect(mainConnections, 'Send 24h Reminder via Gmail', 'Mark 24h Reminder Sent in Postgres');

addMain(workflowNode('Every 30m 2h Reminder Trigger', 'n8n-nodes-base.scheduleTrigger', 1.2, [-980, 160], scheduleParameters({ field: 'minutes', minutesInterval: 30 })));
addMain(workflowNode('Select Appointments Needing 2h Reminder', 'n8n-nodes-base.postgres', 2.6, [-720, 160], postgresParameters(
  `SELECT
  id,
  name,
  email,
  phone,
  service_type,
  datetime,
  status,
  reminder_24h_sent,
  reminder_2h_sent,
  review_sent,
  followup_count,
  created_at
FROM appointments
WHERE status IN ('pending', 'confirmed')
  AND reminder_2h_sent = false
  AND datetime >= NOW()
  AND datetime <= NOW() + INTERVAL '2 hours'
ORDER BY datetime ASC;`
), postgresCredential));
addMain(workflowNode('Build 2h Reminder Groq Request', 'n8n-nodes-base.code', 2, [-460, 160], {
  jsCode: buildGroqRequestCode('2h_reminder', 'This Code node builds the Groq request for the 2-hour final reminder email.'),
}));
addMain(workflowNode('Groq Generate 2h Reminder Email', 'n8n-nodes-base.httpRequest', 4.2, [-200, 160], groqHttpParameters(), groqCredential));
addMain(workflowNode('Parse 2h Reminder Email JSON', 'n8n-nodes-base.code', 2, [60, 160], {
  jsCode: parseGroqResponseCode('Build 2h Reminder Groq Request', 'This Code node parses Groq 2-hour reminder JSON, strips markdown fences, and preserves the appointment data.'),
}));
addMain(workflowNode('Send 2h Reminder via Gmail', 'n8n-nodes-base.gmail', 2.1, [320, 160], gmailParameters(
  '={{ $json.email }}',
  '={{ $json.email_subject }}',
  '={{ $json.email_html }}'
), gmailCredential));
addMain(workflowNode('Mark 2h Reminder Sent in Postgres', 'n8n-nodes-base.postgres', 2.6, [580, 160], postgresParameters(
  `UPDATE appointments
SET reminder_2h_sent = true
WHERE id = $1::uuid
RETURNING id, reminder_2h_sent;`,
  "={{ [$('Parse 2h Reminder Email JSON').item.json.id] }}"
), postgresCredential));

connect(mainConnections, 'Every 30m 2h Reminder Trigger', 'Select Appointments Needing 2h Reminder');
connect(mainConnections, 'Select Appointments Needing 2h Reminder', 'Build 2h Reminder Groq Request');
connect(mainConnections, 'Build 2h Reminder Groq Request', 'Groq Generate 2h Reminder Email');
connect(mainConnections, 'Groq Generate 2h Reminder Email', 'Parse 2h Reminder Email JSON');
connect(mainConnections, 'Parse 2h Reminder Email JSON', 'Send 2h Reminder via Gmail');
connect(mainConnections, 'Send 2h Reminder via Gmail', 'Mark 2h Reminder Sent in Postgres');

addMain(workflowNode('Cancellation Webhook Listener', 'n8n-nodes-base.webhook', 2.1, [-980, 500], webhookParameters('appointments/cancel', 'GET')));
addMain(workflowNode('Normalize Cancellation Request', 'n8n-nodes-base.code', 2, [-720, 500], { jsCode: normalizeCancellationCode }));
addMain(workflowNode('Cancel Appointment in Postgres', 'n8n-nodes-base.postgres', 2.6, [-460, 500], postgresParameters(
  `UPDATE appointments
SET status = 'cancelled'
WHERE id = $1::uuid
  AND status <> 'cancelled'
RETURNING
  id,
  name,
  email,
  phone,
  service_type,
  datetime,
  status,
  reminder_24h_sent,
  reminder_2h_sent,
  review_sent,
  followup_count,
  created_at;`,
  '={{ $json.pgParams }}'
), postgresCredential));
addMain(workflowNode('Select Next Waitlist Candidate', 'n8n-nodes-base.postgres', 2.6, [-200, 500], postgresParameters(
  `SELECT
  id,
  name,
  email,
  phone,
  service_type,
  preferred_datetime,
  status,
  created_at
FROM waitlist
WHERE status = 'waiting'
  AND service_type = $1
  AND preferred_datetime = $2::timestamptz
ORDER BY created_at ASC
LIMIT 1;`,
  '={{ [$json.service_type, $json.datetime] }}'
), postgresCredential));
addMain(workflowNode('Waitlist Candidate Exists', 'n8n-nodes-base.if', 2.2, [60, 500], ifEmailExistsParameters()));
addMain(workflowNode('Prepare Waitlist Offer Context', 'n8n-nodes-base.code', 2, [320, 500], { jsCode: prepareWaitlistOfferCode }));
addMain(workflowNode('Build Waitlist Offer Groq Request', 'n8n-nodes-base.code', 2, [580, 500], {
  jsCode: buildGroqRequestCode('waitlist_slot_offer', 'This Code node builds the Groq request for the waitlist slot-offer email.', '{}', 'item.json'),
}));
addMain(workflowNode('Groq Generate Waitlist Offer Email', 'n8n-nodes-base.httpRequest', 4.2, [840, 500], groqHttpParameters(), groqCredential));
addMain(workflowNode('Parse Waitlist Offer Email JSON', 'n8n-nodes-base.code', 2, [1100, 500], {
  jsCode: parseGroqResponseCode('Build Waitlist Offer Groq Request', 'This Code node parses Groq waitlist offer JSON, strips markdown fences, and preserves the candidate data.'),
}));
addMain(workflowNode('Offer Slot to Waitlist via Gmail', 'n8n-nodes-base.gmail', 2.1, [1360, 500], gmailParameters(
  '={{ $json.waitlistCandidate.email }}',
  '={{ $json.email_subject }}',
  '={{ $json.email_html }}'
), gmailCredential));

connect(mainConnections, 'Cancellation Webhook Listener', 'Normalize Cancellation Request');
connect(mainConnections, 'Normalize Cancellation Request', 'Cancel Appointment in Postgres');
connect(mainConnections, 'Cancel Appointment in Postgres', 'Select Next Waitlist Candidate');
connect(mainConnections, 'Select Next Waitlist Candidate', 'Waitlist Candidate Exists');
connect(mainConnections, 'Waitlist Candidate Exists', 'Prepare Waitlist Offer Context', 0);
connect(mainConnections, 'Prepare Waitlist Offer Context', 'Build Waitlist Offer Groq Request');
connect(mainConnections, 'Build Waitlist Offer Groq Request', 'Groq Generate Waitlist Offer Email');
connect(mainConnections, 'Groq Generate Waitlist Offer Email', 'Parse Waitlist Offer Email JSON');
connect(mainConnections, 'Parse Waitlist Offer Email JSON', 'Offer Slot to Waitlist via Gmail');

addMain(workflowNode('Review Request Schedule Trigger', 'n8n-nodes-base.scheduleTrigger', 1.2, [-980, 840], scheduleParameters({ field: 'minutes', minutesInterval: 30 })));
addMain(workflowNode('Prepare Review Scan Window', 'n8n-nodes-base.code', 2, [-720, 840], { jsCode: prepareReviewScanCode }));
addMain(workflowNode('Select Appointments Needing Review Request', 'n8n-nodes-base.postgres', 2.6, [-460, 840], postgresParameters(
  `SELECT
  id,
  name,
  email,
  phone,
  service_type,
  datetime,
  status,
  reminder_24h_sent,
  reminder_2h_sent,
  review_sent,
  followup_count,
  created_at
FROM appointments
WHERE status = 'completed'
  AND review_sent = false
  AND datetime <= $1::timestamptz
ORDER BY datetime ASC;`,
  '={{ $json.pgParams }}'
), postgresCredential));
addMain(workflowNode('Build Review Request Groq Email', 'n8n-nodes-base.code', 2, [-200, 840], {
  jsCode: buildGroqRequestCode('review_request', 'This Code node builds the Groq request for the post-visit review email.'),
}));
addMain(workflowNode('Groq Generate Review Request Email', 'n8n-nodes-base.httpRequest', 4.2, [60, 840], groqHttpParameters(), groqCredential));
addMain(workflowNode('Parse Review Request Email JSON', 'n8n-nodes-base.code', 2, [320, 840], {
  jsCode: parseGroqResponseCode('Build Review Request Groq Email', 'This Code node parses Groq review request JSON, strips markdown fences, and preserves the appointment data.'),
}));
addMain(workflowNode('Send Review Request via Gmail', 'n8n-nodes-base.gmail', 2.1, [580, 840], gmailParameters(
  '={{ $json.email }}',
  '={{ $json.email_subject }}',
  '={{ $json.email_html }}'
), gmailCredential));
addMain(workflowNode('Mark Review Request Sent in Postgres', 'n8n-nodes-base.postgres', 2.6, [840, 840], postgresParameters(
  `UPDATE appointments
SET review_sent = true
WHERE id = $1::uuid
RETURNING id, review_sent;`,
  "={{ [$('Parse Review Request Email JSON').item.json.id] }}"
), postgresCredential));

connect(mainConnections, 'Review Request Schedule Trigger', 'Prepare Review Scan Window');
connect(mainConnections, 'Prepare Review Scan Window', 'Select Appointments Needing Review Request');
connect(mainConnections, 'Select Appointments Needing Review Request', 'Build Review Request Groq Email');
connect(mainConnections, 'Build Review Request Groq Email', 'Groq Generate Review Request Email');
connect(mainConnections, 'Groq Generate Review Request Email', 'Parse Review Request Email JSON');
connect(mainConnections, 'Parse Review Request Email JSON', 'Send Review Request via Gmail');
connect(mainConnections, 'Send Review Request via Gmail', 'Mark Review Request Sent in Postgres');

const mainWorkflow = {
  id: 'appointment-scheduling-production',
  name: 'Appointment Scheduling Automation - Production',
  nodes: mainNodes,
  connections: mainConnections,
  active: false,
  settings: {
    executionOrder: 'v1',
    timezone: 'Europe/Tirane',
  },
  pinData: {},
  meta: {
    templateCredsSetupCompleted: false,
  },
};

const errorNodes = [
  workflowNode('Workflow Failure Error Trigger', 'n8n-nodes-base.errorTrigger', 1, [-520, 0], {}),
  workflowNode('Build Gotify Failure Notification', 'n8n-nodes-base.code', 2, [-260, 0], { jsCode: buildErrorNotificationCode }),
  workflowNode('POST Failure to Gotify', 'n8n-nodes-base.httpRequest', 4.2, [0, 0], {
    method: 'POST',
    url: '={{ $json.gotifyUrl + "/message" }}',
    sendHeaders: true,
    headerParameters: {
      parameters: [
        {
          name: 'Content-Type',
          value: 'application/json',
        },
        {
          name: 'X-Gotify-Key',
          value: '={{ $json.gotifyToken }}',
        },
      ],
    },
    sendBody: true,
    contentType: 'json',
    specifyBody: 'json',
    jsonBody: '={{ JSON.stringify($json.gotifyPayload) }}',
    options: {},
  }),
];

const errorConnections = {};
connect(errorConnections, 'Workflow Failure Error Trigger', 'Build Gotify Failure Notification');
connect(errorConnections, 'Build Gotify Failure Notification', 'POST Failure to Gotify');

const errorWorkflow = {
  id: 'appointment-scheduling-error-handler-gotify',
  name: 'Appointment Scheduling Error Handler - Gotify',
  nodes: errorNodes,
  connections: errorConnections,
  active: false,
  settings: {
    executionOrder: 'v1',
    timezone: 'Europe/Tirane',
  },
  pinData: {},
  meta: {
    templateCredsSetupCompleted: false,
  },
};

const schema = `CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  phone text,
  service_type text NOT NULL,
  datetime timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'cancelled', 'completed', 'no_show')),
  reminder_24h_sent boolean NOT NULL DEFAULT false,
  reminder_2h_sent boolean NOT NULL DEFAULT false,
  review_sent boolean NOT NULL DEFAULT false,
  followup_count integer NOT NULL DEFAULT 0 CHECK (followup_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS appointments_datetime_idx ON appointments (datetime);
CREATE INDEX IF NOT EXISTS appointments_status_datetime_idx ON appointments (status, datetime);
CREATE INDEX IF NOT EXISTS appointments_reminder_24h_idx ON appointments (datetime)
  WHERE reminder_24h_sent = false AND status IN ('pending', 'confirmed');
CREATE INDEX IF NOT EXISTS appointments_reminder_2h_idx ON appointments (datetime)
  WHERE reminder_2h_sent = false AND status IN ('pending', 'confirmed');
CREATE INDEX IF NOT EXISTS appointments_review_idx ON appointments (datetime)
  WHERE review_sent = false AND status = 'completed';

-- Required by the cancellation/waitlist branch in the workflow.
CREATE TABLE IF NOT EXISTS waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  phone text,
  service_type text NOT NULL,
  preferred_datetime timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'offered', 'claimed', 'expired', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS waitlist_slot_idx ON waitlist (service_type, preferred_datetime, created_at)
  WHERE status = 'waiting';
`;

fs.writeFileSync(path.join(outDir, 'appointment-scheduling.workflow.json'), `${JSON.stringify(mainWorkflow, null, 2)}\n`);
fs.writeFileSync(path.join(outDir, 'appointment-error-handler.workflow.json'), `${JSON.stringify(errorWorkflow, null, 2)}\n`);
fs.writeFileSync(path.join(outDir, 'schema.sql'), schema);

console.log('Generated appointment-scheduling.workflow.json');
console.log('Generated appointment-error-handler.workflow.json');
console.log('Generated schema.sql');
