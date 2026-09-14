import type { CTRFReport, Summary, TestStatus } from 'ctrf';
import { InvalidOptionArgumentError } from '@commander-js/extra-typings';
import type { PathLike } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_AIVA_URL, DEFAULT_POLL_PERIOD } from './constants.js';
import { getBatchStatus, getBatchStatusRaw } from './aiva-api.js';

export interface AIVAOptions {
    apiKey: string;
    aivaUrl?: string;
    pollPeriod?: number;
    format?: 'ctrf' | 'junit';
    verbose?: boolean;
    logger?: AIVALogger;
}

export interface AIVALogger {
    logInfo: (message: string) => void;
    logDebug: (message: string) => void;
}

export interface AIVAReport {
    success: boolean;
    reportContent: string;
    parsedReport: CTRFReport;
}

export interface AIVAErrorResponse {
    type: string;
    title: string;
    status: number;
    errors: Record<string, string[]>;
}

export async function waitForBatchCompleted(executionId: string, options: AIVAOptions): Promise<AIVAReport> {
    const aivaUrl = options.aivaUrl || DEFAULT_AIVA_URL;
    let batchStatus = await getBatchStatus(aivaUrl, options.apiKey, executionId);
    const previousStatuses = new Map<string, string>();
    while (isTestBatchRunning(batchStatus)) {
        await sleep(options.pollPeriod || DEFAULT_POLL_PERIOD);
        batchStatus = await getBatchStatus(aivaUrl, options.apiKey, executionId);
        if (options.verbose) options.logger?.logDebug(JSON.stringify(batchStatus, null, 4));
        logTestDeltas(batchStatus, previousStatuses, options.logger);
    }
    logBatchResults(batchStatus, options.logger);
    let batchResult: string;
    if (options.format == 'ctrf' || options.format == undefined) {
        batchResult = JSON.stringify(batchStatus, null, 4);
    } else {
        batchResult = await getBatchStatusRaw(aivaUrl, options.apiKey, executionId, options.format);
    }
    return { success: isBatchSuccessful(batchStatus), reportContent: batchResult, parsedReport: batchStatus };
}

/** @param {string} labelsInput
 * @param dummyPrevious - dummyPrevious argument is here for compatibility with commander option parsing. Without it
 * parseLabels could not be used as a parsing function in commander.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- commander option parser passes previous value
export function parseLabels(labelsInput: string, dummyPrevious: string[]): string[] {
    if (labelsInput.length == 0) {
        throw new InvalidOptionArgumentError('Choose at least one label to execute tests.');
    }
    const labels = labelsInput
        .split(';')
        .map((s: string): string => s.trim())
        .filter((label: string) => label.length > 0);

    if (labels.length === 0) {
        throw new InvalidOptionArgumentError('At least one non-empty label must be specified.');
    }
    return labels;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- commander option parser passes previous value
export function validateAivaApiKey(key: string, dummyPrevious: string): string {
    if (key.length == 0) {
        throw new InvalidOptionArgumentError('Add an AIVA API Key via "-k <API_KEY>, so you can access the AIVA API.');
    }
    if (!key.startsWith('aiva_')) {
        throw new InvalidOptionArgumentError('Incorrect format of AIVA API Key. Correct format: "aiva_..."');
    }
    return key;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- commander option parser passes previous value
export function validateVariablesOverrides(key: string, dummyPrevious: object): object {
    if (key === '') {
        return {};
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(key);
    } catch (e) {
        throw new InvalidOptionArgumentError(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new InvalidOptionArgumentError('Expected a JSON object, e.g. {"username": "testuser"}');
    }
    return parsed;
}

/**
 * Ensures the output path is usable: parent directory exists, and if the path
 * already exists it must be a regular file (not a directory).
 */
export async function validateResultPath(filePath: string): Promise<void> {
    const resolved = path.resolve(filePath);
    const parent = path.dirname(resolved);
    let parentStat;
    let resolvedStat;
    try {
        parentStat = await stat(parent);
        resolvedStat = await stat(resolved);
    } catch (e) {
        const err = e as NodeJS.ErrnoException;
        if (err.code != 'ENOENT') {
            throw e;
        }
    }
    if (!parentStat || !parentStat.isDirectory()) {
        throw new Error(`Result path parent is not a directory or doesn't exist: ${parent}`);
    }
    if (resolvedStat && resolvedStat.isDirectory()) {
        throw new Error(`Path ${filePath} is a directory, not a file`);
    }
}

