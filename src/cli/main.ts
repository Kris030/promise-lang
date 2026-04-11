import { PromiseLangLanguageMetaData } from '../../gen/language/generated/module.js';
import { createPromiseLangServices } from '../language/promise-lang-module.js';

import { DefaultJsonSerializer, TextDocument, URI } from 'langium';
import { NodeFileSystem } from 'langium/node';

import { Diagnostic } from 'vscode-languageserver';

import { Command } from 'commander';
import chalk from 'chalk';

import * as path from 'node:path';
import * as fs from 'node:fs';
import { builtinsURI } from '../language/workspacemanager.js';
import { builtinSource } from '../language/builtins.js';

const colors = {
    error: chalk.red,
    warning: chalk.rgb(251, 255, 0),
    info: chalk.blue,
    pass: chalk.green,
};

async function validateAction(fileName: string): Promise<void> {
    const services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const extensions = services.LanguageMetaData.fileExtensions;
    if (!extensions.includes(path.extname(fileName))) {
        console.info(colors.error(`Please choose a file with one of these extensions: ${extensions.toString()}.`));
        process.exit(1);
    }

    if (!fs.existsSync(fileName)) {
        console.info(colors.error(`File ${fileName} does not exist.`));
        process.exit(1);
    }

    const builtinsDoc = services.shared.workspace.LangiumDocuments.createDocument(builtinsURI, builtinSource);
    const document = await services.shared.workspace.LangiumDocuments.getOrCreateDocument(URI.file(path.resolve(fileName)));
    await services.shared.workspace.DocumentBuilder.build([builtinsDoc, document], { validation: false });

    checkValidationResults(document.diagnostics, document.textDocument);
}

async function printAction(fileName: string): Promise<void> {
    const services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const extensions = services.LanguageMetaData.fileExtensions;
    if (!extensions.includes(path.extname(fileName))) {
        console.info(colors.error(`Please choose a file with one of these extensions: ${extensions.toString()}.`));
        process.exit(1);
    }

    if (!fs.existsSync(fileName)) {
        console.info(colors.error(`File ${fileName} does not exist.`));
        process.exit(1);
    }

    const builtinsDoc = services.shared.workspace.LangiumDocuments.createDocument(builtinsURI, builtinSource);
    const document = await services.shared.workspace.LangiumDocuments.getOrCreateDocument(URI.file(path.resolve(fileName)));
    await services.shared.workspace.DocumentBuilder.build([builtinsDoc, document], { validation: false });

    const jsonDeSer = new DefaultJsonSerializer(services);
    const json = jsonDeSer.serialize(document.parseResult.value, { space: 2 });

    console.info(colors.info(json));
}

function checkValidationResults(diagnostics: Diagnostic[] | undefined, textDocument: TextDocument) {
    if (diagnostics === undefined || diagnostics.length === 0)
        return;

    let error = false;

    const validationErrors = diagnostics.filter(e => e.severity === 1);
    if (validationErrors.length > 0) {
        error = true;
        console.info(colors.error('There are errors:'));
        for (const validation of validationErrors) {
            console.info(colors.error(
                `line ${validation.range.start.line + 1}: ${validation.message} [${textDocument.getText(validation.range)}]`
            ));
        }
        console.info();
    }

    const validationWarnings = diagnostics.filter(e => e.severity === 2);
    if (validationWarnings.length > 0) {
        error = true;
        console.info(colors.warning('There are warnings:'));
        for (const validation of validationWarnings) {
            console.info(colors.warning(
                `line ${validation.range.start.line + 1}: ${validation.message} [${textDocument.getText(validation.range)}]`
            ));
        }
        console.info();
    }

    const validationInfos = diagnostics.filter(e => e.severity === 3);
    if (validationInfos.length > 0) {
        console.info(colors.info('There are infos:'));
        for (const validation of validationInfos) {
            console.info(colors.info(
                `line ${validation.range.start.line + 1}: ${validation.message} [${textDocument.getText(validation.range)}]`
            ));
        }
    }

    if (!error)
        console.info(colors.pass('Complience check successful!'));
}

async function tokenizeAction(fileName: string): Promise<void> {
    const services = createPromiseLangServices(NodeFileSystem).PromiseLang;

    const extensions = services.LanguageMetaData.fileExtensions;
    if (!extensions.includes(path.extname(fileName))) {
        console.info(colors.error(`Please choose a file with one of these extensions: ${extensions.toString()}.`));
        process.exit(1);
    }

    if (!fs.existsSync(fileName)) {
        console.info(colors.error(`File ${fileName} does not exist.`));
        process.exit(1);
    }

    const document = await services.shared.workspace.LangiumDocuments.getOrCreateDocument(URI.file(path.resolve(fileName)));
    await services.shared.workspace.DocumentBuilder.build([document], { validation: true });

    const textDocument = document.textDocument;

    const tokenizationResult = services.parser.Lexer.tokenize(textDocument.getText());

    console.info(colors.info('Tokens:'))
    let line = 0;
    let lineTokens = '';
    for (const t of tokenizationResult.tokens) {
        if (t.startLine !== line) {
            console.info(colors.info(lineTokens));
            line = t.startLine ?? (line + 1);
            lineTokens = '';
        }

        lineTokens += `${t.tokenType.name} `;
    }

    if (tokenizationResult.errors.length !== 0)
        console.info(colors.error('There are errors:'));

    for (const error of tokenizationResult.errors) {
        console.info(colors.error(
            `line ${error.line === undefined ? "?" : error.line + 1}: ${error.message}`
        ));
    }
}

const fileExtensions = PromiseLangLanguageMetaData.fileExtensions.join(', ');

const program = new Command();
program.command('validate')
    .argument('<file>', `source file(possible file extensions: ${fileExtensions})`)
    .description('Validates the input file.')
    .action(validateAction);

program.command('printAST')
    .argument('<file>', `source file(possible file extensions: ${fileExtensions})`)
    .description('Prints the AST.')
    .action(printAction);

program.command('tokenize')
    .argument('<file>', `source file(possible file extensions: ${fileExtensions})`)
    .description('Tokenizes the input file and outputs tokens.')
    .action(tokenizeAction);

program.parse(process.argv);
