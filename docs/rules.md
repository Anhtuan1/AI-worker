# Rules Reference

Rules control pipeline flow and enforce quality standards. They live in `.ai-worker/rules/`.

## Pipeline Rules (pipeline.json)

Controls when agents run, retries, and timeouts.

### Dependency rule

```json
{ "id": "coder-waits-planner", "type": "dependency", "agent": "coder", "waitFor": "planner", "condition": "completed" }
```

Ensures `coder` only starts after `planner` has finished.

### Retry rule

```json
{ "id": "retry-on-fail", "type": "retry", "agent": "*", "maxRetries": 3 }
```

Any agent that fails retries up to 3 times. Use `"agent": "coder"` to target a specific agent.

### Timeout rule

```json
{ "id": "max-runtime", "type": "timeout", "agent": "*", "maxSeconds": 300 }
```

Agents that run longer than 300 seconds are killed and retried.

## Business Rules (business.json)

Quality gates enforced by the Reviewer agent.

```json
{ "id": "require-tests", "description": "Every code feature must include unit tests", "enforcer": "reviewer" }
{ "id": "no-gpl", "description": "No GPL-licensed dependencies", "enforcer": "reviewer" }
{ "id": "lint-before-review", "description": "Code must pass TypeScript check before review", "enforcer": "pipeline" }
```

The Reviewer agent receives the business rules context and uses them when evaluating output.
