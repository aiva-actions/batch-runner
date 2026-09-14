#!/usr/bin/env node
import { Command, Option } from '@commander-js/extra-typings';
import { triggerBatch } from './aiva-api.js';
import {
    validateAivaApiKey,
    isInRange,
    waitForBatchCompleted,
    validateResultPath,
    validateVariablesOverrides,
    getResultFormatByPath,
    createReportFilePath,
    AIVAReport,
} from './helpers.js';
import type { AIVAOptions } from './helpers.js';
import { writeFile } from 'node:fs/promises';
import yoctoSpinner from 'yocto-spinner';
import path from 'node:path';
import { MIN_POLL_SECONDS, MAX_POLL_SECONDS } from './constants.js';

const program = new Command();
program
    .name('runner')
    .version('0.0.1')
    .description('Triggers a defined AIVA batch and waits for its results.')
    .requiredOption('-k, --api-key <key>', 'AIVA API Key', validateAivaApiKey, '')
    .requiredOption('--batch-id <id>', 'ID of the defined batch to trigger.')
    .option(
        '--global-variables-overrides <JSON>',
        'Optional, JSON object applied to all tests in the batch {"username": "testuser"}. Merged over the overrides stored on the batch; a variable named here wins.',
        validateVariablesOverrides,
    )
    .option('-p, --poll-period <seconds>', 'Optional, Seconds to wait between status polls. Must be between 5 and 60.', '10')
    .option(
        '-u --aiva-url <URL>',
        'Optional, AIVA API base URL. The batch is triggered via {url}/v2/batches/{batchId}/trigger and status is polled from {url}/v2/batch-executions/{executionId}.',
        'https://api.aiva.works/',
    )
    .addOption(new Option('-F, --result-format <format>', 'Optional, format of the batch status result.').choices(['ctrf', 'junit']))
    .option(
        '-f --result-path <filepath>',
        'Optional, Path where the final CTRF or JUnit is written and uploaded as the batch-status artifact.',
        './batch-results.json',
    )
    .option('-v, --verbose', 'Optional, display verbose (debug) output')
    .option('--no-wait', 'Optional, start the batch and exit immediately without waiting for results.')
    .action(async (options) => {
        const aivaOptions: AIVAOptions = {
            apiKey: options.apiKey,
            aivaUrl: options.aivaUrl,
            pollPeriod: parseInt(options.pollPeriod),
            format: options.resultFormat ? options.resultFormat : getResultFormatByPath(options.resultPath),
            verbose: options.verbose,
            logger: {
                logDebug: (message: string): void => console.debug(message),
                logInfo: (message: string): void => console.info(message),
            },
        };

        if (!isInRange(parseInt(options.pollPeriod, 10), MIN_POLL_SECONDS, MAX_POLL_SECONDS)) {
            program.error(`Poll period is invalid. Value must be between ${MIN_POLL_SECONDS} and ${MAX_POLL_SECONDS}.`, { exitCode: 2 });
        }

        try {
            await validateResultPath(options.resultPath);
        } catch (e) {
            program.error(e instanceof Error ? e.message : String(e), { exitCode: 2 });
        }
        aivaOptions.logger?.logInfo(
            `Triggering batch ${options.batchId} on ${options.aivaUrl} with global overrides: ${JSON.stringify(options.globalVariablesOverrides ?? {})}`,
        );
        const batchInfo = await triggerBatch(options.aivaUrl, options.apiKey, options.batchId, options.globalVariablesOverrides);
        aivaOptions.logger?.logInfo(`Batch execution started with ID: ${batchInfo.executionId}`);
        if (!options.wait) {
            return;
        }

        const spinner = yoctoSpinner({ text: 'Waiting for batch results...' });

        spinner.start();
        let report: AIVAReport;
        try {
            report = await waitForBatchCompleted(batchInfo.executionId, aivaOptions);
        } finally {
            spinner.stop();
        }

        options.resultPath = createReportFilePath(options.resultFormat, options.resultPath, aivaOptions.logger);
        await writeFile(path.resolve(options.resultPath), report.reportContent, 'utf-8');

        if (!report.success) {
            program.error('Batch failed due to failed tests.', { exitCode: 1 });
        }
    });

program.parseAsync();
