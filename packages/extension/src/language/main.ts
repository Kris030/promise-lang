import { startLanguageServer } from 'langium/lsp';
import { NodeFileSystem } from 'langium/node';
import { createConnection, ProposedFeatures } from 'vscode-languageserver/node.js';
import { createPromiseLangServices } from 'promise-lang-language';

// Create a connection to the client
const connection = createConnection(ProposedFeatures.all);

connection.onRequest('toggle-inlay-verification-points', () => {
    const ip = services.lsp.InlayHintProvider;
    ip.showVerificationPoints = !ip.showVerificationPoints;
});

// Inject the shared services and language-specific services
const { PromiseLang: services } = createPromiseLangServices({ connection, ...NodeFileSystem });

// Start the language server with the shared services
startLanguageServer(services.shared);
