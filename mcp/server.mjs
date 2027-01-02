// Standalone MCP process: each process is bound to exactly one trusted Role.
// Never attach a single process to a multi-Role Codex App Server instance.
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createCrewMcpTools } = require('../lib/mcp/agent-tools.js');

const roleId = process.env.CREW_MCP_ROLE_ID;
if (!roleId || !/^[A-Za-z0-9._-]{1,160}$/.test(roleId)) {
  console.error('Crew Pocket MCP requires CREW_MCP_ROLE_ID from the trusted launcher');
  process.exit(2);
}

const extensionCommand = async command => {
  const response = await fetch('http://127.0.0.1:8000/api/extension/command', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
    signal: AbortSignal.timeout(30000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(result.error || 'Extension command failed (HTTP ' + response.status + ')'));
  return result;
};
const tools = createCrewMcpTools({ roleId, extensionCommand });
// Fail closed when a configured role has been deleted.
try {
  await tools.crew_whoami();
} catch (error) {
  console.error('Crew Pocket MCP: ' + error.message);
  process.exit(2);
}

const server = new McpServer({
  name: 'crew-pocket',
  version: '0.1.0'
}, {
  instructions: 'Tools operate as the already-bound Role. Never assume that a sent message was read or executed. For browser or UI code tasks, start with crew_extension_agent_message using state started, then use crew_extension_verify with concrete selectors and expected text after changes. Resolve failed checks, Console errors, and failed API requests and verify again before reporting complete. Completion is rejected until current-page verification passes. Memory proposals are pending review, not retained memories.'
});

function addTool(name, description, inputSchema, run) {
  server.registerTool(name, { description, inputSchema }, async (args) => {
    try {
      const result = await run(args || {});
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: String(error.message || error).slice(0, 500) }]
      };
    }
  });
}

const bounded = (max) => z.string().min(1).max(max);

addTool('crew_whoami', 'Get this connection\'s bound Crew Role and its active runtime.',
  z.object({}), () => tools.crew_whoami());

addTool('crew_list_roles', 'Discover other Crew Roles without reading their private contexts.',
  z.object({}), () => tools.crew_list_roles());

addTool('crew_get_inbox', 'Read pending messages addressed to this Role; does not mark as delivered.',
  z.object({ limit: z.number().int().min(1).max(50).optional() }),
  args => tools.crew_get_inbox(args));

addTool('crew_send_message', 'Queue a plain-text message to another Role. A queued receipt does not mean task completion.',
  z.object({
    toRoleId: bounded(160),
    message: bounded(4000),
    replyToId: bounded(160).optional()
  }), args => tools.crew_send_message(args));

addTool('crew_recall', 'Recall permitted Global, own Role, own Project and active Session memories.',
  z.object({
    query: z.string().max(1000).optional(),
    limit: z.number().int().min(1).max(10).optional()
  }), args => tools.crew_recall(args));

addTool('crew_propose_memory', 'Propose a Role memory candidate for later review. Does not directly save canonical memory.',
  z.object({
    text: bounded(2000),
    kind: z.string().max(80).optional(),
    tags: z.array(bounded(64)).max(8).optional(),
    evidence: z.array(z.object({
      type: z.enum(['conversation', 'message', 'tool', 'git', 'document']),
      id: bounded(180)
    })).max(5).optional()
  }), args => tools.crew_propose_memory(args));

addTool('crew_skill_list', 'List verified active Skills of the bound Role.',
  z.object({ limit: z.number().int().min(1).max(40).optional() }),
  args => tools.crew_skill_list(args));
addTool('crew_skill_get', 'Read SKILL.md of one verified active Skill of the bound Role.',
  z.object({ skillId: bounded(160) }),
  args => tools.crew_skill_get(args));

// Context tools are opt-in and always resolve Role/Conversation from the trusted runtime.
addTool('crew_context_propose', 'Propose a milestone handoff; native compaction only happens post-turn after safety checks.',
  z.object({ summary: bounded(2500).refine(text => text.trim().length >= 40),
    keepIds: z.array(bounded(180)).max(12).optional() }),
  args => tools.crew_context_propose(args));
addTool('crew_context_list', 'List archived tool result IDs for this Role and active conversation.',
  z.object({ limit: z.number().int().min(1).max(30).optional() }),
  args => tools.crew_context_list(args));
addTool('crew_context_curate', 'Note which archived tool outputs have already been acted on; never deletes native context.',
  z.object({ items: z.array(z.object({ id: bounded(64),
    note: bounded(240) })).min(1).max(20) }),
  args => tools.crew_context_curate(args));
addTool('crew_context_recall', 'Recall a page of an original archived tool output, restricted to this Role and conversation.',
  z.object({ id: bounded(64), offset: z.number().int().min(0).optional(),
    maxChars: z.number().int().min(1).max(12000).optional() }),
  args => tools.crew_context_recall(args));

addTool('crew_handoff', 'Queue a delegated read-only task for another Role.',
  z.object({ toRoleId: bounded(160), task: bounded(4000),
    parentTaskId: bounded(80).optional(), timeoutMinutes: z.number().int().min(5).max(60).optional() }),
  args => tools.crew_handoff(args));
addTool('crew_get_task_status', 'Read the progress and result of a task you own or received.',
  z.object({ taskId: bounded(80) }), args => tools.crew_get_task_status(args));
addTool('crew_report_done', 'Submit findings for a running task assigned to your Role.',
  z.object({ taskId: bounded(80), summary: bounded(2000) }), args => tools.crew_report_done(args));

addTool('crew_extension_page_eval', 'Inspect the active HTTP or HTTPS browser tab with bounded JavaScript.',
  z.object({ code: bounded(8192) }), args => tools.crew_extension_page_eval(args));
addTool('crew_extension_page_action', 'Click, type into a non-password field, or scroll the active HTTP or HTTPS browser tab. Verify consequential state with read-only inspection.',
  z.object({ action: z.enum(['CLICK', 'TYPE', 'SCROLL']), selector: z.string().max(500).optional(),
    text: z.string().max(2000).optional(), direction: z.enum(['top', 'bottom']).optional(),
    y: z.number().min(0).max(1000000).optional() }), args => tools.crew_extension_page_action(args));
addTool('crew_extension_agent_message', 'Send Agent state and progress to the Extension. For browser or UI code tasks, start with state started (verification is required by default); state complete is rejected until a passing current-page verification exists. Set requireVerification=false only for work that does not change or validate browser UI.',
  z.object({ state: z.enum(['started', 'progress', 'waiting', 'complete', 'blocked', 'error']).optional(),
    message: bounded(1000), requireVerification: z.boolean().optional() }), args => tools.crew_extension_agent_message(args));
addTool('crew_extension_verify', 'Verify 1–10 visible browser UI assertions on the active page and collect fresh Console and API request errors. Use after code changes; fix failures and run again before reporting complete.',
  z.object({ checks: z.array(z.object({ name: bounded(100), selector: bounded(500), textIncludes: z.string().max(200).optional(), visible: z.boolean().optional() })).min(1).max(10) }),
  args => tools.crew_extension_verify(args));
// stdout belongs exclusively to MCP JSON-RPC; do not console.log here.
await serveStdio(() => server);
