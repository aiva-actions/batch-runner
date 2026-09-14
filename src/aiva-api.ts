import type { CTRFReport } from 'ctrf';
import { sleep } from './helpers.js';
import { GET_BATCH_STATUS_RETRY_DELAY_SECONDS } from './constants.js';

export interface RunTestBatchResponse {
    executionId: string;
}

async function extractErrorDetail(res: Response): Promise<string> {
    let detail = await res.text();
    try {
        const body = JSON.parse(detail) as { detail?: string; hint?: string; title?: string; errors?: Record<string, string[]> };
        const errorMessages = body.errors ? Object.values(body.errors).flat() : [];
        const main = errorMessages.length > 0 ? errorMessages.join(', ') : (body.detail ?? body.title);
        detail = [main, body.hint].filter(Boolean).join(' — ');
    } catch {
        // not JSON — use raw text (e.g. nginx 502/504 HTML page)
    }
    return detail;
}

/**
 * Triggers an execution of a defined batch via POST /v2/batches/{batchId}/trigger.
 * @param {string} apiUrl
 * @param {string} apiKey
 * @param {string} batchId id of the defined batch
 * @param {object} [globalVariableOverrides] merged over the overrides stored on the batch; a variable named here wins
 * @returns object holding the ID of the started batch execution
 */
export async function triggerBatch(
    apiUrl: string,
    apiKey: string,
    batchId: string,
    globalVariableOverrides: object | undefined,
): Promise<RunTestBatchResponse> {
    console.log(`Triggering batch ${batchId}`);

    let res: Response;
    try {
        res = await fetch(new URL(`/v2/batches/${batchId}/trigger`, apiUrl), {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'X-API-Key': apiKey,
            },
            body: JSON.stringify({ globalVariableOverrides }),
        });
    } catch (err) {
        throw new Error(`Fetch failed during triggering of batch, URI ${apiUrl} not reachable : ${err instanceof Error ? err.message : 'unknown'}`, {
            cause: err,
        });
    }
    if (!res.ok) {
        throw new Error(`AIVA batch request failed (${res.status}): ${await extractErrorDetail(res)}`);
    }
    console.log('AIVA batch execution started');

    return (await res.json()) as RunTestBatchResponse;
}

/**
 * @param {string} apiUrl
 * @param {string} apiKey
 * @param {string} executionId
 * @param format
 * @returns {CTRFReport} object in CTRFReport format
 */
export async function getBatchStatusRaw(apiUrl: string, apiKey: string, executionId: string, format: 'ctrf' | 'junit' | undefined): Promise<string> {
    // v2 fixes the report format by path; the Accept header is no longer negotiated.
    const reportPath = format === 'junit' ? 'junit' : 'ctrf';
    let res: Response;
    try {
        res = await fetch(new URL(`/v2/batch-executions/${executionId}/${reportPath}`, apiUrl), {
            method: 'GET',
            headers: {
                Accept: format == 'junit' ? 'application/xml' : 'application/json',
                'X-API-Key': apiKey,
            },
        });
    } catch (err) {
        throw new Error(`Fetch failed during checking of Batch status, URI ${apiUrl} not reachable : ${err instanceof Error ? err.message : 'unknown'}`, {
            cause: err,
        });
    }
    if (!res.ok) {
        throw new Error(`Batch status request failed (executionId=${executionId}, status=${res.status}): ${await extractErrorDetail(res)}`);
    }
    return await res.text();
}

export async function getBatchStatus(aivaUrl: string, apiKey: string, executionId: string): Promise<CTRFReport> {
    let batchStatus: string;
    try {
        batchStatus = await getBatchStatusRaw(aivaUrl, apiKey, executionId, 'ctrf');
    } catch {
        await sleep(GET_BATCH_STATUS_RETRY_DELAY_SECONDS);
        batchStatus = await getBatchStatusRaw(aivaUrl, apiKey, executionId, 'ctrf');
    }
    return JSON.parse(batchStatus);
}
