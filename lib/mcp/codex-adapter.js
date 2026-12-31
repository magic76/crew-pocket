// Shared role-bound Crew tool catalog for native MCP and Codex App Server dynamic tools.
// Codex dynamic tools are a separate protocol adapter, NOT an MCP transport.
const { createCrewMcpTools } = require('./agent-tools');

const defs = Object.freeze([
  {
    name: 'crew_whoami',
    description: "Identify the current Crew Role and its own active session.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'crew_list_roles',
    description: "List public names and descriptions of other available Crew Roles.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'crew_get_inbox',
    description: "Read the current Role's queued Crew messages without marking them delivered.",
    inputSchema: { type: 'object', properties: {
      limit: { type: 'integer', minimum: 1, maximum: 50 }
    }, additionalProperties: false }
  },
  {
    name: 'crew_send_message',
    description: "Queue a plain-text message to another Crew Role. Queued does not mean executed or completed.",
    inputSchema: { type: 'object', properties: {
      toRoleId: { type: 'string', minLength: 1, maxLength: 160 },
      message: { type: 'string', minLength: 1, maxLength: 4000 },
      replyToId: { type: 'string', minLength: 1, maxLength: 160 }
    }, required: ['toRoleId','message'], additionalProperties: false }
  },
  {
    name: 'crew_request_social_publisher_schedule',
    description: 'Request a recurring local Social Publisher check. This only creates a pending request; the user must confirm it in the Social Workbench before it runs.',
    inputSchema: { type: 'object', properties: {
      intervalMinutes: { type: 'integer', minimum: 5, maximum: 1440 }
    }, additionalProperties: false }
  },
  {
    name: 'crew_skill_list',
    description: 'List this Role verified active Skills; the Agent decides relevance.',
    inputSchema: { type: 'object', properties: {
      limit: { type: 'integer', minimum: 1, maximum: 40 }
    }, additionalProperties: false }
  },
  {
    name: 'crew_skill_get',
    description: 'Load full SKILL.md for an active verified Skill belonging to this Role only.',
    inputSchema: { type: 'object', properties: {
      skillId: { type: 'string', minLength: 1, maxLength: 160 }
    }, required: ['skillId'], additionalProperties: false }
  },
  {
    name: 'crew_recall',
    description: "Recall long-term memories visible to this Role: own Role/Project/Session and shared Global.",
    inputSchema: { type: 'object', properties: {
      query: { type: 'string', maxLength: 1000 },
      limit: { type: 'integer', minimum: 1, maximum: 10 }
    }, additionalProperties: false }
  },
  {"name":"crew_handoff","description":"Queue a read-only inspection for another Role. Returns taskId.","inputSchema":{"type":"object","properties":{"toRoleId":{"type":"string","minLength":1,"maxLength":160},"task":{"type":"string","minLength":1,"maxLength":4000},"parentTaskId":{"type":"string","maxLength":80},"timeoutMinutes":{"type":"integer","minimum":5,"maximum":60}},"required":["toRoleId","task"],"additionalProperties":false}},
  {"name":"crew_get_task_status","description":"Read a handoff task status and its result.","inputSchema":{"type":"object","properties":{"taskId":{"type":"string","minLength":1,"maxLength":80}},"required":["taskId"],"additionalProperties":false}},
  {"name":"crew_report_done","description":"Report outcome for an assigned running task.","inputSchema":{"type":"object","properties":{"taskId":{"type":"string","minLength":1,"maxLength":80},"summary":{"type":"string","minLength":1,"maxLength":2000}},"required":["taskId","summary"],"additionalProperties":false}},
  {
    name: 'crew_context_propose',
    description: 'Propose a context handoff summary after finishing a milestone. Advisory only: native compaction is gated and occurs after the turn, if enabled.',
    inputSchema: { type: 'object', properties: {
      summary: { type: 'string', minLength: 40, maxLength: 2500 },
      keepIds: { type: 'array', maxItems: 12, items: { type: 'string', minLength: 1, maxLength: 180 } }
    }, required: ['summary'], additionalProperties: false }
  },
  {
    name: 'crew_context_list',
    description: 'List this Role and active session archived tool outputs; no raw data is returned.',
    inputSchema: { type: 'object', properties: {
      limit: { type: 'integer', minimum: 1, maximum: 30 }
    }, additionalProperties: false }
  },
  {
    name: 'crew_context_curate',
    description: 'Attach brief notes to already archived tool outputs. This does not remove them from provider-native context.',
    inputSchema: { type: 'object', properties: {
      items: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', properties: {
        id: { type: 'string', minLength: 64, maxLength: 64 },
        note: { type: 'string', minLength: 3, maxLength: 240 }
      }, required: ['id','note'], additionalProperties: false } }
    }, required: ['items'], additionalProperties: false }
  },
  {
    name: 'crew_context_recall',
    description: 'Read a bounded, paginated piece of an archived tool output from this Role and session.',
    inputSchema: { type: 'object', properties: {
      id: { type: 'string', minLength: 64, maxLength: 64 },
      offset: { type: 'integer', minimum: 0 },
      maxChars: { type: 'integer', minimum: 1, maximum: 12000 }
    }, required: ['id'], additionalProperties: false }
  },
  {
    name: 'crew_extension_page_eval',
    description: 'Run bounded JavaScript inspection in the current browser tab after the user enables page access in the Crew Pocket extension popup. Use this for read-only validation. The permission expires after 5 minutes or 20 calls.',
    inputSchema: { type: 'object', properties: {
      code: { type: 'string', minLength: 1, maxLength: 8192 }
    }, required: ['code'], additionalProperties: false }
  },
  {
    name: 'crew_extension_page_action',
    description: 'Operate the current browser tab using a visible-page CLICK, TYPE, or SCROLL action after the user enables page access in the Crew Pocket extension popup. Use read-only inspection after each action to verify the result. Never submit payment, deletion, account, or other consequential actions without explicit user authorization. The permission expires after 5 minutes or 20 commands.',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['CLICK','TYPE','SCROLL'] },
      selector: { type: 'string', maxLength: 500 },
      text: { type: 'string', maxLength: 2000 },
      direction: { type: 'string', enum: ['top','bottom'] },
      y: { type: 'number', minimum: 0, maximum: 1000000 }
    }, required: ['action'], additionalProperties: false }
  },
  {
    name: 'crew_extension_agent_message',
    description: 'Send a short progress, waiting, completion, or blocked message to the Crew Pocket extension popup and badge. Call this before a long browser task and when its state changes so the user can tell whether it is safe to leave the page.',
    inputSchema: { type: 'object', properties: {
      state: { type: 'string', enum: ['started','progress','waiting','complete','blocked','error'] },
      message: { type: 'string', minLength: 1, maxLength: 1000 }
    }, required: ['message'], additionalProperties: false }
  },
  {
    name: 'crew_extension_debug_context',
    description: 'Read the current enabled page snapshot, recent console and blocker logs, submitted static API scan, and runtime API metadata. Requires page JS debugging to be enabled in the extension popup. URLs are stripped of query strings and sensitive fields are redacted.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'crew_extension_api_capture_start',
    description: 'Arm a one-shot, 15-second JSON request/response capture for an explicit API URL fragment. Requires the user to enable page JS debugging in the extension popup. It does not trigger the page request; ask the user to perform the matching page action, then call crew_extension_api_response_read.',
    inputSchema: { type: 'object', properties: {
      urlIncludes: { type: 'string', minLength: 1, maxLength: 400 }
    }, required: ['urlIncludes'], additionalProperties: false }
  },
  {
    name: 'crew_extension_api_response_read',
    description: 'Read and consume the newest sanitized one-shot API request/response captured from the current enabled page. Requires page JS debugging in the extension popup. Captured bodies are read once and expire after two minutes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'crew_propose_memory',
    description: "Submit a candidate learning for review; it is not added to accepted Memory.",
    inputSchema: { type: 'object', properties: {
      text: { type: 'string', minLength: 1, maxLength: 2000 },
      kind: { type: 'string', maxLength: 80 },
      tags: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 64 } },
      evidence: { type: 'array', maxItems: 5, items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['conversation','message','tool','git','document'] },
          id: { type: 'string', minLength: 1, maxLength: 180 }
        }, required: ['type','id'], additionalProperties: false
      } }
    }, required: ['text'], additionalProperties: false }
  }
]);

function listCodexRoleTools() {
  return defs.map(({ name, description, inputSchema }) => ({
    name, description, inputSchema
  }));
}

function parseArguments(input) {
  if (input === undefined || input === null) return {};
  if (typeof input === 'object' && !Array.isArray(input)) return input;
  if (typeof input === 'string' && input.length < 10000) {
    const parsed = JSON.parse(input);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  }
  throw new Error('Crew tool arguments must be a JSON object');
}

async function invokeCrewRoleTool(roleId, name, argumentsValue, overrides = {}) {
  if (!defs.some(def => def.name === name)) throw new Error('Unknown Crew tool');
  const methods = createCrewMcpTools({ roleId, ...overrides });
  const args = parseArguments(argumentsValue);
  // The bound role is never an input argument, even if the model provides one.
  return methods[name](args);
}

module.exports = { listCodexRoleTools, invokeCrewRoleTool, parseArguments };
