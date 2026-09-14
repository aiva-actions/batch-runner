# runner

Typescript CLI tool that triggers a defined AIVA batch and waits for its results. Primarily aimed to be used in CI tools.

## What this tool does
1. Triggers an execution of a batch defined in AIVA (`POST /v2/batches/{batchId}/trigger`)
2. Keeps monitoring the run and it's progress
3. Writes a test run summary to a file to be used by CI.

## Installation
```shell
npm install github:aiva-actions/runner
```

## Usage
```shell
npx runner --help

npx runner --batch-id <BATCH_ID> -k <AIVA_API_KEY>
```

### Input options

| Option | Description | Default |
| --- | --- | --- |
| `-V`, `--version` | Output the version number. | — |
| `-k`, `--api-key <key>` | AIVA API key. | `""` |
| `--batch-id <id>` | ID of the defined batch to trigger. | — |
| `--global-variables-overrides <JSON>` | Optional. JSON object applied to all tests in the batch, e.g. `{"username": "testuser"}`. Merged over the overrides stored on the batch (a variable named here wins). | `""` |
| `-p`, `--poll-period <seconds>` | Optional. Seconds to wait between status polls. Must be between 5 and 60. | `"10"` |
| `-u`, `--aiva-url <URL>` | Optional. AIVA API base URL: `POST {url}/v2/batches/{batchId}/trigger` starts the execution, `GET {url}/v2/batch-executions/{executionId}/ctrf` polls it. | `https://api.aiva.works/` |
| `-F`, `--result-format <format>` | Optional. Format of the batch status result (choices: `ctrf`, `junit`). | — |
| `-f`, `--result-path <filepath>` | Optional. Path where the final CTRF or JUnit is written and uploaded as the batch-status artifact. | `./batch-results.json` |
| `-v`, `--verbose` | Optional. Display verbose (debug) output. | — |
| `-h`, `--help` | Display help for the command. | — |

## Library usage
You can also import helpers and API functions from the package:

```ts
import { triggerBatch, waitForBatchCompleted } from 'runner';
```

## Versioning

This package follows [semantic versioning](https://semver.org/). Releases are tagged as `vMAJOR.MINOR.PATCH` (e.g. `v1.1.0`).

**Breaking changes** (removed CLI flags, changed behavior) bump the major version. Minor additions and bug fixes stay within the current major.

When installing via npm git dependency, pin to an exact release tag for reproducibility:

```shell
npm install github:aiva-actions/runner#v1.1.0
```

Update the `#vX.Y.Z` ref in your `package.json` when you want to pick up a new release.

## Development
Just clone [the repository](https://github.com/aiva-actions/run)

```shell
git clone 
```
