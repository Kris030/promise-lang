import {
    AstNode,
    DefaultWorkspaceManager,
    LangiumDocument,
    LangiumDocumentFactory,
} from 'langium';

import { WorkspaceFolder } from 'vscode-languageserver';
import { LangiumSharedServices } from 'langium/lsp';
import { URI } from 'vscode-uri';

import { builtinTypesSource } from './builtins.js';

export const builtinsURI = URI.parse('builtin:///builtins.promiselang');

export class PromiseLangWorkspaceManager extends DefaultWorkspaceManager {

    private documentFactory: LangiumDocumentFactory;

    constructor(services: LangiumSharedServices) {
        super(services);
        this.documentFactory = services.workspace.LangiumDocumentFactory;
    }

    protected override async loadAdditionalDocuments(
        folders: WorkspaceFolder[],
        collector: (document: LangiumDocument<AstNode>) => void
    ): Promise<void> {
        await super.loadAdditionalDocuments(folders, collector);

        // Load our library using the `builtin` URI schema
        collector(this.documentFactory.fromString(builtinTypesSource, builtinsURI));
    }
}
