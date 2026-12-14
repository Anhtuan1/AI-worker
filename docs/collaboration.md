# Collaboration: team webhooks and notifications

The dashboard server receives webhooks from GitHub, Jira and Figma. Each event is stored in `~/.ai-worker/notifications.db`. It shows up live in the dashboard (left sidebar, **Team**) and in the CLI.

## Run the receiver

The receiver runs inside `ai-worker start`. To keep it running without a pipeline:

```bash
node packages/cli/dist/index.js serve --port 4000
```

| Endpoint | Check | Secret in `.env` |
|---|---|---|
| `POST /webhooks/github` | HMAC SHA-256, `X-Hub-Signature-256` | `GITHUB_WEBHOOK_SECRET` |
| `POST /webhooks/jira` | HMAC SHA-256, `X-Hub-Signature` | `JIRA_WEBHOOK_SECRET` |
| `POST /webhooks/figma` | `passcode` field in the body | `FIGMA_WEBHOOK_PASSCODE` |

An endpoint whose secret is unset answers `503` and stores nothing. A bad signature answers `401`.

GitHub, Jira and Figma need a public URL. On a laptop, use a tunnel, e.g. `cloudflared tunnel --url http://localhost:4000`, and give the service `https://<tunnel>/webhooks/github`.

## GitHub

Repo → Settings → Webhooks → Add webhook

- Payload URL: `https://<host>/webhooks/github`
- Content type: `application/json`
- Secret: same value as `GITHUB_WEBHOOK_SECRET`
- Events: Pushes, Pull requests, Pull request reviews, Issues, Workflow runs

Surfaced: pushes (commits, files changed, first line of the head commit), PR opened / reopened / ready / review requested / merged / closed, review submitted, issue opened / closed / reopened, failed CI runs. Other events are acknowledged with `202` and ignored.

## Jira

Jira settings → System → WebHooks → Create

- URL: `https://<host>/webhooks/jira`
- Secret: same value as `JIRA_WEBHOOK_SECRET`
- Events: Issue created, Issue updated, Comment created

Status changes appear as `PROJ-42 updated — status To Do → In Progress`.

## Figma

Figma webhooks v2 are created through the API (team admin token):

```bash
curl -X POST https://api.figma.com/v2/webhooks \
  -H "X-Figma-Token: $FIGMA_API_TOKEN" -H "Content-Type: application/json" \
  -d '{"event_type":"FILE_UPDATE","team_id":"<team id>","endpoint":"https://<host>/webhooks/figma","passcode":"<FIGMA_WEBHOOK_PASSCODE>"}'
```

Also supported: `FILE_VERSION_UPDATE`, `FILE_COMMENT`, `LIBRARY_PUBLISH`.

## Reading notifications

```bash
node packages/cli/dist/index.js notifications           # unread
node packages/cli/dist/index.js notifications --all     # include read
node packages/cli/dist/index.js notifications --read    # show, then mark read
```

REST, for scripts: `GET /api/notifications?unread=1&limit=20`, `POST /api/notifications/read` with `{ "id": "..." }`, or `{}` for all. `GET /api/integrations` returns which integrations are configured, never the secret values.

## From the dashboard

Settings → Integrations. GitHub takes a token, or **Connect with GitHub CLI** after `gh auth login`. Jira takes the site URL, the account email, and an API token. Figma takes a personal access token. Slack takes a bot token (`xoxb-`). The dashboard checks the service, then writes the names into the AI-Worker `.env`. The values are not shown again, and the running dashboard picks them up. Webhook secrets stay optional. Keys are entered only on the computer that runs AI-Worker.

WebSocket messages added in Plan 3: `notification` `{ notification }` and `notificationsRead` `{ id | null }`.
