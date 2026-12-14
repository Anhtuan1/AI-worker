# Software company

Id: `company.software`

This is the trade the spec describes best: PM, Planner, Coder, Reviewer, Jira, GitHub, and Figma read. It is in good shape relative to design and accounting. It is still short of the full work of a one-person software company.

## What already matches the spec

- A brief becomes a plan, and the plan becomes code in the workspace.
- Review follows code, and a failed review retries.
- The person is asked through the Question Queue when the PO or PM lacks a decision.
- A PR is an exit with `external_write`.

## What is still missing for a whole company

| Work | Hand | Note |
|---|---|---|
| Run tests and lint | `repo` plus `test_run` and `lint_run` | The rule "must have tests" needs a real process. The reviewer reads the machine report |
| Implement UI from a design file | `figma_read`, then code | Editing the Figma file itself is a `company.design` run |
| Deploy | `repo` | Human gate before an environment the client is using |
| Work after delivery | `company.ops` stage 8 | A bug inside the warranty window is different from a new feature |
| Quote and invoice | `company.ops` | Do not put these inside Coder |
| Production operations | logs, status | Outside spec v1. Do not treat them as already built |

## Agents

Keep PM, PO, Planner, Coder, and Reviewer. The software pack also runs Tester after the reviewer. Planner writes `features.map.json` and `acceptance.json`. Tester launches the local app (or opens HTML), follows the map, and runs property samples from the acceptance file. The runner writes `reports/ui/<feature>/latest`. A self-graded pass line is a fail. `RESULT: FAIL` sends the work back to Coder, then Tester runs again. Pay, delete, and deploy stay human gates. This is the interface check. It is not `test_run`: unit tests and lint are still not executed as their own hand.

Add one role when a deploy slice exists: `release`. It runs only after machine tests are green and the person has confirmed the environment.

Coder writes in the run workspace or worktree. It does not push straight to the default branch. The reviewer receives the diff plus the test result. With no test result the status is `unchecked`, even if the reviewer praises the code.

## Artifacts

```text
runs/<run-id>/
  plan.md
  patch, or a commit on the worktree
  test-report.json
  review.json
```

`review.json` cites the test command that ran and its exit code. A comment does not stand alone.

## Human gates

- Push and open a PR.
- Merge.
- Deploy.
- Add a dependency when a license rule forbids a family and the scanner reports a hit.

## First slice

This matches plan 1: one local task, planner, coder, reviewer, files in the workspace. Add `test_run` before GitHub push. A push with no tests is a larger risk than a missing dashboard.

If the client also needs a Figma file for this product's UI, open a `company.design` run on the same `job_id`. Do not grow Coder into a pointer operator.
