import { startLanguageServer } from 'langium/lsp';
import { NodeFileSystem } from 'langium/node';
import { createConnection, ProposedFeatures } from 'vscode-languageserver/node.js';
import { createPromiseLangServices } from '../promise-lang-module.js';

const connection = createConnection(ProposedFeatures.all);
const { PromiseLang: services } = createPromiseLangServices({ connection, ...NodeFileSystem });

startLanguageServer(services.shared);