export function getResultFormatByPath(filePath: PathLike): 'ctrf' | 'junit' {
    const extension = path.extname(String(filePath)).toLowerCase();
    if (extension === '.json') {
        return 'ctrf';
    } else if (extension === '.xml') {
        return 'junit';
    } else {
        return 'ctrf';
    }
}

export function createReportFilePath(format: string | undefined, filePath: PathLike, logger: AIVALogger | undefined): string {
    const extension = path.extname(String(filePath)).toLowerCase();
    if (format === 'junit' && extension === '.json') {
        logger?.logInfo('Changed report file extenstion to ".xml" from ".json" to match JUnit format.');
        return String(filePath).replace('.json', '.xml');
    }
    return filePath as string;
}

/**
 * @param seconds How long to sleep for in seconds.
 */
export function sleep(seconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

/**
 * @param batchStatusResponse - Response of AIVA API Get Batch Status call in CTRF format
 * @returns {Boolean} True if there are no more pending tests
 */
export function isTestBatchRunning(batchStatusResponse: CTRFReport): boolean {
    const pending = batchStatusResponse?.results?.summary?.pending ?? 0;
    return pending > 0;
}

export function isInRange(value: number, minValue: number, maxValue: number): boolean {
    return minValue <= value && value <= maxValue;
}

export function logBatchResults(batchResults: CTRFReport, logger?: AIVALogger): void {
    const summary: Summary = batchResults.results.summary;
    const startMs: number | undefined = summary.start;
    const stopMs: number | undefined = summary.stop;
    const duration = startMs !== undefined && stopMs !== undefined ? formatEpochDurationMs(startMs, stopMs) : 'n/a';
    logger?.logInfo(`Total: ${summary.tests}, Passed: ${summary.passed}, Failed: ${summary.failed}, Skipped: ${summary.skipped}, Duration: ${duration}`);
}

const TERMINAL_STATUSES = new Set<TestStatus>(['passed', 'failed', 'skipped']);

function logTestDeltas(batchStatus: CTRFReport, previousStatuses: Map<string, string>, logger?: AIVALogger): void {
    const tests = batchStatus.results.tests;
    const enqueued = tests.filter((t) => t.rawStatus === 'Enqueued').length;
    const running = tests.filter((t) => t.rawStatus === 'Running').length;
    const s = batchStatus.results.summary;
    logger?.logInfo(`Polling: ${enqueued} enqueued, ${running} running, ${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped`);
    for (const test of tests) {
        const prev = previousStatuses.get(test.name);
        const current = test.rawStatus ?? test.status;
        if (prev !== current) {
            if (current === 'Running') {
                logger?.logInfo(`  ▶️ ${test.name} started`);
            } else if (TERMINAL_STATUSES.has(test.status)) {
                const icon = test.status === 'passed' ? '✅' : test.status === 'skipped' ? '⏭️' : '❌';
                const reason = test.message ? `: ${test.message}` : '';
                const link = (test.extra as Record<string, string> | undefined)?.testResultLink;
                logger?.logInfo(`  ${icon} ${test.name} (${current})${reason}${link ? ` — ${link}` : ''}`);
            }
        }
        previousStatuses.set(test.name, current);
    }
}

export function isBatchSuccessful(batchStatus: CTRFReport): boolean {
    if (batchStatus?.results?.summary?.failed > 0) {
        return false;
    }
    const tests = batchStatus.results.tests;
    return tests.every((test) => test.rawStatus !== 'FailedToStart');
}

/**
 * @param startEpochMs - Unix epoch milliseconds (e.g. Date.getTime())
 * @param endEpochMs - Unix epoch milliseconds
 * @returns Duration as "Xh YYm ZZs" with minutes and seconds zero-padded to 2 digits
 */
function formatEpochDurationMs(startEpochMs: number, endEpochMs: number | null): string {
    if (endEpochMs == null) {
        return 'n/a';
    }
    const totalSec = Math.floor(Math.abs(endEpochMs - startEpochMs) / 1000);
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}
