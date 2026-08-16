import { AstNodeDescription, DefaultScopeComputation, LangiumDocument } from "langium";
import { CancellationToken } from "vscode-jsonrpc";

export class PromiseLangScopeComputation extends DefaultScopeComputation {
    override async collectExportedSymbols(document: LangiumDocument, cancelToken?: CancellationToken): Promise<AstNodeDescription[]> {
        // if (document.uri === builtinsURI) {
        return super.collectExportedSymbols(document, cancelToken);
        // } else
        //     return [];
    }
}
