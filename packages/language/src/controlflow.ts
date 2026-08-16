import { PromiseLangServices } from "./promise-lang-module.js";
import { expandToNode, joinToNode } from "langium/generate";
import { CstUtils, DocumentSegment } from "langium";
import { isConstBooleanValue } from "./eval.js";
import { VerificationPoint } from "./verify.js";
import * as ast from './generated/ast.js';

// public getControlFlowGraph(fn: ast.FunctionDefinition, upTo: VerificationPoint): ControlFlowGraphNode {
//     const stmts: ControlFlowGraphNode[] = [
//         ...AstUtils
//             .streamAllContents(fn.stmts, {
//                 range: {
//                     start: fn.stmts.$cstNode?.range.start!,
//                     end: upTo.point.node.$cstNode?.range.end!,
//                 },
//             })
//             .filter(n => ast.isExpressionStmt(n) || ast.isAssignmentStmt(n) || ast.isReturnStmt(n))
//             .map(stmt => ({ stmt } as ControlFlowGraphNode)),

//         { stmt: 'final' } as ControlFlowGraphNode,
//     ];

//     for (let i = 0; i < stmts.length - 2; i++) {
//         const s1 = stmts[i], s2 = stmts[i + 1];
//         if (s1.stmt === 'final' || s2.stmt === 'final')
//             break;

//         const c1 = s1.stmt.$container! as ast.BlockStmt, c2 = s2.stmt.$container! as ast.BlockStmt;

//         // in the same block
//         if (c1 === c2 && (s1.stmt.$containerIndex ?? -2) + 1 === s2.stmt.$containerIndex) {
//             s1.next = s2;
//             continue;
//         }

//         const cc1 = c1.$container;
//         if (ast.isFunctionDefinition(cc1)) {
//             continue;
//         }

//         // last element of inner block and next element of outer block:
//         //     ...
//         //     doSmth1(); [s1]
//         // }
//         // doSmth2(); [s2]
//         // ...
//         if (cc1.$container === c2) {
//             if (ast.isIfStmt(cc1)) {
//                 s1.branches.push({
//                     node: s2,
//                     condition: cc1.condition,
//                     conditionNegated: c1 === cc1.else,
//                 });
//             } else if (ast.isLoopStmt(cc1)) {
//                 cc1;
//             } else if (ast.isWhileLoopStmt(cc1)) {
//                 cc1;
//             } else {
//                 cc1;
//             }
//         }
//     }

//     throw new Error("asd");

//     /* const p = AstUtils.getContainerOfType(upTo.point.node, ast.isStatement)!;

//     if (!(ast.isAssignmentStmt(p) || ast.isReturnStmt(p) || ast.isExpressionStmt(p))) {
//         throw new Error('expression control flow not yet implemented');
//     }

//     const b = AstUtils.getContainerOfType(p, ast.isBlockStmt)!;

//     let g: ControlFlowGraphNode = { stmt: p, };

//     for (let i = 0; i < (p.$containerIndex ?? 0); i++) {
//         const stmt = b.stmts[i];
//         if (ast.isDeclaration(stmt))
//             continue;

//         if (ast.isBlockStmt(stmt)) {
//             // for (const stmt of [...p.stmts].reverse()) {
//             //     g = inner(stmt);
//             // }

//             // p = p.$container;
//         } else if (ast.isIfStmt(stmt)) {

//             // const branches = [
//             //     {}
//             // ];

//             // g = { stmt: }

//             // p = p.$container;

//         } else if (ast.isLoopStmt(stmt)) {
//             throw new Error('Creating control flow graph not yet supported for ' + p.$type);
//         } else if (ast.isWhileLoopStmt(stmt)) {
//             throw new Error('Creating control flow graph not yet supported for ' + p.$type);
//         } else {
//             g = { stmt: stmt as ast.AssignmentStmt | ast.ReturnStmt | ast.ExpressionStmt, next: g };
//         }
//     }

//     return g; */
// }


// export type ControlFlowGraphNode = {
//     stmt: 'final' | ast.ExpressionStmt | ast.AssignmentStmt | ast.ReturnStmt;
//     next?: ControlFlowGraphNode;

//     branches: {
//         condition: ast.Expression;
//         conditionNegated: boolean;

//         node: ControlFlowGraphNode;
//     }[];
// };

export type BasicBlockBranch = {
    to: number;
    reachable: boolean | { e: ast.Expression; neg: boolean; };
};

export type BasicBlock = {
    readonly statements: (ast.Statement | ast.Expression)[];

    readonly branches: Set<BasicBlockBranch>;
};

export type ControlFlowGraph = {
    readonly blocks: BasicBlock[];

    readonly entry: number;
    readonly exit: number;
};

