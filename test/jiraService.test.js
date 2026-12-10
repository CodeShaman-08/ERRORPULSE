import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  buildIssueDescriptionAdf,
  buildIssueDescriptionText,
  describeJiraError,
  createJiraIssue,
  assignJiraIssue,
} from '../src/services/jiraService.js';

const details = {
  issueId: '64f000000000000000000000',
  message: 'Cannot read properties of undefined',
  stackTrace: 'TypeError: boom\n    at handler (/app/routes/user.js:12:5)',
  branchName: 'my-api',
  environment: 'production',
  route: '/api/users/42',
  httpMethod: 'GET',
  count: 7,
  firstSeen: '2026-01-01T00:00:00.000Z',
  lastSeen: '2026-01-02T00:00:00.000Z',
  dashboardUrl: 'http://localhost:5173/?issue=abc',
};

test('builds a valid Atlassian Document Format description', () => {
  const adf = buildIssueDescriptionAdf(details);
  assert.equal(adf.type, 'doc');
  assert.equal(adf.version, 1);
  assert.ok(Array.isArray(adf.content));
  assert.ok(adf.content.some((node) => node.type === 'codeBlock'));
  assert.ok(JSON.stringify(adf).includes('/api/users/42'));
});

test('builds a plain-text description for Jira Server', () => {
  const text = buildIssueDescriptionText(details);
  assert.match(text, /Cannot read properties of undefined/);
  assert.match(text, /Stack trace/);
  assert.match(text, /Occurrences: 7/);
});

test('formats Jira API errors', () => {
  const message = describeJiraError({
    response: {
      status: 400,
      data: { errorMessages: ['Bad request'], errors: { assignee: 'not found' } },
    },
  });
  assert.match(message, /Bad request/);
  assert.match(message, /assignee: not found/);
});

test('creates an issue and re-assigns it through the Jira REST client', async (t) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      requests.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        body: body ? JSON.parse(body) : null,
      });

      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url === '/rest/api/3/issue') {
        res.end(JSON.stringify({ id: '10001', key: 'ENG-42' }));
        return;
      }
      res.statusCode = 204;
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const port = server.address().port;
  process.env.JIRA_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.JIRA_EMAIL = 'bot@company.com';
  process.env.JIRA_API_TOKEN = 'secret-token';
  process.env.JIRA_API_VERSION = '3';
  process.env.JIRA_AUTH_TYPE = 'basic';

  const created = await createJiraIssue({
    projectKey: 'ENG',
    issueType: 'Bug',
    summary: 'Test issue',
    descriptionAdf: buildIssueDescriptionAdf(details),
    descriptionText: buildIssueDescriptionText(details),
    assigneeAccountId: 'acct-1',
  });

  await assignJiraIssue('ENG-42', 'acct-2');

  assert.equal(created.key, 'ENG-42');
  assert.equal(created.url, `http://127.0.0.1:${port}/browse/ENG-42`);

  const createRequest = requests[0];
  const assignRequest = requests[1];
  const expectedAuth = `Basic ${Buffer.from('bot@company.com:secret-token').toString('base64')}`;

  assert.equal(createRequest.authorization, expectedAuth);
  assert.equal(createRequest.body.fields.project.key, 'ENG');
  assert.equal(createRequest.body.fields.issuetype.name, 'Bug');
  assert.equal(createRequest.body.fields.assignee.accountId, 'acct-1');
  assert.equal(createRequest.body.fields.description.type, 'doc');

  assert.equal(assignRequest.method, 'PUT');
  assert.equal(assignRequest.url, '/rest/api/3/issue/ENG-42/assignee');
  assert.equal(assignRequest.body.accountId, 'acct-2');
});
