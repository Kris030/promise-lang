import getKeybindingsServiceOverride from '@codingame/monaco-vscode-keybindings-service-override';
import { EditorApp, EditorAppConfig } from 'monaco-languageclient/editorApp';
import { LanguageClientConfig, LanguageClientWrapper } from 'monaco-languageclient/lcwrapper';
import { MonacoVscodeApiConfig, MonacoVscodeApiWrapper } from 'monaco-languageclient/vscodeApiWrapper';
import { configureDefaultWorkerFactory } from 'monaco-languageclient/workerFactory';
import { LogLevel } from 'vscode';
import exampleDataModel from './example.promiselang'

export type PromiseLangAppConfig = {
    vscodeApiConfig: MonacoVscodeApiConfig;
    languageClientConfig: LanguageClientConfig;
    editorAppConfig: EditorAppConfig;
}

export const setupConfigExtended = (): PromiseLangAppConfig => {
    const extensionFilesOrContents = new Map<string, string | URL>();
    extensionFilesOrContents.set('/language-configuration.json', new URL('../../language-configuration.json', import.meta.url));
    extensionFilesOrContents.set('/promise-lang-grammar.json', new URL('../../syntaxes/promise-lang.tmLanguage.json', import.meta.url));

    const loadPromiseLangWorker = () => {
        return new Worker(new URL('../language/runner/lsp-browser', import.meta.url), {
            type: 'module',
            name: 'PromiseLang Language Server'
        })
    };

    const worker = loadPromiseLangWorker();

    const editorAppConfig: EditorAppConfig = {
        logLevel: LogLevel.Debug,
        codeResources: {
            modified: {
                text: exampleDataModel,
                uri: '/workspace/example.promiselang',
            }
        }
    };

    const vscodeApiConfig: MonacoVscodeApiConfig = {
        $type: 'extended',
        viewsConfig: {
            $type: 'EditorService',
        },
        logLevel: LogLevel.Debug,
        advanced: {
            enableExtHostWorker: true
        },
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        serviceOverrides: {
            ...getKeybindingsServiceOverride()
        },
        userConfiguration: {
            json: JSON.stringify({
                // 'workbench.colorTheme': 'Default Dark Modern',
                // 'editor.guides.bracketPairsHorizontal': 'active',
                // 'editor.wordBasedSuggestions': 'off',
                'editor.experimental.asyncTokenization': true,
                'vitest.disableWorkspaceWarning': true
            })
        },
        monacoWorkerFactory: configureDefaultWorkerFactory,
        extensions: [{
            config: {
                name: 'promise-lang-web',
                publisher: 'generator-langium',
                version: '1.0.0',
                engines: {
                    vscode: '*'
                },
                contributes: {
                    languages: [{
                        id: 'promise-lang',
                        extensions: [
                            '.promiselang'
                        ],
                        configuration: './language-configuration.json'
                    }],
                    grammars: [{
                        language: 'promise-lang',
                        scopeName: 'source.promise-lang',
                        path: './promise-lang-grammar.json'
                    }]
                }
            },
            filesOrContents: extensionFilesOrContents,
        }]
    };

    const languageClientConfig: LanguageClientConfig = {
        languageId: "promise-lang",
        logLevel: LogLevel.Debug,
        clientOptions: {
            documentSelector: ['promise-lang']
        },
        connection: {
            options: {
                $type: 'WorkerDirect',
                worker: worker
            },
        }
    }

    return {
        editorAppConfig,
        vscodeApiConfig,
        languageClientConfig,
    }
};

try {
    const appConfig = setupConfigExtended();

    // perform global init
    const apiWrapper = new MonacoVscodeApiWrapper(appConfig.vscodeApiConfig);
    await apiWrapper.start();

    // init language client
    const lcWrapper = new LanguageClientWrapper(appConfig.languageClientConfig);
    await lcWrapper.start();

    // Create and start the editor app
    const editorApp = new EditorApp(appConfig.editorAppConfig);
    const htmlContainer = document.getElementById('monaco-editor-root')!;
    await editorApp.start(htmlContainer);
} catch (e) {
    console.error(e);
}