export const dumpCfg = (cfg: ControlFlowGraph) => {

    const blocks = cfg.blocks.map((b, i) => {

        const branches = [...b.branches.values()].map(br => {
            let label;

            if (br.reachable === true) {
                label = null;
            } else if (br.reachable === false) {
                label = 'unreachable';
            } else {
                label = br.reachable.e.$cstNode?.text ?? '';

                if (br.reachable.neg) {
                    label = `!${label}`;
                }
            }

            label = label ? ` [label="${label}"]` : undefined;

            return expandToNode`s${i}${i === cfg.entry ? 0 : b.statements.length - 1} -> s${br.to}0${label};`;
        });

        if (i === cfg.entry) {
            return expandToNode`
                subgraph cluster_b${i} {
                    label="entry";
                    s${i}0 [label="entry"];
                }
                ${joinToNode(branches, { appendNewLineIfNotEmpty: true })}
            `;
        }

        if (i === cfg.exit) {
            return expandToNode`
                subgraph cluster_b${i} {
                    label="exit";
                    s${i}0 [label="exit"];
                }
                ${joinToNode(branches, { appendNewLineIfNotEmpty: true })}
            `;
        }

        const stmts = b.statements.map((s, j) => expandToNode`
            s${i}${j} [label="${s.$cstNode?.text}"];
            ${j === b.statements.length - 1 ? undefined : `s${i}${j} -> s${i}${j + 1};`}
        `);

        const node = expandToNode`
            subgraph cluster_b${i} {
                label="b${i}";

                ${joinToNode(stmts, { appendNewLineIfNotEmpty: true })}
            }
        `;

        return expandToNode`
            ${node}
            ${joinToNode(branches, { appendNewLineIfNotEmpty: true })}

        `;
    });

    return expandToNode`
        digraph CFG {
            ${joinToNode(blocks, { appendNewLineIfNotEmpty: true })}
        }
    `;
};

class ControlFlowGraphBuildHelper {

    readonly blocks: BasicBlock[] = [];

    entry: number = -1;
    exit: number = -1;

    insertNewBlock(): number {
        return this.blocks.push({
            branches: new Set(),
            statements: [],
        }) - 1;
    }

    insertNewBlockBefore(before: number, reachable: BasicBlockBranch['reachable']): number {
        const b = this.insertNewBlock();
        this.insertEdge(b, before, reachable);
        return b;
    }

    insertEdge(from: number, to: number, reachable: BasicBlockBranch['reachable']) {
        this.blocks[from].branches.add({ to, reachable });
    }

    insertStmt(stmt: ast.Statement | ast.Expression, block: number) {
        this.blocks[block].statements.unshift(stmt);
    }
}

export interface ControlFlowService {
    build(fn: ast.FunctionDefinition, upTo?: VerificationPoint): ControlFlowGraph;
}

export class UncachedControlFlowService implements ControlFlowService {

    private readonly services: PromiseLangServices;

    private cfg: ControlFlowGraphBuildHelper = undefined!;
    // private fn: ast.FunctionDefinition = undefined!;
    private range?: DocumentSegment['range'];

    constructor(services: PromiseLangServices) {
        this.services = services;
    }

    public build(fn: ast.FunctionDefinition, upTo?: VerificationPoint): ControlFlowGraph {
        if (fn.stmts === 'native') {
            return {
                blocks: [],
                entry: -1,
                exit: -1,
            };
        }

        if (upTo) {
            if (!(fn.stmts.$cstNode && upTo.point.node.$cstNode)) {
                throw new Error('no cst...?');
            }

            this.range = { start: fn.stmts.$cstNode.range.start, end: upTo.point.node.$cstNode.range.end };
        }

        this.cfg = new ControlFlowGraphBuildHelper();

        this.cfg.exit = this.cfg.insertNewBlock();
        const body = this.insertBlock(fn.stmts, this.cfg.exit);
        this.cfg.entry = this.cfg.insertNewBlockBefore(body, true);

        return {
            blocks: this.cfg.blocks,
            entry: this.cfg.entry,
            exit: this.cfg.exit,
        };
    }

    private insertBlock(block: ast.BlockStmt, succ: number): number {
        let insertNewBlock = true;

        // reverse
        for (let i = block.stmts.length - 1; i >= 0; i--) {
            const s = block.stmts[i];

            if (!ast.isStatement(s))
                continue;

            if (insertNewBlock && !this.isTerminator(s)) {
                succ = this.cfg.insertNewBlockBefore(succ, true);
            }

            insertNewBlock = false;
            succ = this.insertStmt(s, succ);
        }

        return succ;
    }

    private isTerminator(stmt: ast.Statement): boolean {
        return ast.isWhileLoopStmt(stmt) ||
            ast.isReturnStmt(stmt) ||
            ast.isIfStmt(stmt);
    }

    private insertStmt(stmt: ast.Statement, block: number): number {
        if (this.range && stmt.$cstNode) {
            if (!CstUtils.inRange(stmt.$cstNode.range, this.range)) {
                return block;
            }
        }

        if (ast.isIfStmt(stmt))
            return this.insertIfStmt(stmt, block);

        if (ast.isWhileLoopStmt(stmt))
            return this.insertWhileStmt(stmt, block);

        // if (ast.isExpressionStmt(stmt))
        //     return this.insertExpression(stmt.expr, block);

        // if (ast.isAssignmentStmt(stmt))
        //     return this.insertAssignmentStmt(stmt, block);

        // if (ast.isVariableDeclaration(stmt))
        //     return this.insertVariableDeclaration(stmt, block);

        if (ast.isExpressionStmt(stmt) ||
            ast.isAssignmentStmt(stmt) ||
            ast.isVariableDeclaration(stmt)) {
            this.cfg.insertStmt(stmt, block);
            return block;
        }

        if (ast.isReturnStmt(stmt))
            return this.insertReturnStmt(stmt, block);

        throw new Error('unknown type of statement...?');
    }

