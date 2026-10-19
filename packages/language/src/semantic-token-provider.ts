import { LangiumGrammarSemanticTokenProvider } from "langium/grammar";
import { SemanticTokenTypes } from "vscode-languageserver";
import { SemanticTokenAcceptor } from "langium/lsp";
import { AstNode, CstUtils } from "langium";
import * as ast from './generated/ast.js';

export class PromiseLangSemanticTokenProvider extends LangiumGrammarSemanticTokenProvider {

    protected override highlightElement(node: AstNode, acceptor: SemanticTokenAcceptor): void {
        if (ast.isIntLiteral(node) || ast.isFloatLiteral(node) || ast.isBooleanLiteral(node)) {
            acceptor({
                node,
                property: 'val',
                type: SemanticTokenTypes.number,
            });

            return;
        }

        if (ast.isCharLiteral(node) || ast.isStringLiteral(node)) {
            acceptor({
                node,
                property: 'val',
                type: SemanticTokenTypes.string,
            });

            return;
        }

        if (ast.isTySpecStructRef(node)) {
            acceptor({
                node,
                property: 'struct',
                type: SemanticTokenTypes.type,
            });

            return;
        }

        if (ast.isCallable(node)) {
            acceptor({
                node,
                property: 'name',
                type: SemanticTokenTypes.function,
            });

            return;
        }

        if (ast.isBinaryExpr(node)) {
            if (!node.$cstNode)
                return;

            for (const cst of CstUtils.flattenCst(node.$cstNode).filter(n => n.text === node.operator)) {
                acceptor({
                    cst,
                    type: SemanticTokenTypes.operator,
                });
            }

            return;
        }

        if (ast.isPrefixUnaryExpr(node)) {
            acceptor({
                node,
                property: 'operator',
                type: SemanticTokenTypes.operator,
            });

            return;
        }

        if (ast.isMemberAccessSuffix(node)) {
            if (!node.$cstNode)
                return;

            const cst = CstUtils.flattenCst(node.$cstNode).head();

            if (!cst)
                return;

            acceptor({
                cst,
                type: SemanticTokenTypes.operator,
            });

            return;
        }

        if (ast.isArraySizeExpression(node) && node.memberRef) {
            acceptor({
                node,
                property: 'memberRef',
                type: SemanticTokenTypes.property,
            });

            return;
        }

        if (ast.isExpressionStmt(node)) {
            acceptor({
                node,
                property: 'discardReturn',
                type: SemanticTokenTypes.keyword,
            });

            return;
        }

        if (ast.isNamedPromiseAttachment(node)) {
            acceptor({
                node,
                property: 'promise',
                type: SemanticTokenTypes.function,
            });

            return;
        }

        if (ast.isVariableDeclaration(node)) {
            acceptor({
                node,
                property: 'name',
                type: SemanticTokenTypes.variable,
            });

            return;
        }

        if (ast.isParameterDeclaration(node)) {
            acceptor({
                node,
                property: 'name',
                type: SemanticTokenTypes.parameter,
            });

            return;
        }

        if (ast.isStructDeclaration(node)) {
            acceptor({
                node,
                property: 'name',
                type: SemanticTokenTypes.struct
            });
        }

        if (ast.isStructLiteral(node)) {
            acceptor({
                node,
                property: 'ty',
                type: SemanticTokenTypes.struct,
            });

            return;
        }

        if (ast.isMemberAccessSuffix(node)) {
            acceptor({
                node,
                property: 'member',
                type: SemanticTokenTypes.property,
            });

            return;
        }

        if (ast.isPromiseCheckExpr(node)) {
            if (!node.$cstNode)
                return;

            const ns = CstUtils.flattenCst(node.$cstNode).filter(n => n.text === '#' || n.text === '?');
            for (const cst of ns) {
                acceptor({
                    cst,
                    type: SemanticTokenTypes.operator,
                });
            }

            return;
        }

        if (ast.isStructMemberDeclaration(node)) {
            acceptor({
                node,
                property: 'name',
                type: SemanticTokenTypes.property,
            });

            return;
        }

        if (ast.isStructLiteralMember(node)) {
            acceptor({
                node,
                property: 'member',
                type: SemanticTokenTypes.property,
            });

            return;
        }

        if (ast.isPromiseSubjectReference(node) && node.$cstNode) {
            acceptor({
                cst: node.$cstNode,
                type: SemanticTokenTypes.keyword,
            });

            return;
        }

        if (ast.isPromiseCheckExpr(node)) {
            acceptor({
                node: node,
                property: 'var',
                type: SemanticTokenTypes.variable,
            });

            return;
        }

        if (ast.isElementReferenceExpr(node)) {
            let type;
            if (ast.isParameterDeclaration(node.element.ref))
                type = SemanticTokenTypes.parameter;
            else if (ast.isVariableDeclaration(node.element.ref))
                type = SemanticTokenTypes.variable;
            else if (ast.isCallable(node.element.ref))
                type = SemanticTokenTypes.function;
            else if (ast.isStructMemberDeclaration(node.element.ref))
                type = SemanticTokenTypes.property;

            if (type) {
                acceptor({
                    node,
                    property: 'element',
                    type,
                });
            }

            return;
        }
    }
}
