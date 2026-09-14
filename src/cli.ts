#!/usr/bin/env node
import { Command, Option } from '@commander-js/extra-typings';
import { executeBatch } from './aiva-api.js';
import {
    validateAivaApiKey,
    parseLabels,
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
    .description('Runner for AIVA tests.')
    .requiredOption('-k, --api-key <key>', 'AIVA API Key', validateAivaApiKey, '')
    .option(
        '-l, --labels <labels>',
        'Semicolon-separated labels that select which tests run (e.g. smoke;regression). Required unless --batch-id is provided.',
        parseLabels,
    )
    .option('--batch-id <id>', 'Optional, run a specific batch by its ID instead of selecting tests by labels.')
    .option('-n, --max-number-of-agents <number>', 'Optional, Maximum number of agents the batch may use. Defaults to the AIVA backend default when omitted.')
    .option('-b, --batch-name <name>', 'Optional, custom batch name.', '')
    .option(
        '--global-variables-overrides <JSON>',
        'Optional, JSON object applied to all tests in the batch {"username": "testuser"}. With --batch-id it is merged over the overrides stored on the batch.',
        validateVariablesOverrides,
    )
    .option(
        '--variables-overrides-per-test <JSON>',
        'Optional, JSON object mapping test IDs to variable overrides. {"123e4567-e89b-12d3-a456-426614174000": { "user": "otheruser", "label": "success" }}',
        validateVariablesOverrides,
    )
    .option('-g, --gateway-name <gateway-name>', 'Optional, Gateway name used by aiva-node during the test.')
    .option('-p, --poll-period <seconds>', 'Optional, Seconds to wait between status polls. Must be between 5 and 60.', '10')
    .option(
        '-u --aiva-url <URL>',
        'Optional, AIVA API base URL. The batch starts via the v2 batch endpoints and status is polled from {url}/v2/batch-executions/{executionId}.',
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

        if (!options.labels && !options.batchId) {
            program.error('Either --labels or --batch-id must be provided.', { exitCode: 2 });
        }

        if (options.labels && options.batchId) {
            program.error('--labels and --batch-id are mutually exclusive; provide only one.', { exitCode: 2 });
        }

        if (options.batchId) {
            const disallowedOverrides: string[] = [];
            if (program.getOptionValueSource('maxNumberOfAgents') === 'cli') {
                disallowedOverrides.push('--max-number-of-agents');
            }
            if (options.variablesOverridesPerTest) {
                disallowedOverrides.push('--variables-overrides-per-test');
            }
            if (options.gatewayName) {
                disallowedOverrides.push('--gateway-name');
            }
            if (disallowedOverrides.length > 0) {
                program.error(
                    `When --batch-id is provided, these options cannot be overridden: ${disallowedOverrides.join(', ')}. Only --batch-name and --global-variables-overrides may be overridden.`,
                    { exitCode: 2 },
                );
            }
        }

        if (!isInRange(parseInt(options.pollPeriod, 10), MIN_POLL_SECONDS, MAX_POLL_SECONDS)) {
            program.error(`Poll period is invalid. Value must be between ${MIN_POLL_SECONDS} and ${MAX_POLL_SECONDS}.`, { exitCode: 2 });
        }

        try {
            await validateResultPath(options.resultPath);
        } catch (e) {
            program.error(e instanceof Error ? e.message : String(e), { exitCode: 2 });
        }
        aivaOptions.logger?.logInfo(`Executing test batch on ${options.aivaUrl} with parameters:
        ${JSON.stringify(
            {
                aivaUrl: options.aivaUrl,
                batchName: options.batchName,
                batchId: options.batchId,
                labels: options.labels,
                maxNumberOfAgents: options.maxNumberOfAgents,
                globalOverrides: options.globalVariablesOverrides,
                perTestOverrides: options.variablesOverridesPerTest,
                gatewayName: options.gatewayName,
            },
            null,
            4,
        )}`);
        const batchInfo = await executeBatch(
            options.aivaUrl,
            options.apiKey,
            options.labels,
            options.maxNumberOfAgents,
            options.batchName,
            options.globalVariablesOverrides,
            options.variablesOverridesPerTest,
            options.gatewayName,
            options.batchId,
        );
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
