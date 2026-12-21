// DevDeck integrations framework — src/integrations.js (v1.2.0).
//
// A pluggable integration system, not a fake Composio. An integration is:
//   { id, name, description, status, kind, setup: [steps], requires }
//
//  - status 'built-in': works now, on this PC, with no third-party
//    account and no token broker. These three ship working:
//    Local Files, Local Git, Web (fetch, domain allowlist).
//  - status 'mcp': needs the user's own MCP server + their own
//    credentials. DevDeck never asks for those credentials and never
//    stores them in MCP args. setup[] gives the exact steps.
//  - status 'coming-soon': a documented idea, labelled as not built.
//
// Nothing here invents API endpoints, prices, or a "connect" flow that
// does not exist. If an integration says "via MCP", it means the user
// installs that MCP server themselves.
//
// UMD: Node (require) and renderer (window.DevDeckIntegrations).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckIntegrations = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var INTEGRATIONS = [
    {
      id: 'local-files', name: 'Local Files', description: 'Read, write, search and organise files inside your allowed folders — the same tools as Tools, wired as an integration.',
      status: 'built-in', kind: 'local',
      tools: ['list-files', 'folder-tree', 'search-files', 'search-content', 'read-file', 'write-file', 'append-file', 'create-folder', 'delete-file', 'rename-file', 'copy-file', 'move-file', 'file-info', 'create-note'],
      setup: ['No setup. Allow a folder in Settings > PC Access and the Local Files integration works.'],
      requires: 'An allowed folder (Settings > PC Access). No account, no token.'
    },
    {
      id: 'local-git', name: 'Local Git', description: 'Git for repos inside allowed folders: read-only status/log/diff/branch plus write tools (add, commit, branch, checkout, merge) with fixed allowlisted subcommands, checkpoint-before-mutation, and no auto-resolved merge conflicts.',
      status: 'built-in', kind: 'local',
      tools: ['git-status', 'git-log', 'git-diff', 'git-branch', 'git-add', 'git-commit', 'git-branch-create', 'git-checkout', 'git-merge'],
      setup: ['No setup. Install git on Windows and point DevDeck at a folder that is a git repo.', 'Write tools ask for approval first (Edit category).'],
      requires: 'git installed on this PC. No account, no token.'
    },
    {
      id: 'web-fetch', name: 'Web (fetch)', description: 'Fetch pages from domains you allow in Settings, or check whether a URL is up. Content is injection-scanned before Deck uses it.',
      status: 'built-in', kind: 'local',
      tools: ['web-fetch', 'web-check'],
      setup: ['Add domains in Settings > Web fetch allowlist, e.g. example.com.', 'The allowlist starts empty, so fetching is off until you allow a domain.'],
      requires: 'A domain allowlist (Settings). No account, no token.'
    },
    {
      id: 'gmail', name: 'Gmail (via MCP)', description: 'Read and draft mail through a Gmail MCP server you run yourself. DevDeck ships no Gmail connection and stores no Gmail credentials.',
      status: 'mcp', kind: 'mcp',
      tools: [], mcp: { server: 'gmail-mcp', commandHint: 'npx @gmail/mcp-server' },
      setup: [
        'Get a Gmail MCP server (for example, an open-source gmail-mcp package) and run it with YOUR Google credentials, following that project\'s own setup — do not paste a Google password or OAuth secret into DevDeck.',
        'In DevDeck, Settings > MCP servers, add it: name "gmail", command "npx", args as that project documents.',
        'Test it with "List MCP tools" before asking Deck to use it. Revoke access in Google if you ever remove it.'
      ],
      requires: 'Your own Gmail MCP server + your own Google credentials. Not provided by DevDeck.'
    },
    {
      id: 'google-calendar', name: 'Google Calendar (via MCP)', description: 'Read events and propose new ones through a Calendar MCP server you run yourself.',
      status: 'mcp', kind: 'mcp',
      tools: [], mcp: { server: 'calendar-mcp', commandHint: 'npx @calendar/mcp-server' },
      setup: [
        'Get a Google Calendar MCP server and run it with YOUR Google credentials, following that project\'s own setup — do not paste a Google password or OAuth secret into DevDeck.',
        'In DevDeck, Settings > MCP servers, add it: name "calendar", command "npx", args as that project documents.',
        'Test it with "List MCP tools" before asking Deck to use it.'
      ],
      requires: 'Your own Calendar MCP server + your own Google credentials. Not provided by DevDeck.'
    },
    {
      id: 'github', name: 'GitHub (built-in)', description: 'Real GitHub REST API: list repos, issues and pull requests, create issues, comment, and fetch a PR as a diff. Token from the GITHUB_TOKEN environment variable only — DevDeck never stores it and never logs it.',
      status: 'built-in', kind: 'local',
      tools: ['github-list-repos', 'github-list-issues', 'github-list-prs', 'github-create-issue', 'github-comment-issue', 'github-pr-diff'],
      setup: [
        'Create a fine-grained personal access token on GitHub (read-only scopes for reads; issues:write only if you want to create issues or comment).',
        'Set it as the GITHUB_TOKEN environment variable before starting DevDeck (or DREAM_GITHUB_TOKEN). Do not paste the token into DevDeck settings or chat — DevDeck reads it from the environment only.',
        'Reads need Network allowed in Settings > PC Access (Network is Deny by default); writes ask for approval first. Delete the token on GitHub if you ever remove it.'
      ],
      requires: 'Your own fine-grained GitHub token, via the GITHUB_TOKEN environment variable. No token broker, no MCP server needed. (The old via-MCP path still works if you prefer it — see docs/MCP.md.)'
    },
    {
      id: 'slack', name: 'Slack (via MCP)', description: 'Read channels and post through a Slack MCP server you run yourself, with a Slack app token you create.',
      status: 'mcp', kind: 'mcp',
      tools: [], mcp: { server: 'slack-mcp', commandHint: 'npx @modelcontextprotocol/server-slack' },
      setup: [
        'Create a Slack app and bot token in your Slack workspace, following the MCP server project\'s own setup — do not paste the token into DevDeck settings or MCP args.',
        'In DevDeck, Settings > MCP servers, add it: name "slack", command "npx", args as that project documents.',
        'Test it with "List MCP tools" before asking Deck to use it. Revoke the token in Slack if you ever remove it.'
      ],
      requires: 'Your own Slack MCP server + your own Slack token. Not provided by DevDeck.'
    },
    {
      id: 'outlook', name: 'Outlook mail (idea)', description: 'Planned: mail through a Microsoft Graph MCP server. Not built in 1.2.0 — listed so the roadmap is honest.',
      status: 'coming-soon', kind: 'mcp',
      tools: [], mcp: null,
      setup: ['Not built yet. The same MCP pattern as Gmail will apply when it is: your own server, your own credentials, no token broker.'],
      requires: 'Not built in 1.2.0.'
    }
  ];

  function list() { return INTEGRATIONS.slice(); }
  function get(id) { return INTEGRATIONS.find(function (i) { return i.id === id; }) || null; }
  function builtIn() { return INTEGRATIONS.filter(function (i) { return i.status === 'built-in'; }); }
  function mcpStubs() { return INTEGRATIONS.filter(function (i) { return i.status === 'mcp'; }); }
  function statusLabel(status) {
    var labels = { 'built-in': 'Works now', mcp: 'Needs your MCP server', 'coming-soon': 'Not built yet' };
    return Object.prototype.hasOwnProperty.call(labels, status) ? labels[status] : status;
  }

  return {
    INTEGRATIONS: INTEGRATIONS,
    list: list, get: get, builtIn: builtIn, mcpStubs: mcpStubs, statusLabel: statusLabel
  };
});
