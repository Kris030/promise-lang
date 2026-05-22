import { CompletionItemKind, SymbolKind } from 'vscode-languageserver';
import { AstNode, AstNodeDescription } from "langium";
import { NodeKindProvider } from "langium/lsp";
import * as ast from "./generated/ast.js";

export class PromiseLangNodeKindProvider implements NodeKindProvider {
    getSymbolKind(node: AstNode | AstNodeDescription): SymbolKind {
        if (ast.isStructDeclaration(node))
            return SymbolKind.Struct;

        if (ast.isFunctionDefinition(node))
            return SymbolKind.Function;

        if (ast.isVariableDeclaration(node) || ast.isParameterDeclaration(node))
            return SymbolKind.Variable;

        if (ast.isStructMemberDeclaration(node))
            return SymbolKind.Field;

        return SymbolKind.Field;
    }

    getCompletionItemKind(node: AstNode | AstNodeDescription): CompletionItemKind {
        if (ast.isStructDeclaration(node) || ((node as AstNodeDescription).type as keyof ast.PromiseLangAstType) === 'StructDeclaration')
            return CompletionItemKind.Struct;

        if (ast.isFunctionDefinition(node) || ((node as AstNodeDescription).type as keyof ast.PromiseLangAstType) === 'FunctionDefinition')
            return CompletionItemKind.Function;

        if (ast.isStructMemberDeclaration(node) || ((node as AstNodeDescription).type as keyof ast.PromiseLangAstType) === 'StructMemberDeclaration')
            return CompletionItemKind.Field;

        if (ast.isVariableDeclaration(node) || ((node as AstNodeDescription).type as keyof ast.PromiseLangAstType) === 'VariableDeclaration' ||
            ast.isParameterDeclaration(node) || ((node as AstNodeDescription).type as keyof ast.PromiseLangAstType) === 'ParameterDeclaration')
            return CompletionItemKind.Variable;

        return CompletionItemKind.Reference;
    }
}
