import { createDefaultModule, createDefaultSharedModule, type DefaultSharedModuleContext, type LangiumServices, type LangiumSharedServices, type PartialLangiumServices } from 'langium/lsp';
import { PromiseLangGeneratedModule, PromiseLangGeneratedSharedModule } from './generated/module.js';
import { type ControlFlowService, CachedControlFlowService } from './controlflow.js';
import { PromiseLangValidator, registerValidationChecks } from './validator.js';
import { PromiseLangSemanticTokenProvider } from './semantic-token-provider.js';
import { CachedVerificationService, VerificationService } from './verify.js';
import { PromiseLangInlayHintProvider } from './inlay-hint-provider.js';
import { PromiseLangNodeKindProvider } from './node-kind-provider.js';
import { PromiseLangScopeComputation } from './scope-computation.js';
import { PromiseLangSignatureHelper } from './signature-provider.js';
import { PromiseLangWorkspaceManager } from './workspacemanager.js';
import { ConstEvaluator, CachedConstEvaluator } from './eval.js';
import { PromiseLangHoverProvider } from './hover-provider.js';
import { PromiseLangScopeProvider } from './scope-provider.js';
import { CachedTypeService, TypeService, } from './types.js';
import { DeepPartial, type Module, inject } from 'langium';
// import PromiseLangFormatter from './formatter.js';

export type PromiseLangAddedServices = {
    VerificationService: VerificationService;
    ControlFlowService: ControlFlowService;
    ConstEvaluator: ConstEvaluator;
    TypeService: TypeService;

    validation: {
        Validator: PromiseLangValidator;
    };

    references: {
        ScopeComputation: PromiseLangScopeComputation;
        ScopeProvider: PromiseLangScopeProvider;
    };

    lsp: {
        SemanticTokenProvider: PromiseLangSemanticTokenProvider;
        InlayHintProvider: PromiseLangInlayHintProvider;
        HoverProvider: PromiseLangHoverProvider;
    };

};

export type PromiseLangServices = LangiumServices & PromiseLangAddedServices;

export const PromiseLangModule: Module<PromiseLangServices, PartialLangiumServices & PromiseLangAddedServices> = {
    VerificationService: services => new CachedVerificationService(services),
    ControlFlowService: services => new CachedControlFlowService(services),
    ConstEvaluator: services => new CachedConstEvaluator(services),
    TypeService: services => new CachedTypeService(services),

    validation: {
        Validator: services => new PromiseLangValidator(services),
    },
    references: {
        ScopeComputation: services => new PromiseLangScopeComputation(services),
        ScopeProvider: services => new PromiseLangScopeProvider(services),
    },

    lsp: {
        SemanticTokenProvider: services => new PromiseLangSemanticTokenProvider(services),
        InlayHintProvider: services => new PromiseLangInlayHintProvider(services),
        HoverProvider: services => new PromiseLangHoverProvider(services),
        SignatureHelp: services => new PromiseLangSignatureHelper(services),
        // Formatter: (/* services */) => new PromiseLangFormatter(/* services */),
    },

    /* documentation: {
        TODO: DocumentationProvider
    } */
};

export type PromiseLangSharedServices = LangiumSharedServices;

export const PromiseLangSharedModule: Module<PromiseLangSharedServices, DeepPartial<PromiseLangSharedServices>> = {
    workspace: {
        WorkspaceManager: services => new PromiseLangWorkspaceManager(services)
    },
    lsp: {
        NodeKindProvider: () => new PromiseLangNodeKindProvider(),
    },
}

export function createPromiseLangServices(context: DefaultSharedModuleContext): {
    shared: LangiumSharedServices;
    PromiseLang: PromiseLangServices;
} {

    const shared = inject( 
        createDefaultSharedModule(context),
        PromiseLangGeneratedSharedModule,
        PromiseLangSharedModule,
    );

    const PromiseLang = inject(
        createDefaultModule({ shared }),
        PromiseLangGeneratedModule,
        PromiseLangModule,
    );

    shared.ServiceRegistry.register(PromiseLang);
    registerValidationChecks(PromiseLang);

    if (!context.connection) {
        // We don't run inside a language server
        // Therefore, initialize the configuration provider instantly
        shared.workspace.ConfigurationProvider.initialized({});
    }

    return { shared, PromiseLang, };
}