    // private insertVariableDeclaration(stmt: ast.VariableDeclaration, block: number): number {
    //     return this.insertExpression(stmt.initial, block);
    // }

    // private insertAssignmentStmt(stmt: ast.AssignmentStmt, block: number): number {
    //     const right = this.insertExpression(stmt.val, block);
    //     return this.insertExpression(stmt.left, right);
    // }

    private insertReturnStmt(stmt: ast.ReturnStmt, block: number): number {
        block = this.cfg.insertNewBlockBefore(this.cfg.exit, true);

        this.cfg.insertStmt(stmt, block);

        // if (stmt.expr)
        //     return this.insertExpression(stmt.expr, block);

        return block;
    }

    private insertIfStmt(stmt: ast.IfStmt, exit: number): number {
        let falseBlock = exit;
        if (stmt.else) {
            if (ast.isBlockStmt(stmt.else)) {
                falseBlock = this.insertBlock(stmt.else, exit);
            } else {
                falseBlock = this.insertIfStmt(stmt.else, exit);
            }
        }

        const trueBlock = this.insertBlock(stmt.block, exit);
        const entry = this.cfg.insertNewBlock();

        const val = this.services.ConstEvaluator.evaluateConstExpr(stmt.condition);
        const v = isConstBooleanValue(val) ? val.val : null;

        this.cfg.insertEdge(entry, trueBlock, v ?? { e: stmt.condition, neg: false });
        this.cfg.insertEdge(entry, falseBlock, v ? !v : { e: stmt.condition, neg: true });

        // this.cfg.insertStmt(stmt, entry);

        // return this.insertExpression(stmt.condition, entry);
        return entry;
    }

    private insertWhileStmt(stmt: ast.WhileLoopStmt, exit: number): number {
        const latch = this.cfg.insertNewBlock();
        const body = this.insertBlock(stmt.block, latch);

        const header = this.cfg.insertNewBlock();
        this.cfg.insertEdge(latch, header, true);

        const val = this.services.ConstEvaluator.evaluateConstExpr(stmt.condition);
        const v = isConstBooleanValue(val) ? val.val : null;

        this.cfg.insertEdge(header, body, v ?? { e: stmt.condition, neg: false });
        this.cfg.insertEdge(header, exit, v ? !v : { e: stmt.condition, neg: true });

        // this.cfg.insertStmt(stmt, header);
        this.insertExpression(stmt.condition, header);

        return header;
    }

    private insertExpression(expr: ast.Expression, block: number): number {
        this.cfg.insertStmt(expr, block);

        if (ast.isPostfixExpr(expr)) {
            if (ast.isCallExprSuffix(expr.suffix)) {
                for (let i = expr.suffix.args.length - 1; i >= 0; i--) {
                    this.insertExpression(expr.suffix.args[i], block);
                }

                return block;
            }

            if (ast.isIndexExprSuffix(expr.suffix)) {
                this.insertExpression(expr.suffix.idx, block);
                return block;
            }
        }

        if (ast.isArraySizeExpression(expr) && ast.isExpression(expr.memberRef)) {
            return this.insertExpression(expr.memberRef, block);
        }

        if (ast.isPromiseCheckExpr(expr)) {
            for (let i = expr.promises.length - 1; i >= 0; i--) {
                const a = expr.promises[i].attachment;

                if (ast.isAnonymPromiseAttachment(a)) {
                    this.insertExpression(a.expr, block);
                } else {
                    if (a.promise.ref) {
                        this.insertExpression(a.promise.ref.expr, block);
                    } else {
                        throw new Error('promise ref not solved');
                    }
                }
            }

            return block;
        }

        if (ast.isCastExpression(expr)) {
            return this.insertExpression(expr.expr, block);
        }

        if (ast.isStructLiteral(expr)) {
            for (let i = expr.members.length - 1; i > 0; i--) {
                this.insertExpression(expr.members[i].value, block);
            }

            return block;
        }

        if (ast.isArrayLiteral(expr)) {
            if (expr.repeat) {
                const repeats = expr.elements.length - expr.elements.length;

                for (let i = repeats; i >= 0; i--) {
                    this.insertExpression(expr.elements[expr.elements.length - 1], block);
                }
            }

            for (let i = expr.elements.length - 1; i >= 0; i--) {
                this.insertExpression(expr.elements[i], block);
            }

            return block;
        }

        if (ast.isBinaryExpr(expr))
            return this.insertExpression(expr.right, block), this.insertExpression(expr.left, block);

        if (ast.isPrefixUnaryExpr(expr))
            return this.insertExpression(expr.expr, block);

        return block;
    }
}
